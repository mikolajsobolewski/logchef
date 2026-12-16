import { z } from "zod";
import { AGGREGATE_FUNCTIONS, functionArgument } from "@/utils/logchefql/aggregation";
import { isFilterOnly, quoteValue } from "@/utils/logchefql/filters";
import type { PanelInterval } from "@/api/dashboards";
import { PANEL_INTERVALS } from "@/utils/dashboardRuntime";

export const MAX_AGGREGATION_GROUPS = 5;
export const MAX_AGGREGATION_METRICS = 10;
export const MAX_AGGREGATION_ROWS = 10_000;
export const AGGREGATION_VISUALIZATIONS = ["table", "bar", "line", "area", "pie", "stat"] as const;
const INTERVALS: readonly ["auto", ...PanelInterval[]] = ["auto", ...PANEL_INTERVALS.map(interval => interval.window)];
export const AGGREGATION_TIME_COLUMN = "time_bucket";

export const exploreAggregationSchema = z.object({
  title: z.string().max(120),
  filter: z.string().refine(isFilterOnly),
  groups: z.array(z.object({
    field: z.string().min(1).nullable(),
    direction: z.enum(["row", "column"]),
  })).max(MAX_AGGREGATION_GROUPS)
    .refine(groups => new Set(groups.map(aggregationGroupName)).size === groups.length),
  metrics: z.array(z.object({ func: z.enum(AGGREGATE_FUNCTIONS), field: z.string() }))
    .min(1).max(MAX_AGGREGATION_METRICS)
    .refine(metrics => metrics.every(metric => functionArgument(metric.func) === "none" || !!metric.field)),
  interval: z.enum(INTERVALS),
  sort: z.string(),
  descending: z.boolean(),
  limit: z.number().int().min(0).max(MAX_AGGREGATION_ROWS),
  visualization: z.enum(AGGREGATION_VISUALIZATIONS),
});

export type ExploreAggregation = z.infer<typeof exploreAggregationSchema>;
export type AggregationDirection = ExploreAggregation["groups"][number]["direction"];
export type AggregationVisualization = ExploreAggregation["visualization"];

export function defaultExploreAggregation(): ExploreAggregation {
  return {
    title: "", filter: "", groups: [], metrics: [{ func: "count", field: "" }],
    interval: "auto", sort: "", descending: true, limit: 0, visualization: "table",
  };
}

export function aggregationGroupName(group: { field: string | null }): string {
  return group.field ?? AGGREGATION_TIME_COLUMN;
}

export function aggregationMetricNames(config: ExploreAggregation): string[] {
  const used = new Set(config.groups.map(aggregationGroupName));
  return config.metrics.map(metric => {
    const base = metric.func === "count" ? "count" : `${metric.func}_${metric.field.replace(/[^a-zA-Z0-9_]/gu, "_")}`;
    let name = base;
    for (let suffix = 2; used.has(name); suffix++) name = `${base}_${suffix}`;
    used.add(name);
    return name;
  });
}

export function canLimitAggregation(config: ExploreAggregation): boolean {
  return config.groups.length <= 1 || config.groups.every(group => group.field !== null);
}

export function supportsAggregationVisualization(config: ExploreAggregation, type: AggregationVisualization): boolean {
  const groups = config.groups.length;
  if (type === "table") return true;
  if (type === "stat") return groups === 0 && config.metrics.length === 1;
  if (type === "pie") return groups === 1 && config.groups[0].field !== null && config.metrics.length === 1;
  return groups === 1 || groups === 2 && (
    config.groups.some(group => group.field === null) ||
    config.groups[0].direction !== config.groups[1].direction
  );
}

export function aggregationFilter(config: ExploreAggregation, search: string): string {
  const extra = config.filter.trim();
  return search && extra ? `(${search}) and (${extra})` : search || extra;
}

export function compileExploreAggregation(config: ExploreAggregation, search: string, sourceColumns: readonly string[]) {
  const names = new Set([...sourceColumns, ...config.groups.map(aggregationGroupName), ...aggregationMetricNames(config)]);
  const sourceNames = new Set(sourceColumns);
  const aliases = new Map<string, string>();
  const alias = (name: string) => {
    if (!sourceNames.has(name)) return name;
    let output = name;
    for (let suffix = 2; names.has(output); suffix++) output = `${name}_${suffix}`;
    names.add(output);
    aliases.set(name, output);
    return output;
  };
  const metricNames = aggregationMetricNames(config);
  const metrics = config.metrics.map((metric, index) => {
    const call = metric.func === "count" ? "count()" : `${metric.func}(${quoteValue(metric.field)})`;
    return `${call} as ${alias(metricNames[index])}`;
  });
  const groups = config.groups.map(group => group.field === null ? `time as ${alias(AGGREGATION_TIME_COLUMN)}` : quoteValue(group.field));
  const sort = config.sort && [...config.groups.map(aggregationGroupName), ...metricNames].includes(config.sort)
    ? ` | sort ${quoteValue(aliases.get(config.sort) ?? config.sort)} ${config.descending ? "desc" : "asc"}` : "";
  const limit = config.limit && canLimitAggregation(config) ? ` | limit ${config.limit}` : "";
  const by = groups.length ? ` by ${groups.join(", ")}` : "";
  return `${aggregationFilter(config, search)} | ${metrics.join(", ")}${by}${sort}${limit}`.trimStart();
}

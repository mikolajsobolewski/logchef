import { appendCondition, buildCondition, fieldPath, quoteValue } from "@/utils/logchefql/filters";
import { exploreAggregationSchema, type ExploreAggregation } from "@/lib/exploreAggregation";

export type FieldExploreWidget =
  | { kind: "top"; field: string }
  | { kind: "documents"; field: string; value: string };

export type AggregationExploreWidget = { kind: "aggregation"; id: string; config: ExploreAggregation | null };
export type ExploreWidget = FieldExploreWidget | AggregationExploreWidget;

export const MAX_EXPLORE_WIDGETS = 8;
export const MAX_EXPLORE_WIDGETS_LENGTH = 4096;
export const TOP_VALUES_LIMIT = 10;

export function exploreWidgetKey(widget: ExploreWidget): string {
  if (widget.kind === "aggregation") return JSON.stringify([widget.kind, widget.id]);
  return JSON.stringify(widget.kind === "top" ? [widget.kind, widget.field] : [widget.kind, widget.field, widget.value]);
}

export function readExploreWidgets(value: unknown): ExploreWidget[] {
  if (typeof value !== "string" || value.length > MAX_EXPLORE_WIDGETS_LENGTH) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const widgets = new Map<string, ExploreWidget>();
  for (const item of parsed.slice(0, MAX_EXPLORE_WIDGETS)) {
    if (item?.kind === "aggregation" && typeof item.id === "string" && /^[a-z0-9-]{1,64}$/.test(item.id)) {
      const result = exploreAggregationSchema.nullable().safeParse(item.config);
      if (result.success) {
        const widget = { kind: "aggregation", id: item.id, config: result.data } as const;
        widgets.set(exploreWidgetKey(widget), widget);
      }
      continue;
    }
    if (!item || typeof item.field !== "string" || !item.field.trim()) continue;
    if (item.kind !== "top" && (item.kind !== "documents" || typeof item.value !== "string")) continue;
    const widget: ExploreWidget = item.kind === "top"
      ? { kind: "top", field: item.field }
      : { kind: "documents", field: item.field, value: item.value };
    widgets.set(exploreWidgetKey(widget), widget);
  }
  return [...widgets.values()];
}

export function exploreWidgetQuery(widget: FieldExploreWidget, filter: string): string {
  if (widget.kind === "documents") {
    return appendCondition(filter, buildCondition(fieldPath([widget.field]), "=", widget.value));
  }
  return `${filter.trim()} | count() by ${quoteValue(widget.field)} as value | sort count desc | limit ${TOP_VALUES_LIMIT}`.trimStart();
}

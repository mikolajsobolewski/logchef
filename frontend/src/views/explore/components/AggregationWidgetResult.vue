<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { DashboardQueryPanel, DashboardViz } from "@/api/dashboards";
import { Button } from "@/components/ui/button";
import { compileExploreAggregation, canLimitAggregation, MAX_AGGREGATION_ROWS, type ExploreAggregation } from "@/lib/exploreAggregation";
import { aggregationTable, MAX_PIVOT_GROUPS } from "@/lib/exploreAggregationTable";
import type { Execution } from "@/stores/exploreRuns";
import { resolveInterval } from "@/utils/dashboardRuntime";
import { parseGranularityToMilliseconds } from "@/utils/histogram-chart";
import { filterBeforePipe } from "@/utils/logchefql/filters";
import { fillAggregationGaps, resultFrame } from "@/utils/panelFrame";
import { formattedTableCell } from "@/utils/panelPresentation";
import { histogramBucketBounds } from "@/utils/timeWindow";
import { truncationMessage } from "@/utils/truncation";
import PanelChart from "@/views/dashboards/components/PanelChart.vue";
import PanelPie from "@/views/dashboards/components/PanelPie.vue";
import PanelStat from "@/views/dashboards/components/PanelStat.vue";
import PanelTable from "@/views/dashboards/components/PanelTable.vue";
import { useInvestigationQuery, type InvestigationBounds, type InvestigationQueue } from "./useInvestigationQuery";

const props = defineProps<{
  config: ExploreAggregation;
  execution: Execution;
  enqueue: InvestigationQueue;
  interactive?: boolean;
}>();
const emit = defineEmits<{ documents: [match: Record<string, unknown>, bounds?: InvestigationBounds] }>();
const { t } = useI18n();

const query = computed(() => compileExploreAggregation(props.config, filterBeforePipe(props.execution.query.text), [
  ...(props.execution.source.columns?.map(column => column.name) ?? []),
  props.execution.source._meta_ts_field,
]));
const interval = computed(() => props.config.groups.some(group => group.field === null)
  ? props.config.interval === "auto" ? resolveInterval("auto", props.execution.resolved).window : props.config.interval
  : undefined);
const { data, error, retry } = useInvestigationQuery(
  () => props.execution,
  () => query.value,
  () => canLimitAggregation(props.config) && props.config.limit || MAX_AGGREGATION_ROWS,
  props.enqueue,
  () => interval.value,
);
const info = computed(() => data.value?.aggregation);
const frame = computed(() => data.value && resultFrame({
  columns: data.value.columns ?? [], rows: data.value.logs ?? [], stats: data.value.stats,
}));
const truncation = computed(() => truncationMessage(data.value?.stats));
const timeName = computed(() => info.value?.columns.find(column => column.role === "time")?.name);
const groupNames = computed(() => info.value?.columns.filter(column => column.role === "group").map(column => column.name) ?? []);
const metricNames = computed(() => info.value?.columns.filter(column => column.role === "value").map(column => column.name) ?? []);
const alignment = computed(() => props.execution.source.source_type === "victorialogs" ? "fixed-offset" : "calendar");
const chartFrame = computed(() => frame.value && info.value
  ? fillAggregationGaps(frame.value, info.value, props.execution.resolved, alignment.value)
  : frame.value);

const visualization = computed<DashboardViz>(() => {
  const kind = props.config.visualization;
  const groups = groupNames.value;
  const values = metricNames.value;
  const time = timeName.value;
  if (kind === "stat" && !time && !groups.length && values.length === 1) {
    return { type: "stat", value: values[0], reduce: "last" };
  }
  if (kind === "pie" && !time && groups.length === 1 && values.length === 1) {
    return { type: "pie", label: groups[0], value: values[0] };
  }
  if ((kind === "bar" || kind === "line" || kind === "area") && values.length) {
    const row = props.config.groups.find(group => group.direction === "row")?.field;
    const x = time ?? row ?? groups[0];
    const remaining = groups.filter(name => name !== x);
    if (x && remaining.length <= 1) {
      return { type: "chart", x, y: values, series: remaining[0], mark: kind, stack: "none" };
    }
  }
  return { type: "table" };
});
const panel = computed<DashboardQueryPanel>(() => ({
  id: "investigation-aggregation",
  kind: "query",
  title: props.config.title,
  team_id: props.execution.teamId,
  source_id: props.execution.source.id,
  query: { mode: "result", language: "logchefql", text: query.value },
  viz: visualization.value,
}));

const viewTable = computed(() => visualization.value.type === "table");
const table = computed(() => {
  if (!viewTable.value || !frame.value || !info.value) return null;
  const result = frame.value;
  return aggregationTable(result, info.value, props.config, (value, name) =>
    value == null ? t("panelChart.nullCategory")
      : formattedTableCell(value, result.columns.find(column => column.name === name), undefined, props.execution.resolved.zone) || t("explore.aggregationEmptyValue"));
});

const clickable = computed(() => {
  if (!props.interactive || !props.config.groups.length || !table.value) return [];
  return [...table.value.rowKeys, ...(table.value.matches.size ? table.value.matches.keys() : metricNames.value)];
});

function showDocuments(column: string, _value: unknown, row: Record<string, unknown>) {
  if (!table.value) return;
  const match = { ...Object.fromEntries(table.value.rowKeys.map(key => [key, row[key]])), ...table.value.matches.get(column) };
  const time = timeName.value;
  if (!time || !Object.hasOwn(match, time)) {
    emit("documents", match);
    return;
  }

  const raw = String(match[time]);
  const bucket = Date.parse(raw.replace(" ", "T") + (/Z$|[+-]\d\d:\d\d$/.test(raw) ? "" : "Z"));
  const step = parseGranularityToMilliseconds(info.value?.interval);
  if (!Number.isFinite(bucket) || !step) return;
  const range = props.execution.resolved;
  const upper = histogramBucketBounds(range, step, alignment.value).next(bucket);
  const startTime = new Date(Math.max(range.start, bucket)).toISOString();
  // The search endpoint includes its end. The next bucket starts at upper.
  const endTime = upper > range.end
    ? new Date(range.end).toISOString()
    : new Date(upper - 1).toISOString().replace(/Z$/, "999999Z");
  delete match[time];
  emit("documents", match, { startTime, endTime });
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-auto">
    <div v-if="error" class="flex items-center gap-2 p-3 text-xs" role="alert">
      <span class="flex-1">{{ error }}</span>
      <Button type="button" size="sm" variant="outline" @click="retry">{{ t('ui.retry') }}</Button>
    </div>
    <p v-else-if="!frame" class="p-3 text-xs text-muted-foreground" role="status">{{ t('ui.loadingResults') }}</p>
    <p v-else-if="!frame.rows.length" class="p-3 text-xs text-muted-foreground">{{ t('ui.noDataForThisTimeRange') }}</p>
    <template v-else>
      <div v-if="truncation || table?.truncated" class="flex flex-wrap gap-x-3 border-b px-2 py-1 text-xs text-muted-foreground" role="status">
        <span v-if="truncation">{{ t(truncation.key, { count: truncation.count }, truncation.count) }}</span>
        <span v-if="table?.truncated">{{ t('explore.aggregationPivotLimit', { count: MAX_PIVOT_GROUPS }) }}</span>
      </div>
      <PanelTable
        v-if="viewTable" :frame="table?.frame ?? frame" :column-labels="table?.labels"
        :clickable-columns="clickable" @cell-click="showDocuments"
      />
      <PanelChart v-else-if="visualization.type === 'chart' && chartFrame" :frame="chartFrame" :viz="visualization" :range="execution.resolved" :count="false" class="h-full p-2" />
      <PanelPie v-else-if="visualization.type === 'pie'" :frame="frame" :viz="visualization" :count="false" class="p-2" />
      <PanelStat v-else-if="visualization.type === 'stat'" :frame="frame" :panel="panel" class="h-full p-2" />
    </template>
  </div>
</template>

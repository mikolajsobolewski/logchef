<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watchEffect } from "vue";
import { useI18n } from "vue-i18n";
import { Plus, X } from "lucide-vue-next";
import type { ColumnInfo } from "@/api/explore";
import { Button } from "@/components/ui/button";
import { DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  AGGREGATION_VISUALIZATIONS, aggregationGroupName, aggregationMetricNames, canLimitAggregation,
  defaultExploreAggregation, exploreAggregationSchema, MAX_AGGREGATION_GROUPS, MAX_AGGREGATION_METRICS,
  MAX_AGGREGATION_ROWS, supportsAggregationVisualization,
  type AggregationDirection, type ExploreAggregation,
} from "@/lib/exploreAggregation";
import type { Execution } from "@/stores/exploreRuns";
import { PANEL_INTERVALS } from "@/utils/dashboardRuntime";
import { AGGREGATE_FUNCTIONS, functionArgument, numberColumnKind } from "@/utils/logchefql/aggregation";
import { isFilterOnly } from "@/utils/logchefql/filters";
import AggregationWidgetResult from "./AggregationWidgetResult.vue";
import type { InvestigationQueue } from "./useInvestigationQuery";

const props = defineProps<{
  config: ExploreAggregation | null;
  fields: readonly ColumnInfo[];
  execution: Execution;
  enqueue: InvestigationQueue;
  saving: boolean;
}>();
const emit = defineEmits<{ save: [config: ExploreAggregation]; cancel: [] }>();
const { t } = useI18n();

const draft = ref(exploreAggregationSchema.parse(props.config ?? defaultExploreAggregation()));
const preview = shallowRef<ExploreAggregation | null>(null);
const previewPanel = ref<HTMLElement | null>(null);
const directions: readonly AggregationDirection[] = ["row", "column"];
const inputClass = "h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50";
const labels = computed(() => ({
  table: t("explore.aggregationTable"),
  bar: t("explore.aggregationBar"),
  line: t("explore.aggregationLine"),
  area: t("explore.aggregationArea"),
  pie: t("explore.aggregationPie"),
  stat: t("explore.aggregationStat"),
}));

const fieldsByName = computed(() => new Map(props.fields.map(field => [field.name, field.type])));
const fieldItems = computed(() => props.fields.map(field => ({ value: field.name, label: field.name, sublabel: field.type })));
const timeBucket = computed(() => draft.value.groups.some(group => group.field === null));
const sortItems = computed(() => [
  ...draft.value.groups.filter(group => group.field !== "").map(group => ({
    value: aggregationGroupName(group),
    label: group.field ?? t("explore.aggregationTimeBucket"),
  })),
  ...aggregationMetricNames(draft.value).map(name => ({ value: name, label: name })),
]);

const validated = computed(() => {
  const candidate = {
    ...draft.value,
    title: draft.value.title.trim(),
    filter: draft.value.filter.trim(),
    limit: canLimitAggregation(draft.value) ? Number(draft.value.limit) : 0,
    sort: sortItems.value.some(item => item.value === draft.value.sort) ? draft.value.sort : "",
  };
  const parsed = exploreAggregationSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
});

watchEffect(() => {
  if (!supportsAggregationVisualization(draft.value, draft.value.visualization)) draft.value.visualization = "table";
});

function groupItems(index: number) {
  const used = new Set(draft.value.groups.filter((_group, i) => i !== index).map(aggregationGroupName));
  const items = fieldItems.value
    .filter(item => !used.has(item.value))
    .map(item => ({ ...item, value: JSON.stringify(item.value) }));
  const group = draft.value.groups[index];
  if (group.field && !fieldsByName.value.has(group.field)) {
    items.push({ value: JSON.stringify(group.field), label: group.field, sublabel: "" });
  }
  return used.has(aggregationGroupName({ field: null }))
    ? items : [{ value: "null", label: t("explore.aggregationTimeBucket"), sublabel: "" }, ...items];
}

function metricItems(index: number) {
  const metric = draft.value.metrics[index];
  const items = fieldItems.value.filter(field =>
    functionArgument(metric.func) !== "number" || numberColumnKind(field.sublabel) !== "rejected");
  return metric.field && !items.some(item => item.value === metric.field)
    ? [...items, { value: metric.field, label: metric.field, sublabel: "" }] : items;
}

function updateMetric(index: number, func: ExploreAggregation["metrics"][number]["func"]) {
  const field = draft.value.metrics[index].field;
  const rejected = functionArgument(func) === "number" && numberColumnKind(fieldsByName.value.get(field) ?? "") === "rejected";
  draft.value.metrics[index] = { func, field: func === "count" || rejected ? "" : field };
}

async function updatePreview() {
  preview.value = validated.value;
  await nextTick();
  previewPanel.value?.scrollIntoView?.({ block: "nearest" });
}
</script>

<template>
  <DialogContent class="max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)_auto] gap-3 sm:max-w-3xl">
    <DialogHeader>
      <DialogTitle>{{ t('explore.aggregationEdit') }}</DialogTitle>
      <DialogDescription class="sr-only">{{ t('explore.aggregationEditDescription') }}</DialogDescription>
    </DialogHeader>

    <div class="min-h-0 space-y-4 overflow-y-auto px-1">
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="grid gap-1 text-sm font-medium">
          {{ t('ui.name') }}
          <Input v-model="draft.title" maxlength="120" :placeholder="t('explore.aggregation')" />
        </label>
        <label class="grid gap-1 text-sm font-medium">
          {{ t('explore.aggregationVisualization') }}
          <select v-model="draft.visualization" :class="inputClass">
            <option
              v-for="kind in AGGREGATION_VISUALIZATIONS" :key="kind" :value="kind"
              :disabled="!supportsAggregationVisualization(draft, kind)"
            >{{ labels[kind] }}</option>
          </select>
        </label>
      </div>

      <label class="grid gap-1 text-sm font-medium">
        {{ t('explore.aggregationFilter') }}
        <Input v-model="draft.filter" class="font-mono" placeholder="LogchefQL" :aria-invalid="!isFilterOnly(draft.filter)" />
        <span v-if="!isFilterOnly(draft.filter)" class="text-xs text-destructive">{{ t('explore.aggregationFilterOnly') }}</span>
      </label>

      <fieldset class="space-y-2 rounded-md border p-3">
        <legend class="px-1 text-sm font-medium">{{ t('ui.groupBy2') }}</legend>
        <div v-for="(group, index) in draft.groups" :key="index" class="grid grid-cols-[7rem_minmax(0,1fr)_auto] items-center gap-2">
          <select v-model="group.direction" :class="inputClass" :aria-label="t('explore.aggregationDirection')">
            <option value="row">{{ t('explore.aggregationRow') }}</option>
            <option value="column">{{ t('explore.aggregationColumn') }}</option>
          </select>
          <SearchableSelect
            :model-value="JSON.stringify(group.field)" :items="groupItems(index)" :max-visible-items="100"
            :placeholder="t('explore.aggregationChooseField')" :trigger-label="t('explore.aggregationGroupField')"
            @update:model-value="value => group.field = JSON.parse(value)"
          />
          <Button variant="ghost" size="icon" :aria-label="t('explore.aggregationRemoveGroup')" @click="draft.groups.splice(index, 1)"><X /></Button>
        </div>
        <label v-if="timeBucket" class="flex items-center gap-2 text-sm">
          {{ t('explore.aggregationInterval') }}
          <select v-model="draft.interval" :class="inputClass">
            <option value="auto">{{ t('explore.aggregationAuto') }}</option>
            <option v-for="{ window } in PANEL_INTERVALS" :key="window" :value="window">{{ window }}</option>
          </select>
        </label>
        <div class="flex flex-wrap gap-2">
          <Button
            v-for="direction in directions" :key="direction" variant="outline" size="sm"
            :disabled="draft.groups.length === MAX_AGGREGATION_GROUPS"
            @click="draft.groups.push({ direction, field: '' })"
          ><Plus />{{ direction === 'row' ? t('explore.aggregationAddRow') : t('explore.aggregationAddColumn') }}</Button>
        </div>
      </fieldset>

      <fieldset class="space-y-2 rounded-md border p-3">
        <legend class="px-1 text-sm font-medium">{{ t('explore.aggregationMetrics') }}</legend>
        <div v-for="(metric, index) in draft.metrics" :key="index" class="grid grid-cols-[7rem_minmax(0,1fr)_auto] items-center gap-2">
          <select
            :value="metric.func" :class="inputClass" :aria-label="t('explore.aggregationFunction')"
            @change="updateMetric(index, ($event.target as HTMLSelectElement).value as typeof metric.func)"
          >
            <option v-for="func in AGGREGATE_FUNCTIONS" :key="func" :value="func">{{ func }}</option>
          </select>
          <SearchableSelect
            v-if="functionArgument(metric.func) !== 'none'" v-model="metric.field" :items="metricItems(index)" :max-visible-items="100"
            :placeholder="t('explore.aggregationChooseField')" :trigger-label="t('ui.fieldToAggregate')"
          />
          <div v-else />
          <Button variant="ghost" size="icon" :disabled="draft.metrics.length === 1" :aria-label="t('explore.aggregationRemoveMetric')" @click="draft.metrics.splice(index, 1)"><X /></Button>
        </div>
        <Button variant="outline" size="sm" :disabled="draft.metrics.length === MAX_AGGREGATION_METRICS" @click="draft.metrics.push({ func: 'count', field: '' })">
          <Plus />{{ t('explore.aggregationAddMetric') }}
        </Button>
      </fieldset>

      <fieldset class="grid gap-2 rounded-md border p-3 sm:grid-cols-3">
        <legend class="px-1 text-sm font-medium">{{ t('explore.aggregationSorting') }}</legend>
        <label class="grid gap-1 text-sm">
          {{ t('explore.aggregationSortBy') }}
          <select v-model="draft.sort" :class="inputClass">
            <option value="">{{ t('explore.aggregationDefaultOrder') }}</option>
            <option v-for="item in sortItems" :key="item.value" :value="item.value">{{ item.label }}</option>
          </select>
        </label>
        <label class="grid gap-1 text-sm">
          {{ t('explore.aggregationOrder') }}
          <select v-model="draft.descending" :class="inputClass" :disabled="!draft.sort">
            <option :value="true">{{ t('explore.aggregationDescending') }}</option>
            <option :value="false">{{ t('explore.aggregationAscending') }}</option>
          </select>
        </label>
        <label class="grid gap-1 text-sm">
          {{ t('ui.limit') }}
          <Input
            :model-value="draft.limit || ''" type="number" min="1" :max="MAX_AGGREGATION_ROWS"
            :placeholder="t('explore.viewDefault')" :disabled="!canLimitAggregation(draft)"
            @update:model-value="value => draft.limit = Number(value)"
          />
          <span v-if="!canLimitAggregation(draft)" class="text-xs text-muted-foreground">{{ t('explore.aggregationGroupedTimeLimit') }}</span>
        </label>
      </fieldset>

      <div v-if="preview" ref="previewPanel" class="flex h-56 flex-col overflow-hidden rounded-md border" :aria-label="t('reports.preview')">
        <AggregationWidgetResult :config="preview" :execution="execution" :enqueue="enqueue" />
      </div>
    </div>

    <DialogFooter>
      <Button variant="outline" @click="emit('cancel')">{{ t('ui.cancel') }}</Button>
      <Button variant="secondary" :disabled="!validated" @click="updatePreview">{{ t('explore.aggregationPreview') }}</Button>
      <Button :disabled="!validated || saving" @click="validated && emit('save', validated)">{{ t('explore.aggregationUpdate') }}</Button>
    </DialogFooter>
  </DialogContent>
</template>

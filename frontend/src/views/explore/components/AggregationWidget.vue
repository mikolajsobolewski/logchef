<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Pencil, X } from "lucide-vue-next";
import type { ColumnInfo } from "@/api/explore";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { aggregationFilter, type ExploreAggregation } from "@/lib/exploreAggregation";
import type { AggregationExploreWidget } from "@/lib/exploreWidgets";
import type { Execution } from "@/stores/exploreRuns";
import { exactString, parseExact } from "@/utils/exactNumber";
import { numberColumnKind } from "@/utils/logchefql/aggregation";
import { appendCondition, buildCondition, filterBeforePipe, quoteValue } from "@/utils/logchefql/filters";
import { resultFrame } from "@/utils/panelFrame";
import PanelTable from "@/views/dashboards/components/PanelTable.vue";
import AggregationWidgetEditor from "./AggregationWidgetEditor.vue";
import AggregationWidgetResult from "./AggregationWidgetResult.vue";
import { useInvestigationQuery, type InvestigationBounds, type InvestigationQueue } from "./useInvestigationQuery";

const props = defineProps<{
  widget: AggregationExploreWidget;
  fields: readonly ColumnInfo[];
  execution: Execution;
  enqueue: InvestigationQueue;
  save: (config: ExploreAggregation) => Promise<boolean>;
}>();
const emit = defineEmits<{ remove: [] }>();
const { t } = useI18n();
const editing = ref(false);
const saving = ref(false);
const documentSelection = ref<{ query: string; bounds?: InvestigationBounds } | null>(null);
const title = computed(() => props.widget.config?.title || t("explore.aggregation"));

async function save(config: ExploreAggregation) {
  if (saving.value) return;
  saving.value = true;
  try {
    if (await props.save(config)) editing.value = false;
  } finally {
    saving.value = false;
  }
}

watch(() => props.execution, () => { documentSelection.value = null; });

const documents = useInvestigationQuery(
  () => props.execution, () => documentSelection.value?.query ?? null,
  () => props.execution.limit, props.enqueue, undefined, () => documentSelection.value?.bounds,
);
const documentFrame = computed(() => documents.data.value && resultFrame({
  columns: documents.data.value.columns ?? [],
  rows: documents.data.value.logs ?? [],
  untyped: true,
  stats: documents.data.value.stats,
}));

function showDocuments(match: Record<string, unknown>, bounds?: InvestigationBounds) {
  const config = props.widget.config;
  if (!config) return;
  let query = aggregationFilter(config, filterBeforePipe(props.execution.query.text));
  for (const [field, value] of Object.entries(match)) {
    const type = props.fields.find(column => column.name === field)?.type ?? "";
    const numeric = props.execution.source.source_type === "clickhouse" && numberColumnKind(type) === "number"
      ? parseExact(value) : null;
    const path = quoteValue(field);
    query = appendCondition(query, numeric ? `${path}=${exactString(numeric)}` : buildCondition(path, "=", value));
  }
  documentSelection.value = { query, bounds };
}
</script>

<template>
  <section class="flex h-64 min-w-0 flex-col rounded-md border bg-card" :aria-label="title" data-aggregation-widget>
    <header class="flex shrink-0 items-center gap-1 border-b px-2 py-1">
      <h2 class="min-w-0 flex-1 truncate text-xs font-medium" :title="title">{{ title }}</h2>
      <Dialog v-model:open="editing">
        <DialogTrigger as-child>
          <Button type="button" size="sm" variant="ghost" class="h-7" :aria-label="t('explore.aggregationEdit')">
            <Pencil />{{ t('ui.edit') }}
          </Button>
        </DialogTrigger>
        <AggregationWidgetEditor
          v-if="editing" :config="widget.config" :fields="fields" :execution="execution" :enqueue="enqueue"
          :saving="saving" @save="save" @cancel="editing = false"
        />
      </Dialog>
      <Button type="button" size="icon" variant="ghost" class="size-7" :aria-label="t('ui.removePanel')" @click="emit('remove')">
        <X />
      </Button>
    </header>
    <AggregationWidgetResult
      v-if="widget.config" :config="widget.config" :execution="execution" :enqueue="enqueue"
      interactive @documents="showDocuments"
    />
    <p v-else class="m-auto px-3 text-center text-xs text-muted-foreground">{{ t('explore.aggregationEmpty') }}</p>

    <Dialog :open="documentSelection !== null" @update:open="open => { if (!open) documentSelection = null }">
      <DialogContent class="flex max-h-[85dvh] flex-col sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{{ t('explore.aggregationDocuments') }}</DialogTitle>
          <DialogDescription class="break-all font-mono">
            <span v-if="documentSelection?.query" class="block">{{ documentSelection.query }}</span>
            <span v-if="documentSelection?.bounds">{{ documentSelection.bounds.startTime }} – {{ documentSelection.bounds.endTime }}</span>
          </DialogDescription>
        </DialogHeader>
        <div v-if="documents.error.value" class="flex items-center gap-2 text-xs" role="alert">
          <span class="flex-1">{{ documents.error.value }}</span>
          <Button type="button" variant="outline" size="sm" @click="documents.retry">{{ t('ui.retry') }}</Button>
        </div>
        <p v-else-if="!documentFrame" class="text-xs text-muted-foreground" role="status">{{ t('ui.loadingResults') }}</p>
        <p v-else-if="!documentFrame.rows.length" class="text-xs text-muted-foreground">{{ t('ui.noDataForThisTimeRange') }}</p>
        <PanelTable v-else :frame="documentFrame" class="max-h-[60dvh]" />
      </DialogContent>
    </Dialog>
  </section>
</template>

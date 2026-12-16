<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { X } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { exploreWidgetQuery, TOP_VALUES_LIMIT, type FieldExploreWidget } from "@/lib/exploreWidgets";
import type { Execution } from "@/stores/exploreRuns";
import { resultFrame } from "@/utils/panelFrame";
import { truncationMessage } from "@/utils/truncation";
import PanelTable from "@/views/dashboards/components/PanelTable.vue";
import { useInvestigationQuery, type InvestigationQueue } from "./useInvestigationQuery";

const props = defineProps<{
  widget: FieldExploreWidget;
  execution: Execution;
  enqueue: InvestigationQueue;
}>();
const emit = defineEmits<{ remove: []; documents: [field: string, value: string] }>();
const { t } = useI18n();

const title = computed(() => props.widget.kind === "top"
  ? t("explore.investigationTopValues", { field: props.widget.field })
  : t("explore.investigationDocuments", { field: props.widget.field, value: props.widget.value }));

const { data, error, retry } = useInvestigationQuery(
  () => props.execution,
  () => exploreWidgetQuery(props.widget, props.execution.query.text),
  () => props.widget.kind === "top" ? TOP_VALUES_LIMIT : props.execution.limit,
  props.enqueue,
);
const frame = computed(() => data.value && resultFrame({
  columns: data.value.columns ?? [],
  rows: data.value.logs ?? [],
  untyped: props.widget.kind === "documents",
  stats: data.value.stats,
}));
const truncation = computed(() => data.value && truncationMessage(data.value.stats));

function showDocuments(_column: string, value: unknown) {
  if (typeof value === "string") emit("documents", props.widget.field, value);
}
</script>

<template>
  <section class="flex h-52 min-w-0 flex-col rounded-md border bg-card" :aria-label="title" data-investigation-widget>
    <header class="flex items-center gap-2 border-b px-2 py-1">
      <h2 class="min-w-0 flex-1 truncate text-xs font-medium" :title="title">{{ title }}</h2>
      <span v-if="truncation" class="shrink-0 text-xs text-muted-foreground">
        {{ t(truncation.key, { count: truncation.count }, truncation.count) }}
      </span>
      <span v-else-if="widget.kind === 'documents' && frame" class="shrink-0 text-xs text-muted-foreground">
        {{ t('explore.rowCount', { count: frame.rows.length }, frame.rows.length) }}
      </span>
      <Button type="button" size="icon" variant="ghost" class="size-6 shrink-0" :aria-label="t('ui.removePanel')" @click="emit('remove')">
        <X class="size-3.5" />
      </Button>
    </header>
    <div class="min-h-0 flex-1 overflow-auto">
      <div v-if="error" class="flex items-center gap-2 p-2 text-xs" role="alert">
        <span class="flex-1">{{ error }}</span>
        <Button type="button" size="sm" variant="outline" @click="retry">{{ t('ui.retry') }}</Button>
      </div>
      <p v-else-if="!frame" class="p-2 text-xs text-muted-foreground" role="status">{{ t('ui.loadingResults') }}</p>
      <p v-else-if="!frame.rows.length" class="p-2 text-xs text-muted-foreground">{{ t('ui.noDataForThisTimeRange') }}</p>
      <PanelTable v-else :frame="frame" :clickable-columns="widget.kind === 'top' ? ['value'] : undefined" @cell-click="showDocuments" />
    </div>
  </section>
</template>

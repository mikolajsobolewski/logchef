<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { X } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { logchefqlApi } from "@/api/logchefql";
import { getErrorMessage, unwrap } from "@/api/types";
import { exploreWidgetQuery, TOP_VALUES_LIMIT, type ExploreWidget } from "@/lib/exploreWidgets";
import type { Execution } from "@/stores/exploreRuns";
import { resultFrame, type PanelFrame } from "@/utils/panelFrame";
import { toRfc3339 } from "@/utils/timeWindow";
import { truncationMessage } from "@/utils/truncation";
import PanelTable from "@/views/dashboards/components/PanelTable.vue";
import type { createConcurrencyLimiter } from "@/utils/promisePool";

const props = defineProps<{
  widget: ExploreWidget;
  execution: Execution;
  enqueue: ReturnType<typeof createConcurrencyLimiter>;
}>();
const emit = defineEmits<{ remove: []; documents: [field: string, value: string] }>();
const { t } = useI18n();

const frame = shallowRef<PanelFrame | null>(null);
const error = ref<string | null>(null);
const truncation = shallowRef<ReturnType<typeof truncationMessage>>(null);
const retry = ref(0);

const title = computed(() => props.widget.kind === "top"
  ? t("explore.investigationTopValues", { field: props.widget.field })
  : t("explore.investigationDocuments", { field: props.widget.field, value: props.widget.value }));

watch([() => props.execution, retry], ([execution], _previous, onCleanup) => {
  const widget = props.widget;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  frame.value = null;
  error.value = null;
  truncation.value = null;

  void props.enqueue(async () => {
    if (controller.signal.aborted) return;
    try {
      const response = await logchefqlApi.query(execution.teamId, execution.source.id, {
        query: exploreWidgetQuery(widget, execution.query.text),
        start_time: toRfc3339(execution.resolved.start),
        end_time: toRfc3339(execution.resolved.end),
        timezone: execution.resolved.zone,
        limit: widget.kind === "top" ? TOP_VALUES_LIMIT : execution.limit,
        query_timeout: execution.timeout,
        variables: execution.variables,
        extra_stream_filters: execution.streamFilters,
      }, {
        signal: controller.signal,
        timeout: execution.timeout,
        suppressErrorToast: true,
      });
      if (controller.signal.aborted) return;
      const data = unwrap(response);
      frame.value = resultFrame({
        columns: data.columns ?? [],
        rows: data.logs ?? [],
        untyped: widget.kind === "documents",
        stats: data.stats,
      });
      truncation.value = truncationMessage(data.stats);
    } catch (err) {
      if (!controller.signal.aborted) error.value = getErrorMessage(err);
    }
  });
}, { immediate: true });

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
        <Button type="button" size="sm" variant="outline" @click="retry++">{{ t('ui.retry') }}</Button>
      </div>
      <p v-else-if="!frame" class="p-2 text-xs text-muted-foreground" role="status">{{ t('ui.loadingResults') }}</p>
      <p v-else-if="!frame.rows.length" class="p-2 text-xs text-muted-foreground">{{ t('ui.noDataForThisTimeRange') }}</p>
      <PanelTable v-else :frame="frame" :clickable-columns="widget.kind === 'top' ? ['value'] : undefined" @cell-click="showDocuments" />
    </div>
  </section>
</template>

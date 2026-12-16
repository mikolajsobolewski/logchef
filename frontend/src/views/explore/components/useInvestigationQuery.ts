import { ref, shallowRef, watch } from "vue";
import { logchefqlApi, type QueryResponse } from "@/api/logchefql";
import { getErrorMessage, unwrap } from "@/api/types";
import type { Execution } from "@/stores/exploreRuns";
import type { createConcurrencyLimiter } from "@/utils/promisePool";
import { toRfc3339 } from "@/utils/timeWindow";

export type InvestigationQueue = ReturnType<typeof createConcurrencyLimiter>;
export interface InvestigationBounds { startTime: string; endTime: string }

export function useInvestigationQuery(
  execution: () => Execution,
  query: () => string | null,
  limit: () => number,
  enqueue: InvestigationQueue,
  interval: () => string | undefined = () => undefined,
  bounds: () => InvestigationBounds | undefined = () => undefined,
) {
  const data = shallowRef<QueryResponse | null>(null);
  const error = ref<string | null>(null);
  const attempt = ref(0);

  watch([execution, query, limit, interval, bounds, attempt], ([run, text, rowLimit, bucket, range], _previous, onCleanup) => {
    data.value = null;
    error.value = null;
    if (text === null) return;

    const controller = new AbortController();
    onCleanup(() => controller.abort());
    void enqueue(async () => {
      if (controller.signal.aborted) return;
      try {
        const result = unwrap(await logchefqlApi.query(run.teamId, run.source.id, {
          query: text,
          start_time: range?.startTime ?? toRfc3339(run.resolved.start),
          end_time: range?.endTime ?? toRfc3339(run.resolved.end),
          timezone: run.resolved.zone,
          limit: rowLimit,
          ...(bucket ? { interval: bucket } : {}),
          query_timeout: run.timeout,
          variables: run.variables,
          extra_stream_filters: run.streamFilters,
        }, { signal: controller.signal, timeout: run.timeout, suppressErrorToast: true }));
        if (!controller.signal.aborted) data.value = result;
      } catch (err) {
        if (!controller.signal.aborted) error.value = getErrorMessage(err);
      }
    });
  }, { immediate: true });

  return { data, error, retry: () => { attempt.value++; } };
}

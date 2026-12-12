import { appendCondition, buildCondition, fieldPath, quoteValue } from "@/utils/logchefql/filters";

export type ExploreWidget =
  | { kind: "top"; field: string }
  | { kind: "documents"; field: string; value: string };

export const MAX_EXPLORE_WIDGETS = 8;
export const MAX_EXPLORE_WIDGETS_LENGTH = 4096;
export const TOP_VALUES_LIMIT = 10;

export function exploreWidgetKey(widget: ExploreWidget): string {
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
    if (!item || typeof item.field !== "string" || !item.field.trim()) continue;
    if (item.kind !== "top" && (item.kind !== "documents" || typeof item.value !== "string")) continue;
    const widget: ExploreWidget = item.kind === "top"
      ? { kind: "top", field: item.field }
      : { kind: "documents", field: item.field, value: item.value };
    widgets.set(exploreWidgetKey(widget), widget);
  }
  return [...widgets.values()];
}

export function exploreWidgetQuery(widget: ExploreWidget, filter: string): string {
  if (widget.kind === "documents") {
    return appendCondition(filter, buildCondition(fieldPath([widget.field]), "=", widget.value));
  }
  return `${filter.trim()} | count() by ${quoteValue(widget.field)} as value | sort count desc | limit ${TOP_VALUES_LIMIT}`.trimStart();
}

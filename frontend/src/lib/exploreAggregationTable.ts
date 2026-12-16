import type { ExploreAggregation } from "@/lib/exploreAggregation";
import type { AggregationInfo } from "@/api/explore";
import { resultFrame, type PanelFrame } from "@/utils/panelFrame";

export const MAX_PIVOT_GROUPS = 20;

export function aggregationTable(
  frame: PanelFrame,
  info: AggregationInfo,
  config: ExploreAggregation,
  label: (value: unknown, column: string) => string,
) {
  const keys = (direction: "row" | "column") => config.groups
    .filter(group => group.direction === direction)
    .flatMap(group => group.field ?? info.columns.find(column => column.role === "time")?.name ?? []);
  const rowKeys = keys("row");
  const columnKeys = keys("column");
  const metrics = info.columns.filter(column => column.role === "value");
  const matches = new Map<string, Record<string, unknown>>();
  const labels: Record<string, string> = Object.create(null);
  if (!columnKeys.length) {
    return { frame, rowKeys, matches, labels, truncated: false };
  }

  const rowGroups = new Map<string, Record<string, unknown>>();
  const columnGroups = new Map<string, string[]>();
  const columns = frame.columns
    .filter(column => rowKeys.includes(column.name))
    .map(column => ({ name: column.name, type: column.backendType ?? "String" }));
  let truncated = false;
  frame.rawRows.forEach((row, index) => {
    const values = columnKeys.map(key => row[key] ?? null);
    const columnId = JSON.stringify(values);
    let cells = columnGroups.get(columnId);
    if (!cells) {
      if (columnGroups.size >= MAX_PIVOT_GROUPS) {
        truncated = true;
        return;
      }
      const heading = columnKeys.map(key => label(frame.rows[index][key], key)).join(" / ");
      const match = Object.fromEntries(columnKeys.map((key, i) => [key, values[i]]));
      cells = metrics.map(metric => {
        const name = `__lc_pivot_${columns.length}`;
        columns.push({ name, type: frame.columns.find(column => column.name === metric.name)?.backendType ?? metric.type });
        labels[name] = metrics.length === 1 ? heading : `${heading} · ${metric.name}`;
        matches.set(name, match);
        return name;
      });
      columnGroups.set(columnId, cells);
    }

    const rowId = JSON.stringify(rowKeys.map(key => row[key] ?? null));
    const target = rowGroups.get(rowId) ?? Object.fromEntries(rowKeys.map(key => [key, row[key] ?? null]));
    cells.forEach((cell, i) => { target[cell] = row[metrics[i].name]; });
    rowGroups.set(rowId, target);
  });
  return { frame: resultFrame({ columns, rows: [...rowGroups.values()] }), rowKeys, matches, labels, truncated };
}

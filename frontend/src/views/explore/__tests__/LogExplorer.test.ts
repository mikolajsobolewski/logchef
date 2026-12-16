import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h } from "vue";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter, RouterView } from "vue-router";
import { teamsApi, type UserTeamMembership } from "@/api/teams";
import { authApi } from "@/api/auth";
import { metaApi } from "@/api/meta";
import { sourcesApi, type Source } from "@/api/sources";
import { logchefqlApi, type QueryResponse } from "@/api/logchefql";
import { exploreApi } from "@/api/explore";
import { savedViewsApi, type SavedView, type SavedViewList } from "@/api/savedViews";
import { useAuthStore } from "@/stores/auth";
import { useExploreRuns } from "@/stores/exploreRuns";
import { contextRouterGuard } from "@/router/contextGuard";
import { defaultExploreAggregation } from "@/lib/exploreAggregation";
import { i18n } from "@/i18n";
import LogExplorer from "../LogExplorer.vue";

// Monaco and ECharts do not run in jsdom.
vi.mock("@/components/query-editor/QueryEditor.vue", () => ({
  default: defineComponent({ setup: (_props, { expose }) => { expose({ focus: () => undefined }); return () => null; } }),
}));
vi.mock("../components/HistogramVisualization.vue", () => ({ default: defineComponent({ render: () => null }) }));

const ok = <T>(data: T) => Promise.resolve({ status: "success" as const, data });
const team: UserTeamMembership = { id: 1, name: "payments", description: "", created_at: "", updated_at: "", member_count: 1, role: "member" };
const source: Source = {
  id: 3,
  name: "checkout-logs",
  _meta_is_auto_created: false,
  source_type: "clickhouse",
  _meta_ts_field: "timestamp",
  connection: { host: "", database: "logs", table_name: "checkout" },
  ttl_days: 30,
  created_at: "",
  updated_at: "",
  is_connected: true,
  columns: [{ name: "timestamp", type: "DateTime64(3)" }, { name: "host", type: "Int64" }],
};
const logs = {
  logs: [{ timestamp: "2026-11-22 11:09:23.182", host: 2 }, { timestamp: "2026-11-22 11:08:41.182", host: 1 }],
  columns: [{ name: "timestamp", type: "DateTime64(3)" }, { name: "host", type: "Int64" }],
  stats: { execution_time_ms: 1, rows_read: 1, bytes_read: 0 },
  generated_sql: "SELECT 1",
};

const noViews: SavedViewList = { views: [], default_view_id: null };

describe("LogExplorer", () => {
  let unmount: (() => void) | undefined;

  afterEach(() => {
    unmount?.();
    unmount = undefined;
    vi.restoreAllMocks();
    localStorage.clear();
    document.body.innerHTML = "";
  });

  async function mountExplorer(location: Record<string, string>, views = noViews, result: QueryResponse = logs, selectedSource = source) {
    vi.spyOn(teamsApi, "getTeam").mockImplementation(id => ok({ ...team, id, created_by: "1" }));
    vi.spyOn(teamsApi, "listUserTeams").mockReturnValue(ok([team]) as never);
    vi.spyOn(sourcesApi, "listTeamSources").mockReturnValue(ok([selectedSource]) as never);
    vi.spyOn(sourcesApi, "getTeamSource").mockReturnValue(ok(selectedSource) as never);
    vi.spyOn(sourcesApi, "getFieldValues").mockImplementation(async (_team, _source, fieldName, fieldType) => ({
      status: "success",
      data: { field_name: fieldName, field_type: fieldType, is_low_cardinality: true, values: [{ value: "1", count: 4 }, { value: "2", count: 3 }], total_distinct: 2 },
    }));
    vi.spyOn(savedViewsApi, "list").mockReturnValue(ok(views) as never);
    const query = vi.spyOn(logchefqlApi, "query").mockImplementation(() => ok(result) as never);
    vi.spyOn(logchefqlApi, "validate").mockReturnValue(ok({ valid: true }) as never);
    vi.spyOn(exploreApi, "getHistogramData").mockReturnValue(ok({ data: [], granularity: "1m" }) as never);
    vi.spyOn(metaApi, "getMeta").mockReturnValue(ok({ version: "test" }) as never);
    vi.spyOn(authApi, "getSession").mockReturnValue(ok({
      user: { id: "1", email: "owner@example.com", full_name: "Owner", role: "member", status: "active", account_type: "human", created_at: "", updated_at: "" },
      session: null,
    }) as never);

    const pinia = createPinia();
    setActivePinia(pinia);
    await useAuthStore().initialize();
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: "/logs/explore", name: "LogExplorer", component: LogExplorer }] });
    router.beforeEach(contextRouterGuard);
    await router.push({ path: "/logs/explore", query: { team: "1", source: "3", ...location } });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const app = createApp({ render: () => h(RouterView) }).use(pinia).use(router).use(i18n);
    app.mount(host);
    unmount = () => { app.unmount(); disposePinia(pinia); };
    await vi.waitFor(() => expect(query).toHaveBeenCalled());
    await vi.waitFor(() => expect(useExploreRuns().isRunning).toBe(false));
    const resultSelector = result.aggregation ? "[data-aggregation-result]" : "tbody tr";
    await vi.waitFor(() => expect(host.querySelector(resultSelector)).not.toBeNull());
    return { host, query, router };
  }

  const lastQuery = (query: ReturnType<typeof vi.spyOn>) => (query.mock.lastCall?.[2] as { query: string } | undefined)?.query;

  async function expectRun(query: ReturnType<typeof vi.spyOn>, router: ReturnType<typeof createRouter>, text: string) {
    await vi.waitFor(() => expect(lastQuery(query)).toBe(text));
    await vi.waitFor(() => expect(router.currentRoute.value.query.q).toBe(text));
  }

  async function sidebarValue(host: HTMLElement, label: string) {
    await vi.waitFor(() => expect(host.querySelector(`button[title='host="2"']`)).not.toBeNull());
    const button = label === "include"
      ? host.querySelector<HTMLButtonElement>(`button[title='host="2"']`)
      : host.querySelector<HTMLButtonElement>(`button[aria-label='Exclude: host!="2"']`);
    if (!button) throw new Error(`Missing sidebar ${label} button`);
    return button;
  }

  it("pins top values and documents without replacing the Explorer results", async () => {
    const { host, query, router } = await mountExplorer(
      { q: 'service="api"', start: "1796965200000", end: "1796968800000" },
      noViews,
      logs,
      { ...source, source_type: "victorialogs", connection: { base_url: "http://example.test" } },
    );
    const shown = useExploreRuns().shown;
    const range = query.mock.calls[0]![2];
    const top = host.querySelector<HTMLButtonElement>('button[aria-label="Top values: host"]')!;
    query.mockImplementation(() => ok({
      ...logs, logs: [{ value: "02", count: "7" }],
      columns: [{ name: "value", type: "String" }, { name: "count", type: "UInt64" }],
    }) as never);
    top.click();
    await vi.waitFor(() => expect(lastQuery(query)).toBe('service="api" | count() by "host" as value | sort count desc | limit 10'));
    await vi.waitFor(() => expect(host.querySelector('[data-investigation-widget] button.panel-table__cell-button')).not.toBeNull());
    expect(useExploreRuns().shown).toBe(shown);
    expect(router.currentRoute.value.query.q).toBe('service="api"');

    query.mockImplementation(() => ok(logs) as never);
    host.querySelector<HTMLButtonElement>('[data-investigation-widget] button.panel-table__cell-button')!.click();
    await vi.waitFor(() => expect(lastQuery(query)).toBe('service="api" and host="02"'));
    expect(query.mock.lastCall![2]).toMatchObject({ start_time: range.start_time, end_time: range.end_time });
    expect(host.querySelectorAll('[data-investigation-widget]')).toHaveLength(2);
    expect(useExploreRuns().shown).toBe(shown);
    expect(JSON.parse(router.currentRoute.value.query.widgets as string)).toContainEqual({ kind: "documents", field: "host", value: "02" });
  });

  it.each(["clickhouse", "victorialogs"])("creates and edits a pivot widget alongside logs on %s", async (sourceType) => {
    const selectedSource: Source = {
      ...source, source_type: sourceType,
      columns: [...source.columns!, { name: "service", type: "String" }],
    };
    const { host, query, router } = await mountExplorer(
      { q: "status=500", start: "1796965200000", end: "1796968800000" }, noViews, logs, selectedSource,
    );
    const shown = useExploreRuns().shown;
    const range = query.mock.calls[0]![2];
    const find = (selector: string, label: string, root: ParentNode = document.body) =>
      [...root.querySelectorAll<HTMLElement>(selector)].find(element => element.textContent?.trim() === label);
    async function click(selector: string, label: string, root?: ParentNode) {
      await vi.waitFor(() => expect(find(selector, label, root), `Missing ${selector} with label ${label}`).toBeDefined());
      find(selector, label, root)!.click();
    }
    const create = find("button", "Create", host)!;
    create.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
    create.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await click("[role=menuitem]", "Aggregation");
    await vi.waitFor(() => expect(host.querySelector("[data-aggregation-widget]")).not.toBeNull());
    expect(query).toHaveBeenCalledTimes(1);
    await click("button", "Edit", host.querySelector("[data-aggregation-widget]")!);

    await click("button", "Add row group");
    document.querySelector<HTMLButtonElement>('button[aria-label="Group by field"]')!.click();
    await click("[data-item] span.font-medium", "host");
    await click("button", "Add column group");
    document.querySelectorAll<HTMLButtonElement>('button[aria-label="Group by field"]')[1].click();
    await click("[data-item] span.font-medium", "service");

    const groupValue = sourceType === "clickhouse" ? 2 : "2";
    const columns = [
      { name: "host", type: sourceType === "clickhouse" ? "Int64" : "String" },
      { name: "service", type: "String" },
      { name: "count", type: "UInt64" },
    ];
    query.mockImplementation(() => ok({
      ...logs,
      logs: [{ host: groupValue, service: "api", count: "7" }, { host: groupValue, service: "web", count: "3" }],
      columns,
      aggregation: {
        shape: "grouped",
        columns: columns.map(column => ({ ...column, role: column.name === "count" ? "value" : "group" })),
        interval: "",
        limit: 0,
      },
    }) as never);

    await click("button", "Update preview");
    const text = 'status=500 | count() as count by "host", "service"';
    await vi.waitFor(() => expect(lastQuery(query)).toBe(text));
    expect(query.mock.lastCall![2]).toMatchObject({ start_time: range.start_time, end_time: range.end_time });
    expect(JSON.parse(router.currentRoute.value.query.widgets as string)[0].config).toBeNull();
    expect(host.querySelector("[data-aggregation-widget]")?.querySelector("table")).toBeNull();

    await click("button", "Update widget");
    const widget = host.querySelector("[data-aggregation-widget]")!;
    await vi.waitFor(() => expect([...widget.querySelectorAll("th")].map(th => th.textContent?.trim())).toEqual(["host", "api", "web"]));
    expect(router.currentRoute.value.query.q).toBe("status=500");
    expect(useExploreRuns().shown).toBe(shown);
    expect(JSON.parse(router.currentRoute.value.query.widgets as string)[0].config.groups).toEqual([
      { direction: "row", field: "host" }, { direction: "column", field: "service" },
    ]);

    await click("button", "Edit", widget);
    await vi.waitFor(() => expect(document.querySelectorAll('button[aria-label="Group by field"]')).toHaveLength(2));
    await click("button", "Cancel", document.querySelector("[role=dialog]")!);

    query.mockImplementation(() => ok(logs) as never);
    await click("button", "7", widget);
    await vi.waitFor(() => expect(lastQuery(query)).toBe(`status=500 and "host"=${JSON.stringify(groupValue)} and "service"="api"`));
    expect(useExploreRuns().shown).toBe(shown);
  });

  it("opens documents delimited to the clicked time bucket in a pinned widget", async () => {
    const { host, query, router } = await mountExplorer({
      q: 'service="api"',
      start: String(Date.parse("2026-12-11T10:02:00Z")),
      end: String(Date.parse("2026-12-11T10:23:00Z")),
    });
    const shown = useExploreRuns().shown;
    query.mockImplementation(() => ok({
      ...logs,
      logs: [{ time_bucket: "2026-12-11T10:00:00Z", count: "4" }],
      columns: [{ name: "time_bucket", type: "DateTime" }, { name: "count", type: "UInt64" }],
      aggregation: {
        shape: "timeseries",
        columns: [{ name: "time_bucket", type: "DateTime", role: "time" }, { name: "count", type: "UInt64", role: "value" }],
        interval: "5m",
        limit: 0,
      },
    }) as never);
    await router.replace({ query: { ...router.currentRoute.value.query, widgets: JSON.stringify([{
      kind: "aggregation", id: "time-test",
      config: { ...defaultExploreAggregation(), groups: [{ field: null, direction: "row" }], interval: "5m" },
    }]) } });
    await vi.waitFor(() => expect(host.querySelector("[data-aggregation-widget] tbody button")).not.toBeNull());
    expect(query.mock.lastCall![2]).toMatchObject({ query: 'service="api" | count() as count by time as time_bucket', interval: "5m" });

    query.mockImplementation(() => ok(logs) as never);
    host.querySelector<HTMLButtonElement>("[data-aggregation-widget] tbody button")!.click();
    await vi.waitFor(() => expect(query.mock.lastCall![2]).toMatchObject({
      query: 'service="api"',
      start_time: "2026-12-11T10:02:00.000Z",
      end_time: "2026-12-11T10:04:59.999999999Z",
    }));
    expect(useExploreRuns().shown).toBe(shown);
  });

  it("runs the query when a sidebar value is included", async () => {
    const { host, query, router } = await mountExplorer({ q: "status=500", t: "7d" });
    (await sidebarValue(host, "include")).click();
    await expectRun(query, router, "status=500 and host=2");
  });

  it("runs the query when a sidebar value is excluded", async () => {
    const { host, query, router } = await mountExplorer({ q: "status=500", t: "7d" });
    (await sidebarValue(host, "exclude")).click();
    await expectRun(query, router, "status=500 and host!=2");
  });

  it("keeps the usual sidebar groups when the result contains aggregation rows", async () => {
    const result: QueryResponse = {
      ...logs,
      logs: [{ count: 2 }],
      columns: [{ name: "count", type: "UInt64" }],
      aggregation: {
        shape: "scalar",
        columns: [{ name: "count", role: "value", type: "UInt64" }],
        interval: "",
        limit: 0,
      },
    };
    const { host } = await mountExplorer({ q: "| count()", t: "7d" }, noViews, result);
    expect(host.querySelector("[data-field-group='notInResults']")).toBeNull();
    expect(host.querySelector("[data-field-group='context'] [title='host']")).not.toBeNull();
  });

  it("runs the query when a value in an expanded row is filtered", async () => {
    const { host, query, router } = await mountExplorer({ q: "status=500", t: "7d" });
    host.querySelector<HTMLTableRowElement>("tbody tr")?.click();
    await vi.waitFor(() => expect(host.querySelector("[data-field-row]")).not.toBeNull());
    const row = [...host.querySelectorAll<HTMLElement>("[data-field-row]")].find(element => element.querySelector("span")?.textContent === "host");
    const filter = row?.querySelector<HTMLButtonElement>('button[aria-label^="Filter ="]');
    if (!filter) throw new Error("Missing expanded row filter button");
    filter.click();
    await expectRun(query, router, "status=500 and host=2");
  });

  it("runs the query when a nested field in an expanded row is added as a column", async () => {
    const nested = {
      ...logs,
      logs: logs.logs.map(row => ({ ...row, attrs: { user: "ann" } })),
      columns: [...logs.columns, { name: "attrs", type: "Map(String, String)" }],
    };
    const { host, query, router } = await mountExplorer({ q: "status=500", t: "7d" }, noViews, nested);
    host.querySelector<HTMLTableRowElement>("tbody tr")?.click();
    await vi.waitFor(() => expect(host.querySelector('button[aria-label="Add as column: attrs.user"]')).not.toBeNull());
    host.querySelector<HTMLButtonElement>('button[aria-label="Add as column: attrs.user"]')?.click();
    await expectRun(query, router, "status=500 | timestamp host attrs attrs.user");
  });

  // A view made from the layout with no view: that layout hides host too.
  const hostlessView: SavedView = {
    id: 12, source_id: 3, scope: "personal", name: "errors", description: "",
    definition: { version: 1, columns: [{ name: "timestamp", width: 300 }], sort: [{ column: "host", desc: false }], filter: "status=500", time_range: "3d" },
    is_default: false, managed: false, revision: 1, created_at: "", updated_at: "", can_edit: true, can_set_default: true,
  };

  function storeHostlessLayout() {
    localStorage.setItem("logchef-tableState-1-3", JSON.stringify({
      columnOrder: ["timestamp", "host"], orderSource: "explicit", columnClasses: {}, columnSizing: { timestamp: 300 },
      columnVisibility: { timestamp: true, host: false }, visibilityVersion: 2, sizingVersion: 1,
    }));
  }

  async function chooseNoView(host: HTMLElement) {
    const trigger = host.querySelector<HTMLElement>("[data-testid=view-picker]");
    if (!trigger) throw new Error("Missing view picker");
    trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => expect(document.body.querySelector("[role=menuitem]")).not.toBeNull());
    const noView = [...document.body.querySelectorAll<HTMLElement>("[role=menuitem]")].find(item => item.textContent?.trim() === "No view");
    if (!noView) throw new Error("Missing No view item");
    noView.click();
  }

  const headers = (host: HTMLElement) => [...host.querySelectorAll("thead th")].map(th => th.textContent?.trim()).filter(Boolean);
  const width = (host: HTMLElement, column: string) => [...host.querySelectorAll<HTMLElement>("thead th")].find(th => th.textContent?.trim() === column)?.style.width;
  const hostColumn = (host: HTMLElement) => [...host.querySelectorAll("tbody tr")].map(tr => tr.textContent).join("|");

  it("returns to the default layout and drops the view's filter and range on No view", async () => {
    storeHostlessLayout();
    const { host, query, router } = await mountExplorer({ view: "12" }, { views: [hostlessView], default_view_id: null });
    expect(lastQuery(query)).toBe("status=500");
    expect(router.currentRoute.value.query).toMatchObject({ view: "12", q: "status=500", t: "3d" });
    expect(headers(host)).toEqual(["timestamp"]);
    expect(width(host, "timestamp")).toBe("300px");

    await chooseNoView(host);

    await expectRun(query, router, "");
    expect(router.currentRoute.value.query.view).toBeUndefined();
    expect(router.currentRoute.value.query.t).toBe("15m");
    await vi.waitFor(() => expect(headers(host)).toEqual(["timestamp", "host"]));
    expect(width(host, "timestamp")).not.toBe("300px");
    // Newest first, not the view's host order.
    expect(hostColumn(host).indexOf("11:09:23")).toBeLessThan(hostColumn(host).indexOf("11:08:41"));
  });

  it("keeps an edited query on No view", async () => {
    const { host, query, router } = await mountExplorer({ view: "12" }, { views: [hostlessView], default_view_id: null });
    (await sidebarValue(host, "include")).click();
    await expectRun(query, router, "status=500 and host=2");
    const runs = query.mock.calls.length;

    await chooseNoView(host);

    await vi.waitFor(() => expect(router.currentRoute.value.query.view).toBeUndefined());
    expect(router.currentRoute.value.query).toMatchObject({ q: "status=500 and host=2", t: "3d" });
    expect(query.mock.calls.length).toBe(runs);
  });
});

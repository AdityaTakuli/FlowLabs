import { describe, expect, it } from "vitest";
import type { Engine } from "../engine/engine";
import { collectShare, drawable, scriptSafe, SHARE_FORMAT, shareFileName, shareHtml, type SharedDashboard } from "./share";
import { emptySpec, type ChartResult, type ChartSpec, type Dashboard } from "./spec";

const result: ChartResult = {
  columns: [
    { key: "x", field: "region", label: "region", role: "dimension", type: "text", agg: null, time: null, bin: null },
    { key: "y0", field: "sales", label: "Sum of sales", role: "measure", type: "number", agg: "sum", time: null, bin: null },
  ],
  rows: [["North", 10], ["South</script><script>alert(1)</script>", 20]],
  raw: false,
  sampled: false,
  truncated: false,
  total: null,
  sql: 'select secret from "orders"',
  table: "orders",
  elapsed_ms: 3,
};

const chart: ChartSpec = {
  ...emptySpec({ connection_id: "c_1", sql: "select * from secret_table", label: "Shop" }),
  x: { field: "region" },
  y: [{ field: "sales", agg: "sum" }],
  filters: [{ field: "region", op: "in", values: ["North"] }],
  calcs: [{ name: "x2", formula: "[sales] * 2" }],
};

const dashboard: Dashboard = {
  format: "flowlabs-dashboard",
  version: 1,
  filters: [],
  tiles: [
    { id: "a", kind: "chart", chart, x: 0, y: 0, w: 6, h: 4 },
    { id: "b", kind: "text", text: "# Notes", x: 6, y: 0, w: 6, h: 2 },
    { id: "c", kind: "chart", chart: { ...chart, calcs: [] }, x: 0, y: 4, w: 6, h: 4 },
  ],
} as unknown as Dashboard;

function fakeEngine(calls: { method: string; params?: Record<string, unknown> }[]): Engine {
  return {
    call: async (method: string, params?: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === "bi.query_many") return [{ result }, { error: "the chart could not be drawn: boom" }];
      if (method === "bi.fields") return { table: "t", rows: 2, fields: [{ name: "region", type: "text", role: "dimension", distinct: 2 }, { name: "sales", type: "number", role: "measure", distinct: 9 }, { name: "other", type: "text", role: "dimension", distinct: 1 }] };
      throw new Error(`unexpected ${method}`);
    },
  } as unknown as Engine;
}

describe("sharing a dashboard", () => {
  it("keeps what the charts draw, not where their data came from", async () => {
    const calls: { method: string; params?: Record<string, unknown> }[] = [];
    const shared = await collectShare(fakeEngine(calls), "Sales", dashboard, [{ field: "region", op: "not_in", values: [] }], ["region is all"], "0.5.8");
    expect(shared.format).toBe(SHARE_FORMAT);
    expect(shared.tiles.map((t) => t.kind)).toEqual(["chart", "text", "chart"]);
    const [first, text, second] = shared.tiles;
    expect(first!.chart!.source).toEqual({ label: "Shop" });
    expect(first!.chart!.calcs).toBeUndefined();
    expect(first!.chart!.filters).toEqual([]);
    expect(first!.result!.sql).toBe("");
    expect(first!.result!.table).toBe("");
    expect(Object.keys(first!.fields!)).toEqual(["region", "sales"]); // only the fields it shows
    expect(first!.title).toBe("Sum of sales by region");
    expect(text!.text).toBe("# Notes");
    expect(second!.error).toMatch(/boom/);
    // the charts ran once, with the dashboard's filters
    const ran = calls.find((c) => c.method === "bi.query_many")!.params!.items as { spec: ChartSpec; filters: unknown[] }[];
    expect(ran).toHaveLength(2);
    expect(ran[0]!.filters).toEqual([{ field: "region", op: "not_in", values: [] }]);
    expect(ran[0]!.spec.calcs).toEqual([{ name: "x2", formula: "[sales] * 2" }]);
    expect(JSON.stringify(shared)).not.toMatch(/secret/);
  });

  it("writes one file whose data cannot close its script", () => {
    const shared: SharedDashboard = { format: SHARE_FORMAT, version: 1, name: 'Q4 <b>"sales"</b>', made: "2026-12-28T10:00:00Z", app: "0.5.8", filters: [], tiles: [{ id: "a", kind: "chart", x: 0, y: 0, w: 6, h: 4, title: "t", chart: drawable(chart), result }] };
    const html = shareHtml(shared, 'console.log("</script>"); <!-- x', "body{}</style><b>");
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>Q4 &lt;b&gt;&quot;sales&quot;&lt;/b&gt;</title>");
    // one closing tag per script and style: nothing inside can end them early
    expect(html.match(/<\/script>/gi)).toHaveLength(2);
    expect(html.match(/<\/style>/gi)).toHaveLength(1);
    expect(html).not.toContain("<!-- x");
    const json = html.slice(html.indexOf('id="flowlabs-share">') + 20, html.indexOf("</script>"));
    expect((JSON.parse(json) as SharedDashboard).tiles[0]!.result!.rows[1]![0]).toBe("South</script><script>alert(1)</script>");
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/); // nothing to fetch
  });

  it("makes script text safe in any case", () => {
    expect(scriptSafe("a</SCRIPT>b<!--c")).toBe("a<\\/SCRIPT>b<\\!--c");
  });

  it("names the file after the dashboard", () => {
    expect(shareFileName("Sales / Q4: \"best\"")).toBe("Sales Q4 best.html");
    expect(shareFileName("   ")).toBe("Dashboard.html");
  });
});

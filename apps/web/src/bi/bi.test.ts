import { describe, expect, it } from "vitest";
import { autoTitle, drop, emptyDashboard, emptySpec, filterLabel, isChecked, markProblem, movePill, newFilterFor, quickAdd, remove, resolveMark, ROWS, toggleValue, usesRange, valueLabel, type ChartResult, type ChartSpec, type Dashboard, type FieldInfo, type Filter } from "./spec";
import { niceDomain, shapeHeat, shapePoints, shapeSeries, shapeSlices } from "./shape";
import { collides, compact, freeSpot, moveTile, resizeTile } from "./layout";
import { dashboardChange, tileSize, type DashboardAction } from "../pages/dashboardAi";

const F: Record<string, FieldInfo> = {
  region: { name: "region", type: "text", role: "dimension", distinct: 4 },
  sales: { name: "sales", type: "number", role: "measure", distinct: 900 },
  profit: { name: "profit", type: "number", role: "measure", distinct: 900 },
  day: { name: "day", type: "date", role: "dimension", distinct: 300 },
  churned: { name: "churned", type: "boolean", role: "dimension", distinct: 2 },
  stars: { name: "stars", type: "integer", role: "dimension", distinct: 5 },
};
const base = (): ChartSpec => emptySpec({ dataset_id: "d_1" });

describe("placing fields", () => {
  it("a measure first shows its total, a category then splits it", () => {
    let spec = quickAdd(base(), F.sales!);
    expect(spec.y).toEqual([{ field: "sales", agg: "sum" }]);
    expect(resolveMark(spec, F)).toBe("kpi");
    spec = quickAdd(spec, F.region!);
    expect(spec.x).toEqual({ field: "region" });
    expect(resolveMark(spec, F)).toBe("bar");
    spec = quickAdd(spec, F.churned!);
    expect(spec.color).toEqual({ field: "churned" });
    expect(autoTitle(spec)).toBe("Sum of sales by region and churned");
  });

  it("dates go by month on X and draw a line", () => {
    const spec = quickAdd(quickAdd(base(), F.day!), F.sales!);
    expect(spec.x).toEqual({ field: "day", time: "month" });
    expect(resolveMark(spec, F)).toBe("line");
  });

  it("a number dropped alone on X is a histogram", () => {
    const spec = drop(base(), "x", F.sales!);
    expect(spec.x).toEqual({ field: "sales", bin: "auto" });
    expect(spec.y).toEqual([{ field: ROWS, agg: "count" }]);
    expect(resolveMark(spec, F)).toBe("bar");
  });

  it("two raw numbers make a scatter", () => {
    let spec = drop(base(), "x", F.sales!);
    spec = { ...spec, x: { field: "sales" }, y: [] };
    spec = drop(spec, "y", F.profit!, F);
    expect(spec.y).toEqual([{ field: "profit" }]);
    expect(resolveMark(spec, F)).toBe("scatter");
  });

  it("a number beside a category is summed, not plotted row by row", () => {
    const spec = drop(drop(base(), "x", F.region!, F), "y", F.sales!, F);
    expect(spec.y).toEqual([{ field: "sales", agg: "sum" }]);
  });

  it("booleans sum up as a share, text as a distinct count", () => {
    expect(drop(base(), "y", F.churned!).y[0]).toEqual({ field: "churned", agg: "avg" });
    expect(drop(base(), "y", F.region!).y[0]).toEqual({ field: "region", agg: "count_distinct" });
  });

  it("two categories and a measure on colour make a heatmap", () => {
    let spec = drop(base(), "x", F.region!);
    spec = { ...spec, y: [{ field: "stars" }] };
    spec = drop(spec, "color", F.sales!);
    expect(spec.color).toEqual({ field: "sales", agg: "sum" });
    expect(resolveMark(spec, F)).toBe("heatmap");
    expect(markProblem("heatmap", spec)).toBeNull();
  });

  it("colour alone with a measure is a donut; a chart says what it misses", () => {
    const spec = drop(drop(base(), "color", F.region!), "y", F.sales!);
    expect(resolveMark(spec, F)).toBe("pie");
    expect(markProblem("bar", base())).toMatch(/measure/);
    expect(markProblem("scatter", drop(base(), "y", F.sales!))).toMatch(/X/);
  });

  it("removing a field clears its sort", () => {
    const spec = { ...drop(base(), "color", F.region!), sort: { key: "color", descending: true } };
    expect(remove(spec, "color").sort).toBeNull();
  });
});

describe("labels", () => {
  it("dates read by their unit", () => {
    expect(valueLabel("2025-03-01T00:00:00", { type: "date", time: "month", bin: null, role: "dimension" })).toBe("Mar 2025");
    expect(valueLabel("2025-04-01T00:00:00", { type: "date", time: "quarter", bin: null, role: "dimension" })).toBe("2025 Q2");
    expect(valueLabel(3, { type: "integer", time: "weekday", bin: null, role: "dimension" })).toBe("Wed");
    expect(valueLabel(10, { type: "number", time: null, bin: 10, role: "dimension" })).toBe("10–20");
    expect(valueLabel(null, null)).toBe("empty");
    expect(valueLabel(1234567, { type: "number", time: null, bin: null, role: "measure" })).toBe("1.2M");
  });

  it("filters read as sentences", () => {
    expect(filterLabel({ field: "region", op: "in", values: ["West", "East", "North", "South"] })).toBe("region is West, East, North +1");
    expect(filterLabel({ field: "sales", op: "range", min: 10, max: 200 })).toBe("sales 10 to 200");
    expect(filterLabel({ field: "name", op: "contains", value: "co" })).toBe("name contains “co”");
  });
});

const result = (columns: [string, string, "dimension" | "measure"][], rows: unknown[][]): ChartResult => ({
  columns: columns.map(([key, label, role]) => ({ key, field: label, label, role, type: role === "measure" ? "number" : "text", agg: role === "measure" ? "sum" : null, time: null, bin: null })),
  rows, raw: false, sampled: false, truncated: false, total: null, sql: "", table: "t", elapsed_ms: 1,
});

describe("shaping results", () => {
  it("measures become series along the categories", () => {
    const shaped = shapeSeries(result([["x", "region", "dimension"], ["y0", "sales", "measure"], ["y1", "profit", "measure"]], [["W", 10, 2], ["E", 5, 1]]));
    expect(shaped.categories.map((c) => c.label)).toEqual(["W", "E"]);
    expect(shaped.series.map((s) => s.values)).toEqual([[10, 5], [2, 1]]);
  });

  it("a colour category splits the first measure, with gaps as nulls", () => {
    const shaped = shapeSeries(result([["x", "region", "dimension"], ["y0", "sales", "measure"], ["color", "kind", "dimension"]], [["W", 10, "a"], ["W", 4, "b"], ["E", 5, "a"]]));
    expect(shaped.split?.key).toBe("color");
    expect(shaped.series.map((s) => [s.name, s.values])).toEqual([["a", [10, 5]], ["b", [4, null]]]);
  });

  it("slices past nine join Other", () => {
    const rows = Array.from({ length: 12 }, (_, i) => [`c${i}`, 12 - i]);
    const { slices } = shapeSlices(result([["x", "c", "dimension"], ["y0", "n", "measure"]], rows));
    expect(slices).toHaveLength(9);
    expect(slices.at(-1)?.label).toBe("Other (4)");
    expect(slices.at(-1)?.amount).toBe(4 + 3 + 2 + 1);
  });

  it("heatmaps take X by Y with a measure on colour", () => {
    const heat = shapeHeat(result([["x", "a", "dimension"], ["y0", "b", "dimension"], ["color", "n", "measure"]], [["p", "q", 1], ["p", "r", 2], ["s", "q", 3]]));
    expect(heat.columns.map((c) => c.label)).toEqual(["p", "s"]);
    expect(heat.rows.map((c) => c.label)).toEqual(["q", "r"]);
    expect(heat.matrix).toEqual([[1, 3], [2, 0]]);
    expect(heat.present).toEqual([[true, true], [true, false]]);
  });

  it("points skip rows without numbers and colour by group", () => {
    const pts = shapePoints(result([["x", "a", "measure"], ["y0", "b", "measure"], ["color", "g", "dimension"]], [[1, 2, "u"], [null, 3, "u"], [2, 4, "v"]]));
    expect(pts.points).toHaveLength(2);
    expect(pts.groups.map((g) => g.label)).toEqual(["u", "v"]);
  });

  it("domains start at zero and end on a round number", () => {
    expect(niceDomain([3, 87])).toEqual([0, 100]);
    expect(niceDomain([-12, 40])).toEqual([-20, 40]);
  });
});

describe("dashboard grid", () => {
  const tiles = [
    { id: "a", x: 0, y: 0, w: 6, h: 4 },
    { id: "b", x: 6, y: 0, w: 6, h: 4 },
    { id: "c", x: 0, y: 4, w: 12, h: 4 },
  ];

  it("dragging a tile over another swaps them", () => {
    const half = [tiles[0]!, tiles[1]!, { id: "c", x: 0, y: 4, w: 6, h: 4 }];
    const moved = moveTile(half, "a", 0, 4);
    const at = Object.fromEntries(moved.map((t) => [t.id, t]));
    expect(at.c!.y).toBe(0);
    expect(at.a!.y).toBeGreaterThanOrEqual(4);
    expect(moved.some((t) => moved.some((u) => collides(t, u)))).toBe(false);
  });

  it("growing a tile pushes the ones below it down", () => {
    const grown = resizeTile(tiles, "a", 6, 7);
    expect(grown.find((t) => t.id === "c")!.y).toBe(7);
  });

  it("gaps close and new tiles fill holes", () => {
    expect(compact([{ id: "z", x: 0, y: 9, w: 3, h: 2 }])[0]!.y).toBe(0);
    expect(freeSpot([{ id: "a", x: 0, y: 0, w: 6, h: 4 }], 6, 4)).toEqual({ x: 6, y: 0 });
    expect(freeSpot(tiles, 6, 4)).toEqual({ x: 0, y: 8 });
  });

  it("tiles stay on the grid", () => {
    const moved = moveTile(tiles, "b", 11, -3);
    const b = moved.find((t) => t.id === "b")!;
    expect(b.x + b.w).toBeLessThanOrEqual(12);
    expect(b.y).toBeGreaterThanOrEqual(0);
  });
});

describe("moving pills and filtering", () => {
  it("moves a field between shelves and keeps the order on one shelf", () => {
    let spec = drop(drop(drop(base(), "x", F.region!, F), "y", F.sales!, F), "y", F.profit!, F);
    spec = movePill(spec, { shelf: "y", index: 1 }, "y", 0);
    expect(spec.y.map((r) => r.field)).toEqual(["profit", "sales"]);
    spec = movePill(spec, { shelf: "x", index: 0 }, "color");
    expect(spec.x).toBeNull();
    expect(spec.color).toEqual({ field: "region" });
  });

  it("a category moved to Size is counted", () => {
    const spec = movePill(drop(base(), "x", F.region!, F), { shelf: "x", index: 0 }, "size");
    expect(spec.size).toEqual({ field: "region", agg: "count_distinct" });
  });

  it("an empty exclude list keeps every value, an empty include list none", () => {
    const all: Filter = { field: "region", op: "not_in", values: [] };
    expect(isChecked(all, "east")).toBe(true);
    const fewer = toggleValue(all, "east");
    expect(fewer).toEqual({ field: "region", op: "not_in", values: ["east"] });
    expect(isChecked(fewer, "east")).toBe(false);
    expect(toggleValue(fewer, "east").values).toEqual([]);
    const only: Filter = { field: "region", op: "in", values: [] };
    expect(isChecked(only, "east")).toBe(false);
    expect(toggleValue(only, "east")).toEqual({ field: "region", op: "in", values: ["east"] });
    expect(isChecked({ field: "d", op: "in", values: [{ a: 1 }] }, { a: 1 })).toBe(true);
  });

  it("numbers and dates filter by range, categories by value", () => {
    expect(newFilterFor(F.sales!)).toEqual({ field: "sales", op: "range", min: null, max: null });
    expect(newFilterFor(F.day!).op).toBe("range");
    expect(newFilterFor(F.stars!)).toEqual({ field: "stars", op: "not_in", values: [] });
    expect(usesRange(undefined)).toBe(false);
  });
});

describe("the AI's changes to a dashboard", () => {
  const chart = (title: string): ChartSpec => ({ ...base(), title, x: { field: "region" }, y: [{ field: "sales", agg: "sum" }] });
  const board = (): Dashboard => ({
    ...emptyDashboard(),
    tiles: [
      { id: "a", kind: "chart", chart: chart("A"), x: 0, y: 0, w: 6, h: 4 },
      { id: "b", kind: "chart", chart: chart("B"), x: 6, y: 0, w: 6, h: 4 },
      { id: "c", kind: "chart", chart: chart("C"), x: 0, y: 4, w: 6, h: 4 },
    ],
  });
  const act = (change: DashboardAction["change"], item: string, spec: ChartSpec | null): DashboardAction => ({ type: "dashboard", change, item, chart: spec, label: "", dropped: [] });

  it("adds a chart in a free spot and takes it back", () => {
    const start = board();
    const { next, undo } = dashboardChange(act("add_chart", "", chart("D")), start);
    const added = next.tiles.at(-1)!;
    expect(next.tiles).toHaveLength(4);
    expect(next.tiles.slice(0, 3).some((t) => collides(t, added))).toBe(false);
    expect(undo(next).tiles.map((t) => t.id)).toEqual(["a", "b", "c"]);
  });

  it("changes a chart and puts the old one back", () => {
    const start = board();
    const { next, undo } = dashboardChange(act("update_chart", "b", { ...chart("B2"), mark: "line" }), start);
    expect(next.tiles[1]!.chart!.title).toBe("B2");
    expect(undo(next).tiles[1]!.chart).toEqual(start.tiles[1]!.chart);
  });

  it("removes a tile and puts it back where it was", () => {
    const start = board();
    const { next, undo } = dashboardChange(act("remove_tile", "a", null), start);
    expect(next.tiles.map((t) => t.id)).toEqual(["b", "c"]);
    const back = undo(next);
    expect(back.tiles.find((t) => t.id === "a")).toMatchObject({ x: 0, y: 0, w: 6, h: 4 });
    expect(undo(back)).toBe(back); // already back: nothing changes
  });

  it("a tile that is gone cannot be changed", () => {
    expect(() => dashboardChange(act("remove_tile", "zz", null), board())).toThrow(/not on the dashboard/);
  });

  it("sizes a tile for what it shows", () => {
    expect(tileSize({ ...base(), y: [{ field: "sales", agg: "sum" }] })).toEqual({ w: 3, h: 2 });
    expect(tileSize({ ...base(), mark: "table", x: { field: "region" } })).toEqual({ w: 12, h: 4 });
    expect(tileSize(chart("x"))).toEqual({ w: 6, h: 4 });
  });
});

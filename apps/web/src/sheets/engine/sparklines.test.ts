// Sparklines: which values they draw, their scale and shape, and making them from two ranges.
import { describe, expect, it } from "vitest";
import { insertSparklines, makeSparklines, removeSparklines, sparklineAt, sparklineScale, sparklineShape, sparklineValues } from "./sparklines";
import { Workbook, type SparklineGroup } from "./workbook";

function book(rows: (string | number | null)[][]) {
  const wb = new Workbook();
  const sheet = wb.sheets[0]!;
  wb.transact("set", () => rows.forEach((r, i) => r.forEach((v, j) => v !== null && wb.setInput(sheet, i, j, String(v)))));
  return { wb, sheet };
}

const data = [
  ["Region", "Jan", "Feb", "Mar", "Apr"],
  ["North", 10, 30, 20, 40],
  ["South", -5, 15, null, 25],
  ["East", 1, -2, 0, 3],
];
const all = { r1: 1, r2: 3, c1: 1, c2: 4 };

describe("making sparklines", () => {
  it("draws one per row of the data, in a column beside it", () => {
    const { wb, sheet } = book(data);
    const g = makeSparklines("line", sheet, all, sheet, { r1: 1, r2: 3, c1: 5, c2: 5 });
    expect(g.items.map((it) => [it.row, it.col, it.data])).toEqual([
      [1, 5, { r1: 1, r2: 1, c1: 1, c2: 4 }],
      [2, 5, { r1: 2, r2: 2, c1: 1, c2: 4 }],
      [3, 5, { r1: 3, r2: 3, c1: 1, c2: 4 }],
    ]);
    insertSparklines(wb, sheet, g);
    expect(sparklineAt(sheet, 2, 5)?.item.data.r1).toBe(2);
    expect(sparklineValues(wb, sheet, g, g.items[1]!)).toEqual([-5, 15, null, 25]);
    // a row of cells under the data takes one per column
    const cols = makeSparklines("column", sheet, all, sheet, { r1: 4, r2: 4, c1: 1, c2: 4 });
    expect(cols.items.map((it) => it.data)).toEqual([1, 2, 3, 4].map((c) => ({ r1: 1, r2: 3, c1: c, c2: c })));
  });

  it("says when the two ranges do not fit", () => {
    const { sheet } = book(data);
    expect(() => makeSparklines("line", sheet, all, sheet, { r1: 1, r2: 2, c1: 5, c2: 6 })).toThrow("one row or one column");
    expect(() => makeSparklines("line", sheet, all, sheet, { r1: 1, r2: 1, c1: 5, c2: 5 })).toThrow("3 rows and 4 columns");
    expect(() => makeSparklines("line", sheet, all, sheet, { r1: 1, r2: 2, c1: 5, c2: 5 })).toThrow("3 or 4 cells");
  });

  it("replaces sparklines already in those cells, and clears one or all", () => {
    const { wb, sheet } = book(data);
    const first = makeSparklines("line", sheet, all, sheet, { r1: 1, r2: 3, c1: 5, c2: 5 });
    insertSparklines(wb, sheet, first);
    insertSparklines(wb, sheet, makeSparklines("column", sheet, { r1: 1, r2: 1, c1: 1, c2: 4 }, sheet, { r1: 1, r2: 1, c1: 5, c2: 5 }));
    expect(sheet.sparklines.map((g) => [g.kind, g.items.length])).toEqual([["line", 2], ["column", 1]]);
    removeSparklines(wb, sheet, first.id, { row: 2, col: 5 });
    expect(sheet.sparklines[0]!.items.map((it) => it.row)).toEqual([3]);
    removeSparklines(wb, sheet, first.id);
    expect(sheet.sparklines.map((g) => g.kind)).toEqual(["column"]);
    wb.undo();
    wb.undo();
    expect(sheet.sparklines[0]!.items.length).toBe(2);
  });

  it("follows rows inserted above, and data on another sheet", () => {
    const { wb, sheet } = book(data);
    const other = wb.addSheet("Summary");
    const g = makeSparklines("line", other, all, sheet, { r1: 0, r2: 2, c1: 0, c2: 0 });
    insertSparklines(wb, other, g);
    expect(other.sparklines[0]!.items[0]!.sheet).toBe(sheet.uid);
    wb.transact("rows", () => wb.shift(sheet, "rows", 0, 2));
    expect(other.sparklines[0]!.items.map((it) => [it.row, it.data.r1])).toEqual([[0, 3], [1, 4], [2, 5]]);
    expect(sparklineValues(wb, other, g, other.sparklines[0]!.items[0]!)).toEqual([10, 30, 20, 40]);
    wb.transact("rows", () => wb.shift(other, "rows", 0, 1));
    expect(other.sparklines[0]!.items.map((it) => it.row)).toEqual([1, 2, 3]);
    // deleting a sparkline's data row removes that sparkline
    wb.transact("rows", () => wb.shift(sheet, "rows", 3, -1));
    expect(other.sparklines[0]!.items.length).toBe(2);
    // sparklines are kept with the workbook
    const copy = Workbook.fromJSON(wb.toJSON());
    expect(copy.sheets[1]!.sparklines).toEqual(other.sparklines);
  });

  it("leaves hidden rows out, unless the group shows them", () => {
    const { wb, sheet } = book([[1], [2], [3], [4]]);
    const g = makeSparklines("line", sheet, { r1: 0, r2: 3, c1: 0, c2: 0 }, sheet, { r1: 0, r2: 0, c1: 2, c2: 2 });
    sheet.hiddenRows.add(1);
    expect(sparklineValues(wb, sheet, g, g.items[0]!)).toEqual([1, 3, 4]);
    expect(sparklineValues(wb, sheet, { ...g, hidden: true }, g.items[0]!)).toEqual([1, 2, 3, 4]);
  });
});

describe("drawing sparklines", () => {
  const line: SparklineGroup = { id: "g", kind: "line", items: [], color: "#123456" };

  it("scales each sparkline to itself, the group, or set numbers", () => {
    const { wb, sheet } = book(data);
    const g = makeSparklines("column", sheet, all, sheet, { r1: 1, r2: 3, c1: 5, c2: 5 });
    const v = sparklineValues(wb, sheet, g, g.items[2]!)!;
    expect(sparklineScale(wb, sheet, g, v)).toEqual({ min: -2, max: 3 });
    expect(sparklineScale(wb, sheet, { ...g, min: "group", max: "group" }, v)).toEqual({ min: -5, max: 40 });
    expect(sparklineScale(wb, sheet, { ...g, min: 0, max: 100 }, v)).toEqual({ min: 0, max: 100 });
  });

  it("breaks a line at a gap, joins it when asked, and marks points", () => {
    const values = [10, null, 30, 20];
    const scale = { min: 10, max: 30 };
    const gap = sparklineShape(values, line, scale, 30, 20);
    expect(gap.lines.map((l) => l.length)).toEqual([1, 2]);
    expect(gap.lines[0]![0]).toEqual([0, 20]);
    expect(gap.lines[1]![0]).toEqual([20, 0]);
    expect(sparklineShape(values, { ...line, empty: "span" }, scale, 30, 20).lines.map((l) => l.length)).toEqual([3]);
    const marked = sparklineShape(values, { ...line, high: true, low: true, highColor: "#00ff00", lowColor: "#ff0000" }, scale, 30, 20);
    expect(marked.points).toEqual([{ x: 0, y: 20, color: "#ff0000" }, { x: 20, y: 0, color: "#00ff00" }]);
    expect(sparklineShape(values, { ...line, markers: true }, scale, 30, 20).points.length).toBe(3);
    // right to left reverses the points
    expect(sparklineShape([1, 2], { ...line, rtl: true }, { min: 1, max: 2 }, 10, 10).lines[0]).toEqual([[0, 0], [10, 10]]);
  });

  it("grows columns from zero and colours negative ones", () => {
    const shape = sparklineShape([2, -1, 1], { ...line, kind: "column", negative: true, negativeColor: "#ff0000", axis: true }, { min: -1, max: 2 }, 30, 30);
    expect(shape.axis).toBe(20);
    expect(shape.bars.map((b) => [b.y, b.h, b.color])).toEqual([[0, 20, "#123456"], [20, 10, "#ff0000"], [10, 10, "#123456"]]);
  });

  it("draws win/loss as the same height up or down, and nothing for zero", () => {
    const shape = sparklineShape([3, 0, -7], { ...line, kind: "winloss", negative: true, negativeColor: "#c00000" }, { min: -7, max: 3 }, 30, 20);
    expect(shape.bars.map((b) => [b.y, b.h, b.color])).toEqual([[0, 9, "#123456"], [11, 9, "#c00000"]]);
  });
});

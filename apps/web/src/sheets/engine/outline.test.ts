// Grouping rows and columns, and Goal Seek.
import { describe, expect, it } from "vitest";
import { goalSeek } from "./goalseek";
import { clearOutline, groupLines, groupsAt, maxLevel, outlineGroups, setCollapsed, showLevel, ungroupLines } from "./outline";
import { Workbook } from "./workbook";

const hidden = (s: { hiddenRows: Set<number> }) => [...s.hiddenRows].sort((a, b) => a - b);

describe("grouping rows", () => {
  it("groups rows, nests groups, and finds each group's summary row", () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    groupLines(wb, sheet, "rows", 1, 6); // rows 2-7, summary row 8
    groupLines(wb, sheet, "rows", 2, 3); // rows 3-4, summary row 5
    expect(outlineGroups(sheet, "rows").map((g) => [g.level, g.start, g.end, g.summary])).toEqual([[1, 1, 6, 7], [2, 2, 3, 4]]);
    expect(maxLevel(sheet, "rows")).toBe(2);
    expect(groupsAt(sheet, "rows", 4).map((g) => g.level)).toEqual([2]);
    wb.undo();
    expect(maxLevel(sheet, "rows")).toBe(1);
  });

  it("collapses and expands, keeping a collapsed group inside collapsed", () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    groupLines(wb, sheet, "rows", 1, 6);
    groupLines(wb, sheet, "rows", 2, 3);
    const [outer, inner] = outlineGroups(sheet, "rows");
    setCollapsed(wb, sheet, "rows", inner!, true);
    expect(hidden(sheet)).toEqual([2, 3]);
    setCollapsed(wb, sheet, "rows", outer!, true);
    expect(hidden(sheet)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(outlineGroups(sheet, "rows").map((g) => g.collapsed)).toEqual([true, true]);
    setCollapsed(wb, sheet, "rows", outlineGroups(sheet, "rows")[0]!, false);
    expect(hidden(sheet)).toEqual([2, 3]); // the inner group stays collapsed
    wb.undo();
    expect(hidden(sheet)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("shows a level, ungroups and clears", () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    groupLines(wb, sheet, "rows", 1, 6);
    groupLines(wb, sheet, "rows", 2, 3);
    showLevel(wb, sheet, "rows", 2);
    expect(hidden(sheet)).toEqual([2, 3]);
    showLevel(wb, sheet, "rows", 1);
    expect(hidden(sheet)).toEqual([1, 2, 3, 4, 5, 6]);
    showLevel(wb, sheet, "rows", 3);
    expect(hidden(sheet)).toEqual([]);
    showLevel(wb, sheet, "rows", 1);
    ungroupLines(wb, sheet, "rows", 2, 3); // leaving the collapsed group shows its rows
    expect(outlineGroups(sheet, "rows").map((g) => [g.level, g.start, g.end])).toEqual([[1, 1, 6]]);
    clearOutline(wb, sheet, "rows");
    expect([sheet.rowLevels.size, sheet.collapsedRows.size, hidden(sheet)]).toEqual([0, 0, []]);
    expect(() => ungroupLines(wb, sheet, "rows", 0, 0)).toThrow("not in a group");
  });

  it("follows rows inserted above, and is kept with the workbook", () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    groupLines(wb, sheet, "cols", 1, 2);
    groupLines(wb, sheet, "rows", 3, 4);
    setCollapsed(wb, sheet, "rows", outlineGroups(sheet, "rows")[0]!, true);
    wb.transact("rows", () => wb.shift(sheet, "rows", 0, 2));
    expect(outlineGroups(sheet, "rows")[0]).toMatchObject({ start: 5, end: 6, summary: 7, collapsed: true });
    const copy = Workbook.fromJSON(wb.toJSON()).sheets[0]!;
    expect([...copy.rowLevels]).toEqual([...sheet.rowLevels]);
    expect([...copy.colLevels]).toEqual([[1, 1], [2, 1]]);
    expect([...copy.collapsedRows]).toEqual([7]);
  });
});

describe("grouping, the edges", () => {
  it("groups the used rows of a whole-column selection, not a million", () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    wb.transact("set", () => [1, 2, 3].forEach((v, i) => wb.setInput(sheet, i, 0, String(v))));
    groupLines(wb, sheet, "rows", 0, 1_048_575);
    expect([...sheet.rowLevels.keys()]).toEqual([0, 1, 2]);
  });

  it("a group inside another, ending on the same row, collapses on its own", () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    groupLines(wb, sheet, "rows", 1, 3);
    groupLines(wb, sheet, "rows", 2, 3);
    const inner = outlineGroups(sheet, "rows").find((g) => g.level === 2)!;
    setCollapsed(wb, sheet, "rows", inner, true);
    expect(outlineGroups(sheet, "rows").map((g) => [g.level, g.collapsed])).toEqual([[1, false], [2, true]]);
  });

  it("deleting a collapsed group's summary row keeps the group collapsed", () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    groupLines(wb, sheet, "rows", 1, 3);
    setCollapsed(wb, sheet, "rows", outlineGroups(sheet, "rows")[0]!, true);
    wb.transact("delete", () => wb.shift(sheet, "rows", 4, -1));
    expect(outlineGroups(sheet, "rows")).toEqual([{ start: 1, end: 3, level: 1, summary: 4, collapsed: true }]);
  });
});

describe("Goal Seek", () => {
  function book(cells: Record<string, string>) {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    const at = (a: string) => ({ row: Number(a.slice(1)) - 1, col: a.charCodeAt(0) - 65 });
    wb.transact("set", () => Object.entries(cells).forEach(([a, v]) => wb.setInput(sheet, at(a).row, at(a).col, v)));
    return { wb, sheet, at };
  }

  it("finds the input that gives a target, and leaves the cell as it was", () => {
    // a loan: what rate gives a payment of 500 on 20,000 over 48 months?
    const { wb, sheet, at } = book({ A1: "20000", A2: "48", A3: "0.05", A4: "=-PMT(A3/12,A2,A1)" });
    const r = goalSeek(wb, sheet, at("A4"), 500, at("A3"));
    expect(r.found).toBe(true);
    expect(Math.abs(r.result - 500)).toBeLessThan(1e-6); // closer than the tolerance: it shows 500
    expect(r.value).toBeCloseTo(0.092418, 5); // 9.24% a year, checked by bisection
    expect(wb.value(sheet, 2, 0)).toBe(0.05); // not changed until the person keeps it
    expect(wb.canUndo()).toBe("set");
  });

  it("solves a curve from a far start, and says when there is no answer", () => {
    const { wb, sheet, at } = book({ B1: "1", B2: "=B1^3-2*B1-5" });
    const r = goalSeek(wb, sheet, at("B2"), 0, at("B1"));
    expect(r.found).toBe(true);
    expect(r.value).toBeCloseTo(2.0946, 3);
    const { wb: w2, sheet: s2, at: at2 } = book({ C1: "3", C2: "=C1^2+1" });
    const none = goalSeek(w2, s2, at2("C2"), -5, at2("C1"));
    expect(none.found).toBe(false);
    expect(none.result).toBeCloseTo(1, 1); // the closest it got
    expect(w2.value(s2, 0, 2)).toBe(3);
  });

  it("needs a formula to set and a number to change", () => {
    const { wb, sheet, at } = book({ A1: "5", A2: "=A1*2", A3: "text" });
    expect(() => goalSeek(wb, sheet, at("A1"), 3, at("A1"))).toThrow("must hold a formula");
    expect(() => goalSeek(wb, sheet, at("A2"), 3, at("A2"))).toThrow("not a formula");
    expect(() => goalSeek(wb, sheet, at("A2"), 3, at("A3"))).toThrow("must hold a number");
    expect(goalSeek(wb, sheet, at("A2"), 3, at("A1")).value).toBeCloseTo(1.5, 3);
  });
});

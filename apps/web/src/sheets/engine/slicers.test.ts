// Slicers on tables and PivotTables: their items, what a click keeps, and the filters they set.
import { describe, expect, it } from "vitest";
import { buildPivot, createTable, setColumnFilter, uid } from "./features";
import { insertSlicers, nextSelection, removeSlicer, selectSlicer, slicerItems, type SlicerItem } from "./slicers";
import { Workbook, type PivotDef } from "./workbook";

const sales = [
  ["Region", "Product", "Units"],
  ["East", "Tea", 10],
  ["West", "Coffee", 4],
  ["East", "Coffee", 7],
  ["North", "Tea", 3],
  ["West", "Juice", 12],
];

function book() {
  const wb = new Workbook();
  const sheet = wb.sheets[0]!;
  wb.transact("set", () => sales.forEach((r, i) => r.forEach((v, j) => wb.setInput(sheet, i, j, String(v)))));
  const table = createTable(wb, sheet, { r1: 0, c1: 0, r2: 5, c2: 2 }, true);
  return { wb, sheet, table };
}

const labels = (r: ReturnType<typeof slicerItems>) => (typeof r === "string" ? r : r.items.map((x) => `${x.label}${x.selected ? "" : " -"}${x.empty ? " (none)" : ""}`));

describe("table slicers", () => {
  it("lists a column's values and filters the table with them", () => {
    const { wb, sheet, table } = book();
    const [region, product] = insertSlicers(wb, sheet, { table: table.name }, ["Region", "Product", "Units"], [0, 1], { x: 400, y: 0 });
    expect(sheet.slicers.map((s) => [s.caption, s.x])).toEqual([["Region", 400], ["Product", 600]]);
    expect(labels(slicerItems(wb, region!))).toEqual(["East", "North", "West"]);
    selectSlicer(wb, region!, ["East"]);
    expect([...sheet.filterHidden].sort()).toEqual([2, 4, 5]);
    expect(labels(slicerItems(wb, region!))).toEqual(["East", "North -", "West -"]);
    // the other slicer dims (and puts last) the products East has none of
    expect(labels(slicerItems(wb, product!))).toEqual(["Coffee", "Tea", "Juice (none)"]);
    expect(labels(slicerItems(wb, { ...product!, hideEmpty: true }))).toEqual(["Coffee", "Tea"]);
    expect(labels(slicerItems(wb, { ...product!, sort: "desc" }))).toEqual(["Tea", "Coffee", "Juice (none)"]);
    // a slicer is the table's filter: the filter menu sees the same values
    expect(sheet.filter!.columns[0]!.values).toEqual(["East"]);
    selectSlicer(wb, region!, null);
    expect(sheet.filterHidden.size).toBe(0);
    wb.undo();
    expect(sheet.filterHidden.size).toBe(3);
  });

  it("follows its column when the header is renamed, and says when the table is gone", () => {
    const { wb, sheet, table } = book();
    const [units] = insertSlicers(wb, sheet, { table: table.name }, ["Region", "Product", "Units"], [2], { x: 0, y: 0 });
    wb.transact("rename", () => wb.setInput(sheet, 0, 2, "Boxes"));
    expect(labels(slicerItems(wb, units!))).toEqual(["3", "4", "7", "10", "12"]);
    expect(labels(slicerItems(wb, { ...units!, source: { table: "Nope" } }))).toBe("The table Nope is gone.");
  });

  it("deleting a slicer clears its filter, and slicers are kept with the workbook", () => {
    const { wb, sheet, table } = book();
    const [region] = insertSlicers(wb, sheet, { table: table.name }, ["Region"], [0], { x: 0, y: 0 });
    selectSlicer(wb, region!, ["West"]);
    expect(Workbook.fromJSON(wb.toJSON()).sheets[0]!.slicers).toEqual(sheet.slicers);
    removeSlicer(wb, sheet, region!.id);
    expect([sheet.slicers.length, sheet.filterHidden.size]).toEqual([0, 0]);
    wb.undo();
    expect([sheet.slicers.length, sheet.filterHidden.size]).toEqual([1, 3]);
  });

  it("keeps the table's other column filters when it takes over the filter", () => {
    const { wb, sheet, table } = book();
    setColumnFilter(wb, sheet, 1, { values: ["Tea", "Coffee"] });
    const [region] = insertSlicers(wb, sheet, { table: table.name }, ["Region"], [0], { x: 0, y: 0 });
    selectSlicer(wb, region!, ["West"]);
    expect([...sheet.filterHidden].sort()).toEqual([1, 3, 4, 5]);
  });
});

describe("PivotTable slicers", () => {
  it("filter the PivotTable's rows, apart from its own filters", () => {
    const wb = new Workbook();
    const sheet = wb.sheets[0]!;
    wb.transact("set", () => sales.forEach((r, i) => r.forEach((v, j) => wb.setInput(sheet, i, j, String(v)))));
    const p: PivotDef = { id: uid(), source: { sheet: sheet.uid, area: { r1: 0, c1: 0, r2: 5, c2: 2 } }, row: 0, col: 6, rows: [1], cols: [], values: [{ col: 2, fn: "sum" }], filters: [], totals: true };
    buildPivot(wb, sheet, p);
    const [region] = insertSlicers(wb, sheet, { pivot: p.id, sheet: sheet.uid }, ["Region", "Product", "Units"], [0], { x: 0, y: 0 });
    expect(labels(slicerItems(wb, region!))).toEqual(["East", "North", "West"]);
    selectSlicer(wb, region!, ["West"]);
    const at = (r: number, c: number) => wb.value(sheet, r, c);
    expect([at(1, 6), at(1, 7), at(2, 6), at(2, 7), at(3, 6), at(3, 7)]).toEqual(["Coffee", 4, "Juice", 12, "Grand Total", 16]);
    expect(sheet.pivots[0]!.filters).toEqual([]);
    expect(labels(slicerItems(wb, region!))).toEqual(["East -", "North -", "West"]);
    selectSlicer(wb, region!, null);
    expect(at(4, 7)).toBe(36);
  });
});

describe("clicking items", () => {
  const items = (selected: string[] | null): SlicerItem[] => ["A", "B", "C"].map((t) => ({ text: t, label: t, selected: !selected || selected.includes(t), empty: false }));
  it("keeps just the item clicked, or toggles it with Ctrl or Multi-Select", () => {
    expect(nextSelection(items(null), "B", false, false)).toEqual(["B"]);
    expect(nextSelection(items(["B"]), "C", true, true)).toEqual(["B", "C"]);
    expect(nextSelection(items(["B", "C"]), "B", true, true)).toEqual(["C"]);
    // the last one can't be turned off, and all of them is no filter
    expect(nextSelection(items(["C"]), "C", true, true)).toEqual(["C"]);
    expect(nextSelection(items(["A", "B"]), "C", true, true)).toBeNull();
    // from no filter, Multi-Select turns one item off
    expect(nextSelection(items(null), "A", true, false)).toEqual(["B", "C"]);
  });
});

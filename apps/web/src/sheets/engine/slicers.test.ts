// Slicers on tables and PivotTables: their items, what a click keeps, and the filters they set.
import { describe, expect, it } from "vitest";
import { buildPivot, createTable, setColumnFilter, uid } from "./features";
import { insertSlicers, nextSelection, removeSlicer, selectSlicer, slicerItems } from "./slicers";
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
  const all = ["A", "B", "C"];
  it("keeps just the item clicked, or toggles it with Ctrl or Multi-Select", () => {
    expect(nextSelection(all, null, "B", false)).toEqual(["B"]);
    expect(nextSelection(all, ["B"], "C", true)).toEqual(["B", "C"]);
    expect(nextSelection(all, ["B", "C"], "B", true)).toEqual(["C"]);
    // the last one can't be turned off, and all of them is no filter
    expect(nextSelection(all, ["C"], "C", true)).toEqual(["C"]);
    expect(nextSelection(all, ["A", "B"], "C", true)).toBeNull();
    // from no filter, Multi-Select turns one item off
    expect(nextSelection(all, null, "A", true)).toEqual(["B", "C"]);
  });

  it("keeps values hidden as having no data when another is added", () => {
    const { wb, sheet, table } = book();
    const [region, product] = insertSlicers(wb, sheet, { table: table.name }, ["Region", "Product", "Units"], [0, 1], { x: 0, y: 0 });
    selectSlicer(wb, region!, ["East", "West"]);
    selectSlicer(wb, product!, ["Tea"]); // West has no tea: hidden when empty items are
    const hiding = { ...region!, hideEmpty: true };
    const r = slicerItems(wb, hiding);
    if (typeof r === "string") throw new Error(r);
    expect(r.items.map((x) => x.label)).toEqual(["East", "North"]);
    // adding North keeps all three (no filter), West included; taking East off leaves West
    expect(nextSelection(r.all, r.keep, "North", true)).toBeNull();
    expect(nextSelection(r.all, r.keep, "East", true)).toEqual(["West"]);
  });
});

describe("tables and filters", () => {
  it("never hides a table's totals row", () => {
    const { wb, sheet, table } = book();
    wb.transact("totals", () => {
      wb.setInput(sheet, 6, 0, "Total");
      wb.setSheetProp(sheet, "tables", [{ ...table, area: { ...table.area, r2: 6 }, totals: true }]);
    });
    const [region] = insertSlicers(wb, sheet, { table: table.name }, ["Region"], [0], { x: 0, y: 0 });
    selectSlicer(wb, region!, ["East"]);
    expect([...sheet.filterHidden].sort()).toEqual([2, 4, 5]);
    expect(sheet.filter!.area.r2).toBe(5);
    const r = slicerItems(wb, region!);
    expect(typeof r !== "string" && r.all).toEqual(["East", "North", "West"]);
  });

  it("does not drop another table's filter on the same sheet", () => {
    const { wb, sheet, table } = book();
    wb.transact("second", () => [["Name"], ["a"], ["b"]].forEach((row, i) => wb.setInput(sheet, i, 5, row[0]!)));
    const second = createTable(wb, sheet, { r1: 0, c1: 5, r2: 2, c2: 5 }, true);
    const [region] = insertSlicers(wb, sheet, { table: table.name }, ["Region"], [0], { x: 0, y: 0 });
    const [name] = insertSlicers(wb, sheet, { table: second.name }, ["Name"], [0], { x: 0, y: 300 });
    selectSlicer(wb, region!, ["East"]);
    expect(() => selectSlicer(wb, name!, ["a"])).toThrow(`The table ${table.name} is filtered`);
    expect(sheet.filter!.columns[0]!.values).toEqual(["East"]);
    selectSlicer(wb, region!, null);
    selectSlicer(wb, name!, ["a"]);
    expect([...sheet.filterHidden]).toEqual([2]);
  });

  it("only the filtered table's totals row is kept, not another table's", () => {
    const { wb, sheet, table } = book();
    wb.transact("second", () => {
      [["Total"], ["x"], ["y"], ["z"], ["w"], ["all"]].forEach((row, i) => wb.setInput(sheet, i + 1, 6, row[0]!));
      wb.setSheetProp(sheet, "tables", [...sheet.tables, { name: "Other", area: { r1: 0, c1: 6, r2: 5, c2: 6 }, style: "blue", banded: true, totals: true, header: true }]);
    });
    const [region] = insertSlicers(wb, sheet, { table: table.name }, ["Region"], [0], { x: 0, y: 0 });
    selectSlicer(wb, region!, ["East"]);
    // row 5 (West) is the other table's totals row, and is filtered out all the same
    expect([...sheet.filterHidden].sort()).toEqual([2, 4, 5]);
  });

  it("a duplicated sheet gets its own tables, and its slicers filter the copy", () => {
    const { wb, sheet, table } = book();
    wb.transact("rule", () => wb.setSheetProp(sheet, "conditionals", [{ id: "c", area: { r1: 1, c1: 2, r2: 5, c2: 2 }, kind: "formula", formula: `=C2>AVERAGE(${table.name}[Units])` }]));
    wb.transact("f", () => wb.setInput(sheet, 0, 4, `=ROWS(${table.name}[Region])`));
    insertSlicers(wb, sheet, { table: table.name }, ["Region"], [0], { x: 0, y: 0 });
    const copy = wb.duplicateSheet(sheet);
    expect(copy.tables[0]!.name).toBe(`${table.name}_2`);
    expect(copy.cells.get(4)?.f).toBe(`ROWS(${table.name}_2[Region])`);
    expect(copy.conditionals[0]!.formula).toBe(`=C2>AVERAGE(${table.name}_2[Units])`);
    selectSlicer(wb, copy.slicers[0]!, ["West"]);
    expect([...copy.filterHidden].sort()).toEqual([1, 3, 4]);
    expect(sheet.filterHidden.size).toBe(0);
  });
});

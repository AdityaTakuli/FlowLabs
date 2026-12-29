// What-If Analysis: data tables and the Scenario Manager.
import { describe, expect, it } from "vitest";
import { key } from "./address";
import { protectSheet } from "./protect";
import { breaksDataTable, createDataTable, dataTableAt, deleteScenario, removeDataTable, saveScenario, scenarioSummary, scenarioValue, showScenario } from "./whatif";
import { readXlsx, writeXlsx } from "./xlsx";
import { cellsOf } from "../ui/whatif";
import { Workbook, type Sheet } from "./workbook";

function book(cells: Record<string, string | number>): { wb: Workbook; sheet: Sheet } {
  const wb = new Workbook();
  const sheet = wb.sheets[0]!;
  wb.transact("Data", () => {
    for (const [ref, v] of Object.entries(cells)) {
      const m = /^([A-Z]+)(\d+)$/.exec(ref)!;
      const col = [...m[1]!].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      wb.setInput(sheet, Number(m[2]) - 1, col, String(v));
    }
  });
  wb.recalc();
  return { wb, sheet };
}
const at = (wb: Workbook, sheet: Sheet, ref: string) => {
  const m = /^([A-Z]+)(\d+)$/.exec(ref)!;
  const col = [...m[1]!].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return wb.value(sheet, Number(m[2]) - 1, col);
};
const pmt = (rate: number, n: number, pv: number) => (pv * (rate / 12)) / (1 - (1 + rate / 12) ** -n);

// a loan: rate in B1, months in B2, amount in B3, the payment in B4
const loan = { A1: "Rate", B1: 0.05, A2: "Months", B2: 12, A3: "Amount", B3: 1000, A4: "Payment", B4: "=-PMT(B1/12,B2,B3)" };

describe("data tables", () => {
  it("works out a formula for each value down a column (one input)", () => {
    const { wb, sheet } = book({ ...loan, D2: 0.03, D3: 0.04, D4: 0.05, D5: 0.06, E1: "=B4", F1: "=B4*B2" });
    const results = createDataTable(wb, sheet, { r1: 0, c1: 3, r2: 4, c2: 5 }, null, { row: 0, col: 1 });
    wb.recalc();
    expect(results).toEqual({ r1: 1, c1: 4, r2: 4, c2: 5 });
    expect(sheet.cells.get(key(1, 4))?.f).toBe("TABLE(,B1)");
    [0.03, 0.04, 0.05, 0.06].forEach((rate, i) => {
      expect(at(wb, sheet, `E${i + 2}`)).toBeCloseTo(pmt(rate, 12, 1000), 9);
      expect(at(wb, sheet, `F${i + 2}`)).toBeCloseTo(pmt(rate, 12, 1000) * 12, 9);
    });
    // nothing changed while it worked them out
    expect(at(wb, sheet, "B1")).toBe(0.05);
    expect(at(wb, sheet, "B4")).toBeCloseTo(pmt(0.05, 12, 1000), 9);
  });

  it("works across a row, and with two inputs from the top row and the left column", () => {
    const { wb, sheet } = book({ ...loan, E1: 12, F1: 24, G1: 36, D2: "=B4", D8: "=B4", E8: 12, F8: 24, G8: 36, D9: 0.04, D10: 0.06 });
    createDataTable(wb, sheet, { r1: 0, c1: 3, r2: 1, c2: 6 }, { row: 1, col: 1 }, null);
    createDataTable(wb, sheet, { r1: 7, c1: 3, r2: 9, c2: 6 }, { row: 1, col: 1 }, { row: 0, col: 1 });
    wb.recalc();
    expect(sheet.cells.get(key(8, 4))?.f).toBe("TABLE(B2,B1)");
    [12, 24, 36].forEach((n, j) => {
      expect(wb.value(sheet, 1, 4 + j)).toBeCloseTo(pmt(0.05, n, 1000), 9);
      [0.04, 0.06].forEach((rate, i) => expect(wb.value(sheet, 8 + i, 4 + j)).toBeCloseTo(pmt(rate, n, 1000), 9));
    });
  });

  it("follows its formulas and input values, through other cells, sums and arrays", () => {
    const { wb, sheet } = book({ A1: 2, A2: "=A1*10", A3: "=SUM(A1:A2)", A4: "=SEQUENCE(2,1,A1)", C2: 1, C3: 5, D1: "=A3+A5" });
    createDataTable(wb, sheet, { r1: 0, c1: 2, r2: 2, c2: 3 }, null, { row: 0, col: 0 });
    wb.recalc();
    // A3 = x + 10x; A5 is the second row of SEQUENCE(2,1,x) = x + 1
    expect(at(wb, sheet, "D2")).toBe(11 + 2);
    expect(at(wb, sheet, "D3")).toBe(55 + 6);
    wb.transact("Edit", () => wb.setInput(sheet, 2, 2, "10"));
    wb.recalc();
    expect(at(wb, sheet, "D3")).toBe(110 + 11);
    wb.transact("Edit", () => wb.setInput(sheet, 0, 3, "=A3*2"));
    wb.recalc();
    expect(at(wb, sheet, "D2")).toBe(22);
  });

  it("moves with inserted rows, undoes, and can be removed", () => {
    const { wb, sheet } = book({ ...loan, D2: 0.03, D3: 0.04, E1: "=B4" });
    createDataTable(wb, sheet, { r1: 0, c1: 3, r2: 2, c2: 4 }, null, { row: 0, col: 1 });
    wb.recalc();
    wb.transact("Insert", () => wb.shift(sheet, "rows", 0, 2));
    wb.recalc();
    expect(dataTableAt(sheet, 3, 4)).toEqual({ r1: 3, c1: 4, r2: 4, c2: 4 });
    expect(sheet.cells.get(key(3, 4))?.f).toBe("TABLE(,B3)");
    expect(wb.value(sheet, 4, 4)).toBeCloseTo(pmt(0.04, 12, 1000), 9);
    // only the whole table can be cleared
    expect(breaksDataTable(sheet, [{ r1: 4, c1: 4, r2: 4, c2: 4 }])).not.toBeNull();
    expect(breaksDataTable(sheet, [{ r1: 2, c1: 3, r2: 4, c2: 4 }])).toBeNull();
    removeDataTable(wb, sheet, 4, 4);
    wb.recalc();
    expect(wb.value(sheet, 4, 4)).toBe(null);
    expect(dataTableAt(sheet, 4, 4)).toBeNull();
    wb.undo();
    wb.recalc();
    expect(wb.value(sheet, 4, 4)).toBeCloseTo(pmt(0.04, 12, 1000), 9);
  });

  it("can't be changed one cell at a time, only formatted or cleared whole", () => {
    const { wb, sheet } = book({ ...loan, D2: 0.03, D3: 0.04, E1: "=B4" });
    createDataTable(wb, sheet, { r1: 0, c1: 3, r2: 2, c2: 4 }, null, { row: 0, col: 1 });
    wb.recalc();
    expect(() => wb.transact("Edit", () => wb.setInput(sheet, 2, 4, "5"))).toThrow(/part of the data table E2:E3/);
    expect(() => wb.transact("Edit", () => wb.setInput(sheet, 1, 4, "=1"))).toThrow(/part of the data table/);
    expect(() => wb.transact("Clear", () => wb.clear(sheet, { r1: 1, c1: 4, r2: 1, c2: 4 }))).toThrow(/select all of it/);
    expect(wb.value(sheet, 2, 4)).toBeCloseTo(pmt(0.04, 12, 1000), 9);
    // formats are fine
    wb.transact("Bold", () => wb.putCell(sheet, 2, 4, { v: null, s: wb.styleId({ bold: true }) }));
    wb.recalc();
    expect(wb.value(sheet, 2, 4)).toBeCloseTo(pmt(0.04, 12, 1000), 9);
    // the edges can change; the whole table can be cleared, and then it's gone
    wb.transact("Edit", () => wb.setInput(sheet, 2, 3, "0.06"));
    wb.recalc();
    expect(wb.value(sheet, 2, 4)).toBeCloseTo(pmt(0.06, 12, 1000), 9);
    wb.transact("Clear", () => wb.clear(sheet, { r1: 0, c1: 3, r2: 5, c2: 6 }));
    expect(sheet.dataTables).toEqual([]);
    wb.transact("Edit", () => wb.setInput(sheet, 2, 4, "5"));
    wb.undo();
    wb.undo();
    wb.recalc();
    expect(sheet.dataTables).toHaveLength(1);
    expect(wb.value(sheet, 1, 4)).toBeCloseTo(pmt(0.03, 12, 1000), 9);
  });

  it("refuses what Excel refuses", () => {
    const { wb, sheet } = book({ ...loan, D2: 0.03, E1: "=B4" });
    expect(() => createDataTable(wb, sheet, { r1: 0, c1: 3, r2: 1, c2: 4 }, null, null)).toThrow(/input cell/);
    expect(() => createDataTable(wb, sheet, { r1: 0, c1: 3, r2: 0, c2: 4 }, null, { row: 0, col: 1 })).toThrow(/two rows/);
    expect(() => createDataTable(wb, sheet, { r1: 0, c1: 0, r2: 3, c2: 4 }, null, { row: 0, col: 1 })).toThrow(/outside/);
    protectSheet(wb, sheet, "");
    expect(() => createDataTable(wb, sheet, { r1: 0, c1: 3, r2: 1, c2: 4 }, null, { row: 0, col: 1 })).toThrow(/protected/);
  });
});

describe("scenarios", () => {
  it("adds, shows and deletes scenarios, each step undoable", () => {
    const { wb, sheet } = book(loan);
    saveScenario(wb, sheet, { name: "Cheap", cells: [{ row: 0, col: 1 }, { row: 1, col: 1 }], values: [0.03, 24] });
    saveScenario(wb, sheet, { name: "Dear", cells: [{ row: 0, col: 1 }, { row: 1, col: 1 }], values: [0.08, 12], comment: "worst case" });
    expect(() => saveScenario(wb, sheet, { name: "cheap", cells: [{ row: 0, col: 1 }], values: [1] })).toThrow(/already/);
    showScenario(wb, sheet, "Cheap");
    wb.recalc();
    expect(at(wb, sheet, "B1")).toBe(0.03);
    expect(at(wb, sheet, "B4")).toBeCloseTo(pmt(0.03, 24, 1000), 9);
    wb.undo();
    wb.recalc();
    expect(at(wb, sheet, "B2")).toBe(12);
    saveScenario(wb, sheet, { name: "Dearer", cells: [{ row: 0, col: 1 }], values: [0.1] }, "Dear");
    expect(sheet.scenarios.map((s) => s.name)).toEqual(["Cheap", "Dearer"]);
    deleteScenario(wb, sheet, "Cheap");
    expect(sheet.scenarios.map((s) => s.name)).toEqual(["Dearer"]);
    expect(scenarioValue("12")).toBe(12);
    expect(scenarioValue("5%")).toBe(0.05);
    expect(scenarioValue("true")).toBe(true);
    expect(scenarioValue("East")).toBe("East");
  });

  it("summarizes each scenario's results on a new sheet, changing nothing", () => {
    const { wb, sheet } = book(loan);
    saveScenario(wb, sheet, { name: "Cheap", cells: [{ row: 0, col: 1 }, { row: 1, col: 1 }], values: [0.03, 24] });
    saveScenario(wb, sheet, { name: "Big", cells: [{ row: 2, col: 1 }], values: [5000] });
    const out = scenarioSummary(wb, sheet, [{ row: 3, col: 1 }]);
    wb.recalc();
    expect(out.name).toBe("Scenario Summary");
    const text = (r: number, c: number) => wb.display(out, r, c).text;
    expect([text(2, 1), text(2, 2), text(2, 3)]).toEqual(["Current values", "Cheap", "Big"]);
    expect([text(4, 0), text(5, 0), text(6, 0)]).toEqual(["Sheet1!B1", "Sheet1!B2", "Sheet1!B3"]);
    // Big doesn't change B1 or B2: blank there, the current values used for its results
    expect(wb.value(out, 4, 3)).toBe(null);
    expect(wb.value(out, 6, 3)).toBe(5000);
    expect(wb.value(out, 9, 1)).toBeCloseTo(pmt(0.05, 12, 1000), 9);
    expect(wb.value(out, 9, 2)).toBeCloseTo(pmt(0.03, 24, 1000), 9);
    expect(wb.value(out, 9, 3)).toBeCloseTo(pmt(0.05, 12, 5000), 9);
    expect(at(wb, sheet, "B1")).toBe(0.05);
    wb.undo();
    expect(wb.sheetByName("Scenario Summary")).toBeUndefined();
  });

  it("keeps scenarios on their cells as rows move", () => {
    const { wb, sheet } = book(loan);
    saveScenario(wb, sheet, { name: "S", cells: [{ row: 0, col: 1 }, { row: 2, col: 1 }], values: [0.01, 9] });
    wb.transact("Insert", () => wb.shift(sheet, "rows", 1, 1));
    expect(sheet.scenarios[0]!.cells).toEqual([{ row: 0, col: 1 }, { row: 3, col: 1 }]);
    wb.transact("Delete", () => wb.shift(sheet, "rows", 0, -1));
    expect(sheet.scenarios[0]!.cells).toEqual([{ row: 2, col: 1 }]);
    expect(sheet.scenarios[0]!.values).toEqual([9]);
  });
});

describe("What-If in Excel files", () => {
  it("writes data tables as Excel's and scenarios, and reads them back", async () => {
    const { wb, sheet } = book({ ...loan, D2: 0.03, D3: 0.04, E1: "=B4", D8: "=B4", E8: 12, F8: 24, D9: 0.04 });
    createDataTable(wb, sheet, { r1: 0, c1: 3, r2: 2, c2: 4 }, null, { row: 0, col: 1 });
    createDataTable(wb, sheet, { r1: 7, c1: 3, r2: 8, c2: 5 }, { row: 1, col: 1 }, { row: 0, col: 1 });
    saveScenario(wb, sheet, { name: "Cheap", cells: [{ row: 0, col: 1 }, { row: 1, col: 1 }], values: [0.03, 24], comment: "best" });
    wb.recalc();
    const bytes = await writeXlsx(wb);
    const back = Workbook.fromJSON(await readXlsx(bytes));
    back.recalc();
    const s = back.sheets[0]!;
    expect(s.cells.get(key(1, 4))?.f).toBe("TABLE(,B1)");
    expect(s.cells.get(key(8, 4))?.f).toBe("TABLE(B2,B1)");
    expect(back.value(s, 2, 4)).toBeCloseTo(pmt(0.04, 12, 1000), 9);
    expect(back.value(s, 8, 5)).toBeCloseTo(pmt(0.04, 24, 1000), 9);
    expect(dataTableAt(s, 8, 5)).toEqual({ r1: 8, c1: 4, r2: 8, c2: 5 });
    expect(s.scenarios).toEqual([{ name: "Cheap", cells: [{ row: 0, col: 1 }, { row: 1, col: 1 }], values: [0.03, 24], comment: "best" }]);
  });
});

describe("What-If, from the code review", () => {
  it("works a data table out again only when something it reads changes", async () => {
    const { wb, sheet } = book({ ...loan, D2: 0.03, D3: 0.04, E1: "=B4", H9: 1 });
    createDataTable(wb, sheet, { r1: 0, c1: 3, r2: 2, c2: 4 }, null, { row: 0, col: 1 });
    wb.recalc();
    let runs = 0;
    const real = wb.whatIf.bind(wb);
    wb.whatIf = (inputs, trials) => (runs++, real(inputs, trials));
    expect(sheet.cells.get(key(1, 4))?.volatile).toBe(false);
    wb.transact("Edit", () => wb.setInput(sheet, 8, 7, "2"));
    wb.recalc();
    expect(runs).toBe(0);
    // the amount, which the formula along the top reads through B4
    wb.transact("Edit", () => wb.setInput(sheet, 2, 1, "2000"));
    wb.recalc();
    expect(runs).toBe(1);
    expect(at(wb, sheet, "E3")).toBeCloseTo(pmt(0.04, 12, 2000), 9);
    // a value down the side
    wb.transact("Edit", () => wb.setInput(sheet, 2, 3, "0.06"));
    wb.recalc();
    expect(runs).toBe(2);
    expect(at(wb, sheet, "E3")).toBeCloseTo(pmt(0.06, 12, 2000), 9);
    // still linked after undo of a clear, and in a file read back
    wb.transact("Clear", () => wb.clear(sheet, { r1: 1, c1: 4, r2: 2, c2: 4 }));
    wb.undo();
    expect(sheet.cells.get(key(1, 4))?.volatile).toBe(false);
    const back = Workbook.fromJSON(await readXlsx(await writeXlsx(wb)));
    expect(back.sheets[0]!.cells.get(key(1, 4))?.volatile).toBe(false);
  });

  it("follows inputs read through INDIRECT and OFFSET", () => {
    const { wb, sheet } = book({ B1: 5, D1: '=INDIRECT("B1")*100', E1: "=OFFSET(A1,0,1)*100", C2: 1, C3: 2, C4: 3 });
    createDataTable(wb, sheet, { r1: 0, c1: 2, r2: 3, c2: 4 }, null, { row: 0, col: 1 });
    wb.recalc();
    expect(["D2", "D3", "D4", "E2", "E3", "E4"].map((r) => at(wb, sheet, r))).toEqual([100, 200, 300, 100, 200, 300]);
  });

  it("refuses rows or columns going in or out through a data table", () => {
    const { wb, sheet } = book({ B1: 5, D4: "=B1*100", C5: 1, C6: 2, C7: 3 });
    createDataTable(wb, sheet, { r1: 3, c1: 2, r2: 6, c2: 3 }, null, { row: 0, col: 1 });
    wb.recalc();
    expect(() => wb.transact("Insert", () => wb.shift(sheet, "rows", 4, 1))).toThrow(/split the data table C4:D7/);
    expect(() => wb.transact("Delete", () => wb.shift(sheet, "rows", 5, -1))).toThrow(/split/);
    expect(() => wb.transact("Insert", () => wb.shift(sheet, "cols", 3, 1))).toThrow(/split/);
    expect(at(wb, sheet, "D6")).toBe(200);
    // above it or beside it is fine: it moves whole
    wb.transact("Insert", () => wb.shift(sheet, "rows", 3, 1));
    wb.transact("Insert", () => wb.shift(sheet, "cols", 2, 1));
    wb.recalc();
    expect(sheet.dataTables[0]!.area).toEqual({ r1: 5, c1: 4, r2: 7, c2: 4 });
    expect(at(wb, sheet, "E8")).toBe(300);
    // deleting all of it takes it out
    wb.transact("Delete", () => wb.shift(sheet, "rows", 4, -4));
    expect(sheet.dataTables).toEqual([]);
  });

  it("keeps a data table whose input cell was deleted Excel-shaped in files", async () => {
    const { wb, sheet } = book({ B10: 5, D1: "=B10*100", C2: 1, C3: 2 });
    createDataTable(wb, sheet, { r1: 0, c1: 2, r2: 2, c2: 3 }, null, { row: 9, col: 1 });
    wb.transact("Delete", () => wb.shift(sheet, "rows", 9, -1));
    wb.recalc();
    expect(sheet.cells.get(key(1, 3))?.f).toBe("TABLE(,#REF!)");
    expect(at(wb, sheet, "D2")).toEqual(expect.objectContaining({ code: "#REF!" }));
    const bytes = await writeXlsx(wb);
    const back = Workbook.fromJSON(await readXlsx(bytes));
    back.recalc();
    expect(back.sheets[0]!.cells.get(key(1, 3))?.f).toBe("TABLE(,#REF!)");
    // and with $ in its input
    const { wb: wb2, sheet: s2 } = book({ B1: 5, D1: "=B1*100", C2: 1, C3: 2 });
    createDataTable(wb2, s2, { r1: 0, c1: 2, r2: 2, c2: 3 }, null, { row: 0, col: 1 });
    wb2.transact("Edit", () => wb2.setInput(s2, 1, 3, "=TABLE(,$B$1)"));
    const again = Workbook.fromJSON(await readXlsx(await writeXlsx(wb2)));
    again.recalc();
    expect(again.sheets[0]!.cells.get(key(1, 3))?.f).toBe("TABLE(,B1)");
    expect(at(again, again.sheets[0]!, "D3")).toBe(200);
  });

  it("drops a scenario whose cells are all deleted, and reads dates as dates", () => {
    const { wb, sheet } = book({ ...loan });
    saveScenario(wb, sheet, { name: "Only B2", cells: [{ row: 1, col: 1 }], values: [24] });
    saveScenario(wb, sheet, { name: "Both", cells: [{ row: 0, col: 1 }, { row: 1, col: 1 }], values: [0.1, 6] });
    wb.transact("Delete", () => wb.shift(sheet, "rows", 1, -1));
    expect(sheet.scenarios.map((s) => [s.name, s.cells.length])).toEqual([["Both", 1]]);
    expect(scenarioValue("1/15/2025")).toBe(45672);
    // the summary's result cells may be many more than a scenario's changing cells
    expect(cellsOf("B10:B100", 200)).toHaveLength(91);
    expect(cellsOf("B1:B300", 200)).toHaveLength(201);
    expect(cellsOf("B1:B40")).toHaveLength(33);
    expect(scenarioValue("2025-01-15")).toBe(45672);
  });
});

// Evaluate Formula, error checking and Go To Special.
import { describe, expect, it } from "vitest";
import { key } from "./address";
import { cellIssues, convertToNumber, copyNeighbourFormula, ignoreIssue, includeAdjacent, sheetIssues } from "./checks";
import { FormulaSteps } from "./evalsteps";
import { areasOf, goToSpecial, type SpecialOptions } from "./goto";
import { protectSheet, setLocked } from "./protect";
import { readXlsx, writeXlsx } from "./xlsx";
import { Workbook, type Sheet } from "./workbook";

function book(rows: (string | number | null)[][]): { wb: Workbook; sheet: Sheet } {
  const wb = new Workbook();
  const sheet = wb.sheets[0]!;
  wb.transact("Data", () => rows.forEach((line, r) => line.forEach((v, c) => v !== null && wb.setInput(sheet, r, c, String(v)))));
  wb.recalc();
  return { wb, sheet };
}

/** Every view Evaluate Formula shows, the part to work out next in [brackets]. */
function steps(wb: Workbook, sheet: Sheet, row: number, col: number): string[] {
  const s = new FormulaSteps(wb, sheet, row, col);
  const out: string[] = [];
  for (let i = 0; i < 50; i++) {
    const v = s.view();
    out.push(v.done ? v.text : v.text.slice(0, v.start) + "[" + v.text.slice(v.start, v.end) + "]" + v.text.slice(v.end));
    if (v.done) break;
    s.step();
  }
  return out;
}

describe("Evaluate Formula", () => {
  it("works out references, then operators in Excel's order", () => {
    const { wb, sheet } = book([[2, 3, 4, "=A1+B1*C1"]]);
    expect(steps(wb, sheet, 0, 3)).toEqual(["[A1]+B1*C1", "2+[B1]*C1", "2+3*[C1]", "2+[3*4]", "[2+12]", "14"]);
  });

  it("gives a function its range at once, and brackets what needs them", () => {
    const { wb, sheet } = book([[1, 2, 3, "=SUM(A1:C1)/(A1+1)", '=IF(A1>1,"big",B1&"x")']]);
    expect(steps(wb, sheet, 0, 3)).toEqual(["[SUM(A1:C1)]/(A1+1)", "6/([A1]+1)", "6/[(1+1)]", "[6/2]", "3"]);
    // IF: the test, then the whole call (only the branch taken counts)
    expect(steps(wb, sheet, 0, 4)).toEqual(['IF([A1]>1,"big",B1&"x")', 'IF([1>1],"big",B1&"x")', '[IF(FALSE,"big",B1&"x")]', '"2x"']);
  });

  it("offers Step In for a cell holding a formula, and shows errors as they come", () => {
    const { wb, sheet } = book([[0, "=10/A1", "=B1+1"]]);
    const s = new FormulaSteps(wb, sheet, 0, 2);
    expect(s.view().stepIn).toEqual({ sheet: sheet.uid, row: 0, col: 1 });
    expect(steps(wb, sheet, 0, 2)).toEqual(["[B1]+1", "[#DIV/0!+1]", "#DIV/0!"]);
    const inner = new FormulaSteps(wb, sheet, 0, 1);
    expect(inner.formula).toBe("=10/A1");
    expect(new FormulaSteps(wb, sheet, 0, 0).view().text).toBe("This cell has no formula.");
  });
});

describe("error checking", () => {
  it("marks numbers kept as text, and converts them", () => {
    const { wb, sheet } = book([["'12", "abc", "'1,500"]]);
    expect(cellIssues(wb, sheet, 0, 0)).toEqual(["text-number"]);
    expect(cellIssues(wb, sheet, 0, 1)).toEqual([]);
    expect(convertToNumber(wb, sheet, [{ row: 0, col: 0 }, { row: 0, col: 2 }])).toBe(2);
    expect([wb.value(sheet, 0, 0), wb.value(sheet, 0, 2)]).toEqual([12, 1500]);
    expect(cellIssues(wb, sheet, 0, 0)).toEqual([]);
    wb.undo();
    expect(wb.value(sheet, 0, 0)).toBe("12");
  });

  it("marks a formula unlike its neighbours, and copies theirs", () => {
    const { wb, sheet } = book([[1, "=A1*2"], [2, "=A2*3"], [3, "=A3*2"], [4, "=A4*2"]]);
    expect(cellIssues(wb, sheet, 1, 1)).toEqual(["inconsistent"]);
    expect(cellIssues(wb, sheet, 2, 1)).toEqual([]);
    copyNeighbourFormula(wb, sheet, 1, 1);
    expect(sheet.cells.get(key(1, 1))?.f).toBe("A2*2");
    expect(cellIssues(wb, sheet, 1, 1)).toEqual([]);
  });

  it("marks a total that leaves out the numbers next to its range, and widens it", () => {
    const { wb, sheet } = book([["Sales"], [10], [20], [30], [40], ["=SUM(A2:A4)"]]);
    expect(cellIssues(wb, sheet, 5, 0)).toEqual(["omits"]);
    includeAdjacent(wb, sheet, 5, 0);
    expect(sheet.cells.get(key(5, 0))?.f).toBe("SUM(A2:A5)");
    wb.recalc();
    expect(wb.value(sheet, 5, 0)).toBe(100);
    expect(cellIssues(wb, sheet, 5, 0)).toEqual([]);
  });

  it("marks errors and unlocked formulas; Ignore error keeps a mark off, also in Excel files", async () => {
    const { wb, sheet } = book([[0, "=1/A1", "=A1+1", "'7"]]);
    setLocked(wb, sheet, [{ r1: 0, c1: 2, r2: 0, c2: 2 }], false);
    expect(cellIssues(wb, sheet, 0, 1)).toEqual(["error"]);
    expect(cellIssues(wb, sheet, 0, 2)).toEqual(["unlocked"]);
    expect(sheetIssues(wb, sheet).map((x) => x.col)).toEqual([1, 2, 3]);
    ignoreIssue(wb, sheet, [{ row: 0, col: 1 }], "error");
    ignoreIssue(wb, sheet, [{ row: 0, col: 3 }], "text-number");
    expect(cellIssues(wb, sheet, 0, 1)).toEqual([]);
    const back = Workbook.fromJSON(await readXlsx(await writeXlsx(wb)));
    back.recalc();
    const s = back.sheets[0]!;
    expect([...s.ignoredErrors]).toEqual([[key(0, 1), ["error"]], [key(0, 3), ["text-number"]]]);
    expect(cellIssues(back, s, 0, 3)).toEqual([]);
    expect(cellIssues(back, s, 0, 2)).toEqual(["unlocked"]);
    // the marks follow their cells
    back.transact("Insert", () => back.shift(s, "cols", 0, 1));
    expect(s.ignoredErrors.get(key(0, 2))).toEqual(["error"]);
  });
});

describe("Go To Special", () => {
  const region = (wb: Workbook, sheet: Sheet) => () => ({ r1: 0, c1: 0, r2: wb.bounds(sheet).rows - 1, c2: wb.bounds(sheet).cols - 1 });
  const go = (wb: Workbook, sheet: Sheet, opts: SpecialOptions, ranges = [{ r1: 0, c1: 0, r2: 0, c2: 0 }], active = { row: 0, col: 0 }) =>
    goToSpecial(wb, sheet, { active, ranges }, opts, region(wb, sheet));

  it("joins cells into as few areas as it can", () => {
    expect(areasOf([key(0, 0), key(0, 1), key(1, 0), key(1, 1), key(2, 1), key(5, 3)])).toEqual([
      { r1: 0, c1: 0, r2: 1, c2: 1 },
      { r1: 2, c1: 1, r2: 2, c2: 1 },
      { r1: 5, c1: 3, r2: 5, c2: 3 },
    ]);
  });

  it("selects blanks, constants and formulas of each kind, on the sheet or in the selection", () => {
    const { wb, sheet } = book([["Name", 1, "=B1*2"], ["Ann", null, "=1/0"], [null, "TRUE", "=A1"]]);
    expect(go(wb, sheet, { kind: "blanks" })).toEqual([{ r1: 1, c1: 1, r2: 1, c2: 1 }, { r1: 2, c1: 0, r2: 2, c2: 0 }]);
    expect(go(wb, sheet, { kind: "constants", types: { numbers: true, text: false, logicals: false, errors: false } })).toEqual([{ r1: 0, c1: 1, r2: 0, c2: 1 }]);
    expect(go(wb, sheet, { kind: "constants" })).toEqual([{ r1: 0, c1: 0, r2: 0, c2: 1 }, { r1: 1, c1: 0, r2: 1, c2: 0 }, { r1: 2, c1: 1, r2: 2, c2: 1 }]);
    expect(go(wb, sheet, { kind: "formulas", types: { numbers: false, text: false, logicals: false, errors: true } })).toEqual([{ r1: 1, c1: 2, r2: 1, c2: 2 }]);
    expect(go(wb, sheet, { kind: "formulas" })).toEqual([{ r1: 0, c1: 2, r2: 2, c2: 2 }]);
    // only within a selection of several cells
    expect(go(wb, sheet, { kind: "constants" }, [{ r1: 0, c1: 0, r2: 1, c2: 0 }])).toEqual([{ r1: 0, c1: 0, r2: 1, c2: 0 }]);
    expect(() => go(wb, sheet, { kind: "notes" })).toThrow("No cells were found.");
  });

  it("selects row differences, precedents on all levels, visible cells and the last cell", () => {
    const { wb, sheet } = book([[1, 1, 2], ["=A1*2", "=B1*2", "=C1*3"], [5, "=A3+B2", 7]]);
    // each row against the active cell's column (A): B1 equals A1, C1 doesn't; C2's formula isn't A2's moved
    expect(go(wb, sheet, { kind: "row-differences" }, [{ r1: 0, c1: 0, r2: 1, c2: 2 }])).toEqual([{ r1: 0, c1: 2, r2: 1, c2: 2 }]);
    expect(go(wb, sheet, { kind: "precedents" }, [{ r1: 2, c1: 1, r2: 2, c2: 1 }], { row: 2, col: 1 })).toEqual([{ r1: 1, c1: 1, r2: 1, c2: 1 }, { r1: 2, c1: 0, r2: 2, c2: 0 }]);
    expect(go(wb, sheet, { kind: "precedents", allLevels: true }, [{ r1: 2, c1: 1, r2: 2, c2: 1 }], { row: 2, col: 1 })).toEqual([
      { r1: 0, c1: 1, r2: 1, c2: 1 },
      { r1: 2, c1: 0, r2: 2, c2: 0 },
    ]);
    expect(go(wb, sheet, { kind: "dependents", allLevels: true })).toEqual([{ r1: 1, c1: 0, r2: 1, c2: 0 }]);
    wb.transact("Hide", () => wb.setSheetProp(sheet, "hiddenRows", new Set([1])));
    expect(go(wb, sheet, { kind: "visible" }, [{ r1: 0, c1: 0, r2: 2, c2: 1 }])).toEqual([{ r1: 0, c1: 0, r2: 0, c2: 1 }, { r1: 2, c1: 0, r2: 2, c2: 1 }]);
    expect(go(wb, sheet, { kind: "last" })).toEqual([{ r1: 2, c1: 2, r2: 2, c2: 2 }]);
    protectSheet(wb, sheet, "");
    expect(go(wb, sheet, { kind: "last" })).toHaveLength(1);
  });
});

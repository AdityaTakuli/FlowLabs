// What-If Analysis: data tables (one input or two) and the Scenario Manager. Goal Seek is in
// goalseek.ts. A data table's results come from =TABLE(row_input, column_input) in its top-left
// result cell (functions/lookup.ts); scenarios are named sets of values for some cells.
import { type Area, cellName, key, keyCol, keyRow } from "./address";
import { parseDate } from "./dates";
import { parseNumber } from "./values";
import { ProtectedError, type Scenario, type Sheet, type Workbook } from "./workbook";

type Pos = { row: number; col: number };

const inside = (a: Area, row: number, col: number) => row >= a.r1 && row <= a.r2 && col >= a.c1 && col <= a.c2;
const overlaps = (a: Area, b: Area) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2;

/** The results area of the data table a cell is in (its top-left holds =TABLE…), or null. */
export function dataTableAt(sheet: Sheet, row: number, col: number): Area | null {
  for (const t of sheet.dataTables) if (inside(t.area, row, col) && isTableFormula(sheet, t.area.r1, t.area.c1)) return t.area;
  return null;
}

function isTableFormula(sheet: Sheet, row: number, col: number): boolean {
  return /^\s*TABLE\s*\(/i.test(sheet.cells.get(key(row, col))?.f ?? "");
}

/** The formula a data table's top-left result cell holds: TABLE(row input, column input). */
export function tableFormula(rowInput: Pos | null, colInput: Pos | null): string {
  return `TABLE(${rowInput ? cellName(rowInput.row, rowInput.col) : ""},${colInput ? cellName(colInput.row, colInput.col) : ""})`;
}

/**
 * Data → What-If Analysis → Data Table over a selection: its first row and column hold the input
 * values and the formula(s), as in Excel. With only a column input cell, the values go down the
 * first column and the formulas along the top; with only a row input cell, the other way round;
 * with both, one formula in the top-left corner. Returns the results area.
 */
export function createDataTable(wb: Workbook, sheet: Sheet, area: Area, rowInput: Pos | null, colInput: Pos | null): Area {
  if (!rowInput && !colInput) throw new Error("Give a row input cell, a column input cell, or both.");
  if (area.r2 - area.r1 < 1 || area.c2 - area.c1 < 1) throw new Error("Select the table with its input values and formulas: at least two rows and two columns.");
  if ((area.r2 - area.r1) * (area.c2 - area.c1) > 250_000) throw new Error("That data table is too big: keep it under 250,000 results.");
  for (const p of [rowInput, colInput]) if (p && inside(area, p.row, p.col)) throw new Error("The input cells must be outside the table.");
  if (sheet.protection) throw new ProtectedError(sheet, "a data table can't be made on it");
  const results: Area = { r1: area.r1 + 1, c1: area.c1 + 1, r2: area.r2, c2: area.c2 };
  if (sheet.merges.some((m) => overlaps(m, results))) throw new Error("A data table can't hold merged cells.");
  if (sheet.tables.some((t) => overlaps(t.area, results))) throw new Error("A data table can't go over a table.");
  for (const [k, a] of sheet.spills) if (overlaps(a, results) && !isTableFormula(sheet, keyRow(k), keyCol(k))) throw new Error("A data table can't go over a formula's spilled results.");
  wb.transact("Data table", () => {
    // its results replace whatever was there (and any data table it covers)
    wb.clear(sheet, results, "contents");
    wb.setSheetProp(sheet, "dataTables", [...sheet.dataTables.filter((t) => !overlaps(t.area, results)), { area: results }]);
    const at = sheet.cells.get(key(results.r1, results.c1));
    wb.putCell(sheet, results.r1, results.c1, { v: null, f: tableFormula(rowInput, colInput), s: at?.s });
  });
  return results;
}

/** Take a data table out: its results go (its input values and formulas stay). */
export function removeDataTable(wb: Workbook, sheet: Sheet, row: number, col: number) {
  const area = dataTableAt(sheet, row, col);
  if (!area) throw new Error("There is no data table here.");
  if (sheet.protection) throw new ProtectedError(sheet, "a data table can't be removed from it");
  wb.transact("Remove data table", () => {
    wb.clear(sheet, area, "contents");
    wb.setSheetProp(sheet, "dataTables", sheet.dataTables.filter((t) => t.area !== area));
  });
}

/** Whether a change to these cells would break a data table: only all of its results go together. */
export function breaksDataTable(sheet: Sheet, areas: Area[]): Area | null {
  for (const t of sheet.dataTables) {
    if (!isTableFormula(sheet, t.area.r1, t.area.c1)) continue;
    const touched = areas.some((a) => overlaps(a, t.area));
    const whole = areas.some((a) => a.r1 <= t.area.r1 && a.c1 <= t.area.c1 && a.r2 >= t.area.r2 && a.c2 >= t.area.c2);
    if (touched && !whole) return t.area;
  }
  return null;
}

// ---------------------------------------------------------------------------- scenarios

/** At most this many changing cells in a scenario, as in Excel. */
export const MAX_SCENARIO_CELLS = 32;
/** At most this many result cells in a scenario summary. */
export const MAX_RESULT_CELLS = 200;

/** A value as the Scenario Manager keeps it: what you would type. */
export function scenarioValue(text: string): number | string | boolean | null {
  const t = text.trim();
  if (!t) return null;
  if (/^(true|false)$/i.test(t)) return t.toLowerCase() === "true";
  // numbers, percentages, currency and dates, as typing them in a cell would read them
  const n = parseNumber(t, parseDate);
  return n ?? text;
}

function checkScenario(sheet: Sheet, sc: Scenario, except?: string) {
  const name = sc.name.trim();
  if (!name) throw new Error("Give the scenario a name.");
  if (name.length > 255) throw new Error("A scenario's name can be 255 characters at most.");
  if (sheet.scenarios.some((x) => x.name.toLowerCase() === name.toLowerCase() && x.name !== except)) throw new Error(`There is already a scenario named “${name}”.`);
  if (!sc.cells.length) throw new Error("Choose the changing cells.");
  if (sc.cells.length > MAX_SCENARIO_CELLS) throw new Error(`A scenario can change ${MAX_SCENARIO_CELLS} cells at most.`);
  if (sc.values.length !== sc.cells.length) throw new Error("Give a value for each changing cell.");
}

/** Add a scenario (or, with `replace`, change the one of that name). */
export function saveScenario(wb: Workbook, sheet: Sheet, sc: Scenario, replace?: string) {
  if (sheet.protection) throw new ProtectedError(sheet, "scenarios can't change while it is");
  const clean: Scenario = { ...sc, name: sc.name.trim(), comment: sc.comment?.trim() || undefined };
  checkScenario(sheet, clean, replace);
  wb.transact(replace ? "Edit scenario" : "Add scenario", () => {
    const list = replace ? sheet.scenarios.map((x) => (x.name === replace ? clean : x)) : [...sheet.scenarios, clean];
    wb.setSheetProp(sheet, "scenarios", list);
  });
}

export function deleteScenario(wb: Workbook, sheet: Sheet, name: string) {
  if (sheet.protection) throw new ProtectedError(sheet, "scenarios can't change while it is");
  wb.transact("Delete scenario", () => wb.setSheetProp(sheet, "scenarios", sheet.scenarios.filter((x) => x.name !== name)));
}

/** Show a scenario: its values go into its changing cells (one step to undo). */
export function showScenario(wb: Workbook, sheet: Sheet, name: string) {
  const sc = sheet.scenarios.find((x) => x.name === name);
  if (!sc) throw new Error(`There is no scenario named “${name}”.`);
  wb.transact(`Show “${name}”`, () => {
    sc.cells.forEach((p, i) => {
      const was = sheet.cells.get(key(p.row, p.col));
      const v = sc.values[i] ?? null;
      wb.putCell(sheet, p.row, p.col, v === null && !was?.s && !was?.note ? null : { v, s: was?.s, note: was?.note, link: was?.link });
    });
  });
}

/** The values a scenario's cells hold now (for adding one from what is there). */
export function currentValues(wb: Workbook, sheet: Sheet, cells: Pos[]): (number | string | boolean | null)[] {
  return cells.map((p) => {
    const v = wb.value(sheet, p.row, p.col);
    return typeof v === "number" || typeof v === "string" || typeof v === "boolean" ? v : null;
  });
}

/**
 * Scenario Manager → Summary: a new sheet with each scenario's changing cells and what the result
 * cells would show with it, beside the values they have now. Nothing on the sheet changes.
 */
export function scenarioSummary(wb: Workbook, sheet: Sheet, results: Pos[]): Sheet {
  if (!sheet.scenarios.length) throw new Error("There are no scenarios on this sheet.");
  if (results.length > MAX_RESULT_CELLS) throw new Error(`Choose ${MAX_RESULT_CELLS} result cells at most.`);
  // every scenario's changing cells, in the order they first appear
  const cells: Pos[] = [];
  for (const sc of sheet.scenarios) for (const p of sc.cells) if (!cells.some((q) => q.row === p.row && q.col === p.col)) cells.push(p);
  const now = currentValues(wb, sheet, cells);
  const trials = sheet.scenarios.flatMap((sc) => {
    const values = cells.map((p, i) => {
      const j = sc.cells.findIndex((q) => q.row === p.row && q.col === p.col);
      return j < 0 ? now[i]! : (sc.values[j] ?? null);
    });
    return results.map((r) => ({ values, target: { sheet: sheet.uid, ...r } }));
  });
  const worked = wb.whatIf(cells.map((p) => ({ sheet: sheet.uid, ...p })), trials);
  let made!: Sheet;
  wb.transact("Scenario summary", () => {
    let name = "Scenario Summary";
    for (let n = 2; wb.sheetByName(name); n++) name = `Scenario Summary ${n}`;
    made = wb.addSheet(name, wb.sheets.indexOf(sheet) + 1);
    const head = wb.styleId({ bold: true, fill: "#ddebf7" });
    const label = wb.styleId({ bold: true });
    const put = (row: number, col: number, v: number | string | boolean | null, s?: number) => {
      if (v !== null || s) wb.putCell(made, row, col, { v, s: s || undefined });
    };
    const ref = (p: Pos) => `${sheet.name}!${cellName(p.row, p.col)}`;
    const formatOf = (p: Pos) => {
      const format = wb.style(sheet.cells.get(key(p.row, p.col))?.s).format;
      return format ? wb.styleId({ format }) : undefined;
    };
    put(0, 0, "Scenario Summary", wb.styleId({ bold: true, size: 14 }));
    put(2, 0, "", head);
    put(2, 1, "Current values", head);
    sheet.scenarios.forEach((sc, j) => put(2, 2 + j, sc.name, head));
    put(3, 0, "Changing cells", label);
    cells.forEach((p, i) => {
      put(4 + i, 0, ref(p));
      put(4 + i, 1, now[i] ?? null, formatOf(p));
      sheet.scenarios.forEach((sc, j) => {
        const k = sc.cells.findIndex((q) => q.row === p.row && q.col === p.col);
        if (k >= 0) put(4 + i, 2 + j, sc.values[k] ?? null, formatOf(p));
      });
    });
    const base = 5 + cells.length;
    if (results.length) {
      put(base, 0, "Result cells", label);
      results.forEach((p, i) => {
        put(base + 1 + i, 0, ref(p));
        const v = wb.value(sheet, p.row, p.col);
        put(base + 1 + i, 1, typeof v === "object" && v !== null ? v.code : v, formatOf(p));
        sheet.scenarios.forEach((_, j) => {
          const w = worked[j * results.length + i] ?? null;
          put(base + 1 + i, 2 + j, typeof w === "object" && w !== null ? w.code : w, formatOf(p));
        });
      });
    }
    const notes = base + (results.length ? results.length + 2 : 0);
    put(notes, 0, "Current values are what the changing cells held when this summary was made. Each scenario's results are worked out with its values; the sheet itself was not changed.", wb.styleId({ italic: true, color: "#6e6e73" }));
    wb.setColWidth(made, [0], 200);
    wb.setColWidth(made, Array.from({ length: sheet.scenarios.length + 1 }, (_, i) => i + 1), 120);
  });
  return made;
}

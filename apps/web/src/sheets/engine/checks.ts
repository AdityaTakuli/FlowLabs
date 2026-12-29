// Error checking: the green marks on cells that look like mistakes (Excel's background error
// checking), what each means, and the quick fixes. A mark turned off with "Ignore error" stays off
// for that cell, also in Excel files (<ignoredErrors>).
import { type Area, key, keyCol, keyRow } from "./address";
import { mapRefs, shiftFormula, tokenize } from "./parser";
import { CellError, parseNumber } from "./values";
import { normalizeFormula, type ErrorKind, type Sheet, type Workbook } from "./workbook";

export const ERROR_KINDS: ErrorKind[] = ["error", "text-number", "inconsistent", "omits", "unlocked"];

const ERROR_TITLES: Record<string, string> = {
  "#DIV/0!": "Divided by zero",
  "#N/A": "Value not available",
  "#NAME?": "Name not known",
  "#REF!": "Reference to a cell that's gone",
  "#VALUE!": "Wrong kind of value",
  "#NUM!": "Number out of range",
  "#NULL!": "Ranges that don't meet",
  "#SPILL!": "Results can't spill",
  "#CALC!": "Calculation error",
};

/** What a mark says: a short title and a line of help. */
export function issueText(kind: ErrorKind, value?: unknown): { title: string; help: string } {
  switch (kind) {
    case "error": {
      const code = value instanceof CellError ? value.code : "";
      return { title: ERROR_TITLES[code] ?? "Error in the result", help: `The formula gives ${code || "an error"}. Evaluate Formula shows which part goes wrong.` };
    }
    case "text-number":
      return { title: "Number kept as text", help: "This number is text (typed after an apostrophe, or in a Text-formatted cell), so sums and other formulas leave it out." };
    case "inconsistent":
      return { title: "Formula unlike its neighbours", help: "The cells on both sides of this one hold the same formula, but this one is different." };
    case "omits":
      return { title: "Formula leaves out the cells next to its range", help: "The range this formula reads stops short of numbers right next to it." };
    case "unlocked":
      return { title: "Formula that isn't locked", help: "This formula's cell is unlocked, so it can be changed even when the sheet is protected." };
  }
}

const fAt = (sheet: Sheet, row: number, col: number) => (row < 0 || col < 0 ? undefined : sheet.cells.get(key(row, col))?.f);
const same = (f: string, dRow: number, dCol: number, other: string) => normalizeFormula(shiftFormula(f, dRow, dCol)) === normalizeFormula(other);

/** The neighbour this formula differs from while the cells either side of it agree, or null. */
export function inconsistentWith(sheet: Sheet, row: number, col: number): "above" | "left" | null {
  const f = fAt(sheet, row, col);
  if (f === undefined) return null;
  const up = fAt(sheet, row - 1, col);
  const down = fAt(sheet, row + 1, col);
  if (up !== undefined && down !== undefined && same(up, 2, 0, down) && !same(up, 1, 0, f)) return "above";
  const left = fAt(sheet, row, col - 1);
  const right = fAt(sheet, row, col + 1);
  if (left !== undefined && right !== undefined && same(left, 0, 2, right) && !same(left, 0, 1, f)) return "left";
  return null;
}

/** For a formula reading one range in its own column (or row) that stops short of numbers just
 * past it, toward the formula: the range it should read. */
export function omittedRange(wb: Workbook, sheet: Sheet, row: number, col: number): { from: Area; to: Area } | null {
  const f = fAt(sheet, row, col);
  if (f === undefined) return null;
  const refs = tokenize(f).filter((t) => t.type === "ref" && t.ref);
  if (refs.length !== 1) return null;
  const ref = refs[0]!.ref!;
  if (ref.kind !== "area" || (ref.sheet !== null && ref.sheet.toLowerCase() !== sheet.name.toLowerCase())) return null;
  const isNumber = (r: number, c: number) => {
    const cell = sheet.cells.get(key(r, c));
    return Boolean(cell) && typeof wb.value(sheet, r, c) === "number";
  };
  const from = { r1: ref.r1, c1: ref.c1, r2: ref.r2, c2: ref.c2 };
  if (ref.c1 === ref.c2 && ref.c1 === col && ref.r1 < ref.r2 && ref.r2 < row - 1 && isNumber(ref.r2 + 1, col)) {
    let end = ref.r2 + 1;
    while (end + 1 < row && isNumber(end + 1, col)) end++;
    return { from, to: { ...from, r2: end } };
  }
  if (ref.r1 === ref.r2 && ref.r1 === row && ref.c1 < ref.c2 && ref.c2 < col - 1 && isNumber(row, ref.c2 + 1)) {
    let end = ref.c2 + 1;
    while (end + 1 < col && isNumber(row, end + 1)) end++;
    return { from, to: { ...from, c2: end } };
  }
  return null;
}

/** Text that is a number as it stands ("12", "1,500", "3.5%"). */
export function numberInText(text: string): number | null {
  if (!/\d/.test(text)) return null;
  return parseNumber(text.trim());
}

/** The marks a cell gets (without the ones ignored for it). */
export function cellIssues(wb: Workbook, sheet: Sheet, row: number, col: number): ErrorKind[] {
  const cell = sheet.cells.get(key(row, col));
  if (!cell) return [];
  const ignored = sheet.ignoredErrors.get(key(row, col));
  const out: ErrorKind[] = [];
  const add = (k: ErrorKind) => {
    if (!ignored?.includes(k)) out.push(k);
  };
  if (cell.f !== undefined) {
    if (wb.value(sheet, row, col) instanceof CellError) add("error");
    if (inconsistentWith(sheet, row, col)) add("inconsistent");
    if (omittedRange(wb, sheet, row, col)) add("omits");
    if (wb.style(cell.s).unlocked) add("unlocked");
  } else if (typeof cell.v === "string" && numberInText(cell.v) !== null) add("text-number");
  return out;
}

/** Every marked cell on a sheet, in reading order (for stepping through them). */
export function sheetIssues(wb: Workbook, sheet: Sheet, limit = 10_000): { row: number; col: number; kinds: ErrorKind[] }[] {
  const keys = [...sheet.cells.keys()].sort((a, b) => a - b);
  const out: { row: number; col: number; kinds: ErrorKind[] }[] = [];
  for (const k of keys) {
    const kinds = cellIssues(wb, sheet, keyRow(k), keyCol(k));
    if (kinds.length) out.push({ row: keyRow(k), col: keyCol(k), kinds });
    if (out.length >= limit) break;
  }
  return out;
}

// --------------------------------------------------------------------------------- fixes

/** "Ignore error": the mark goes, for this cell. */
export function ignoreIssue(wb: Workbook, sheet: Sheet, cells: { row: number; col: number }[], kind: ErrorKind) {
  const next = new Map(sheet.ignoredErrors);
  for (const p of cells) {
    const k = key(p.row, p.col);
    const kinds = next.get(k) ?? [];
    if (!kinds.includes(kind)) next.set(k, [...kinds, kind]);
  }
  wb.transact("Ignore error", () => wb.setSheetProp(sheet, "ignoredErrors", next));
}

/** "Convert to number": text that is a number becomes the number. */
export function convertToNumber(wb: Workbook, sheet: Sheet, cells: { row: number; col: number }[]): number {
  let n = 0;
  wb.transact("Convert to number", () => {
    for (const p of cells) {
      const cell = sheet.cells.get(key(p.row, p.col));
      if (!cell || cell.f !== undefined || typeof cell.v !== "string") continue;
      const v = numberInText(cell.v);
      if (v === null) continue;
      const st = wb.style(cell.s);
      // a Text format, or the apostrophe, would keep it text
      const s = wb.styleId({ ...st, quote: undefined, format: st.format === "@" ? undefined : st.format });
      wb.putCell(sheet, p.row, p.col, { ...cell, v, s: s || undefined });
      n++;
    }
  });
  return n;
}

/** "Copy formula from above / from the left": the neighbours' formula, moved to this cell. */
export function copyNeighbourFormula(wb: Workbook, sheet: Sheet, row: number, col: number) {
  const from = inconsistentWith(sheet, row, col);
  if (!from) throw new Error("This formula is like its neighbours.");
  const f = from === "above" ? fAt(sheet, row - 1, col)! : fAt(sheet, row, col - 1)!;
  const cell = sheet.cells.get(key(row, col))!;
  const moved = from === "above" ? shiftFormula(f, 1, 0) : shiftFormula(f, 0, 1);
  wb.transact(from === "above" ? "Copy formula from above" : "Copy formula from the left", () => wb.putCell(sheet, row, col, { ...cell, v: null, f: moved }));
}

/** "Update formula to include cells": the range grows to the numbers next to it. */
export function includeAdjacent(wb: Workbook, sheet: Sheet, row: number, col: number) {
  const found = omittedRange(wb, sheet, row, col);
  if (!found) throw new Error("This formula's range has no numbers left out next to it.");
  const cell = sheet.cells.get(key(row, col))!;
  const f = mapRefs(cell.f!, (ref) => (ref.r1 === found.from.r1 && ref.c1 === found.from.c1 && ref.r2 === found.from.r2 && ref.c2 === found.from.c2 ? { ...ref, r2: found.to.r2, c2: found.to.c2 } : ref));
  wb.transact("Include adjacent cells", () => wb.putCell(sheet, row, col, { ...cell, v: null, f }));
}

// ------------------------------------------------------------------- in Excel files

/** Excel's <ignoredError> attribute for each kind of mark. */
export const IGNORED_ATTRS: Record<ErrorKind, string> = {
  error: "evalError",
  "text-number": "numberStoredAsText",
  inconsistent: "formula",
  omits: "formulaRange",
  unlocked: "unlockedFormula",
};

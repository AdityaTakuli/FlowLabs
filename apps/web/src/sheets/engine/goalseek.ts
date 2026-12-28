// Goal Seek (Excel's What-If Analysis → Goal Seek): the number to put in one cell so that a formula
// gives a target value. Tries values without undo steps, puts the cell back as it was, and returns
// what it found; the caller then sets it as one undoable change.
import { key } from "./address";
import type { Cell, Sheet, Workbook } from "./workbook";

export interface GoalSeekResult {
  found: boolean;
  /** The value for the changing cell (the closest one tried when not found). */
  value: number;
  /** What the formula gives with it. */
  result: number;
  iterations: number;
}

/** Find the value of `changing` that makes the formula in `target` give `goal` (within `tolerance`). */
export function goalSeek(wb: Workbook, sheet: Sheet, target: { row: number; col: number }, goal: number, changing: { row: number; col: number }, options: { maxIterations?: number; tolerance?: number } = {}): GoalSeekResult {
  const maxIterations = options.maxIterations ?? 100;
  const tolerance = options.tolerance ?? 0.001;
  // once within the tolerance, a few more steps make the answer exact (to show 500, not 499.99998)
  const fine = Math.min(tolerance, 1e-9 * Math.max(1, Math.abs(goal)));
  const formula = sheet.cells.get(key(target.row, target.col));
  if (formula?.f === undefined) throw new Error("The cell to set must hold a formula.");
  const k = key(changing.row, changing.col);
  const original = sheet.cells.get(k);
  if (original?.f !== undefined) throw new Error("The cell to change must hold a number, not a formula.");
  if (original && original.v !== null && typeof original.v !== "number") throw new Error("The cell to change must hold a number.");
  const saved: Cell | undefined = original ? { ...original } : undefined;
  const at = (x: number): number => {
    wb.putCell(sheet, changing.row, changing.col, { v: x, s: saved?.s, note: saved?.note, link: saved?.link });
    wb.recalc();
    const v = wb.value(sheet, target.row, target.col);
    return typeof v === "number" && Number.isFinite(v) ? v - goal : NaN;
  };
  let best = { x: typeof saved?.v === "number" ? saved.v : 0, err: Infinity };
  let iterations = 0;
  const tryX = (x: number) => {
    iterations++;
    const e = at(x);
    if (Number.isFinite(e) && Math.abs(e) < Math.abs(best.err)) best = { x, err: e };
    return e;
  };
  try {
    let x0 = best.x;
    let e0 = tryX(x0);
    if (!Number.isFinite(e0)) throw new Error("The formula does not give a number with the cell's current value.");
    if (Math.abs(e0) <= fine) return { found: true, value: x0, result: e0 + goal, iterations };
    let x1 = x0 === 0 ? 1 : x0 * 1.01;
    let e1 = tryX(x1);
    // a bracket (values on both sides of the goal), once found, is kept and narrowed
    let lo: { x: number; e: number } | null = null;
    let hi: { x: number; e: number } | null = null;
    const bracket = (x: number, e: number) => {
      if (!Number.isFinite(e)) return;
      if (e < 0 && (!lo || Math.abs(e) < Math.abs(lo.e))) lo = { x, e };
      if (e > 0 && (!hi || Math.abs(e) < Math.abs(hi.e))) hi = { x, e };
    };
    bracket(x0, e0);
    bracket(x1, e1);
    while (iterations < maxIterations) {
      if (Number.isFinite(e1) && Math.abs(e1) <= fine) return { found: true, value: x1, result: e1 + goal, iterations };
      // no more progress to make (numbers this close are the same to a double)
      if (Math.abs(best.err) <= tolerance && Math.abs(x1 - x0) <= 1e-15 * Math.max(1, Math.abs(x1))) break;
      let next: number;
      const l = lo as { x: number; e: number } | null;
      const h = hi as { x: number; e: number } | null;
      if (!Number.isFinite(e1)) next = (x0 + x1) / 2; // the formula failed there: back off
      else if (e1 !== e0) next = x1 - (e1 * (x1 - x0)) / (e1 - e0); // the secant
      else next = x1 + (x1 - x0 || 1) * 2; // flat: step further
      // stay inside a known bracket, falling back to halving it
      if (l && h) {
        const [a, b] = l.x < h.x ? [l.x, h.x] : [h.x, l.x];
        if (!(next > a && next < b) || !Number.isFinite(next)) next = (l.x + h.x) / 2;
      } else if (!Number.isFinite(next)) next = x1 * 2 + 1;
      x0 = x1;
      e0 = e1;
      x1 = next;
      e1 = tryX(x1);
      bracket(x1, e1);
    }
    return { found: Math.abs(best.err) <= tolerance, value: best.x, result: best.err + goal, iterations };
  } finally {
    // the cell goes back as it was: the caller decides whether to keep the answer
    wb.putCell(sheet, changing.row, changing.col, saved ?? null);
    wb.recalc();
  }
}

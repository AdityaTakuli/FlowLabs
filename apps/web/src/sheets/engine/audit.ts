// Formulas → Trace Precedents and Trace Dependents: arrows from the cells a formula reads to it, and
// from a cell to the formulas that read it. Each click goes one level further, as in Excel.
import { type Area, keyCol, keyRow } from "./address";
import { CellError } from "./values";
import type { Workbook } from "./workbook";

/** A cell being traced, and how many levels each way. */
export interface Trace {
  sheet: number;
  row: number;
  col: number;
  precedents: number;
  dependents: number;
}

export interface TraceArrow {
  kind: "precedent" | "dependent";
  /** Where it starts: a cell, or a range (drawn boxed); on another sheet, an icon stands in for it. */
  from: { sheet: number; area: Area };
  to: { sheet: number; row: number; col: number };
  /** Red: what it starts from shows an error. */
  error: boolean;
}

const MAX_ARROWS = 400;
const MAX_PER_AREA = 50;

/** Trace one level further from a cell (or start tracing it). */
export function addTrace(traces: Trace[], at: { sheet: number; row: number; col: number }, way: "precedents" | "dependents"): Trace[] {
  const found = traces.find((t) => t.sheet === at.sheet && t.row === at.row && t.col === at.col);
  if (found) return traces.map((t) => (t === found ? { ...t, [way]: t[way] + 1 } : t));
  return [...traces, { ...at, precedents: way === "precedents" ? 1 : 0, dependents: way === "dependents" ? 1 : 0 }];
}

function hasError(wb: Workbook, sheet: number, area: Area): boolean {
  const s = wb.sheet(sheet);
  if (!s) return false;
  let looked = 0;
  for (let r = area.r1; r <= area.r2 && looked < 400; r++)
    for (let c = area.c1; c <= area.c2 && looked < 400; c++, looked++) if (wb.value(s, r, c) instanceof CellError) return true;
  return false;
}

/** The formula cells in an area (the next level to trace from), a few at most. */
function formulasIn(wb: Workbook, sheet: number, area: Area): { sheet: number; row: number; col: number }[] {
  const s = wb.sheet(sheet);
  if (!s) return [];
  const out: { sheet: number; row: number; col: number }[] = [];
  for (const [k, cell] of s.cells) {
    if (cell.f === undefined) continue;
    const r = keyRow(k);
    const c = keyCol(k);
    if (r >= area.r1 && r <= area.r2 && c >= area.c1 && c <= area.c2) out.push({ sheet, row: r, col: c });
    if (out.length >= MAX_PER_AREA) break;
  }
  return out;
}

/** Every arrow the traces draw. */
export function traceArrows(wb: Workbook, traces: Trace[]): TraceArrow[] {
  const out: TraceArrow[] = [];
  const seen = new Set<string>();
  const push = (a: TraceArrow) => {
    const id = `${a.kind}|${a.from.sheet}:${a.from.area.r1}:${a.from.area.c1}:${a.from.area.r2}:${a.from.area.c2}|${a.to.sheet}:${a.to.row}:${a.to.col}`;
    if (seen.has(id) || out.length >= MAX_ARROWS) return false;
    seen.add(id);
    out.push(a);
    return true;
  };
  for (const t of traces) {
    let frontier = [{ sheet: t.sheet, row: t.row, col: t.col }];
    const visited = new Set<string>();
    for (let level = 0; level < t.precedents && frontier.length; level++) {
      const next: typeof frontier = [];
      for (const cell of frontier) {
        const s = wb.sheet(cell.sheet);
        if (!s || visited.has(`${cell.sheet}:${cell.row}:${cell.col}`)) continue;
        visited.add(`${cell.sheet}:${cell.row}:${cell.col}`);
        for (const p of wb.precedentsOf(s, cell.row, cell.col)) {
          push({ kind: "precedent", from: p, to: cell, error: hasError(wb, p.sheet, p.area) });
          next.push(...formulasIn(wb, p.sheet, p.area));
        }
      }
      frontier = next;
    }
    frontier = [{ sheet: t.sheet, row: t.row, col: t.col }];
    visited.clear();
    for (let level = 0; level < t.dependents && frontier.length; level++) {
      const next: typeof frontier = [];
      for (const cell of frontier) {
        const s = wb.sheet(cell.sheet);
        if (!s || visited.has(`${cell.sheet}:${cell.row}:${cell.col}`)) continue;
        visited.add(`${cell.sheet}:${cell.row}:${cell.col}`);
        const error = wb.value(s, cell.row, cell.col) instanceof CellError;
        for (const d of wb.dependentsOf(s, cell.row, cell.col)) {
          push({ kind: "dependent", from: { sheet: cell.sheet, area: { r1: cell.row, c1: cell.col, r2: cell.row, c2: cell.col } }, to: d, error });
          next.push(d);
        }
      }
      frontier = next;
    }
  }
  return out;
}

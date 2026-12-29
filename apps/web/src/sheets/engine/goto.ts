// Go To Special (Ctrl+G → Special…): select the cells of one kind — blanks, constants, formulas,
// notes, differences in a row or column, precedents, visible cells and so on — within the
// selection, or on the whole sheet when one cell is selected, as Excel does.
import { type Area, key, keyCol, keyRow } from "./address";
import { shiftFormula } from "./parser";
import { CellError } from "./values";
import { normalizeFormula, type Sheet, type Workbook } from "./workbook";

export type SpecialKind =
  | "notes" | "constants" | "formulas" | "blanks" | "region" | "array" | "row-differences" | "column-differences"
  | "precedents" | "dependents" | "last" | "visible" | "conditional" | "validation";

export interface ValueTypes {
  numbers: boolean;
  text: boolean;
  logicals: boolean;
  errors: boolean;
}

export interface SpecialOptions {
  kind: SpecialKind;
  /** Constants and formulas: which kinds of value. */
  types?: ValueTypes;
  /** Precedents and dependents: every level, not just the direct ones. */
  allLevels?: boolean;
  /** Conditional formats and data validation: only cells with the same ones as the active cell. */
  same?: boolean;
}

export interface SpecialSelection {
  active: { row: number; col: number };
  ranges: Area[];
}

/** Areas covering a set of cells: runs along each row, joined with the same runs in the rows below. */
export function areasOf(cells: Iterable<number>, limit = 10_000): Area[] {
  const byRow = new Map<number, number[]>();
  for (const k of cells) {
    const list = byRow.get(keyRow(k)) ?? [];
    list.push(keyCol(k));
    byRow.set(keyRow(k), list);
  }
  const open = new Map<string, Area>();
  const out: Area[] = [];
  for (const row of [...byRow.keys()].sort((a, b) => a - b)) {
    const cols = byRow.get(row)!.sort((a, b) => a - b);
    const runs: [number, number][] = [];
    for (const c of cols) {
      const last = runs[runs.length - 1];
      if (last && c === last[1] + 1) last[1] = c;
      else if (!last || c !== last[1]) runs.push([c, c]);
    }
    const next = new Map<string, Area>();
    for (const [c1, c2] of runs) {
      const id = `${c1}:${c2}`;
      const area = open.get(id);
      if (area && area.r2 === row - 1) {
        area.r2 = row;
        next.set(id, area);
        open.delete(id);
      } else {
        const fresh = { r1: row, c1, r2: row, c2 };
        out.push(fresh);
        next.set(id, fresh);
      }
    }
    open.clear();
    for (const [id, a] of next) open.set(id, a);
    if (out.length > limit) break;
  }
  return out.slice(0, limit);
}

const ALL: ValueTypes = { numbers: true, text: true, logicals: true, errors: true };

/** The cells Go To Special selects; throws "No cells were found." when there are none. */
export function goToSpecial(wb: Workbook, sheet: Sheet, sel: SpecialSelection, opts: SpecialOptions, region: (row: number, col: number) => Area): Area[] {
  const { rows, cols } = wb.bounds(sheet);
  const single = sel.ranges.length === 1 && sel.ranges[0]!.r1 === sel.ranges[0]!.r2 && sel.ranges[0]!.c1 === sel.ranges[0]!.c2;
  const used: Area = { r1: 0, c1: 0, r2: Math.max(0, rows - 1), c2: Math.max(0, cols - 1) };
  // the selection, held to the part of the sheet in use (a whole column means its used rows)
  const clip = (a: Area): Area | null => {
    const out = { r1: a.r1, c1: a.c1, r2: Math.min(a.r2, used.r2), c2: Math.min(a.c2, used.c2) };
    return out.r1 <= out.r2 && out.c1 <= out.c2 ? out : null;
  };
  const scope = single ? [used] : sel.ranges.map(clip).filter((a): a is Area => a !== null);
  const inScope = (r: number, c: number) => scope.some((a) => r >= a.r1 && r <= a.r2 && c >= a.c1 && c <= a.c2);
  const found = new Set<number>();
  const types = opts.types ?? ALL;
  const typeOk = (v: unknown) =>
    v instanceof CellError ? types.errors : typeof v === "number" ? types.numbers : typeof v === "string" ? types.text : typeof v === "boolean" ? types.logicals : false;
  // the cells with something in them, within the scope (faster than every cell of a big area)
  const filledInScope = () => [...sheet.cells.keys()].filter((k) => inScope(keyRow(k), keyCol(k)));
  const each = (fn: (r: number, c: number) => void) => {
    for (const a of scope) for (let r = a.r1; r <= a.r2 && r - a.r1 < 1_000_000; r++) for (let c = a.c1; c <= a.c2; c++) fn(r, c);
  };
  const isBlank = (r: number, c: number) => {
    const cell = sheet.cells.get(key(r, c));
    return (!cell || (cell.f === undefined && cell.v === null)) && !sheet.spillOf.has(key(r, c));
  };
  const active = sel.active;
  switch (opts.kind) {
    case "notes":
      for (const k of filledInScope()) if (sheet.cells.get(k)!.note) found.add(k);
      break;
    case "constants":
      for (const k of filledInScope()) {
        const cell = sheet.cells.get(k)!;
        if (cell.f === undefined && cell.v !== null && typeOk(cell.v)) found.add(k);
      }
      break;
    case "formulas":
      for (const k of filledInScope()) {
        const cell = sheet.cells.get(k)!;
        if (cell.f !== undefined && typeOk(wb.value(sheet, keyRow(k), keyCol(k)))) found.add(k);
      }
      break;
    case "blanks":
      each((r, c) => {
        if (isBlank(r, c)) found.add(key(r, c));
      });
      break;
    case "region":
      return [region(active.row, active.col)];
    case "array": {
      const k = key(active.row, active.col);
      const anchor = sheet.spills.has(k) ? k : sheet.spillOf.get(k);
      const area = anchor === undefined ? undefined : sheet.spills.get(anchor);
      if (!area) throw new Error("The active cell isn't in an array (a formula's spilled results).");
      return [area];
    }
    case "row-differences":
    case "column-differences": {
      // each row (column) against its cell in the active cell's column (row): a different value,
      // or a formula that isn't the same formula moved along
      const rowWise = opts.kind === "row-differences";
      const content = (r: number, c: number, asIf: { r: number; c: number }) => {
        const cell = sheet.cells.get(key(r, c));
        if (cell?.f !== undefined) return "=" + normalizeFormula(shiftFormula(cell.f, asIf.r - r, asIf.c - c));
        const v = wb.value(sheet, r, c);
        return v instanceof CellError ? v.code : JSON.stringify(v);
      };
      const areas = single ? [region(active.row, active.col)] : scope;
      for (const a of areas)
        for (let r = a.r1; r <= a.r2; r++)
          for (let c = a.c1; c <= a.c2; c++) {
            const ref = rowWise ? { r, c: active.col } : { r: active.row, c };
            if (ref.r === r && ref.c === c) continue;
            if (content(r, c, ref) !== content(ref.r, ref.c, ref)) found.add(key(r, c));
          }
      break;
    }
    case "precedents":
    case "dependents": {
      // the selected cells' direct ones, or all levels; on this sheet
      const start = single ? [key(active.row, active.col)] : sel.ranges.flatMap((a) => {
        const out: number[] = [];
        const c = clip(a);
        if (c) for (let r = c.r1; r <= c.r2; r++) for (let cc = c.c1; cc <= c.c2; cc++) out.push(key(r, cc));
        return out;
      });
      const seen = new Set<number>(start);
      let level = start;
      while (level.length) {
        const next: number[] = [];
        for (const k of level) {
          const r = keyRow(k);
          const c = keyCol(k);
          const more: number[] = [];
          if (opts.kind === "precedents") {
            for (const p of wb.precedentsOf(sheet, r, c))
              if (p.sheet === sheet.uid)
                for (let rr = p.area.r1; rr <= Math.min(p.area.r2, used.r2); rr++) for (let cc = p.area.c1; cc <= Math.min(p.area.c2, used.c2); cc++) more.push(key(rr, cc));
          } else for (const d of wb.dependentsOf(sheet, r, c)) if (d.sheet === sheet.uid) more.push(key(d.row, d.col));
          for (const m of more)
            if (!seen.has(m)) {
              seen.add(m);
              found.add(m);
              next.push(m);
            }
        }
        if (!opts.allLevels || found.size > 200_000) break;
        level = next;
      }
      break;
    }
    case "last":
      if (!rows || !cols) throw new Error("No cells were found.");
      return [{ r1: rows - 1, c1: cols - 1, r2: rows - 1, c2: cols - 1 }];
    case "visible": {
      each((r, c) => {
        if (!sheet.hiddenRows.has(r) && !sheet.filterHidden.has(r) && !sheet.hiddenCols.has(c)) found.add(key(r, c));
      });
      break;
    }
    case "conditional":
    case "validation": {
      const list = opts.kind === "conditional" ? sheet.conditionals : sheet.validations;
      const at = (a: Area, r: number, c: number) => r >= a.r1 && r <= a.r2 && c >= a.c1 && c <= a.c2;
      const mine = list.filter((x) => at(x.area, active.row, active.col));
      if (opts.same && !mine.length) throw new Error(opts.kind === "conditional" ? "The active cell has no conditional formats." : "The active cell has no data validation.");
      const pick = opts.same ? mine : list;
      // the whole sheet for these, as in Excel, unless cells are selected
      for (const x of pick)
        for (let r = x.area.r1; r <= Math.min(x.area.r2, used.r2); r++)
          for (let c = x.area.c1; c <= Math.min(x.area.c2, used.c2); c++) if (single || inScope(r, c)) found.add(key(r, c));
      break;
    }
  }
  if (!found.size) throw new Error("No cells were found.");
  return areasOf(found);
}

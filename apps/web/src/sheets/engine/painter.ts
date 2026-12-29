// Format Painter: take the look of some cells (their styles, merged cells and conditional formats;
// whole rows' heights, whole columns' widths) and paint it onto other cells, repeating it to fill a
// bigger selection, as Excel does. Values, formulas, notes and validation rules stay as they are.
import { type Area, key, MAX_COLS, MAX_ROWS } from "./address";
import { uid } from "./features";
import { shiftFormula } from "./parser";
import type { Conditional, Sheet, Style, Workbook } from "./workbook";

export interface FormatClip {
  /** Where it was taken from (its sheet's uid and area). */
  sheet: number;
  area: Area;
  rows: number;
  cols: number;
  /** Each cell's style, by row then column. */
  styles: (Style | null)[][];
  /** Merged cells inside it, relative to its top-left cell. */
  merges: Area[];
  /** Its conditional formats: areas relative to its top-left, formulas written for those areas. */
  rules: Conditional[];
  heights?: (number | undefined)[];
  widths?: (number | undefined)[];
}

/** Copy the formats of an area (the used part of whole rows and columns). */
export function copyFormats(wb: Workbook, sheet: Sheet, area: Area): FormatClip {
  const { rows, cols } = wb.bounds(sheet);
  const wholeRows = area.c1 === 0 && area.c2 >= MAX_COLS - 1;
  const wholeCols = area.r1 === 0 && area.r2 >= MAX_ROWS - 1;
  const a: Area = { ...area, r2: Math.min(area.r2, Math.max(area.r1, rows - 1)), c2: Math.min(area.c2, Math.max(area.c1, cols - 1)) };
  const h = a.r2 - a.r1 + 1;
  const w = a.c2 - a.c1 + 1;
  const styles: (Style | null)[][] = [];
  for (let r = 0; r < h; r++) {
    const line: (Style | null)[] = [];
    for (let c = 0; c < w; c++) {
      const s = sheet.cells.get(key(a.r1 + r, a.c1 + c))?.s;
      line.push(s ? { ...wb.style(s) } : null);
    }
    styles.push(line);
  }
  const inside = (m: Area) => m.r1 >= a.r1 && m.r2 <= a.r2 && m.c1 >= a.c1 && m.c2 <= a.c2;
  const merges = sheet.merges.filter(inside).map((m) => ({ r1: m.r1 - a.r1, c1: m.c1 - a.c1, r2: m.r2 - a.r1, c2: m.c2 - a.c1 }));
  const rules: Conditional[] = [];
  for (const rule of sheet.conditionals) {
    const r1 = Math.max(rule.area.r1, a.r1);
    const r2 = Math.min(rule.area.r2, a.r2);
    const c1 = Math.max(rule.area.c1, a.c1);
    const c2 = Math.min(rule.area.c2, a.c2);
    if (r1 > r2 || c1 > c2) continue;
    // a rule's formula is written for its top-left cell: rewrite it for the part copied
    const formula = rule.formula === undefined ? undefined : shiftFormula(rule.formula.replace(/^=/, ""), r1 - rule.area.r1, c1 - rule.area.c1);
    rules.push({ ...rule, area: { r1: r1 - a.r1, c1: c1 - a.c1, r2: r2 - a.r1, c2: c2 - a.c1 }, formula });
  }
  const clip: FormatClip = { sheet: sheet.uid, area: a, rows: h, cols: w, styles, merges, rules };
  if (wholeRows) clip.heights = Array.from({ length: h }, (_, i) => sheet.rowHeights.get(a.r1 + i));
  if (wholeCols) clip.widths = Array.from({ length: w }, (_, i) => sheet.colWidths.get(a.c1 + i));
  return clip;
}

/** The cells a paint covers: the clip's size from a single cell, or the whole (bigger) selection. */
export function paintArea(wb: Workbook, sheet: Sheet, target: Area, clip: FormatClip): Area {
  const { rows, cols } = wb.bounds(sheet);
  let r2 = Math.max(target.r2, target.r1 + clip.rows - 1);
  let c2 = Math.max(target.c2, target.c1 + clip.cols - 1);
  // whole rows and columns: as far as the sheet is used (and a little past it), as Format cells does
  if (r2 - target.r1 > 100_000) r2 = Math.max(target.r1 + clip.rows - 1, Math.min(r2, Math.max(rows, target.r1 + 1) + 2000));
  if (c2 - target.c1 > 1000) c2 = Math.max(target.c1 + clip.cols - 1, Math.min(c2, Math.max(cols, target.c1 + 1) + 200));
  return { r1: target.r1, c1: target.c1, r2: Math.min(MAX_ROWS - 1, r2), c2: Math.min(MAX_COLS - 1, c2) };
}

/** Paint copied formats onto a selection; returns the area painted. */
export function paintFormats(wb: Workbook, sheet: Sheet, target: Area, clip: FormatClip): Area {
  const area = paintArea(wb, sheet, target, clip);
  wb.transact("Format Painter", () => {
    for (let r = area.r1; r <= area.r2; r++)
      for (let c = area.c1; c <= area.c2; c++) {
        const st = clip.styles[(r - area.r1) % clip.rows]![(c - area.c1) % clip.cols]!;
        const cell = sheet.cells.get(key(r, c));
        // on a protected sheet each cell keeps its own lock (painting can't unlock cells)
        const own = sheet.protection ? wb.style(cell?.s) : null;
        const look = own ? { ...st, unlocked: own.unlocked, hideFormula: own.hideFormula } : st;
        const id = look && Object.values(look).some((v) => v !== undefined) ? wb.styleId(look) : 0;
        if ((cell?.s ?? 0) === id) continue;
        wb.putCell(sheet, r, c, cell ? { ...cell, v: cell.f !== undefined ? null : cell.v, s: id || undefined } : { v: null, s: id });
      }
    // tiles: the clip repeated across the area (cut off at its edges)
    const tiles: { r: number; c: number }[] = [];
    for (let r = area.r1; r <= area.r2; r += clip.rows) for (let c = area.c1; c <= area.c2; c += clip.cols) tiles.push({ r, c });
    const within = (m: Area) => m.r1 >= area.r1 && m.r2 <= area.r2 && m.c1 >= area.c1 && m.c2 <= area.c2;
    const overlaps = (m: Area) => m.r1 <= area.r2 && area.r1 <= m.r2 && m.c1 <= area.c2 && area.c1 <= m.c2;
    // merged cells: the area's own go, the clip's come. Values under a merge stay in their cells
    // (only the top-left one shows), so painting never deletes anything.
    if (sheet.merges.some(overlaps) || clip.merges.length) {
      const placed: Area[] = [];
      for (const t of tiles.slice(0, 5000))
        for (const m of clip.merges) {
          const at = { r1: t.r + m.r1, c1: t.c + m.c1, r2: t.r + m.r2, c2: t.c + m.c2 };
          if (within(at)) placed.push(at);
        }
      wb.setSheetProp(sheet, "merges", [...sheet.merges.filter((m) => !overlaps(m)), ...placed]);
    }
    // conditional formats: one rule per tile (or one over everything, when there are very many tiles)
    if (clip.rules.length) {
      const added: Conditional[] = [];
      const many = tiles.length > 200;
      for (const rule of clip.rules) {
        const place = (t: { r: number; c: number }, whole: boolean): Conditional | null => {
          const a = whole ? { r1: area.r1 + rule.area.r1, c1: area.c1 + rule.area.c1, r2: area.r2, c2: area.c2 } : { r1: t.r + rule.area.r1, c1: t.c + rule.area.c1, r2: Math.min(area.r2, t.r + rule.area.r2), c2: Math.min(area.c2, t.c + rule.area.c2) };
          if (a.r1 > a.r2 || a.c1 > a.c2) return null;
          const formula = rule.formula === undefined ? undefined : shiftFormula(rule.formula, a.r1 - (clip.area.r1 + rule.area.r1), a.c1 - (clip.area.c1 + rule.area.c1));
          return { ...rule, id: uid(), area: a, formula };
        };
        if (many) {
          const one = place(tiles[0]!, true);
          if (one) added.push(one);
        } else for (const t of tiles) {
          const one = place(t, false);
          if (one) added.push(one);
        }
      }
      wb.setSheetProp(sheet, "conditionals", [...sheet.conditionals, ...added]);
    }
    if (clip.heights && clip.heights.some((h) => h !== undefined)) {
      const next = new Map(sheet.rowHeights);
      for (let r = area.r1; r <= Math.min(area.r2, area.r1 + 100_000); r++) {
        const h = clip.heights[(r - area.r1) % clip.rows];
        if (h === undefined) next.delete(r);
        else next.set(r, h);
      }
      wb.setSheetProp(sheet, "rowHeights", next);
    }
    if (clip.widths && clip.widths.some((w) => w !== undefined)) {
      const next = new Map(sheet.colWidths);
      for (let c = area.c1; c <= area.c2; c++) {
        const w = clip.widths[(c - area.c1) % clip.cols];
        if (w === undefined) next.delete(c);
        else next.set(c, w);
      }
      wb.setSheetProp(sheet, "colWidths", next);
    }
  });
  return area;
}

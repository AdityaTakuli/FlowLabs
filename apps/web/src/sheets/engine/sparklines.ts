// Sparklines: small charts drawn inside cells (Excel's Insert → Sparklines). Which values each one
// draws, its scale, the shape to draw, and making a group from a data range and a location range.
import { type Area, key } from "./address";
import { uid } from "./features";
import type { Sheet, Sparkline, SparklineGroup, Workbook } from "./workbook";

export const SPARK_COLOR = "#4472c4";
export const SPARK_POINT = "#ed7d31";

const indexes = new WeakMap<SparklineGroup[], Map<number, { group: SparklineGroup; item: Sparkline }>>();

/** Every sparkline on a sheet, by the cell it is drawn in. */
export function sparklineIndex(sheet: Sheet): Map<number, { group: SparklineGroup; item: Sparkline }> {
  let found = indexes.get(sheet.sparklines);
  if (!found) {
    found = new Map();
    for (const group of sheet.sparklines) for (const item of group.items) found.set(key(item.row, item.col), { group, item });
    indexes.set(sheet.sparklines, found);
  }
  return found;
}

export function sparklineAt(sheet: Sheet, row: number, col: number): { group: SparklineGroup; item: Sparkline } | undefined {
  return sheet.sparklines.length ? sparklineIndex(sheet).get(key(row, col)) : undefined;
}

/** The sheet a sparkline's data is on (null when that sheet was deleted). */
export function sparklineSource(wb: Workbook, owner: Sheet, item: Sparkline): Sheet | null {
  return item.sheet === undefined ? owner : (wb.sheet(item.sheet) ?? null);
}

/** The numbers a sparkline draws, in order; null for an empty cell (or text). Hidden rows and
 * columns are left out unless the group shows them, as in Excel. */
export function sparklineValues(wb: Workbook, owner: Sheet, group: SparklineGroup, item: Sparkline): (number | null)[] | null {
  const src = sparklineSource(wb, owner, item);
  if (!src) return null;
  const out: (number | null)[] = [];
  const a = item.data;
  const byRow = a.r1 === a.r2 && a.c1 !== a.c2;
  const count = byRow ? a.c2 - a.c1 + 1 : a.r2 - a.r1 + 1;
  for (let i = 0; i < Math.min(count, 10_000); i++) {
    const r = byRow ? a.r1 : a.r1 + i;
    const c = byRow ? a.c1 + i : a.c1;
    if (!group.hidden && (src.hiddenRows.has(r) || src.filterHidden.has(r) || src.hiddenCols.has(c))) continue;
    const v = wb.value(src, r, c);
    out.push(typeof v === "number" && Number.isFinite(v) ? v : group.empty === "zero" ? 0 : null);
  }
  return out;
}

function range(values: (number | null)[]): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values)
    if (v !== null) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
  return min === Infinity ? null : { min, max };
}

/** The vertical scale: the sparkline's own lowest and highest values, the group's, or set numbers.
 * `cache` keeps each group's range for one redraw. */
export function sparklineScale(wb: Workbook, owner: Sheet, group: SparklineGroup, values: (number | null)[], cache?: Map<string, { min: number; max: number }>): { min: number; max: number } {
  const own = range(values) ?? { min: 0, max: 0 };
  let groupRange: { min: number; max: number } | null = cache?.get(group.id) ?? null;
  const ofGroup = () => {
    if (!groupRange) {
      groupRange = { min: Infinity, max: -Infinity };
      for (const item of group.items) {
        const r = range(sparklineValues(wb, owner, group, item) ?? []);
        if (r) groupRange = { min: Math.min(groupRange.min, r.min), max: Math.max(groupRange.max, r.max) };
      }
      if (groupRange.min === Infinity) groupRange = { min: 0, max: 0 };
      cache?.set(group.id, groupRange);
    }
    return groupRange;
  };
  const min = typeof group.min === "number" ? group.min : group.min === "group" ? ofGroup().min : own.min;
  const max = typeof group.max === "number" ? group.max : group.max === "group" ? ofGroup().max : own.max;
  return { min, max: Math.max(min, max) };
}

export interface SparkShape {
  /** Line pieces (a gap breaks the line), in pixels inside the cell's box. */
  lines: [number, number][][];
  bars: { x: number; y: number; w: number; h: number; color: string }[];
  points: { x: number; y: number; color: string }[];
  /** Where the axis is drawn, when it is shown and zero is in range. */
  axis: number | null;
}

/** What to draw for a sparkline in a box w×h pixels. */
export function sparklineShape(values: (number | null)[], group: SparklineGroup, scale: { min: number; max: number }, w: number, h: number): SparkShape {
  const shape: SparkShape = { lines: [], bars: [], points: [], axis: null };
  const vals = group.rtl ? [...values].reverse() : values;
  const n = vals.length;
  const finite = vals.flatMap((v, i) => (v === null ? [] : [i]));
  if (!n || !finite.length) return shape;
  const { min, max } = scale;
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const y = (v: number) => (max === min ? h / 2 : h - ((clamp(v) - min) / (max - min)) * h);
  const numbers = finite.map((i) => vals[i]!);
  const high = Math.max(...numbers);
  const low = Math.min(...numbers);
  const firstAt = finite[0]!;
  const lastAt = finite[finite.length - 1]!;
  const series = group.color || SPARK_COLOR;
  /** A marked point's colour, or undefined when it is not marked. */
  const mark = (i: number, v: number): string | undefined => {
    if (group.high && v === high) return group.highColor ?? SPARK_POINT;
    if (group.low && v === low) return group.lowColor ?? SPARK_POINT;
    if (group.first && i === firstAt) return group.firstColor ?? SPARK_POINT;
    if (group.last && i === lastAt) return group.lastColor ?? SPARK_POINT;
    if (group.negative && v < 0) return group.negativeColor ?? SPARK_POINT;
    return undefined;
  };
  if (group.kind === "line") {
    const x = (i: number) => (n === 1 ? w / 2 : (i / (n - 1)) * w);
    let piece: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const v = vals[i];
      if (v === null || v === undefined) {
        if (group.empty !== "span" && piece.length) {
          shape.lines.push(piece);
          piece = [];
        }
        continue;
      }
      piece.push([x(i), y(v)]);
      const color = mark(i, v) ?? (group.markers ? (group.markerColor ?? series) : undefined);
      if (color) shape.points.push({ x: x(i), y: y(v), color });
    }
    if (piece.length) shape.lines.push(piece);
    if (group.axis && min <= 0 && max >= 0) shape.axis = y(0);
    return shape;
  }
  const slot = w / n;
  const bw = Math.max(1, Math.floor(slot * 0.75));
  if (group.kind === "column") {
    // columns grow from zero, or from the edge of the scale when zero is outside it
    const base = y(min > 0 ? min : max < 0 ? max : 0);
    for (let i = 0; i < n; i++) {
      const v = vals[i];
      if (v === null || v === undefined) continue;
      const top = max === min ? 0 : y(v);
      const y1 = Math.min(top, base);
      shape.bars.push({ x: i * slot + (slot - bw) / 2, y: max === min ? h / 2 : y1, w: bw, h: max === min ? h / 2 : Math.max(1, Math.abs(base - top)), color: mark(i, v) ?? series });
    }
    if (group.axis && min <= 0 && max >= 0) shape.axis = y(0);
    return shape;
  }
  // win/loss: the same height up for a win, down for a loss, nothing for zero
  const mid = h / 2;
  for (let i = 0; i < n; i++) {
    const v = vals[i];
    if (!v) continue;
    shape.bars.push({ x: i * slot + (slot - bw) / 2, y: v > 0 ? 0 : mid + 1, w: bw, h: Math.max(1, mid - 1), color: mark(i, v) ?? series });
  }
  if (group.axis) shape.axis = mid;
  return shape;
}

/** A new group of sparklines: one for each row (or column) of the data, in the location's cells,
 * as Excel's Create Sparklines does. Throws a message for the person when the two do not fit. */
export function makeSparklines(kind: SparklineGroup["kind"], owner: Sheet, data: Area, dataSheet: Sheet, location: Area): SparklineGroup {
  const locRows = location.r2 - location.r1 + 1;
  const locCols = location.c2 - location.c1 + 1;
  if (locRows > 1 && locCols > 1) throw new Error("The location must be one row or one column of cells.");
  const count = locRows * locCols;
  const rows = data.r2 - data.r1 + 1;
  const cols = data.c2 - data.c1 + 1;
  const cells = Array.from({ length: count }, (_, i) => (locCols === 1 ? { row: location.r1 + i, col: location.c1 } : { row: location.r1, col: location.c1 + i }));
  const sheet = dataSheet === owner ? undefined : dataSheet.uid;
  let items: Sparkline[];
  const byRows = () => cells.map((cell, i) => ({ ...cell, data: { r1: data.r1 + i, r2: data.r1 + i, c1: data.c1, c2: data.c2 }, sheet }));
  const byCols = () => cells.map((cell, i) => ({ ...cell, data: { r1: data.r1, r2: data.r2, c1: data.c1 + i, c2: data.c1 + i }, sheet }));
  if (count === 1) {
    if (rows !== 1 && cols !== 1) throw new Error(`One cell draws one row or one column of data, and this data has ${rows} rows and ${cols} columns. Choose a location with a cell for each row, such as one column beside the data.`);
    items = [{ ...cells[0]!, data, sheet }];
  } else if (locCols === 1 ? rows === count : cols === count) items = locCols === 1 ? byRows() : byCols();
  else if (rows === count) items = byRows();
  else if (cols === count) items = byCols();
  else throw new Error(`The data has ${rows} ${rows === 1 ? "row" : "rows"} and ${cols} ${cols === 1 ? "column" : "columns"}, so the location needs ${rows === cols ? rows : `${rows} or ${cols}`} cells, one for each. It has ${count}.`);
  return {
    id: uid(), kind, items, color: SPARK_COLOR, negativeColor: SPARK_POINT, markerColor: SPARK_COLOR,
    highColor: SPARK_POINT, lowColor: SPARK_POINT, firstColor: SPARK_POINT, lastColor: SPARK_POINT,
    negative: kind === "winloss" ? true : undefined,
  };
}

/** Add a group, replacing sparklines already in its cells. */
export function insertSparklines(wb: Workbook, sheet: Sheet, group: SparklineGroup) {
  const taken = new Set(group.items.map((it) => key(it.row, it.col)));
  wb.transact("Insert sparklines", () => {
    const rest = sheet.sparklines.flatMap((g) => {
      const items = g.items.filter((it) => !taken.has(key(it.row, it.col)));
      return items.length ? [{ ...g, items }] : [];
    });
    wb.setSheetProp(sheet, "sparklines", [...rest, group]);
  });
}

/** Replace a group's look (or its sparklines) by id. */
export function updateSparklines(wb: Workbook, sheet: Sheet, group: SparklineGroup) {
  wb.transact("Edit sparklines", () => wb.setSheetProp(sheet, "sparklines", sheet.sparklines.map((g) => (g.id === group.id ? group : g))));
}

/** Remove a whole group, or just the sparkline in one cell. */
export function removeSparklines(wb: Workbook, sheet: Sheet, id: string, only?: { row: number; col: number }) {
  wb.transact("Clear sparklines", () =>
    wb.setSheetProp(sheet, "sparklines", sheet.sparklines.flatMap((g) => {
      if (g.id !== id) return [g];
      if (!only) return [];
      const items = g.items.filter((it) => it.row !== only.row || it.col !== only.col);
      return items.length ? [{ ...g, items }] : [];
    })),
  );
}

/** The cells a group draws in, as a range when they are one (for the dialog). */
export function sparklineCells(group: SparklineGroup): Area {
  const rows = group.items.map((it) => it.row);
  const cols = group.items.map((it) => it.col);
  return { r1: Math.min(...rows), r2: Math.max(...rows), c1: Math.min(...cols), c2: Math.max(...cols) };
}

/** The data a group draws, as one range when its sparklines' data are side by side. */
export function sparklineData(group: SparklineGroup): Area {
  const a = group.items.map((it) => it.data);
  return { r1: Math.min(...a.map((x) => x.r1)), r2: Math.max(...a.map((x) => x.r2)), c1: Math.min(...a.map((x) => x.c1)), c2: Math.max(...a.map((x) => x.c2)) };
}

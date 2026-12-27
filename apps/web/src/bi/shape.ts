// A chart result (rows from core/bi.py) shaped for drawing: categories and series for bars and lines,
// slices, a heatmap's cells, points. The engine already grouped, summed and ordered the rows.
import { valueLabel, type ChartResult, type ResultColumn } from "./spec";

export const SERIES_COLOURS = ["var(--c-blue)", "var(--signal)", "var(--c-green)", "var(--c-purple)", "var(--c-cyan)", "var(--c-pink)", "var(--c-olive)", "var(--c-indigo)", "var(--c-brown)", "var(--c-grey)", "var(--c-orange)", "var(--c-red)"];
export const MAX_SERIES = 12;
export const MAX_SLICES = 9;

export interface Category {
  value: unknown;
  label: string;
}

export interface SeriesData {
  key: string;
  name: string;
  /** The colour dimension's value this series is, when colour splits the measure. */
  value?: unknown;
  colour: string;
  values: (number | null)[];
}

export interface Shaped {
  categories: Category[];
  series: SeriesData[];
  /** The column on the category axis. */
  axis: ResultColumn | null;
  /** The column that splits series, when colour holds a category. */
  split: ResultColumn | null;
  /** The measure the values are (the first, when colour splits). */
  measures: ResultColumn[];
  hiddenSeries: number;
}

export function columnsByKey(result: ChartResult): Map<string, { column: ResultColumn; index: number }> {
  return new Map(result.columns.map((column, index) => [column.key, { column, index }]));
}

const asNumber = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const keyOf = (v: unknown) => (v === null || v === undefined ? "\u0000null" : typeof v === "string" ? `s${v}` : `v${String(v)}`);

/** Categories along X (or the colour field without X), series from the measures or colour values. */
export function shapeSeries(result: ChartResult): Shaped {
  const cols = columnsByKey(result);
  const axis = cols.get("x")?.column.role === "dimension" ? cols.get("x")! : cols.get("color")?.column.role === "dimension" ? cols.get("color")! : null;
  const colour = cols.get("color");
  const split = colour && colour.column.role === "dimension" && axis && axis.column.key !== "color" ? colour : null;
  const measures = result.columns.filter((c) => c.role === "measure" && c.key.startsWith("y"));
  const rawValues = !measures.length ? result.columns.filter((c) => c.key.startsWith("y")) : measures;
  const categories: Category[] = [];
  const at = new Map<string, number>();
  for (const row of result.rows) {
    const value = axis ? row[axis.index] : null;
    const k = keyOf(value);
    if (!at.has(k)) {
      at.set(k, categories.length);
      categories.push({ value, label: axis ? valueLabel(value, axis.column) : "" });
    }
  }
  if (!axis && result.rows.length) {
    categories.length = 0;
    categories.push({ value: null, label: "" });
    at.set(keyOf(null), 0);
  }
  if (split && rawValues[0]) {
    const measure = cols.get(rawValues[0].key)!;
    const totals = new Map<string, { value: unknown; total: number; values: (number | null)[] }>();
    for (const row of result.rows) {
      const sv = row[split.index];
      const k = keyOf(sv);
      let entry = totals.get(k);
      if (!entry) {
        entry = { value: sv, total: 0, values: categories.map(() => null) };
        totals.set(k, entry);
      }
      const v = asNumber(row[measure.index]);
      const i = at.get(keyOf(axis ? row[axis.index] : null)) ?? 0;
      entry.values[i] = v === null ? entry.values[i] ?? null : (entry.values[i] ?? 0) + v;
      entry.total += Math.abs(v ?? 0);
    }
    const all = [...totals.values()];
    const kept = all.length > MAX_SERIES ? [...all].sort((a, b) => b.total - a.total).slice(0, MAX_SERIES) : all;
    const keep = new Set(kept);
    const series = all.filter((e) => keep.has(e)).map((e, i) => ({
      key: `c${i}`,
      name: valueLabel(e.value, split.column),
      value: e.value,
      colour: SERIES_COLOURS[i % SERIES_COLOURS.length]!,
      values: e.values,
    }));
    return { categories, series, axis: axis?.column ?? null, split: split.column, measures: [measure.column], hiddenSeries: all.length - kept.length };
  }
  const series = rawValues.map((m, i) => {
    const index = cols.get(m.key)!.index;
    const values: (number | null)[] = categories.map(() => null);
    for (const row of result.rows) {
      const ci = at.get(keyOf(axis ? row[axis.index] : null)) ?? 0;
      const v = asNumber(row[index]);
      if (v !== null) values[ci] = (values[ci] ?? 0) + v;
    }
    return { key: m.key, name: m.label, colour: SERIES_COLOURS[i % SERIES_COLOURS.length]!, values };
  });
  return { categories, series, axis: axis?.column ?? null, split: null, measures: rawValues, hiddenSeries: 0 };
}

export interface Slice {
  value: unknown;
  label: string;
  amount: number;
  colour: string;
  other?: boolean;
}

/** Slices for a donut, largest first; past MAX_SLICES the rest join "Other" (sums and counts only). */
export function shapeSlices(result: ChartResult): { slices: Slice[]; measure: ResultColumn | null; category: ResultColumn | null } {
  const shaped = shapeSeries(result);
  const first = shaped.series[0];
  if (!first || !shaped.axis) return { slices: [], measure: shaped.measures[0] ?? null, category: shaped.axis };
  const items = shaped.categories
    .map((c, i) => ({ value: c.value, label: c.label, amount: first.values[i] ?? 0 }))
    .filter((s) => s.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  const measure = shaped.measures[0] ?? null;
  const additive = !measure || measure.agg === "sum" || measure.agg === "count";
  let slices = items;
  if (items.length > MAX_SLICES && additive) {
    const rest = items.slice(MAX_SLICES - 1);
    slices = [...items.slice(0, MAX_SLICES - 1), { value: undefined, label: `Other (${rest.length})`, amount: rest.reduce((a, s) => a + s.amount, 0) }];
  }
  return {
    slices: slices.map((s, i) => ({ ...s, colour: s.value === undefined ? "var(--c-grey)" : SERIES_COLOURS[i % SERIES_COLOURS.length]!, other: s.value === undefined })),
    measure,
    category: shaped.axis,
  };
}

/** A heatmap from X and Y categories with a measure on colour, or X and colour categories with a
    measure on Y. */
export function shapeHeat(result: ChartResult): { rows: Category[]; columns: Category[]; matrix: number[][]; present: boolean[][]; measure: ResultColumn | null; rowColumn: ResultColumn | null; columnColumn: ResultColumn | null } {
  const cols = columnsByKey(result);
  const x = cols.get("x");
  const y0 = cols.get("y0");
  const colour = cols.get("color");
  let rowDim = y0 && y0.column.role === "dimension" ? y0 : null;
  let measure = colour && colour.column.role === "measure" ? colour : null;
  if (!rowDim && colour?.column.role === "dimension") {
    rowDim = colour;
    measure = y0 && y0.column.role === "measure" ? y0 : null;
  }
  if (!x || !rowDim || !measure) return { rows: [], columns: [], matrix: [], present: [], measure: measure?.column ?? null, rowColumn: null, columnColumn: null };
  const columns: Category[] = [];
  const rows: Category[] = [];
  const ci = new Map<string, number>();
  const ri = new Map<string, number>();
  for (const row of result.rows) {
    const cx = keyOf(row[x.index]);
    if (!ci.has(cx)) {
      ci.set(cx, columns.length);
      columns.push({ value: row[x.index], label: valueLabel(row[x.index], x.column) });
    }
    const rx = keyOf(row[rowDim.index]);
    if (!ri.has(rx)) {
      ri.set(rx, rows.length);
      rows.push({ value: row[rowDim.index], label: valueLabel(row[rowDim.index], rowDim.column) });
    }
  }
  const matrix = rows.map(() => columns.map(() => 0));
  const present = rows.map(() => columns.map(() => false));
  for (const row of result.rows) {
    const r = ri.get(keyOf(row[rowDim.index]))!;
    const c = ci.get(keyOf(row[x.index]))!;
    const v = asNumber(row[measure.index]);
    if (v !== null) {
      matrix[r]![c] = v;
      present[r]![c] = true;
    }
  }
  return { rows, columns, matrix, present, measure: measure.column, rowColumn: rowDim.column, columnColumn: x.column };
}

export interface Point {
  x: number;
  y: number;
  size: number | null;
  colour: string;
  group: unknown;
  row: unknown[];
}

/** Points for a scatter: numbers on X and Y; colour by a category (or a measure, as a scale). */
export function shapePoints(result: ChartResult): { points: Point[]; groups: { value: unknown; label: string; colour: string }[]; x: ResultColumn | null; y: ResultColumn | null; colour: ResultColumn | null; size: ResultColumn | null; scale: [number, number] | null } {
  const cols = columnsByKey(result);
  const x = cols.get("x");
  const y = cols.get("y0");
  const colour = cols.get("color");
  const size = cols.get("size");
  if (!x || !y) return { points: [], groups: [], x: null, y: null, colour: null, size: null, scale: null };
  const groups: { value: unknown; label: string; colour: string }[] = [];
  const gi = new Map<string, number>();
  let scale: [number, number] | null = null;
  if (colour?.column.role === "measure") {
    const values = result.rows.map((r) => asNumber(r[colour.index])).filter((v): v is number => v !== null);
    scale = values.length ? [Math.min(...values), Math.max(...values)] : null;
  }
  const points: Point[] = [];
  for (const row of result.rows) {
    const px = asNumber(row[x.index]);
    const py = asNumber(row[y.index]);
    if (px === null || py === null) continue;
    let tint = "var(--c-blue)";
    let group: unknown = null;
    if (colour?.column.role === "dimension") {
      group = row[colour.index];
      const k = keyOf(group);
      if (!gi.has(k)) {
        gi.set(k, groups.length);
        groups.push({ value: group, label: valueLabel(group, colour.column), colour: SERIES_COLOURS[groups.length % SERIES_COLOURS.length]! });
      }
      tint = groups[gi.get(k)!]!.colour;
    } else if (colour && scale) {
      const v = asNumber(row[colour.index]) ?? scale[0];
      const t = scale[1] === scale[0] ? 1 : (v - scale[0]) / (scale[1] - scale[0]);
      tint = `color-mix(in srgb, var(--signal) ${Math.round(15 + 85 * t)}%, var(--c-blue))`;
    }
    points.push({ x: px, y: py, size: size ? asNumber(row[size.index]) : null, colour: tint, group, row });
  }
  return { points, groups, x: x.column, y: y.column, colour: colour?.column ?? null, size: size?.column ?? null, scale };
}

/** Round axis ticks between two numbers. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) return [min];
  const raw = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-9; v += step) out.push(Number(v.toPrecision(10)));
  return out;
}

/** A value domain that starts at zero (bars) and ends on a round tick. */
export function niceDomain(values: number[], zero = true): [number, number] {
  const finite = values.filter((v) => Number.isFinite(v));
  let lo = finite.length ? Math.min(...finite) : 0;
  let hi = finite.length ? Math.max(...finite) : 1;
  if (zero) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  if (lo === hi) {
    hi = lo + (Math.abs(lo) || 1);
    if (!zero) lo -= Math.abs(lo) * 0.1 || 1;
  }
  const ticks = niceTicks(lo, hi, 4);
  const step = ticks.length > 1 ? ticks[1]! - ticks[0]! : 0;
  if (step) {
    hi = Math.ceil(hi / step - 1e-9) * step;
    lo = Math.floor(lo / step + 1e-9) * step;
  }
  return [lo, hi];
}

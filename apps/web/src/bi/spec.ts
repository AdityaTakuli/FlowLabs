// The BI builder's chart model. A chart is a spec: its data, fields on shelves (x, y, colour, size,
// detail), filters and a mark. The engine turns a spec into one query (core/bi.py); this file decides
// what a field does when it is dropped on a shelf, which chart suits the fields ("auto"), and how
// values read on axes and in tooltips.

export type FieldType = "integer" | "number" | "text" | "date" | "boolean";
export type Role = "dimension" | "measure";
export type Agg = "sum" | "avg" | "median" | "min" | "max" | "count" | "count_distinct";
/** On a shelf, an aggregate calculation (sum([a]) / sum([b])) is marked "calc": it is summed up already. */
export const CALC = "calc";
export type RefAgg = Agg | typeof CALC;
export type TimeUnit = "year" | "quarter" | "month" | "week" | "day" | "hour" | "minute" | "month_of_year" | "weekday" | "hour_of_day";
export type Mark = "auto" | "bar" | "line" | "area" | "scatter" | "pie" | "heatmap" | "table" | "kpi";
export type Shelf = "x" | "y" | "color" | "size" | "detail";
export type FilterOp = "in" | "not_in" | "range" | "contains" | "null" | "not_null";

/** A calculated field: a formula over the data's fields (core/calc.py). */
export interface Calc {
  name: string;
  formula: string;
}

export interface FieldInfo {
  name: string;
  type: FieldType;
  role: Role;
  distinct: number | null;
  /** Numbers or dates stored as text, read as what they hold. */
  from_text?: boolean;
  /** A calculated field's formula. */
  formula?: string;
  /** Its formula sums rows up: a measure as it is. */
  aggregate?: boolean;
}

/** A query on a database connection runs there once; charts draw this copy of its rows. */
export interface Snapshot {
  rows: number;
  /** The query had more rows than a chart keeps. */
  capped: boolean;
  fetched: string;
  seconds: number;
}

export interface SourceFields {
  table: string;
  rows: number;
  fields: FieldInfo[];
  /** Calculations that do not work, with what is wrong. */
  calc_errors?: Record<string, string>;
  extract?: Snapshot;
}

export interface FieldRef {
  field: string;
  agg?: RefAgg | null;
  time?: TimeUnit | null;
  bin?: number | "auto" | null;
  /** How its numbers are written: the chart only, the query does not change. */
  format?: NumberFormat | null;
}

/** A number as a percentage (0.26 is 26%), an amount of money, or with a fixed number of decimals. */
export interface NumberFormat {
  style: "number" | "percent" | "currency";
  /** Digits after the point; automatic when not set. */
  decimals?: number | null;
  /** ISO code, for money. */
  currency?: string;
}

export const CURRENCIES = ["USD", "EUR", "GBP", "INR", "JPY", "CNY", "CAD", "AUD", "CHF", "BRL", "MXN", "ZAR", "SGD", "AED"];

export interface Filter {
  field: string;
  op: FilterOp;
  values?: unknown[];
  min?: number | string | null;
  max?: number | string | null;
  value?: string;
  time?: TimeUnit | null;
  bin?: number | null;
}

export interface ChartSource {
  dataset_id?: string;
  /** The table name the query reads (``data`` in a project). */
  table?: string;
  /** A query on your datasets instead of one dataset, or on the connection below. */
  sql?: string;
  /** A database connection the query runs on (read-only, kept as a snapshot). */
  connection_id?: string;
  /** The data's name, for people. */
  label?: string;
}

export type RefKind = "average" | "median" | "min" | "max" | "value";

/** A line across the values: a statistic of what the chart draws, or a value of your own (a target). */
export interface RefLine {
  kind: RefKind;
  /** For "value": where the line goes. */
  value?: number | null;
  /** Written before the value, like "Target". */
  label?: string;
}

export const REF_KINDS: { kind: RefKind; label: string }[] = [
  { kind: "average", label: "Average" },
  { kind: "median", label: "Median" },
  { kind: "min", label: "Minimum" },
  { kind: "max", label: "Maximum" },
  { kind: "value", label: "A value of your own" },
];
export const MAX_REF_LINES = 6;
/** Charts that can have lines across their values. */
export const LINE_MARKS: Mark[] = ["bar", "line", "area", "scatter"];

export interface ChartOptions {
  stacked?: boolean;
  percent?: boolean;
  horizontal?: boolean;
  labels?: boolean;
  donut?: boolean;
  lines?: RefLine[];
}

export interface ChartSpec {
  source: ChartSource;
  title?: string;
  mark: Mark;
  x?: FieldRef | null;
  y: FieldRef[];
  color?: FieldRef | null;
  size?: FieldRef | null;
  detail?: FieldRef[];
  filters: Filter[];
  sort?: { key: string; descending: boolean } | null;
  limit?: number | null;
  options?: ChartOptions;
  /** Calculated fields, in order: each may use the ones before it. */
  calcs?: Calc[];
}

export interface ResultColumn {
  key: string;
  field: string;
  label: string;
  role: Role;
  type: FieldType;
  agg: Agg | null;
  time: TimeUnit | null;
  bin: number | null;
  /** From the field's pill (formatsOf): the engine does not send it. */
  format?: NumberFormat | null;
}

export interface ChartResult {
  columns: ResultColumn[];
  rows: unknown[][];
  raw: boolean;
  sampled: boolean;
  truncated: boolean;
  total: number | null;
  sql: string;
  table: string;
  elapsed_ms: number;
  extract?: Snapshot;
}

export const ROWS = "*";

export const AGG_LABELS: Record<Agg, string> = {
  sum: "Sum", avg: "Average", median: "Median", min: "Minimum", max: "Maximum", count: "Count", count_distinct: "Distinct count",
};
export const TIME_LABELS: Record<TimeUnit, string> = {
  year: "Year", quarter: "Quarter", month: "Month", week: "Week", day: "Day", hour: "Hour", minute: "Minute",
  month_of_year: "Month of year", weekday: "Weekday", hour_of_day: "Hour of day",
};
export const TIME_TRUNCS: TimeUnit[] = ["year", "quarter", "month", "week", "day", "hour", "minute"];
export const TIME_PARTS: TimeUnit[] = ["month_of_year", "weekday", "hour_of_day"];
export const SHELF_LABELS: Record<Shelf, string> = { x: "X axis", y: "Y axis", color: "Colour", size: "Size", detail: "Detail" };

export const MARKS: { id: Mark; label: string; hint: string }[] = [
  { id: "auto", label: "Automatic", hint: "Picks a chart for the fields you place" },
  { id: "bar", label: "Bars", hint: "A category or date on X, one or more measures on Y" },
  { id: "line", label: "Line", hint: "A date or number on X, measures on Y" },
  { id: "area", label: "Area", hint: "Like a line, filled; stacks by colour" },
  { id: "scatter", label: "Scatter", hint: "Numbers on X and Y; colour and size optional" },
  { id: "pie", label: "Donut", hint: "One category and one measure" },
  { id: "heatmap", label: "Heatmap", hint: "Two categories, a measure as colour" },
  { id: "kpi", label: "Number", hint: "Measures as big numbers; a date on X adds a trend" },
  { id: "table", label: "Table", hint: "Any fields, as rows and columns" },
];

export function emptySpec(source: ChartSource): ChartSpec {
  return { source, mark: "auto", x: null, y: [], color: null, size: null, detail: [], filters: [], sort: null, limit: null, options: {} };
}

export const isNumeric = (type: FieldType | undefined) => type === "integer" || type === "number";
export const isMeasure = (ref: FieldRef | null | undefined): boolean => Boolean(ref?.agg);

/** The ways a field can be summed up. */
export function aggOptions(type: FieldType | undefined): Agg[] {
  if (isNumeric(type)) return ["sum", "avg", "median", "min", "max", "count", "count_distinct"];
  if (type === "boolean") return ["avg", "sum", "count", "count_distinct"];
  return ["count_distinct", "count", "min", "max"];
}

function defaultAgg(field: FieldInfo): Agg {
  if (isNumeric(field.type)) return "sum";
  if (field.type === "boolean") return "avg"; // the share that is true: a rate
  return "count_distinct";
}

/** What a field means on a shelf it is dropped on. ``fields``: the data's fields, by name. */
export function refFor(field: FieldInfo | typeof ROWS, shelf: Shelf, spec?: ChartSpec, fields?: Record<string, FieldInfo>): FieldRef {
  if (field === ROWS) return { field: ROWS, agg: "count" };
  if (field.aggregate) return { field: field.name, agg: CALC };
  if (shelf === "y" || shelf === "size") {
    // a number dropped beside a number on X makes a scatter: keep the rows as they are
    const x = spec?.x ? fields?.[spec.x.field] : undefined;
    if (shelf === "y" && spec?.x && x && !spec.x.agg && !spec.x.bin && !spec.x.time && isNumeric(x.type) && x.role === "measure" && isNumeric(field.type) && field.role === "measure" && spec.y.length === 0)
      return { field: field.name };
    return { field: field.name, agg: defaultAgg(field) };
  }
  if (shelf === "color" && field.role === "measure") return { field: field.name, agg: defaultAgg(field) };
  if (field.type === "date") return { field: field.name, time: shelf === "x" ? "month" : "year" };
  return { field: field.name };
}

function withoutRow(refs: FieldRef[] | undefined, index: number): FieldRef[] {
  return (refs ?? []).filter((_, i) => i !== index);
}

/** Place a field on a shelf. Y and Detail hold several; the others one. */
export function place(spec: ChartSpec, shelf: Shelf, ref: FieldRef, index?: number): ChartSpec {
  if (shelf === "y" || shelf === "detail") {
    const list = [...(shelf === "y" ? spec.y : (spec.detail ?? []))];
    if (index === undefined || index >= list.length) list.push(ref);
    else list.splice(index, 0, ref);
    return shelf === "y" ? { ...spec, y: list } : { ...spec, detail: list };
  }
  return { ...spec, [shelf]: ref };
}

/** A field dropped on X by itself: a number becomes a histogram (bins and a row count). */
export function dropOnX(spec: ChartSpec, field: FieldInfo | typeof ROWS, fields?: Record<string, FieldInfo>): ChartSpec {
  if (field !== ROWS && !field.aggregate && isNumeric(field.type) && field.role === "measure" && spec.y.length === 0)
    return { ...spec, x: { field: field.name, bin: "auto" }, y: [{ field: ROWS, agg: "count" }] };
  return place(spec, "x", refFor(field, "x", spec, fields));
}

export function drop(spec: ChartSpec, shelf: Shelf, field: FieldInfo | typeof ROWS, fields?: Record<string, FieldInfo>, index?: number): ChartSpec {
  if (shelf === "x") return dropOnX(spec, field, fields);
  return place(spec, shelf, refFor(field, shelf, spec, fields), index);
}

/** Click (or double-click) a field: put it where it most likely goes. A measure first shows its
    total; a category then splits it. */
export function quickAdd(spec: ChartSpec, field: FieldInfo | typeof ROWS, fields?: Record<string, FieldInfo>): ChartSpec {
  if (field === ROWS || field.role === "measure") return drop(spec, "y", field, fields);
  if (!spec.x) return drop(spec, "x", field, fields);
  if (!spec.color && spec.y.length <= 1) return drop(spec, "color", field, fields);
  return drop(spec, "detail", field, fields);
}

export function remove(spec: ChartSpec, shelf: Shelf, index = 0): ChartSpec {
  if (shelf === "y") return { ...spec, y: withoutRow(spec.y, index) };
  if (shelf === "detail") return { ...spec, detail: withoutRow(spec.detail, index) };
  const next = { ...spec, [shelf]: null };
  if (spec.sort?.key === shelf) next.sort = null;
  return next;
}

export function refsOf(spec: ChartSpec): { shelf: Shelf; index: number; ref: FieldRef }[] {
  const out: { shelf: Shelf; index: number; ref: FieldRef }[] = [];
  if (spec.x) out.push({ shelf: "x", index: 0, ref: spec.x });
  spec.y.forEach((ref, index) => out.push({ shelf: "y", index, ref }));
  if (spec.color) out.push({ shelf: "color", index: 0, ref: spec.color });
  if (spec.size) out.push({ shelf: "size", index: 0, ref: spec.size });
  (spec.detail ?? []).forEach((ref, index) => out.push({ shelf: "detail", index, ref }));
  return out;
}

export function update(spec: ChartSpec, shelf: Shelf, index: number, ref: FieldRef): ChartSpec {
  if (shelf === "y") return { ...spec, y: spec.y.map((r, i) => (i === index ? ref : r)) };
  if (shelf === "detail") return { ...spec, detail: (spec.detail ?? []).map((r, i) => (i === index ? ref : r)) };
  return { ...spec, [shelf]: ref };
}

/** The chart "auto" draws for these fields. */
export function resolveMark(spec: ChartSpec, fields?: Record<string, FieldInfo>): Exclude<Mark, "auto"> {
  if (spec.mark !== "auto") return spec.mark;
  const x = spec.x;
  const y = spec.y;
  const info = (ref: FieldRef | null | undefined) => (ref && ref.field !== ROWS ? fields?.[ref.field] : undefined);
  const dims = refsOf(spec).filter((r) => !r.ref.agg);
  const measures = refsOf(spec).filter((r) => r.ref.agg);
  const details = (spec.detail ?? []).filter((r) => !r.agg).length;
  if (!measures.length) {
    if (x && y[0] && isNumeric(info(x)?.type) && isNumeric(info(y[0])?.type) && !x.bin) return "scatter";
    return "table";
  }
  if (x && isMeasure(x) && y[0] && isMeasure(y[0])) return "scatter";
  if (details) return "table";
  if (!x && !spec.color) return dims.length ? "table" : "kpi";
  if (!x && spec.color && !spec.color.agg) return "pie";
  if (x && !x.agg && y[0] && !y[0].agg && spec.color?.agg) return "heatmap";
  if (x && !x.agg && y.length && y.every((r) => r.agg)) {
    const field = info(x);
    if ((x.time && !TIME_PARTS.includes(x.time)) || (field?.type === "date" && !x.time)) return "line";
    if (isNumeric(field?.type) && field?.role === "measure" && !x.bin) return "line";
    return "bar";
  }
  return "table";
}

/** Why a chart cannot draw these fields, or null when it can. */
export function markProblem(mark: Exclude<Mark, "auto">, spec: ChartSpec): string | null {
  const category = spec.x ?? spec.color;
  switch (mark) {
    case "bar":
    case "line":
    case "area":
      if (!spec.y.length) return "Put a measure (a number to sum up) on Y.";
      if (!category) return "Put a category or a date on X.";
      return null;
    case "scatter":
      if (!spec.x || !spec.y[0]) return "Put a number on X and another on Y.";
      return null;
    case "pie":
      if (!category || category.agg) return "Put a category on X (the slices).";
      if (!spec.y.length || !spec.y[0]!.agg) return "Put a measure on Y (the size of each slice).";
      return null;
    case "heatmap": {
      const twoDims = spec.x && !spec.x.agg && ((spec.y[0] && !spec.y[0].agg && spec.color?.agg) || (spec.color && !spec.color.agg && spec.y[0]?.agg));
      return twoDims ? null : "Put a category on X, another on Y, and a measure on Colour.";
    }
    case "kpi":
      return spec.y.some((r) => r.agg) ? null : "Put a measure on Y.";
    default:
      return null;
  }
}

export function refLabel(ref: FieldRef): string {
  if (ref.field === ROWS) return "Rows";
  if (ref.agg === CALC) return ref.field;
  if (ref.agg) return `${AGG_LABELS[ref.agg]} of ${ref.field}`;
  if (ref.time) return `${TIME_LABELS[ref.time]} of ${ref.field}`;
  if (ref.bin) return `${ref.field} (bins)`;
  return ref.field;
}

/** "Sum of sales by month of date and region". */
export function autoTitle(spec: ChartSpec): string {
  const measures = spec.y.filter((r) => r.agg).map(refLabel);
  const by = [spec.x, spec.y.find((r) => !r.agg), spec.color && !spec.color.agg ? spec.color : null]
    .filter((r): r is FieldRef => Boolean(r) && !r!.agg)
    .map((r) => (r.time ? `${TIME_LABELS[r.time].toLowerCase()} of ${r.field}` : r.field));
  if (spec.color?.agg) measures.push(refLabel(spec.color));
  const what = measures.length ? joinWords(measures) : by.length ? joinWords(by) : "";
  if (!measures.length) return what || "New chart";
  return by.length ? `${what} by ${joinWords([...new Set(by)])}` : what;
}

function joinWords(words: string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

export function chartTitle(spec: ChartSpec): string {
  return spec.title?.trim() || autoTitle(spec);
}

// ------------------------------------------------------------------------------------ values

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** A number for an axis or a tooltip: 12,345 · 1.2M · 0.042. */
/** `scale` is the largest number written beside this one (an axis' top tick), so they are all
    written the same way: 50K next to 100K, not 50,000. */
export function num(value: unknown, compact = true, scale = 0): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return value === null || value === undefined ? "–" : String(value);
  const abs = Math.abs(value);
  if (compact && Math.max(abs, scale) >= 100_000) return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value);
  if (abs !== 0 && abs < 0.001) return value.toExponential(1);
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : abs >= 1 ? 2 : 3;
  return value.toLocaleString("en", { maximumFractionDigits: digits });
}

function digitsFor(abs: number): number {
  return abs >= 100 ? 0 : abs >= 10 ? 1 : abs >= 1 ? 2 : 3;
}

/** A number in its format: 26.4% · $1.2M · 1,234.50. Without a format, as num() writes it. */
export function formatNumber(value: unknown, format?: NumberFormat | null, compact = true, scale = 0): string {
  if (!format || typeof value !== "number" || !Number.isFinite(value)) return num(value, compact, scale);
  const fixed = format.decimals === null || format.decimals === undefined ? null : Math.max(0, Math.min(6, Math.round(format.decimals)));
  if (format.style === "percent") {
    const pct = value * 100;
    const digits = fixed ?? (Math.abs(pct) >= 10 || pct === 0 ? 0 : 1);
    return `${pct.toLocaleString("en", { minimumFractionDigits: fixed ?? 0, maximumFractionDigits: digits })}%`;
  }
  const abs = Math.abs(value);
  const big = compact && Math.max(abs, scale) >= 100_000;
  const options: Intl.NumberFormatOptions = big
    ? { notation: "compact", minimumFractionDigits: fixed ?? 0, maximumFractionDigits: fixed ?? 1 }
    : format.style === "currency"
      ? { minimumFractionDigits: fixed ?? (abs >= 100 ? 0 : 2), maximumFractionDigits: fixed ?? (abs >= 100 ? 0 : 2) } // cents below 100
      : { minimumFractionDigits: fixed ?? 0, maximumFractionDigits: fixed ?? digitsFor(abs) };
  if (format.style === "currency") {
    try {
      return new Intl.NumberFormat("en", { ...options, style: "currency", currency: format.currency || "USD" }).format(value);
    } catch {
      return `${format.currency ?? ""} ${new Intl.NumberFormat("en", options).format(value)}`.trim(); // an unknown code
    }
  }
  return new Intl.NumberFormat("en", options).format(value);
}

/** The result's columns with the formats of the pills that made them. */
export function withFormats(result: ChartResult, spec: ChartSpec): ChartResult {
  const refs: Record<string, FieldRef | null | undefined> = { x: spec.x, color: spec.color, size: spec.size };
  spec.y.forEach((r, i) => (refs[`y${i}`] = r));
  (spec.detail ?? []).forEach((r, i) => (refs[`d${i}`] = r));
  if (!Object.values(refs).some((r) => r?.format)) return result;
  return { ...result, columns: result.columns.map((c) => (refs[c.key]?.format ? { ...c, format: refs[c.key]!.format } : c)) };
}

/** The format's name on a pill's menu. */
/** A number as people type it: "1,500", "100K", "2.5M", "$40", "25%" (a quarter). Null if it is
    not one. */
export function parseAmount(text: string): number | null {
  let t = text.trim().replace(/[\s,_]/g, "").replace(/^[^\d.+-]+/, "");
  if (!t) return null;
  let scale = 1;
  const suffix = t.slice(-1).toLowerCase();
  if (suffix === "%") scale = 0.01;
  else if (suffix === "k") scale = 1e3;
  else if (suffix === "m") scale = 1e6;
  else if (suffix === "b") scale = 1e9;
  if (scale !== 1) t = t.slice(0, -1);
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return null;
  const value = Number(t) * scale;
  return Number.isFinite(value) ? Number(value.toPrecision(12)) : null;
}

/** How a reference line is named in the builder. */
export function refLineLabel(line: RefLine, format?: NumberFormat | null): string {
  const kind = REF_KINDS.find((k) => k.kind === line.kind)?.label ?? line.kind;
  if (line.kind !== "value") return line.label?.trim() ? `${line.label.trim()} (${kind.toLowerCase()})` : kind;
  const value = typeof line.value === "number" ? formatNumber(line.value, format, false) : "?";
  return line.label?.trim() ? `${line.label.trim()}: ${value}` : `Line at ${value}`;
}

export function formatLabel(format?: NumberFormat | null): string {
  if (!format) return "Automatic";
  const digits = format.decimals === null || format.decimals === undefined ? "" : `, ${format.decimals} decimal${format.decimals === 1 ? "" : "s"}`;
  if (format.style === "percent") return `Percent${digits}`;
  if (format.style === "currency") return `${format.currency ?? "USD"}${digits}`;
  return `Number${digits}`;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** A value as people read it, for its column: "Mar 2025", "2025 Q1", "Mon", "10–20". */
export function valueLabel(value: unknown, column?: (Pick<ResultColumn, "type" | "time" | "bin" | "role"> & { format?: NumberFormat | null }) | null): string {
  if (value === null || value === undefined) return "empty";
  if (column?.format && typeof value === "number" && !column.time && !column.bin) return formatNumber(value, column.format, column.role === "measure");
  const time = column?.time;
  if (time === "month_of_year" && typeof value === "number") return MONTHS[value - 1] ?? String(value);
  if (time === "weekday" && typeof value === "number") return DAYS[value - 1] ?? String(value);
  if (time === "hour_of_day" && typeof value === "number") return `${pad(value)}:00`;
  if (column?.bin && typeof value === "number") return `${num(value, false)}–${num(value + column.bin, false)}`;
  if (column?.type === "date" && typeof value === "string") {
    const d = new Date(value.length <= 10 ? `${value}T00:00:00` : value.replace("Z", ""));
    if (Number.isNaN(d.getTime())) return value;
    const day = `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
    switch (time) {
      case "year":
        return String(d.getFullYear());
      case "quarter":
        return `${d.getFullYear()} Q${Math.floor(d.getMonth() / 3) + 1}`;
      case "month":
        return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
      case "week":
      case "day":
        return day;
      case "hour":
      case "minute":
        return `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      default:
        return d.getHours() || d.getMinutes() ? `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}` : day;
    }
  }
  if (typeof value === "number") return column?.role === "measure" ? num(value) : num(value, false);
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

/** A tile's position on the 12-column dashboard grid. */
export interface Placed {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Tile extends Placed {
  kind: "chart" | "text";
  chart?: ChartSpec;
  text?: string;
}

export interface DashFilter extends Filter {
  id: string;
}

export interface Dashboard {
  format: "flowlabs-dashboard";
  version: 1;
  tiles: Tile[];
  filters: DashFilter[];
}

export interface DashboardMeta {
  id: string;
  name: string;
  created: string;
  updated: string;
  tiles: number;
  charts: number;
  datasets: string[];
  project_id?: string;
}

export function emptyDashboard(): Dashboard {
  return { format: "flowlabs-dashboard", version: 1, tiles: [], filters: [] };
}

export function sourceKey(source: ChartSource): string {
  if (source.connection_id) return `db:${source.connection_id}:${source.sql ?? ""}`;
  return source.sql ? `sql:${source.dataset_id ?? ""}:${source.sql}` : `d:${source.dataset_id ?? ""}:${source.table ?? ""}`;
}

/** A chart's fields: its data's, then its own calculations. */
export function fieldsKey(spec: ChartSpec): string {
  return spec.calcs?.length ? `${sourceKey(spec.source)}|${JSON.stringify(spec.calcs)}` : sourceKey(spec.source);
}

/** A filter as a short line: "region is West, East", "sales 10 to 200". */
export function filterLabel(filter: Filter, column?: Pick<ResultColumn, "type" | "time" | "bin" | "role">): string {
  const name = filter.time ? `${TIME_LABELS[filter.time]} of ${filter.field}` : filter.field;
  const show = (v: unknown) => valueLabel(v, column ?? { type: "text", time: filter.time ?? null, bin: filter.bin ?? null, role: "dimension" });
  switch (filter.op) {
    case "in":
    case "not_in": {
      const values = filter.values ?? [];
      const listed = values.slice(0, 3).map(show).join(", ") + (values.length > 3 ? ` +${values.length - 3}` : "");
      if (!values.length) return `${name}: nothing`;
      return `${name} ${filter.op === "in" ? "is" : "is not"} ${listed}`;
    }
    case "range": {
      const has = (v: unknown) => v !== null && v !== undefined && v !== "";
      const fmtBound = (v: unknown) => (typeof v === "string" && column?.type === "date" ? v.slice(0, 10) : show(v));
      if (has(filter.min) && has(filter.max)) return `${name} ${fmtBound(filter.min)} to ${fmtBound(filter.max)}`;
      if (has(filter.min)) return `${name} ≥ ${fmtBound(filter.min)}`;
      if (has(filter.max)) return `${name} ≤ ${fmtBound(filter.max)}`;
      return `${name}: any`;
    }
    case "contains":
      return `${name} contains “${filter.value ?? ""}”`;
    case "null":
      return `${name} is empty`;
    case "not_null":
      return `${name} is not empty`;
  }
}

// ------------------------------------------------------------------------------------ moving and filtering

function refOf(spec: ChartSpec, shelf: Shelf, index: number): FieldRef | null {
  if (shelf === "y") return spec.y[index] ?? null;
  if (shelf === "detail") return spec.detail?.[index] ?? null;
  return spec[shelf] ?? null;
}

/** Move a field from one shelf to another; Size only holds measures. */
export function movePill(spec: ChartSpec, from: { shelf: Shelf; index: number }, to: Shelf, index?: number): ChartSpec {
  const ref = refOf(spec, from.shelf, from.index);
  if (!ref) return spec;
  let moved = ref;
  if (to === "size" && !ref.agg) moved = { field: ref.field, agg: ref.field === ROWS ? "count" : "count_distinct" };
  const without = remove(spec, from.shelf, from.index);
  const at = from.shelf === to && index !== undefined && index > from.index ? index - 1 : index;
  return place(without, to, moved, at);
}

const same = (a: unknown, b: unknown) => a === b || (a !== null && b !== null && typeof a === "object" && JSON.stringify(a) === JSON.stringify(b));

export function isChecked(filter: Filter, value: unknown): boolean {
  const listed = (filter.values ?? []).some((v) => same(v, value));
  return filter.op === "in" ? listed : !listed;
}

export function toggleValue(filter: Filter, value: unknown): Filter {
  const values = filter.values ?? [];
  const listed = values.some((v) => same(v, value));
  const nextValues = listed ? values.filter((v) => !same(v, value)) : [...values, value];
  return { ...filter, op: filter.op === "in" ? "in" : "not_in", values: nextValues };
}

/** Numbers and dates filter by range unless they are whole-number categories. */
export function usesRange(field: FieldInfo | undefined): boolean {
  if (!field) return false;
  if (field.type === "date") return true;
  return isNumeric(field.type) && field.role === "measure";
}

export function newFilterFor(field: FieldInfo): Filter {
  return usesRange(field) ? { field: field.name, op: "range", min: null, max: null } : { field: field.name, op: "not_in", values: [] };
}

// ------------------------------------------------------------------------------------ calculations

function renameRef(ref: FieldRef | null | undefined, from: string, to: string): FieldRef | null | undefined {
  return ref && ref.field === from ? { ...ref, field: to } : ref;
}

/** Add a calculation, or replace the one called ``previous``: shelves and filters follow a new name. */
export function saveCalc(spec: ChartSpec, calc: Calc, previous?: string): ChartSpec {
  const calcs = [...(spec.calcs ?? [])];
  const at = previous === undefined ? -1 : calcs.findIndex((c) => c.name === previous);
  if (at >= 0) calcs[at] = calc;
  else calcs.push(calc);
  if (previous === undefined || previous === calc.name) return { ...spec, calcs };
  const from = previous;
  return {
    ...spec,
    calcs,
    x: renameRef(spec.x, from, calc.name),
    y: spec.y.map((r) => renameRef(r, from, calc.name)!),
    color: renameRef(spec.color, from, calc.name),
    size: renameRef(spec.size, from, calc.name),
    detail: (spec.detail ?? []).map((r) => renameRef(r, from, calc.name)!),
    filters: spec.filters.map((f) => (f.field === from ? { ...f, field: calc.name } : f)),
  };
}

/** Take a calculation away, with every shelf and filter that uses it. */
export function removeCalc(spec: ChartSpec, name: string): ChartSpec {
  const keep = (ref: FieldRef | null | undefined) => (ref && ref.field === name ? null : ref ?? null);
  return {
    ...spec,
    calcs: (spec.calcs ?? []).filter((c) => c.name !== name),
    x: keep(spec.x),
    y: spec.y.filter((r) => r.field !== name),
    color: keep(spec.color),
    size: keep(spec.size),
    detail: (spec.detail ?? []).filter((r) => r.field !== name),
    filters: spec.filters.filter((f) => f.field !== name),
    sort: null,
  };
}

/** A shelf may hold a calculation the user changed from a sum into a plain one (or back). */
export function fitCalcRefs(spec: ChartSpec, fields: Record<string, FieldInfo>): ChartSpec {
  const fit = (ref: FieldRef | null | undefined, shelf: Shelf): FieldRef | null | undefined => {
    const field = ref ? fields[ref.field] : undefined;
    if (!ref || !field || field.formula === undefined) return ref;
    if (field.aggregate && ref.agg !== CALC) return { field: ref.field, agg: CALC, ...(ref.format ? { format: ref.format } : {}) };
    if (!field.aggregate && ref.agg === CALC) return refFor(field, shelf, spec, fields);
    return ref;
  };
  const next: ChartSpec = {
    ...spec,
    x: fit(spec.x, "x"),
    y: spec.y.map((r) => fit(r, "y")!),
    color: fit(spec.color, "color"),
    size: fit(spec.size, "size"),
    detail: (spec.detail ?? []).map((r) => fit(r, "detail")!),
  };
  return JSON.stringify(next) === JSON.stringify(spec) ? spec : next;
}

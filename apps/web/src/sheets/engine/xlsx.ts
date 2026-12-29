// Excel files: .xlsx (Office Open XML, ECMA-376) read and written from scratch, and CSV.
import { type Area, cellName, colIndex, key, keyCol, keyRow, MAX_COLS, MAX_ROWS, parseArea } from "./address";
import { parseDate } from "./dates";
import { XLSX_BUILTIN, formatValue, isDateFormat } from "./format";
import { plainName, shiftFormula, tokenize } from "./parser";
import { CellError, parseNumber } from "./values";
import { escapeXml, kid, kids, parseXml, textOf, unzip, zip, type XmlNode } from "./zip";
import { DEFAULT_ALLOW, type AutoFilter, type BorderEdge, type CellJSON, type Conditional, type FilterSpec, type Protection, type ProtectionAllow, type ErrorKind, type Scenario, type Sheet, type SheetJSON, type Style, type TableDef, type Validation, type Workbook, type WorkbookJSON } from "./workbook";
import { scenarioValue } from "./whatif";
import { ERROR_KINDS, IGNORED_ATTRS } from "./checks";
import { uid } from "./features";
import { readSheetCharts, writeSheetCharts } from "./xlsxCharts";
import { readSparklines, sparklinesXml } from "./xlsxSparklines";
import { readSheetPictures, writeSheetPictures } from "./xlsxPictures";
import { planSlicers, readSheetSlicers, readSlicerCaches, REL, sheetSlicerExt, slicerAnchors, slicerPartXml, TYPE, workbookSlicerExt, NS as SLICER_NS } from "./xlsxSlicers";

const PX_PER_CHAR = 7;
const colPx = (chars: number) => Math.round(chars * PX_PER_CHAR + 5);
const colChars = (px: number) => Math.max(0, (px - 5) / PX_PER_CHAR);

// Excel's 56 legacy indexed colours
const INDEXED = [
  "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF", "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
  "800000", "008000", "000080", "808000", "800080", "008080", "C0C0C0", "808080", "9999FF", "993366", "FFFFCC", "CCFFFF", "660066", "FF8080", "0066CC", "CCCCFF",
  "000080", "FF00FF", "FFFF00", "00FFFF", "800080", "800000", "008080", "0000FF", "00CCFF", "CCFFFF", "CCFFCC", "FFFF99", "99CCFF", "FF99CC", "CC99FF", "FFCC99",
  "3366FF", "33CCCC", "99CC00", "FFCC00", "FF9900", "FF6600", "666699", "969696", "003366", "339966", "003300", "333300", "993300", "993366", "333399", "333333",
];
const THEME_DEFAULT = ["FFFFFF", "000000", "E7E6E6", "44546A", "4472C4", "ED7D31", "A5A5A5", "FFC000", "5B9BD5", "70AD47", "0563C1", "954F72"];

/** Functions Excel stores with a prefix (added in Excel 2010 and later). */
const PREFIXED = new Set(("AGGREGATE BETA.DIST BETA.INV BINOM.DIST BINOM.INV CEILING.MATH CEILING.PRECISE CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CONFIDENCE.NORM CONFIDENCE.T " +
  "COVARIANCE.P COVARIANCE.S ERF.PRECISE ERFC.PRECISE EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT FLOOR.MATH FLOOR.PRECISE GAMMA.DIST GAMMA.INV GAMMALN.PRECISE HYPGEOM.DIST LOGNORM.DIST LOGNORM.INV " +
  "MODE.MULT MODE.SNGL NEGBINOM.DIST NETWORKDAYS.INTL NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV PERCENTILE.EXC PERCENTILE.INC PERCENTRANK.EXC PERCENTRANK.INC POISSON.DIST QUARTILE.EXC QUARTILE.INC " +
  "RANK.AVG RANK.EQ STDEV.P STDEV.S T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST VAR.P VAR.S WEIBULL.DIST WORKDAY.INTL Z.TEST ACOT ACOTH ARABIC BASE COMBINA COT COTH CSC CSCH DAYS DECIMAL " +
  "FORMULATEXT GAMMA GAUSS IFNA ISFORMULA ISOWEEKNUM MUNIT NUMBERVALUE PDURATION PERMUTATIONA PHI RRI SEC SECH SHEET SHEETS SKEW.P UNICHAR UNICODE XOR ENCODEURL CONCAT IFS MAXIFS MINIFS SWITCH TEXTJOIN " +
  "FORECAST.LINEAR XLOOKUP XMATCH SORTBY UNIQUE SEQUENCE RANDARRAY LET LAMBDA MAP REDUCE SCAN BYROW BYCOL MAKEARRAY ISOMITTED TEXTBEFORE TEXTAFTER TEXTSPLIT VSTACK HSTACK TOCOL TOROW WRAPROWS " +
  "WRAPCOLS TAKE DROP CHOOSEROWS CHOOSECOLS EXPAND VALUETOTEXT ARRAYTOTEXT GROUPBY REGEXTEST REGEXEXTRACT REGEXREPLACE").split(" "));
const WORKSHEET_PREFIXED = new Set(["FILTER", "SORT"]);

function forFile(f: string): string {
  return tokenize(f)
    .map((t) => {
      if (t.type !== "func") return t.text;
      const name = plainName(t.text);
      if (WORKSHEET_PREFIXED.has(name)) return "_xlfn._xlws." + name;
      if (PREFIXED.has(name)) return "_xlfn." + name;
      return t.text;
    })
    .join("");
}

const decoder = new TextDecoder();
const read = (files: Map<string, Uint8Array>, path: string) => {
  const f = files.get(path.replace(/^\//, ""));
  return f ? decoder.decode(f) : null;
};
function resolve(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const p of target.split("/")) {
    if (p === "..") parts.pop();
    else if (p !== ".") parts.push(p);
  }
  return parts.join("/");
}
function rels(files: Map<string, Uint8Array>, path: string): Map<string, { target: string; type: string }> {
  const dir = path.split("/").slice(0, -1).join("/");
  const name = path.split("/").pop()!;
  const xml = read(files, `${dir}/_rels/${name}.rels`);
  const out = new Map<string, { target: string; type: string }>();
  if (!xml) return out;
  for (const r of kids(parseXml(xml), "Relationship")) out.set(r.attrs.Id ?? r.attrs.id ?? "", { target: resolve(path, r.attrs.Target ?? ""), type: r.attrs.Type ?? "" });
  return out;
}

// ----------------------------------------------------------------------------------- reading

function tinted(hex: string, tint: number): string {
  if (!tint) return hex;
  const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  // to HSL, change lightness, back
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  let h = 0;
  let s = 0;
  let l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === rgb[0] ? (rgb[1]! - rgb[2]!) / d + (rgb[1]! < rgb[2]! ? 6 : 0) : max === rgb[1] ? (rgb[2]! - rgb[0]!) / d + 2 : (rgb[0]! - rgb[1]!) / d + 4;
    h /= 6;
  }
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, "0");
  };
  return `${f(0)}${f(8)}${f(4)}`.toUpperCase();
}

function colorOf(node: XmlNode | undefined, theme: string[], skipAuto = false): string | undefined {
  if (!node) return undefined;
  const a = node.attrs;
  let hex: string | undefined;
  if (a.rgb) hex = a.rgb.length === 8 ? a.rgb.slice(2) : a.rgb;
  else if (a.theme !== undefined) {
    const i = Number(a.theme);
    if (skipAuto && i === 1 && !a.tint) return undefined;
    hex = theme[i];
  } else if (a.indexed !== undefined) {
    const i = Number(a.indexed);
    if (i === 64 || i === 65) return undefined; // system colours: automatic
    hex = INDEXED[i];
  } else return undefined;
  if (!hex) return undefined;
  return "#" + tinted(hex, Number(a.tint ?? 0)).toLowerCase();
}

const BORDER_STYLES: Record<string, BorderEdge["style"]> = { thin: "thin", hair: "thin", medium: "medium", thick: "thick", dashed: "dashed", mediumDashed: "dashed", dotted: "dotted", double: "double", dashDot: "dashed", mediumDashDot: "dashed", dashDotDot: "dotted", slantDashDot: "dashed" };

function readStyles(xml: string | null, theme: string[]): { styles: Style[]; dxfs: Partial<Style>[] } {
  if (!xml) return { styles: [{}], dxfs: [] };
  const root = parseXml(xml);
  const formats = new Map<number, string>(Object.entries(XLSX_BUILTIN).map(([k, v]) => [Number(k), v]));
  for (const f of kids(kid(root, "numFmts"), "numFmt")) formats.set(Number(f.attrs.numFmtId), f.attrs.formatCode ?? "General");
  const fontOf = (f: XmlNode | undefined): Partial<Style> => {
    if (!f) return {};
    const st: Partial<Style> = {};
    if (kid(f, "b") && kid(f, "b")!.attrs.val !== "0") st.bold = true;
    if (kid(f, "i") && kid(f, "i")!.attrs.val !== "0") st.italic = true;
    if (kid(f, "u") && kid(f, "u")!.attrs.val !== "none") st.underline = true;
    if (kid(f, "strike") && kid(f, "strike")!.attrs.val !== "0") st.strike = true;
    const sz = Number(kid(f, "sz")?.attrs.val ?? 11);
    if (sz && sz !== 11) st.size = sz;
    const color = colorOf(kid(f, "color"), theme, true);
    if (color && color !== "#000000") st.color = color;
    const name = kid(f, "name")?.attrs.val;
    if (name && !/^(Calibri|Aptos|Aptos Narrow|Arial)$/i.test(name)) st.font = name;
    return st;
  };
  const fillOf = (f: XmlNode | undefined): Partial<Style> => {
    const p = kid(f, "patternFill");
    if (!p || !p.attrs.patternType || p.attrs.patternType === "none") {
      // dxf fills often leave out patternType
      const bg = colorOf(kid(p, "bgColor"), theme) ?? colorOf(kid(p, "fgColor"), theme);
      return bg && p ? { fill: bg } : {};
    }
    const c = colorOf(kid(p, "fgColor"), theme) ?? colorOf(kid(p, "bgColor"), theme);
    return c ? { fill: c } : {};
  };
  const borderOf = (b: XmlNode | undefined): Partial<Style> => {
    const st: Partial<Style> = {};
    for (const side of ["left", "right", "top", "bottom"] as const) {
      const e = kid(b, side);
      const s = e?.attrs.style;
      if (!s || s === "none") continue;
      st[side] = { style: BORDER_STYLES[s] ?? "thin", color: colorOf(kid(e, "color"), theme, true) };
    }
    return st;
  };
  const fonts = kids(kid(root, "fonts"), "font").map(fontOf);
  const fills = kids(kid(root, "fills"), "fill").map(fillOf);
  const borders = kids(kid(root, "borders"), "border").map(borderOf);
  const styles = kids(kid(root, "cellXfs"), "xf").map((xf) => {
    const a = xf.attrs;
    const st: Style = { ...(fonts[Number(a.fontId ?? 0)] ?? {}), ...(fills[Number(a.fillId ?? 0)] ?? {}), ...(borders[Number(a.borderId ?? 0)] ?? {}) };
    const fmt = formats.get(Number(a.numFmtId ?? 0)) ?? "General";
    if (fmt !== "General") st.format = fmt;
    const al = kid(xf, "alignment");
    if (al) {
      const h = al.attrs.horizontal;
      if (h === "left" || h === "center" || h === "right" || h === "justify") st.h = h;
      if (h === "centerContinuous") st.h = "center";
      const v = al.attrs.vertical;
      if (v === "top" || v === "center") st.v = v === "center" ? "middle" : "top";
      if (al.attrs.wrapText === "1" || al.attrs.wrapText === "true") st.wrap = true;
      if (al.attrs.indent) st.indent = Number(al.attrs.indent);
    }
    if (a.quotePrefix === "1") st.quote = true;
    const prot = kid(xf, "protection");
    if (prot?.attrs.locked === "0" || prot?.attrs.locked === "false") st.unlocked = true;
    if (prot?.attrs.hidden === "1" || prot?.attrs.hidden === "true") st.hideFormula = true;
    return st;
  });
  const dxfs = kids(kid(root, "dxfs"), "dxf").map((d) => {
    const st: Partial<Style> = { ...fontOf(kid(d, "font")), ...fillOf(kid(d, "fill")), ...borderOf(kid(d, "border")) };
    const nf = kid(d, "numFmt");
    if (nf?.attrs.formatCode) st.format = nf.attrs.formatCode;
    // dxf font colours are explicit even when black
    const fc = colorOf(kid(kid(d, "font"), "color"), theme);
    if (fc) st.color = fc;
    delete st.size;
    return st;
  });
  return { styles: styles.length ? styles : [{}], dxfs };
}

function readTheme(xml: string | null): string[] {
  if (!xml) return THEME_DEFAULT;
  const root = parseXml(xml);
  const scheme = kid(kid(root, "themeElements"), "clrScheme");
  if (!scheme) return THEME_DEFAULT;
  const get = (name: string, fallback: string) => {
    const n = kid(scheme, name);
    const c = n?.children[0];
    return c?.attrs.lastClr ?? c?.attrs.val ?? fallback;
  };
  // the order Excel numbers theme colours: lt1, dk1, lt2, dk2, accent1-6, hlink, folHlink
  return [get("lt1", "FFFFFF"), get("dk1", "000000"), get("lt2", "E7E6E6"), get("dk2", "44546A"), ...[1, 2, 3, 4, 5, 6].map((i) => get(`accent${i}`, THEME_DEFAULT[3 + i]!)), get("hlink", "0563C1"), get("folHlink", "954F72")];
}

function sqref(text: string | undefined): Area[] {
  return (text ?? "").split(/\s+/).map((a) => parseArea(a)).filter((a): a is Area => a !== null);
}

/** An AutoFilter's lists of values. Other kinds (dates by year or month, conditions, top 10,
 * colours) are not read: the rows they hide come in as hidden rows. */
function filterColumns(node: XmlNode | undefined, area: Area): Record<number, FilterSpec> {
  const out: Record<number, FilterSpec> = {};
  for (const fc of kids(node, "filterColumn")) {
    const filters = kid(fc, "filters");
    if (!filters || kids(filters, "dateGroupItem").length) continue;
    const values = kids(filters, "filter").map((f) => f.attrs.val ?? "");
    if (filters.attrs.blank === "1" || filters.attrs.blank === "true") values.push("");
    if (values.length) out[area.c1 + Number(fc.attrs.colId ?? 0)] = { values };
  }
  return out;
}

/** Rows a filter hides are saved as hidden rows. Those failing one of its lists of values are the
 * filter's (it shows them again when cleared); other hidden rows stay hidden rows. */
/**
 * A column (or row) unlocked as a whole, as in a form made in Excel: its empty cells are unlocked
 * too. FlowLabs keeps locks on cells, so they get cells of their own, as far as the sheet is used
 * and a little past it (as Format cells does for whole columns), up to 200,000 of them.
 */
function openEmptyCells(cells: [number, number, CellJSON][], styles: Style[], colStyle: Map<number, number>, rowStyle: Map<number, number>) {
  const flags = (xf: number | undefined) => {
    const st = xf === undefined ? undefined : styles[xf];
    return { unlocked: st?.unlocked, hideFormula: st?.hideFormula };
  };
  const open = (xf: number | undefined) => {
    const f = flags(xf);
    return Boolean(f.unlocked || f.hideFormula);
  };
  const cols = [...colStyle].filter(([, xf]) => open(xf)).map(([c]) => c);
  const rows = [...rowStyle].filter(([, xf]) => open(xf)).map(([r]) => r);
  if (!cols.length && !rows.length) return;
  const taken = new Set(cells.map(([r, c]) => r * 16384 + c));
  let usedRows = 0;
  let usedCols = 0;
  for (const [r, c] of cells) {
    usedRows = Math.max(usedRows, r + 1);
    usedCols = Math.max(usedCols, c + 1);
  }
  const lastRow = Math.min(MAX_ROWS - 1, Math.max(usedRows, ...rows.map((r) => r + 1)) + 2000);
  const lastCol = Math.min(MAX_COLS - 1, Math.max(usedCols, ...cols.map((c) => c + 1)) + 200);
  // one style per lock and hide pair, added to the file's styles
  const made = new Map<string, number>();
  const styleFor = (xf: number) => {
    const f = flags(xf);
    const id = `${f.unlocked ? 1 : 0}${f.hideFormula ? 1 : 0}`;
    let at = made.get(id);
    if (at === undefined) {
      at = styles.length;
      styles.push({ ...(f.unlocked ? { unlocked: true } : {}), ...(f.hideFormula ? { hideFormula: true } : {}) });
      made.set(id, at);
    }
    return at;
  };
  let budget = 200_000;
  const add = (r: number, c: number) => {
    const k = r * 16384 + c;
    if (taken.has(k) || budget <= 0) return;
    // a row's own style comes before its column's, as in Excel
    const xf = rowStyle.get(r) ?? colStyle.get(c);
    if (!open(xf)) return;
    taken.add(k);
    budget--;
    cells.push([r, c, { s: styleFor(xf!) }]);
  };
  const wholeRows = new Set(rows);
  for (let r = 0; r <= lastRow && budget > 0; r++) {
    if (wholeRows.has(r)) for (let c = 0; c <= lastCol; c++) add(r, c);
    else for (const c of cols) add(r, c);
  }
}

function adoptFilterRows(json: SheetJSON, styles: Style[], cached: Map<string, string | number>) {
  const f = json.filter;
  const lists = f ? Object.entries(f.columns).filter(([, spec]) => spec.values) : [];
  if (!f || !lists.length || !json.hiddenRows?.length) return;
  const cells = new Map(json.cells.map(([r, c, cell]) => [`${r},${c}`, cell]));
  /** What a cell shows (as a filter compares it), or null when the file does not say. */
  const shown = (r: number, c: number): string | null => {
    const cell = cells.get(`${r},${c}`);
    const v = cell?.f !== undefined ? cached.get(`${r},${c}`) : cell?.v;
    if (v === undefined || v === null) return cell?.f !== undefined ? null : "";
    if (typeof v === "string") return v;
    if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
    if (typeof v === "number") return formatValue(v, styles[cell?.s ?? 0]?.format ?? "General").text;
    return typeof v === "object" && "e" in v ? String((v as { e: string }).e) : null;
  };
  // a row is the filter's when a list of values leaves it out; when the file can't say, it stays hidden
  const filtered = (r: number) => r > f.area.r1 && r <= f.area.r2 && lists.some(([c, spec]) => {
    const t = shown(r, Number(c));
    return t !== null && !spec.values!.includes(t);
  });
  json.filterHidden = json.hiddenRows.filter(filtered);
  json.hiddenRows = json.hiddenRows.filter((r) => !filtered(r));
}

/** Collapsed marks on summary rows before their groups, moved to the row just after each group. */
function summariesAfter(levels: [number, number][], collapsed: number[]): number[] {
  const level = new Map(levels);
  return collapsed.map((r) => {
    const inner = level.get(r + 1) ?? 0;
    if (inner <= (level.get(r) ?? 0)) return r;
    let end = r + 1;
    while ((level.get(end + 1) ?? 0) >= inner) end++;
    return end + 1;
  });
}

const CF_OPS: Record<string, string> = { greaterThan: ">", lessThan: "<", greaterThanOrEqual: ">=", lessThanOrEqual: "<=", equal: "=", notEqual: "<>", between: "between", notBetween: "notBetween" };
const DV_OPS: Record<string, Validation["op"]> = { between: "between", notBetween: "notBetween", equal: "=", notEqual: "<>", greaterThan: ">", lessThan: "<", greaterThanOrEqual: ">=", lessThanOrEqual: "<=" };

export async function readXlsx(bytes: Uint8Array): Promise<WorkbookJSON> {
  const files = await unzip(bytes);
  const workbookPath = (() => {
    const root = read(files, "_rels/.rels");
    if (root) for (const r of kids(parseXml(root), "Relationship")) if (/officeDocument$/.test(r.attrs.Type ?? "")) return r.attrs.Target!.replace(/^\//, "");
    return "xl/workbook.xml";
  })();
  const wbXml = read(files, workbookPath);
  if (!wbXml) throw new Error("This file has no workbook in it. Is it an .xlsx from Excel (not .xls or .xlsb)?");
  const wbRoot = parseXml(wbXml);
  const wbRels = rels(files, workbookPath);
  let themeXml: string | null = null;
  let stylesXml: string | null = null;
  let stringsXml: string | null = null;
  for (const r of wbRels.values()) {
    if (r.type.endsWith("/theme")) themeXml = read(files, r.target);
    if (r.type.endsWith("/styles")) stylesXml = read(files, r.target);
    if (r.type.endsWith("/sharedStrings")) stringsXml = read(files, r.target);
  }
  const theme = readTheme(themeXml);
  const { styles, dxfs } = readStyles(stylesXml, theme);
  const strings = stringsXml ? kids(parseXml(stringsXml), "si").map(textOf) : [];
  const dateStyle = styles.map((s) => Boolean(s.format && isDateFormat(s.format)));
  const sheets: SheetJSON[] = [];
  const sheetNodes = kids(kid(wbRoot, "sheets"), "sheet");
  const tables: TableDef[][] = [];
  const drawings: { json: SheetJSON; path: string }[] = [];
  const extras: { json: SheetJSON; root: XmlNode }[] = [];
  const slicerSheets: { json: SheetJSON; rels: Map<string, { target: string; type: string }>; drawing?: string }[] = [];
  const tableInfo = new Map<string, { name: string; columns: string[] }>();
  for (const [index, node] of sheetNodes.entries()) {
    const rel = wbRels.get(node.attrs.id ?? "");
    const name = node.attrs.name ?? `Sheet${index + 1}`;
    const json: SheetJSON = { uid: index + 1, name, cells: [], hidden: node.attrs.state === "hidden" || node.attrs.state === "veryHidden" ? true : undefined };
    sheets.push(json);
    tables.push([]);
    if (!rel) continue;
    const xml = read(files, rel.target);
    if (!xml) continue;
    if (!rel.type.endsWith("/worksheet")) continue;
    const root = parseXml(xml);
    const sheetRels = rels(files, rel.target);
    // columns, rows, views
    const formatPr = kid(root, "sheetFormatPr");
    const defaultWidth = formatPr?.attrs.defaultColWidth ? colPx(Number(formatPr.attrs.defaultColWidth)) : null;
    const widths: [number, number][] = [];
    const hiddenCols: number[] = [];
    const colLevels: [number, number][] = [];
    const collapsedCols: number[] = [];
    // whole columns' and rows' own styles: FlowLabs keeps only whether their empty cells are locked
    const colStyle = new Map<number, number>();
    const rowStyle = new Map<number, number>();
    for (const col of kids(kid(root, "cols"), "col")) {
      const min = Number(col.attrs.min) - 1;
      const max = Math.min(Number(col.attrs.max) - 1, min + 2000);
      for (let c = min; c <= max; c++) {
        if (col.attrs.style) colStyle.set(c, Number(col.attrs.style));
        if (col.attrs.width && (col.attrs.customWidth === "1" || col.attrs.customWidth === "true" || true)) widths.push([c, colPx(Number(col.attrs.width))]);
        if (col.attrs.hidden === "1" || col.attrs.hidden === "true") hiddenCols.push(c);
        if (Number(col.attrs.outlineLevel ?? 0) > 0) colLevels.push([c, Math.min(7, Number(col.attrs.outlineLevel))]);
        if (col.attrs.collapsed === "1" || col.attrs.collapsed === "true") collapsedCols.push(c);
      }
    }
    if (defaultWidth && defaultWidth !== 96) void defaultWidth;
    json.colWidths = widths;
    json.hiddenCols = hiddenCols;
    if (colLevels.length) json.colLevels = colLevels;
    if (collapsedCols.length) json.collapsedCols = collapsedCols;
    const view = kid(kid(root, "sheetViews"), "sheetView");
    if (view?.attrs.showGridLines === "0") json.showGrid = false;
    const pane = kid(view, "pane");
    if (pane && (pane.attrs.state === "frozen" || pane.attrs.state === "frozenSplit")) {
      json.freezeRows = Number(pane.attrs.ySplit ?? 0);
      json.freezeCols = Number(pane.attrs.xSplit ?? 0);
    }
    const heights: [number, number][] = [];
    const hiddenRows: number[] = [];
    const rowLevels: [number, number][] = [];
    const collapsedRows: number[] = [];
    const shared = new Map<string, { f: string; row: number; col: number }>();
    const cached = new Map<string, string | number>();
    const arrays: Area[] = [];
    const cells: [number, number, CellJSON][] = [];
    for (const row of kids(kid(root, "sheetData"), "row")) {
      const r = Number(row.attrs.r) - 1;
      if (row.attrs.ht && (row.attrs.customHeight === "1" || row.attrs.customHeight === "true")) heights.push([r, Math.round((Number(row.attrs.ht) * 4) / 3)]);
      if (row.attrs.hidden === "1" || row.attrs.hidden === "true") hiddenRows.push(r);
      if (Number(row.attrs.outlineLevel ?? 0) > 0) rowLevels.push([r, Math.min(7, Number(row.attrs.outlineLevel))]);
      if (row.attrs.collapsed === "1" || row.attrs.collapsed === "true") collapsedRows.push(r);
      if ((row.attrs.customFormat === "1" || row.attrs.customFormat === "true") && row.attrs.s) rowStyle.set(r, Number(row.attrs.s));
      let nextCol = 0;
      for (const c of kids(row, "c")) {
        const ref = c.attrs.r;
        let col = nextCol;
        let rr = r;
        if (ref) {
          const m = /^([A-Z]+)(\d+)$/.exec(ref);
          if (m) {
            col = colIndex(m[1]!);
            rr = Number(m[2]) - 1;
          }
        }
        nextCol = col + 1;
        const cell: CellJSON = {};
        const s = Number(c.attrs.s ?? 0);
        if (s) cell.s = s;
        const t = c.attrs.t ?? "n";
        const v = kid(c, "v")?.text;
        const fNode = kid(c, "f");
        if (fNode) {
          let f = fNode.text;
          // a data table: =TABLE(row input, column input) over its results, which it works out again
          if (fNode.attrs.t === "dataTable" && fNode.attrs.ref) {
            const area = parseArea(fNode.attrs.ref);
            const yes = (x: string | undefined) => x === "1" || x === "true";
            // an input cell that was deleted reads #REF!, as in Excel
            const pick = (name: "r1" | "r2", del: "del1" | "del2") => (yes(fNode.attrs[del]) ? "#REF!" : (fNode.attrs[name] ?? "").replace(/\$/g, ""));
            const r1 = pick("r1", "del1");
            const r2 = pick("r2", "del2");
            if (area && r1) {
              f = yes(fNode.attrs.dt2D) ? `TABLE(${r1},${r2})` : yes(fNode.attrs.dtr) ? `TABLE(${r1},)` : `TABLE(,${r1})`;
              (json.dataTables ??= []).push({ area });
              arrays.push(area);
            }
          }
          if (fNode.attrs.t === "array" && fNode.attrs.ref) {
            const area = parseArea(fNode.attrs.ref);
            if (area && (area.r1 !== area.r2 || area.c1 !== area.c2)) arrays.push(area);
          }
          if (fNode.attrs.t === "shared") {
            const si = fNode.attrs.si ?? "";
            if (f) shared.set(si, { f, row: rr, col });
            else {
              const master = shared.get(si);
              if (master) f = shiftFormula(master.f, rr - master.row, col - master.col);
            }
          }
          if (f) cell.f = f.replace(/_xlfn\._xlws\.|_xlfn\.|_xlws\.|_xlpm\./g, "");
          // the result the file keeps, for deciding which hidden rows a filter hid
          if (f && v !== undefined) cached.set(`${rr},${col}`, t === "str" || t === "s" ? (t === "s" ? (strings[Number(v)] ?? "") : v) : t === "b" ? (v === "1" ? "TRUE" : "FALSE") : t === "e" ? v : Number(v));
        }
        if (cell.f === undefined) {
          if (t === "s") cell.v = strings[Number(v)] ?? "";
          else if (t === "inlineStr") cell.v = textOf(kid(c, "is"));
          else if (t === "str") cell.v = v ?? "";
          else if (t === "b") cell.v = v === "1";
          else if (t === "e") cell.v = { e: v ?? "#N/A" };
          else if (t === "d") {
            const d = parseDate(String(v).replace("T", " ").replace(/Z$/, ""));
            cell.v = d ?? v ?? null;
          } else if (v !== undefined && v !== "") cell.v = Number(v);
          if (cell.v === undefined && !cell.s) continue;
        }
        cells.push([rr, col, cell]);
      }
    }
    void dateStyle;
    openEmptyCells(cells, styles, colStyle, rowStyle);
    // cells an array formula spills into are its results, not values of their own
    json.cells = arrays.length
      ? cells.filter(([r, c, cell]) => cell.f !== undefined || !arrays.some((a) => r >= a.r1 && r <= a.r2 && c >= a.c1 && c <= a.c2 && !(r === a.r1 && c === a.c1)))
      : cells;
    json.rowHeights = heights;
    json.hiddenRows = hiddenRows;
    // FlowLabs puts a group's summary just after it: files with it before (above, or left) move it
    const outlinePr = kid(kid(root, "sheetPr"), "outlinePr");
    const before = (v: string | undefined) => v === "0" || v === "false";
    if (rowLevels.length) json.rowLevels = rowLevels;
    if (collapsedRows.length) json.collapsedRows = before(outlinePr?.attrs.summaryBelow) ? summariesAfter(rowLevels, collapsedRows) : collapsedRows;
    if (json.colLevels && json.collapsedCols && before(outlinePr?.attrs.summaryRight)) json.collapsedCols = summariesAfter(json.colLevels, json.collapsedCols);
    json.merges = kids(kid(root, "mergeCells"), "mergeCell").flatMap((m) => sqref(m.attrs.ref));
    const protection = readProtection(kid(root, "sheetProtection"));
    if (protection) json.protection = protection;
    const watches = kids(kid(root, "cellWatches"), "cellWatch").flatMap((w) => {
      const a = w.attrs.r ? parseArea(w.attrs.r) : null;
      return a ? [{ row: a.r1, col: a.c1 }] : [];
    });
    if (watches.length) json.watches = watches;
    const scenarios = readScenarios(kid(root, "scenarios"));
    if (scenarios.length) json.scenarios = scenarios;
    const ignored = readIgnoredErrors(kid(root, "ignoredErrors"));
    if (ignored.length) json.ignoredErrors = ignored;
    const filter = kid(root, "autoFilter");
    if (filter?.attrs.ref) {
      const area = parseArea(filter.attrs.ref);
      if (area) json.filter = { area, columns: filterColumns(filter, area) };
    }
    // data validation
    const validations: Validation[] = [];
    for (const dv of kids(kid(root, "dataValidations"), "dataValidation")) {
      const kind = dv.attrs.type ?? "none";
      const f1 = kid(dv, "formula1")?.text ?? "";
      const f2 = kid(dv, "formula2")?.text;
      const map: Record<string, Validation["kind"]> = { list: "list", whole: "whole", decimal: "decimal", date: "date", time: "time", textLength: "length", custom: "custom" };
      if (!map[kind]) continue;
      const v: Validation = {
        area: sqref(dv.attrs.sqref)[0]!, kind: map[kind]!, allowBlank: dv.attrs.allowBlank === "1",
        // showDropDown="1" means the arrow is hidden (Excel's naming)
        dropdown: dv.attrs.showDropDown !== "1",
        op: DV_OPS[dv.attrs.operator ?? "between"] ?? "between",
        prompt: dv.attrs.prompt,
        error: dv.attrs.error || dv.attrs.errorStyle ? { style: (dv.attrs.errorStyle as "stop" | "warning" | "information") === "information" ? "info" : ((dv.attrs.errorStyle as "stop" | "warning") ?? "stop"), title: dv.attrs.errorTitle, message: dv.attrs.error } : undefined,
      };
      if (!v.area) continue;
      if (kind === "list") v.source = f1.startsWith('"') ? f1.slice(1, -1) : "=" + f1;
      else if (kind === "custom") v.source = "=" + f1;
      else {
        v.a = /^-?[\d.]+$/.test(f1) ? f1 : "=" + f1;
        if (f2 !== undefined) v.b = /^-?[\d.]+$/.test(f2) ? f2 : "=" + f2;
        if (kind === "date" || kind === "time") {
          v.a = v.a?.startsWith("=") ? v.a : v.a;
        }
      }
      for (const extra of sqref(dv.attrs.sqref).slice(1)) validations.push({ ...v, area: extra });
      validations.push(v);
    }
    json.validations = validations;
    // conditional formatting
    const conditionals: Conditional[] = [];
    for (const cf of kids(root, "conditionalFormatting")) {
      const areas = sqref(cf.attrs.sqref);
      const rules = kids(cf, "cfRule").sort((a, b) => Number(a.attrs.priority ?? 0) - Number(b.attrs.priority ?? 0));
      for (const rule of rules) {
        const style = rule.attrs.dxfId !== undefined ? dxfs[Number(rule.attrs.dxfId)] : undefined;
        const formulas = kids(rule, "formula").map((f) => f.text);
        const base = { style, stop: rule.attrs.stopIfTrue === "1" };
        let made: Omit<Conditional, "id" | "area"> | null = null;
        switch (rule.attrs.type) {
          case "cellIs": made = { ...base, kind: "cell", op: CF_OPS[rule.attrs.operator ?? "equal"] ?? "=", a: formulas[0] !== undefined ? (/^-?[\d.]+$/.test(formulas[0]) ? formulas[0] : "=" + formulas[0]) : undefined, b: formulas[1] !== undefined ? (/^-?[\d.]+$/.test(formulas[1]) ? formulas[1] : "=" + formulas[1]) : undefined }; break;
          case "expression": made = { ...base, kind: "formula", formula: "=" + (formulas[0] ?? "FALSE") }; break;
          case "containsText": made = { ...base, kind: "text", op: "contains", a: rule.attrs.text }; break;
          case "notContainsText": made = { ...base, kind: "text", op: "notContains", a: rule.attrs.text }; break;
          case "beginsWith": made = { ...base, kind: "text", op: "begins", a: rule.attrs.text }; break;
          case "endsWith": made = { ...base, kind: "text", op: "ends", a: rule.attrs.text }; break;
          case "top10": made = { ...base, kind: "top", n: Number(rule.attrs.rank ?? 10), percent: rule.attrs.percent === "1", bottom: rule.attrs.bottom === "1" }; break;
          case "aboveAverage": made = { ...base, kind: "average", above: rule.attrs.aboveAverage !== "0" }; break;
          case "duplicateValues": made = { ...base, kind: "duplicate" }; break;
          case "uniqueValues": made = { ...base, kind: "unique" }; break;
          case "containsBlanks": made = { ...base, kind: "blank" }; break;
          case "notContainsBlanks": made = { ...base, kind: "noblank" }; break;
          case "containsErrors": made = { ...base, kind: "error" }; break;
          case "timePeriod": made = { ...base, kind: "date", op: rule.attrs.timePeriod === "last7Days" ? "last7" : (rule.attrs.timePeriod ?? "today") }; break;
          case "colorScale": made = { kind: "scale", colors: kids(kid(rule, "colorScale"), "color").map((c) => colorOf(c, theme) ?? "#ffffff") }; break;
          case "dataBar": made = { kind: "bar", colors: [colorOf(kid(kid(rule, "dataBar"), "color"), theme) ?? "#638ec6"] }; break;
          case "iconSet": {
            const set = kid(rule, "iconSet")?.attrs.iconSet ?? "3TrafficLights1";
            made = { kind: "icons", icons: /Arrow/.test(set) ? "arrows" : /Flag/.test(set) ? "flags" : /Star/.test(set) ? "stars" : "traffic" };
            break;
          }
        }
        if (made) for (const area of areas) conditionals.push({ ...made, id: uid(), area } as Conditional);
      }
    }
    json.conditionals = conditionals;
    // tables and notes
    for (const part of kids(kid(root, "tableParts"), "tablePart")) {
      const t = sheetRels.get(part.attrs.id ?? "");
      const txml = t && read(files, t.target);
      if (!txml) continue;
      const tn = parseXml(txml);
      const area = parseArea(tn.attrs.ref ?? "");
      if (!area) continue;
      const styleName = kid(tn, "tableStyleInfo")?.attrs.name ?? "TableStyleMedium2";
      // the styles FlowLabs writes, then Excel's others by the accent colour they use
      const named: Record<string, string> = { TableStyleMedium2: "blue", TableStyleMedium3: "orange", TableStyleMedium1: "grey", TableStyleLight1: "plain", TableStyleMedium7: "green", TableStyleMedium5: "purple" };
      const n = Number(/(\d+)$/.exec(styleName)?.[1] ?? 2);
      const accents = ["grey", "blue", "orange", "grey", "orange", "blue", "green"];
      const tableName = tn.attrs.displayName ?? tn.attrs.name ?? `Table${index + 1}`;
      tables[index]!.push({ name: tableName, area, style: named[styleName] ?? (/^TableStyleLight/.test(styleName) && n <= 7 ? "plain" : accents[(n - 1) % accents.length]) ?? "blue", banded: kid(tn, "tableStyleInfo")?.attrs.showRowStripes !== "0", totals: Number(tn.attrs.totalsRowCount ?? 0) > 0, header: tn.attrs.headerRowCount !== "0" });
      if (tn.attrs.id) tableInfo.set(tn.attrs.id, { name: tableName, columns: kids(kid(tn, "tableColumns"), "tableColumn").map((c) => c.attrs.name ?? "") });
      if (!json.filter && kid(tn, "autoFilter")) json.filter = { area, columns: filterColumns(kid(tn, "autoFilter"), area) };
    }
    for (const r of sheetRels.values()) {
      if (!r.type.endsWith("/comments")) continue;
      const cxml = read(files, r.target);
      if (!cxml) continue;
      for (const c of kids(kid(parseXml(cxml), "commentList"), "comment")) {
        const at = parseArea(c.attrs.ref ?? "");
        if (!at) continue;
        const note = textOf(kid(c, "text")).trim();
        const existing = cells.find(([rr, cc]) => rr === at.r1 && cc === at.c1);
        if (existing) existing[2].n = note;
        else cells.push([at.r1, at.c1, { n: note }]);
      }
    }
    json.tables = tables[index];
    adoptFilterRows(json, styles, cached);
    const drawing = sheetRels.get(kid(root, "drawing")?.attrs.id ?? "");
    if (drawing) drawings.push({ json, path: drawing.target });
    if (kid(root, "extLst")) extras.push({ json, root });
    if ([...sheetRels.values()].some((r) => r.type.endsWith("/slicer"))) slicerSheets.push({ json, rels: sheetRels, drawing: drawing?.target });
  }
  // charts last: their data may be on a sheet after theirs
  const uids = new Map(sheets.map((s) => [s.name.toLowerCase(), s.uid!]));
  const parts = { read: (path: string) => read(files, path), rels: (path: string) => rels(files, path), bytes: (path: string) => files.get(path.replace(/^\//, "")) };
  for (const { json, path } of drawings) {
    const charts = readSheetCharts(parts, path, json, uids);
    if (charts.length) json.charts = charts;
    const pictures = readSheetPictures(parts, path, json);
    if (pictures.length) json.pictures = pictures;
  }
  for (const { json, root } of extras) {
    const sparklines = readSparklines(root, json.name, uids, (n) => colorOf(n, theme));
    if (sparklines.length) json.sparklines = sparklines;
  }
  if (slicerSheets.length) {
    const caches = readSlicerCaches(parts, wbRels);
    for (const { json, rels: sr, drawing } of slicerSheets) {
      const slicers = readSheetSlicers(parts, sr, json, drawing, caches, tableInfo);
      if (slicers.length) json.slicers = slicers;
    }
  }
  const names = kids(kid(wbRoot, "definedNames"), "definedName")
    .filter((n) => !(n.attrs.name ?? "").startsWith("_xlnm.") && n.attrs.hidden !== "1" && !(/^Slicer_/.test(n.attrs.name ?? "") && n.text.trim() === "#N/A"))
    .map((n) => ({ name: n.attrs.name!, formula: n.text.replace(/_xlfn\.|_xlpm\./g, ""), sheet: n.attrs.localSheetId !== undefined ? (sheets[Number(n.attrs.localSheetId)]?.name ?? null) : null }));
  return { format: "flowlabs-workbook", version: 1, sheets, styles, names };
}

// ----------------------------------------------------------------------------------- writing

const hex = (c: string | undefined) => (c ? "FF" + c.replace("#", "").toUpperCase().padEnd(6, "0").slice(0, 6) : undefined);

export async function writeXlsx(wb: Workbook): Promise<Uint8Array> {
  const strings: string[] = [];
  const stringIndex = new Map<string, number>();
  const sst = (s: string) => {
    let i = stringIndex.get(s);
    if (i === undefined) {
      i = strings.length;
      strings.push(s);
      stringIndex.set(s, i);
    }
    return i;
  };
  // styles: one xf per style in use
  const fonts: string[] = ['<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>'];
  const fills: string[] = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const borders: string[] = ["<border><left/><right/><top/><bottom/><diagonal/></border>"];
  const numFmts: string[] = [];
  const formatIds = new Map<string, number>(Object.entries(XLSX_BUILTIN).map(([k, v]) => [v, Number(k)]));
  const xfs: string[] = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  const xfFor = new Map<number, number>([[0, 0]]);
  const intern = (list: string[], xml: string) => {
    const i = list.indexOf(xml);
    if (i >= 0) return i;
    list.push(xml);
    return list.length - 1;
  };
  const edge = (side: string, e?: BorderEdge) =>
    e ? `<${side} style="${e.style === "double" ? "double" : e.style}">${e.color ? `<color rgb="${hex(e.color)}"/>` : '<color auto="1"/>'}</${side}>` : `<${side}/>`;
  const fontXml = (st: Partial<Style>) =>
    `<font>${st.bold ? "<b/>" : ""}${st.italic ? "<i/>" : ""}${st.strike ? "<strike/>" : ""}${st.underline ? "<u/>" : ""}<sz val="${st.size ?? 11}"/>${st.color ? `<color rgb="${hex(st.color)}"/>` : '<color theme="1"/>'}<name val="${escapeXml(st.font ?? "Calibri")}"/><family val="2"/></font>`;
  const styleXf = (id: number): number => {
    let found = xfFor.get(id);
    if (found !== undefined) return found;
    const st = wb.style(id);
    const fontId = intern(fonts, fontXml(st));
    const fillId = st.fill ? intern(fills, `<fill><patternFill patternType="solid"><fgColor rgb="${hex(st.fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const borderId = st.top || st.bottom || st.left || st.right ? intern(borders, `<border>${edge("left", st.left)}${edge("right", st.right)}${edge("top", st.top)}${edge("bottom", st.bottom)}<diagonal/></border>`) : 0;
    let numFmtId = 0;
    if (st.format && st.format !== "General") {
      numFmtId = formatIds.get(st.format) ?? -1;
      if (numFmtId < 0) {
        numFmtId = 164 + numFmts.length;
        numFmts.push(`<numFmt numFmtId="${numFmtId}" formatCode="${escapeXml(st.format)}"/>`);
        formatIds.set(st.format, numFmtId);
      }
    }
    const align = st.h || st.v || st.wrap || st.indent ? `<alignment${st.h ? ` horizontal="${st.h}"` : ""}${st.v ? ` vertical="${st.v === "middle" ? "center" : st.v}"` : ""}${st.wrap ? ' wrapText="1"' : ""}${st.indent ? ` indent="${st.indent}"` : ""}/>` : "";
    const prot = st.unlocked || st.hideFormula ? `<protection${st.unlocked ? ' locked="0"' : ""}${st.hideFormula ? ' hidden="1"' : ""}/>` : "";
    xfs.push(`<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"${numFmtId ? ' applyNumberFormat="1"' : ""}${fontId ? ' applyFont="1"' : ""}${fillId ? ' applyFill="1"' : ""}${borderId ? ' applyBorder="1"' : ""}${align ? ' applyAlignment="1"' : ""}${prot ? ' applyProtection="1"' : ""}${st.quote ? ' quotePrefix="1"' : ""}>${align}${prot}</xf>`);
    found = xfs.length - 1;
    xfFor.set(id, found);
    return found;
  };
  const dxfs: string[] = [];
  const dxf = (st: Partial<Style> | undefined) => {
    if (!st) return undefined;
    const font = st.bold || st.italic || st.color || st.underline || st.strike ? `<font>${st.bold ? "<b/>" : ""}${st.italic ? "<i/>" : ""}${st.strike ? "<strike/>" : ""}${st.underline ? "<u/>" : ""}${st.color ? `<color rgb="${hex(st.color)}"/>` : ""}</font>` : "";
    const fill = st.fill ? `<fill><patternFill><bgColor rgb="${hex(st.fill)}"/></patternFill></fill>` : "";
    return intern(dxfs, `<dxf>${font}${fill}</dxf>`);
  };

  const sheetFiles: [string, string][] = [];
  const tableFiles: [string, string][] = [];
  const sheetRels: [string, string][] = [];
  let tableCount = 0;
  const chartFiles: [string, string][] = [];
  const drawingParts: string[] = [];
  const chartParts: string[] = [];
  // tables are numbered in the order they are written, which slicer caches refer to
  const tableIds = new Map<string, number>();
  for (const s of wb.sheets) for (const t of s.tables) tableIds.set(t.name.toLowerCase(), tableIds.size + 1);
  const slicerPlan = planSlicers(wb, tableIds);
  const slicerFiles: [string, string][] = [];
  const slicerParts: string[] = [];
  const mediaFiles: [string, Uint8Array][] = [];
  const imageTypes = new Set<string>();
  /** An AutoFilter's lists of values, for Excel to keep (other kinds are written as the rows they hide). */
  const filterXml = (f: AutoFilter, c1: number, c2: number) =>
    Object.entries(f.columns)
      .filter(([c, spec]) => spec.values && Number(c) >= c1 && Number(c) <= c2)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([c, spec]) => `<filterColumn colId="${Number(c) - c1}"><filters${spec.values!.includes("") ? ' blank="1"' : ""}>${spec.values!.filter((v) => v !== "").map((v) => `<filter val="${escapeXml(v)}"/>`).join("")}</filters></filterColumn>`)
      .join("");
  wb.sheets.forEach((sheet, index) => {
    const rows = new Map<number, string[]>();
    const sorted = [...sheet.cells.entries()].sort((a, b) => a[0] - b[0]);
    for (const [k, cell] of sorted) {
      const r = keyRow(k);
      const c = keyCol(k);
      const ref = cellName(r, c);
      const s = cell.s ? styleXf(cell.s) : 0;
      const sAttr = s ? ` s="${s}"` : "";
      let xml: string;
      if (cell.f !== undefined) {
        const v = cell.v;
        const spill = sheet.spills.get(k);
        const table = dataTableXml(sheet, r, c, cell.f);
        const f = table ?? (spill ? `<f t="array" ref="${cellName(spill.r1, spill.c1)}:${cellName(spill.r2, spill.c2)}">${escapeXml(forFile(cell.f))}</f>` : `<f>${escapeXml(forFile(cell.f))}</f>`);
        if (typeof v === "number") xml = `<c r="${ref}"${sAttr}>${f}<v>${v}</v></c>`;
        else if (typeof v === "boolean") xml = `<c r="${ref}"${sAttr} t="b">${f}<v>${v ? 1 : 0}</v></c>`;
        else if (v instanceof CellError) xml = `<c r="${ref}"${sAttr} t="e">${f}<v>${escapeXml(v.code)}</v></c>`;
        else xml = `<c r="${ref}"${sAttr} t="str">${f}<v>${escapeXml(String(v ?? ""))}</v></c>`;
      } else {
        const v = cell.v;
        if (v === null) xml = s ? `<c r="${ref}"${sAttr}/>` : "";
        else if (typeof v === "number") xml = `<c r="${ref}"${sAttr}><v>${Number.isFinite(v) ? v : 0}</v></c>`;
        else if (typeof v === "boolean") xml = `<c r="${ref}"${sAttr} t="b"><v>${v ? 1 : 0}</v></c>`;
        else if (v instanceof CellError) xml = `<c r="${ref}"${sAttr} t="e"><v>${escapeXml(v.code)}</v></c>`;
        else xml = `<c r="${ref}"${sAttr} t="s"><v>${sst(v)}</v></c>`;
      }
      if (!xml) continue;
      const list = rows.get(r) ?? [];
      list.push(xml);
      rows.set(r, list);
    }
    // spilled cells keep their values, so other apps see them
    for (const [anchor, area] of sheet.spills) {
      const a = sheet.cells.get(anchor);
      if (!a?.arr) continue;
      for (let r = area.r1; r <= area.r2; r++)
        for (let c = area.c1; c <= area.c2; c++) {
          if (r === area.r1 && c === area.c1) continue;
          const v = a.arr.get(r - area.r1, c - area.c1);
          const ref = cellName(r, c);
          const xml = typeof v === "number" ? `<c r="${ref}"><v>${v}</v></c>` : typeof v === "string" ? `<c r="${ref}" t="str"><v>${escapeXml(v)}</v></c>` : typeof v === "boolean" ? `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>` : "";
          if (!xml) continue;
          const list = rows.get(r) ?? [];
          list.push(xml);
          rows.set(r, list);
        }
    }
    const rowNumbers = new Set([...rows.keys(), ...sheet.rowHeights.keys(), ...sheet.hiddenRows, ...sheet.filterHidden, ...sheet.rowLevels.keys(), ...sheet.collapsedRows]);
    const rowXml = [...rowNumbers].sort((a, b) => a - b).map((r) => {
      const cells = (rows.get(r) ?? []).sort((x, y) => colIndex(/r="([A-Z]+)/.exec(x)![1]!) - colIndex(/r="([A-Z]+)/.exec(y)![1]!));
      const h = sheet.rowHeights.get(r);
      const hidden = sheet.hiddenRows.has(r) || sheet.filterHidden.has(r);
      const level = sheet.rowLevels.get(r);
      return `<row r="${r + 1}"${h !== undefined ? ` ht="${(h * 0.75).toFixed(2)}" customHeight="1"` : ""}${hidden ? ' hidden="1"' : ""}${level ? ` outlineLevel="${level}"` : ""}${sheet.collapsedRows.has(r) ? ' collapsed="1"' : ""}>${cells.join("")}</row>`;
    });
    const bounds = wb.bounds(sheet);
    const dimension = bounds.rows && bounds.cols ? `A1:${cellName(bounds.rows - 1, bounds.cols - 1)}` : "A1";
    const cols = new Set([...sheet.colWidths.keys(), ...sheet.hiddenCols, ...sheet.colLevels.keys(), ...sheet.collapsedCols]);
    const colXml = cols.size ? `<cols>${[...cols].sort((a, b) => a - b).map((c) => `<col min="${c + 1}" max="${c + 1}" width="${colChars(sheet.colWidths.get(c) ?? 96).toFixed(2)}" customWidth="1"${sheet.hiddenCols.has(c) ? ' hidden="1"' : ""}${sheet.colLevels.get(c) ? ` outlineLevel="${sheet.colLevels.get(c)}"` : ""}${sheet.collapsedCols.has(c) ? ' collapsed="1"' : ""}/>`).join("")}</cols>` : "";
    let outlineRows = 0;
    for (const v of sheet.rowLevels.values()) if (v > outlineRows) outlineRows = v;
    let outlineCols = 0;
    for (const v of sheet.colLevels.values()) if (v > outlineCols) outlineCols = v;
    const freeze = sheet.freezeRows || sheet.freezeCols ? `<pane${sheet.freezeCols ? ` xSplit="${sheet.freezeCols}"` : ""}${sheet.freezeRows ? ` ySplit="${sheet.freezeRows}"` : ""} topLeftCell="${cellName(sheet.freezeRows, sheet.freezeCols)}" activePane="${sheet.freezeRows && sheet.freezeCols ? "bottomRight" : sheet.freezeRows ? "bottomLeft" : "topRight"}" state="frozen"/>` : "";
    const views = `<sheetViews><sheetView workbookViewId="0"${sheet.showGrid ? "" : ' showGridLines="0"'}${index === 0 ? ' tabSelected="1"' : ""}>${freeze}</sheetView></sheetViews>`;
    const merges = sheet.merges.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${cellName(m.r1, m.c1)}:${cellName(m.r2, m.c2)}"/>`).join("")}</mergeCells>` : "";
    const tableHere = sheet.tables;
    const filter = sheet.filter && !tableHere.some((t) => t.area.r1 === sheet.filter!.area.r1 && t.area.c1 === sheet.filter!.area.c1) ? `<autoFilter ref="${cellName(sheet.filter.area.r1, sheet.filter.area.c1)}:${cellName(sheet.filter.area.r2, sheet.filter.area.c2)}">${filterXml(sheet.filter, sheet.filter.area.c1, sheet.filter.area.c2)}</autoFilter>` : "";
    let priority = 1;
    const cfXml = sheet.conditionals.map((rule) => {
      const ref = `${cellName(rule.area.r1, rule.area.c1)}:${cellName(Math.min(rule.area.r2, 1_048_575), rule.area.c2)}`;
      const d = dxf(rule.style);
      const dAttr = d !== undefined ? ` dxfId="${d}"` : "";
      const p = priority++;
      const formula = (s?: string) => (s === undefined ? "" : `<formula>${escapeXml(s.startsWith("=") ? s.slice(1) : /^-?[\d.]+$/.test(s) ? s : `"${s}"`)}</formula>`);
      const opName = Object.entries(CF_OPS).find(([, v]) => v === rule.op)?.[0] ?? "equal";
      const tl = cellName(rule.area.r1, rule.area.c1);
      let body: string;
      switch (rule.kind) {
        case "cell": body = `<cfRule type="cellIs"${dAttr} priority="${p}" operator="${opName}">${formula(rule.a)}${formula(rule.b)}</cfRule>`; break;
        case "formula": body = `<cfRule type="expression"${dAttr} priority="${p}">${formula(rule.formula)}</cfRule>`; break;
        case "text": {
          const t = escapeXml(rule.a ?? "");
          const type = rule.op === "begins" ? "beginsWith" : rule.op === "ends" ? "endsWith" : rule.op === "notContains" ? "notContainsText" : "containsText";
          const f = rule.op === "begins" ? `LEFT(${tl},LEN("${t}"))="${t}"` : rule.op === "ends" ? `RIGHT(${tl},LEN("${t}"))="${t}"` : rule.op === "notContains" ? `ISERROR(SEARCH("${t}",${tl}))` : `NOT(ISERROR(SEARCH("${t}",${tl})))`;
          body = `<cfRule type="${type}"${dAttr} priority="${p}" operator="${type === "containsText" ? "containsText" : type === "notContainsText" ? "notContains" : type}" text="${t}"><formula>${f}</formula></cfRule>`;
          break;
        }
        case "top": body = `<cfRule type="top10"${dAttr} priority="${p}" rank="${rule.n ?? 10}"${rule.percent ? ' percent="1"' : ""}${rule.bottom ? ' bottom="1"' : ""}/>`; break;
        case "average": body = `<cfRule type="aboveAverage"${dAttr} priority="${p}"${rule.above === false ? ' aboveAverage="0"' : ""}/>`; break;
        case "duplicate": body = `<cfRule type="duplicateValues"${dAttr} priority="${p}"/>`; break;
        case "unique": body = `<cfRule type="uniqueValues"${dAttr} priority="${p}"/>`; break;
        case "blank": body = `<cfRule type="containsBlanks"${dAttr} priority="${p}"><formula>LEN(TRIM(${tl}))=0</formula></cfRule>`; break;
        case "noblank": body = `<cfRule type="notContainsBlanks"${dAttr} priority="${p}"><formula>LEN(TRIM(${tl}))&gt;0</formula></cfRule>`; break;
        case "error": body = `<cfRule type="containsErrors"${dAttr} priority="${p}"><formula>ISERROR(${tl})</formula></cfRule>`; break;
        case "scale": {
          const colors = rule.colors ?? ["#f8696b", "#ffeb84", "#63be7b"];
          const cfvo = colors.length === 3 ? '<cfvo type="min"/><cfvo type="percentile" val="50"/><cfvo type="max"/>' : '<cfvo type="min"/><cfvo type="max"/>';
          body = `<cfRule type="colorScale" priority="${p}"><colorScale>${cfvo}${colors.map((c) => `<color rgb="${hex(c)}"/>`).join("")}</colorScale></cfRule>`;
          break;
        }
        case "bar": body = `<cfRule type="dataBar" priority="${p}"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="${hex(rule.colors?.[0] ?? "#638ec6")}"/></dataBar></cfRule>`; break;
        case "icons": body = `<cfRule type="iconSet" priority="${p}"><iconSet iconSet="${rule.icons === "arrows" ? "3Arrows" : rule.icons === "flags" ? "3Flags" : rule.icons === "stars" ? "3Stars" : "3TrafficLights1"}"><cfvo type="percent" val="0"/><cfvo type="percent" val="33"/><cfvo type="percent" val="67"/></iconSet></cfRule>`; break;
        default: body = "";
      }
      return body ? `<conditionalFormatting sqref="${ref}">${body}</conditionalFormatting>` : "";
    }).join("");
    const dvXml = sheet.validations.length
      ? `<dataValidations count="${sheet.validations.length}">${sheet.validations.map((v) => {
          const ref = `${cellName(v.area.r1, v.area.c1)}:${cellName(Math.min(v.area.r2, 1_048_575), v.area.c2)}`;
          const type = { list: "list", whole: "whole", decimal: "decimal", date: "date", time: "time", length: "textLength", custom: "custom", any: "none" }[v.kind];
          const op = Object.entries(DV_OPS).find(([, x]) => x === v.op)?.[0] ?? "between";
          const f = (s?: string) => (s === undefined ? undefined : s.startsWith("=") ? s.slice(1) : v.kind === "date" && parseDate(s) !== null ? String(parseDate(s)) : s);
          const f1 = v.kind === "list" ? (v.source?.startsWith("=") ? v.source.slice(1) : `"${v.source ?? ""}"`) : v.kind === "custom" ? (v.source ?? "").replace(/^=/, "") : f(v.a);
          const f2 = v.kind === "list" || v.kind === "custom" ? undefined : f(v.b);
          return `<dataValidation type="${type}"${v.kind !== "list" && v.kind !== "custom" ? ` operator="${op}"` : ""} allowBlank="${v.allowBlank ? 1 : 0}"${v.dropdown ? "" : ' showDropDown="1"'} showInputMessage="1" showErrorMessage="1"${v.error?.style && v.error.style !== "stop" ? ` errorStyle="${v.error.style === "info" ? "information" : "warning"}"` : ""}${v.error?.message ? ` error="${escapeXml(v.error.message)}"` : ""}${v.prompt ? ` prompt="${escapeXml(v.prompt)}"` : ""} sqref="${ref}">${f1 !== undefined ? `<formula1>${escapeXml(f1)}</formula1>` : ""}${f2 !== undefined ? `<formula2>${escapeXml(f2)}</formula2>` : ""}</dataValidation>`;
        }).join("")}</dataValidations>`
      : "";
    const relEntries: string[] = [];
    const tableParts = tableHere.map((t) => {
      tableCount++;
      const columns = [];
      for (let c = t.area.c1; c <= t.area.c2; c++) columns.push(`<tableColumn id="${c - t.area.c1 + 1}" name="${escapeXml(wb.display(sheet, t.area.r1, c).text || `Column${c - t.area.c1 + 1}`)}"/>`);
      const ref = `${cellName(t.area.r1, t.area.c1)}:${cellName(t.area.r2, t.area.c2)}`;
      // a table's filter covers its header and rows, not its totals row
      const filterRef = `${cellName(t.area.r1, t.area.c1)}:${cellName(t.area.r2 - (t.totals ? 1 : 0), t.area.c2)}`;
      const ownFilter = sheet.filter && sheet.filter.area.r1 === t.area.r1 && sheet.filter.area.c1 === t.area.c1 ? filterXml(sheet.filter, t.area.c1, t.area.c2) : "";
      const styleName = { blue: "TableStyleMedium2", orange: "TableStyleMedium3", grey: "TableStyleMedium1", plain: "TableStyleLight1", green: "TableStyleMedium7", purple: "TableStyleMedium5" }[t.style] ?? "TableStyleMedium2";
      tableFiles.push([`xl/tables/table${tableCount}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="${tableCount}" name="${escapeXml(t.name)}" displayName="${escapeXml(t.name)}" ref="${ref}"${t.totals ? ' totalsRowCount="1"' : ""}><autoFilter ref="${filterRef}">${ownFilter}</autoFilter><tableColumns count="${columns.length}">${columns.join("")}</tableColumns><tableStyleInfo name="${styleName}" showFirstColumn="0" showLastColumn="0" showRowStripes="${t.banded ? 1 : 0}" showColumnStripes="0"/></table>`]);
      relEntries.push(`<Relationship Id="rIdT${tableCount}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table${tableCount}.xml"/>`);
      return `<tablePart r:id="rIdT${tableCount}"/>`;
    });
    const parts = tableParts.length ? `<tableParts count="${tableParts.length}">${tableParts.join("")}</tableParts>` : "";
    const planned = slicerPlan.bySheet.get(sheet.uid) ?? [];
    let slicerExt = "";
    if (planned.length) {
      const path = `xl/slicers/slicer${slicerParts.length + 1}.xml`;
      slicerParts.push(path);
      slicerFiles.push([path, slicerPartXml(planned)]);
      relEntries.push(`<Relationship Id="rIdS1" Type="${REL.slicer}" Target="../slicers/slicer${slicerParts.length}.xml"/>`);
      slicerExt = sheetSlicerExt("rIdS1");
    }
    const pics = writeSheetPictures(sheet, mediaFiles.length + 1, 2000);
    mediaFiles.push(...pics.media);
    for (const ext of pics.types) imageTypes.add(ext);
    const more = [...(planned.length ? slicerAnchors(sheet, planned, 1000) : []), ...pics.anchors];
    const drawn = sheet.charts.length || more.length ? writeSheetCharts(wb, sheet, drawingParts.length + 1, chartParts.length + 1, more, pics.rels) : null;
    let drawingXml = "";
    if (drawn) {
      chartFiles.push(...drawn.files);
      drawingParts.push(drawn.drawingPath);
      chartParts.push(...drawn.charts);
      relEntries.push(`<Relationship Id="rIdD1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${drawingParts.length}.xml"/>`);
      drawingXml = '<drawing r:id="rIdD1"/>';
    }
    sheetFiles.push([
      `xl/worksheets/sheet${index + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="${dimension}"/>${views}<sheetFormatPr defaultRowHeight="18" defaultColWidth="${colChars(96).toFixed(2)}"${outlineRows ? ` outlineLevelRow="${outlineRows}"` : ""}${outlineCols ? ` outlineLevelCol="${outlineCols}"` : ""}/>${colXml}<sheetData>${rowXml.join("")}</sheetData>${sheet.protection ? protectionXml(sheet.protection) : ""}${scenariosXml(sheet)}${filter}${merges}${cfXml}${dvXml}${sheet.watches.length ? `<cellWatches>${sheet.watches.map((w) => `<cellWatch r="${cellName(w.row, w.col)}"/>`).join("")}</cellWatches>` : ""}${ignoredErrorsXml(sheet)}${drawingXml}${parts}${(() => {
        const ext = sparklinesXml(wb, sheet) + slicerExt;
        return ext ? `<extLst>${ext}</extLst>` : "";
      })()}</worksheet>`,
    ]);
    if (relEntries.length) sheetRels.push([`xl/worksheets/_rels/sheet${index + 1}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relEntries.join("")}</Relationships>`]);
  });

  const names = [...wb.names.values()].map((n) => {
    const local = n.sheet === null ? "" : ` localSheetId="${wb.sheets.findIndex((s) => s.uid === n.sheet)}"`;
    return `<definedName name="${escapeXml(n.name)}"${local}>${escapeXml(forFile(n.formula))}</definedName>`;
  });
  // each slicer cache has a name, as Excel writes them
  for (const c of slicerPlan.caches) names.push(`<definedName name="${escapeXml(c.name)}">#N/A</definedName>`);
  const cacheRels = slicerPlan.caches.map((_, i) => `rIdC${i + 1}`);
  const slicerCacheFiles: [string, string][] = slicerPlan.caches.map((c, i) => [`xl/slicerCaches/slicerCache${i + 1}.xml`, c.xml]);
  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"${cacheRels.length ? ` xmlns:mc="${SLICER_NS.mc}" mc:Ignorable="x15" xmlns:x15="${SLICER_NS.x15}"` : ""}><bookViews><workbookView/></bookViews><sheets>${wb.sheets.map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`).join("")}</sheets>${names.length ? `<definedNames>${names.join("")}</definedNames>` : ""}<calcPr calcId="191029" fullCalcOnLoad="1"/>${cacheRels.length ? `<extLst>${workbookSlicerExt(cacheRels)}</extLst>` : ""}</workbook>`;
  const n = wb.sheets.length;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wb.sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${n + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>${cacheRels.map((id, i) => `<Relationship Id="${id}" Type="${REL.slicerCache}" Target="slicerCaches/slicerCache${i + 1}.xml"/>`).join("")}</Relationships>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.join("")}</numFmts>` : ""}<fonts count="${fonts.length}">${fonts.join("")}</fonts><fills count="${fills.length}">${fills.join("")}</fills><borders count="${borders.length}">${borders.join("")}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>${dxfs.length ? `<dxfs count="${dxfs.length}">${dxfs.join("")}</dxfs>` : '<dxfs count="0"/>'}</styleSheet>`;
  const sharedXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((s) => `<si><t${/^\s|\s$|\n/.test(s) ? ' xml:space="preserve"' : ""}>${escapeXml(s)}</t></si>`).join("")}</sst>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[...imageTypes].map((e) => `<Default Extension="${e}" ContentType="${e === "jpeg" ? "image/jpeg" : `image/${e}`}"/>`).join("")}<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${wb.sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}${tableFiles.map(([p]) => `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`).join("")}${drawingParts.map((p) => `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join("")}${chartParts.map((p) => `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join("")}${slicerParts.map((p) => `<Override PartName="/${p}" ContentType="${TYPE.slicer}"/>`).join("")}${slicerCacheFiles.map(([p]) => `<Override PartName="/${p}" ContentType="${TYPE.slicerCache}"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>FlowLabs</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  const app = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>FlowLabs</Application></Properties>`;
  return zip([
    ["[Content_Types].xml", contentTypes],
    ["_rels/.rels", rootRels],
    ["docProps/core.xml", core],
    ["docProps/app.xml", app],
    ["xl/workbook.xml", workbookXml],
    ["xl/_rels/workbook.xml.rels", workbookRels],
    ["xl/styles.xml", stylesXml],
    ["xl/sharedStrings.xml", sharedXml],
    ...sheetFiles,
    ...sheetRels,
    ...tableFiles,
    ...chartFiles,
    ...slicerFiles,
    ...slicerCacheFiles,
    ...mediaFiles,
  ]);
}

// --------------------------------------------------------------------------------------- CSV

/** A sheet's used range as CSV, values as they show. */
export function writeCsv(wb: Workbook, sheetIndex = 0, separator = ","): string {
  const sheet = wb.sheets[sheetIndex]!;
  const { rows, cols } = wb.bounds(sheet);
  const lines: string[] = [];
  for (let r = 0; r < rows; r++) {
    const fields: string[] = [];
    for (let c = 0; c < cols; c++) {
      const shown = wb.display(sheet, r, c);
      // numbers keep their full precision unless a format shows them otherwise
      let text = shown.text;
      const format = wb.style(sheet.cells.get(key(r, c))?.s).format;
      if (typeof shown.value === "number" && (!format || format === "General")) text = String(Number(shown.value.toPrecision(15)));
      fields.push(/[",\n\r]/.test(text) || text.includes(separator) ? `"${text.replace(/"/g, '""')}"` : text);
    }
    lines.push(fields.join(separator));
  }
  return lines.join("\r\n");
}

/** CSV (or tab- or semicolon-separated) text as rows of fields. */
export function parseCsv(text: string): string[][] {
  const sample = text.slice(0, 5000);
  const firstLine = sample.split(/\r?\n/)[0] ?? "";
  const counts = [",", ";", "\t", "|"].map((d) => ({ d, n: firstLine.split(d).length }));
  const sep = counts.sort((a, b) => b.n - a.n)[0]!.n > 1 ? counts[0]!.d : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const t = text.replace(/^﻿/, "");
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (quoted) {
      if (ch === '"') {
        if (t[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === sep) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Rows of text into a sheet, read as typed (numbers, dates, TRUE/FALSE, formulas stay text unless asked). */
export function csvSheet(name: string, rows: string[][]): SheetJSON {
  const cells: [number, number, CellJSON][] = [];
  rows.forEach((r, i) =>
    r.forEach((text, j) => {
      if (text === "") return;
      const n = parseNumber(text);
      if (n !== null) cells.push([i, j, { v: n }]);
      else if (/^(true|false)$/i.test(text)) cells.push([i, j, { v: text.toUpperCase() === "TRUE" }]);
      else {
        const d = /^\d{4}-\d{2}-\d{2}/.test(text) || /^\d{1,2}\/\d{1,2}\/\d{2,4}/.test(text) ? parseDate(text) : null;
        cells.push([i, j, d !== null ? { v: d, s: 1 } : { v: text }]);
      }
    }),
  );
  return { name, cells, freezeRows: rows.length > 1 ? 1 : 0 };
}

export function csvWorkbook(name: string, text: string): WorkbookJSON {
  return { format: "flowlabs-workbook", version: 1, sheets: [csvSheet(name, parseCsv(text))], styles: [{}, { format: "yyyy-mm-dd" }], names: [] };
}


// --------------------------------------------------------------------------- protection

/** sheetProtection's flags: these say what is *protected* (1: people can't), so "allowed" is the opposite;
 * `objects`, `scenarios` and the two select flags are off unless set, the others on. */
const PROTECTION_FLAGS: [string, keyof ProtectionAllow, boolean][] = [
  ["objects", "objects", false], ["formatCells", "formatCells", true], ["formatColumns", "formatColumns", true], ["formatRows", "formatRows", true],
  ["insertColumns", "insertColumns", true], ["insertRows", "insertRows", true], ["insertHyperlinks", "insertLinks", true], ["deleteColumns", "deleteColumns", true],
  ["deleteRows", "deleteRows", true], ["selectLockedCells", "selectLocked", false], ["sort", "sort", true], ["autoFilter", "autoFilter", true],
  ["pivotTables", "pivotTables", true], ["selectUnlockedCells", "selectUnlocked", false],
];

function readProtection(node: XmlNode | undefined): Protection | undefined {
  const a = node?.attrs;
  if (!a || !(a.sheet === "1" || a.sheet === "true")) return undefined;
  const flag = (v: string | undefined, dflt: boolean) => (v === undefined ? dflt : v === "1" || v === "true");
  const allow: ProtectionAllow = { ...DEFAULT_ALLOW };
  for (const [attr, name, dflt] of PROTECTION_FLAGS) allow[name] = !flag(a[attr], dflt);
  const p: Protection = { allow };
  if (a.hashValue && a.saltValue && a.algorithmName) p.hash = { algorithm: a.algorithmName, value: a.hashValue, salt: a.saltValue, spin: Number(a.spinCount ?? 0) };
  else if (a.password) p.legacy = a.password.toUpperCase();
  return p;
}

function protectionXml(p: Protection): string {
  let attrs = "";
  if (p.hash) attrs += ` algorithmName="${escapeXml(p.hash.algorithm)}" hashValue="${escapeXml(p.hash.value)}" saltValue="${escapeXml(p.hash.salt)}" spinCount="${p.hash.spin}"`;
  else if (p.legacy) attrs += ` password="${escapeXml(p.legacy)}"`;
  attrs += ' sheet="1"';
  for (const [attr, name, dflt] of PROTECTION_FLAGS) {
    const prot = !p.allow[name];
    if (attr === "objects") attrs += ` objects="${prot ? 1 : 0}" scenarios="1"`;
    else if (prot !== dflt) attrs += ` ${attr}="${prot ? 1 : 0}"`;
  }
  return `<sheetProtection${attrs}/>`;
}

// --------------------------------------------------------------------------- What-If Analysis

/** A data table's top-left result cell as Excel keeps it: <f t="dataTable" …/> (r1 the row input
 * of a two-input table, else its one input; dtr when that input takes values across a row). */
function dataTableXml(sheet: Sheet, row: number, col: number, f: string): string | null {
  const m = /^\s*TABLE\s*\(([\s\S]*)\)\s*$/i.exec(f);
  if (!m) return null;
  // the two inputs, split at the comma outside quoted sheet names
  const args: string[] = [""];
  let quoted = false;
  for (const ch of m[1]!) {
    if (ch === "'") quoted = !quoted;
    if (ch === "," && !quoted) args.push("");
    else args[args.length - 1] += ch;
  }
  // a cell as Excel keeps it here (no $, no sheet: a data table's inputs are on its own sheet);
  // null: none given; "deleted": a reference that's gone (#REF!) or isn't one cell
  const input = (text: string | undefined): string | null | "deleted" => {
    const t = (text ?? "").trim();
    if (!t) return null;
    const cell = t.replace(/^(?:'(?:[^']|'')*'|[^!']+)!/, "").replace(/\$/g, "").toUpperCase();
    return /^[A-Z]{1,3}[1-9]\d*$/.test(cell) ? cell : "deleted";
  };
  const [rowIn, colIn] = [input(args[0]), input(args[1])];
  const def = sheet.dataTables.find((t) => t.area.r1 === row && t.area.c1 === col);
  const area = def?.area ?? sheet.spills.get(key(row, col)) ?? { r1: row, c1: col, r2: row, c2: col };
  const ref = `${cellName(area.r1, area.c1)}:${cellName(area.r2, area.c2)}`;
  const at = (name: "r1" | "r2", del: "del1" | "del2", v: string | "deleted") => (v === "deleted" ? ` ${del}="1"` : ` ${name}="${v}"`);
  if (rowIn && colIn) return `<f t="dataTable" ref="${ref}" dt2D="1" dtr="1"${at("r1", "del1", rowIn)}${at("r2", "del2", colIn)}/>`;
  if (rowIn) return `<f t="dataTable" ref="${ref}" dt2D="0" dtr="1"${at("r1", "del1", rowIn)}/>`;
  return `<f t="dataTable" ref="${ref}" dt2D="0" dtr="0"${colIn ? at("r1", "del1", colIn) : ' del1="1"'}/>`;
}

function readScenarios(node: XmlNode | undefined): Scenario[] {
  const out: Scenario[] = [];
  for (const sc of kids(node, "scenario")) {
    const cells: { row: number; col: number }[] = [];
    const values: (number | string | boolean | null)[] = [];
    for (const input of kids(sc, "inputCells")) {
      const a = input.attrs.r ? parseArea(input.attrs.r) : null;
      if (!a || input.attrs.deleted === "1") continue;
      cells.push({ row: a.r1, col: a.c1 });
      values.push(scenarioValue(input.attrs.val ?? ""));
    }
    const name = sc.attrs.name?.trim();
    if (!name || !cells.length || out.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue;
    out.push({ name, cells, values, ...(sc.attrs.comment ? { comment: sc.attrs.comment } : {}) });
  }
  return out;
}

function scenariosXml(sheet: Sheet): string {
  if (!sheet.scenarios.length) return "";
  const all: string[] = [];
  for (const sc of sheet.scenarios) for (const p of sc.cells) if (!all.includes(cellName(p.row, p.col))) all.push(cellName(p.row, p.col));
  const val = (v: number | string | boolean | null) => (v === null ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v));
  const list = sheet.scenarios.map((sc) => `<scenario name="${escapeXml(sc.name)}" count="${sc.cells.length}"${sc.comment ? ` comment="${escapeXml(sc.comment)}"` : ""}>${sc.cells.map((p, i) => `<inputCells r="${cellName(p.row, p.col)}" val="${escapeXml(val(sc.values[i] ?? null))}"/>`).join("")}</scenario>`);
  return `<scenarios current="0" show="0" sqref="${all.join(" ")}">${list.join("")}</scenarios>`;
}

// ------------------------------------------------------------------------- error checking

function readIgnoredErrors(node: XmlNode | undefined): [number, number, ErrorKind[]][] {
  const found = new Map<number, ErrorKind[]>();
  let budget = 100_000;
  for (const ie of kids(node, "ignoredError")) {
    const kinds = (Object.entries(IGNORED_ATTRS) as [ErrorKind, string][]).filter(([, attr]) => ie.attrs[attr] === "1" || ie.attrs[attr] === "true").map(([k]) => k);
    if (!kinds.length) continue;
    for (const a of sqref(ie.attrs.sqref ?? ""))
      for (let r = a.r1; r <= a.r2 && budget > 0; r++)
        for (let c = a.c1; c <= a.c2 && budget > 0; c++, budget--) {
          const k = key(r, c);
          const list = found.get(k) ?? [];
          for (const x of kinds) if (!list.includes(x)) list.push(x);
          found.set(k, list);
        }
  }
  return [...found].map(([k, kinds]) => [keyRow(k), keyCol(k), kinds]);
}

function ignoredErrorsXml(sheet: Sheet): string {
  if (!sheet.ignoredErrors.size) return "";
  // one <ignoredError> for each set of marks, with all its cells
  const groups = new Map<string, string[]>();
  for (const [k, kinds] of sheet.ignoredErrors) {
    const id = ERROR_KINDS.filter((x) => kinds.includes(x)).join(" ");
    if (!id) continue;
    const list = groups.get(id) ?? [];
    list.push(cellName(keyRow(k), keyCol(k)));
    groups.set(id, list);
  }
  const items = [...groups].map(([id, cells]) => `<ignoredError sqref="${cells.join(" ")}"${id.split(" ").map((k) => ` ${IGNORED_ATTRS[k as ErrorKind]}="1"`).join("")}/>`);
  return items.length ? `<ignoredErrors>${items.join("")}</ignoredErrors>` : "";
}

// Charts in .xlsx files: read from a sheet's drawing (ECMA-376 Part 1 §20.5 spreadsheet drawings,
// §21.2 DrawingML charts) into its ChartDefs, and written back from them, with the cached values
// other programs show before they recalculate.
import { type Area, cellName, parseArea, quoteSheet } from "./address";
import { chartData, chartSource, SERIES_COLORS, uid } from "./features";
import { escapeXml, kid, kids, parseXml, textOf, type XmlNode } from "./zip";
import { DEFAULT_COL_WIDTH, DEFAULT_ROW_HEIGHT, type ChartDef, type Sheet, type SheetJSON, type Workbook } from "./workbook";

const EMU = 9525; // per pixel
const MAX_COLS_WALK = 16384;
const MAX_ROWS_WALK = 1_048_576;

export interface PartFiles {
  read(path: string): string | null;
  rels(path: string): Map<string, { target: string; type: string }>;
}

/** Pixel edges of a sheet's columns and rows, from its widths and heights (hidden ones are 0 wide). */
function grid(colWidth: (c: number) => number, rowHeight: (r: number) => number) {
  const starts = (size: (i: number) => number) => {
    const cache: number[] = [0];
    return (i: number) => {
      for (let k = cache.length; k <= i; k++) cache.push(cache[k - 1]! + size(k - 1));
      return cache[i]!;
    };
  };
  const colStart = starts(colWidth);
  const rowStart = starts(rowHeight);
  /** The cell edge at or before a pixel, and how far past it the pixel is. */
  const find = (start: (i: number) => number, size: (i: number) => number, px: number, max: number) => {
    let i = 0;
    while (i < max - 1 && start(i + 1) <= px) i++;
    // skip past hidden ones, so the anchor sits on a cell that shows
    while (i < max - 1 && size(i) === 0) i++;
    return { index: i, offset: Math.max(0, px - start(i)) };
  };
  return {
    colStart,
    rowStart,
    colAt: (px: number) => find(colStart, colWidth, px, MAX_COLS_WALK),
    rowAt: (px: number) => find(rowStart, rowHeight, px, MAX_ROWS_WALK),
  };
}

function jsonGrid(json: SheetJSON) {
  const widths = new Map(json.colWidths ?? []);
  const heights = new Map(json.rowHeights ?? []);
  const hiddenCols = new Set(json.hiddenCols ?? []);
  const hiddenRows = new Set([...(json.hiddenRows ?? []), ...(json.filterHidden ?? [])]);
  return grid(
    (c) => (hiddenCols.has(c) ? 0 : (widths.get(c) ?? DEFAULT_COL_WIDTH)),
    (r) => (hiddenRows.has(r) ? 0 : (heights.get(r) ?? DEFAULT_ROW_HEIGHT)),
  );
}

function sheetGrid(sheet: Sheet) {
  return grid(
    (c) => (sheet.hiddenCols.has(c) ? 0 : (sheet.colWidths.get(c) ?? DEFAULT_COL_WIDTH)),
    (r) => (sheet.hiddenRows.has(r) || sheet.filterHidden.has(r) ? 0 : (sheet.rowHeights.get(r) ?? DEFAULT_ROW_HEIGHT)),
  );
}

// ----------------------------------------------------------------------------------- reading

interface Ref {
  sheet: string | null;
  area: Area;
}

/** A chart's cell reference: "Sheet1!$B$2:$B$9", "'My data'!$A$1", or the first part of a union. */
export function parseChartRef(f: string): Ref | null {
  let t = f.trim();
  if (t.startsWith("(") && t.endsWith(")")) t = t.slice(1, -1);
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "'") quoted = !quoted;
    else if (t[i] === "," && !quoted) {
      t = t.slice(0, i);
      break;
    }
  }
  const bang = t.lastIndexOf("!");
  const area = parseArea(bang < 0 ? t : t.slice(bang + 1));
  if (!area) return null;
  let sheet = bang < 0 ? null : t.slice(0, bang).trim();
  if (sheet?.startsWith("'") && sheet.endsWith("'")) sheet = sheet.slice(1, -1).replace(/''/g, "'");
  if (sheet && /^\[\d+\]/.test(sheet)) return null; // in another workbook
  return { sheet, area };
}

function find(node: XmlNode | undefined, name: string): XmlNode | undefined {
  if (!node) return undefined;
  for (const child of node.children) {
    if (child.name === name) return child;
    const deeper = find(child, name);
    if (deeper) return deeper;
  }
  return undefined;
}

function findAll(node: XmlNode | undefined, name: string, out: XmlNode[] = []): XmlNode[] {
  for (const child of node?.children ?? []) {
    if (child.name === name) out.push(child);
    else findAll(child, name, out);
  }
  return out;
}

const number = (n: XmlNode | undefined) => Number(n?.text ?? 0) || 0;
const flag = (n: XmlNode | undefined, otherwise: boolean) => (n ? n.attrs.val !== "0" && n.attrs.val !== "false" : otherwise);

/** The formula of a series part: tx, cat, val, xVal or yVal. */
function partRef(part: XmlNode | undefined): Ref | null {
  const holder = part?.children.find((c) => c.name === "strRef" || c.name === "numRef" || c.name === "multiLvlStrRef");
  const f = kid(holder, "f")?.text;
  return f ? parseChartRef(f) : null;
}

function cachedName(tx: XmlNode | undefined): string {
  const v = kid(tx, "v")?.text;
  if (v) return v;
  const pt = find(kid(tx, "strRef"), "pt");
  return kid(pt, "v")?.text ?? "";
}

const KINDS: Record<string, (type: XmlNode) => ChartDef["kind"]> = {
  barChart: (t) => {
    const stacked = /stacked/i.test(kid(t, "grouping")?.attrs.val ?? "");
    return kid(t, "barDir")?.attrs.val === "bar" ? (stacked ? "stackedbar" : "bar") : stacked ? "stacked" : "column";
  },
  lineChart: () => "line",
  line3DChart: () => "line",
  stockChart: () => "line",
  radarChart: () => "line",
  areaChart: () => "area",
  area3DChart: () => "area",
  pieChart: () => "pie",
  pie3DChart: () => "pie",
  ofPieChart: () => "pie",
  doughnutChart: () => "doughnut",
  scatterChart: () => "scatter",
  bubbleChart: () => "scatter",
};
KINDS.bar3DChart = KINDS.barChart!;

interface Parsed {
  kind: ChartDef["kind"];
  title: string;
  legend: boolean;
  series: { name: Ref | null; cat: Ref | null; val: Ref | null; nameText: string }[];
}

export function parseChartXml(xml: string): Parsed | null {
  const chart = kid(parseXml(xml), "chart");
  const plot = kid(chart, "plotArea");
  const types = (plot?.children ?? []).filter((c) => KINDS[c.name]);
  if (!types.length) return null;
  const series = types.flatMap((type) =>
    kids(type, "ser").map((ser) => ({
      name: partRef(kid(ser, "tx")),
      cat: partRef(kid(ser, "cat") ?? kid(ser, "xVal")),
      val: partRef(kid(ser, "val") ?? kid(ser, "yVal")),
      nameText: cachedName(kid(ser, "tx")),
    })),
  );
  const titleNode = kid(chart, "title");
  const rich = find(kid(titleNode, "tx"), "rich");
  let title = rich ? findAll(rich, "p").map(textOf).join(" ").trim() : "";
  // a title with no text of its own, or none that was not deleted, shows the one series' name
  if (!title && series.length === 1 && (titleNode || !flag(kid(chart, "autoTitleDeleted"), false))) title = series[0]!.nameText;
  const legendNode = kid(chart, "legend");
  return { kind: KINDS[types[0]!.name]!(types[0]!), title, legend: Boolean(legendNode) && !flag(kid(legendNode, "delete"), false), series };
}

const union = (a: Area | null, b: Area): Area => (a ? { r1: Math.min(a.r1, b.r1), c1: Math.min(a.c1, b.c1), r2: Math.max(a.r2, b.r2), c2: Math.max(a.c2, b.c2) } : { ...b });

/** A parsed chart as a ChartDef over one block of cells: the block its series, names and labels
    cover, on the sheet its values are on. */
export function chartFromParsed(parsed: Parsed, ownSheet: string, uids: Map<string, number>, box: { x: number; y: number; w: number; h: number }): ChartDef | null {
  const first = parsed.series.find((s) => s.val);
  if (!first?.val) return null;
  const dataSheet = first.val.sheet ?? ownSheet;
  const here = (r: Ref | null) => (r && (r.sheet ?? ownSheet).toLowerCase() === dataSheet.toLowerCase() ? r.area : null);
  let data: Area | null = null;
  let header = false;
  let labels = false;
  for (const s of parsed.series) {
    const val = here(s.val);
    if (!val) continue;
    data = union(data, val);
    const name = here(s.name);
    if (name) {
      data = union(data, name);
      header = true;
    }
    const cat = here(s.cat);
    if (cat) {
      data = union(data, cat);
      labels = true;
    }
  }
  if (!data) return null;
  const byRows = first.val.area.r1 === first.val.area.r2 && first.val.area.c2 > first.val.area.c1;
  const chart: ChartDef = {
    id: uid(),
    kind: parsed.kind,
    data,
    title: parsed.title,
    x: Math.max(0, Math.round(box.x)),
    y: Math.max(0, Math.round(box.y)),
    w: Math.max(160, Math.round(box.w)),
    h: Math.max(100, Math.round(box.h)),
    legend: parsed.legend,
    header,
    labels,
  };
  if (byRows) chart.byRows = true;
  if (dataSheet.toLowerCase() !== ownSheet.toLowerCase()) {
    const other = uids.get(dataSheet.toLowerCase());
    if (other === undefined) return null;
    chart.sheet = other;
  }
  return chart;
}

/** The charts in a sheet's drawing part. `uids`: every sheet's uid by its lowercased name. */
/** Each anchored shape in a drawing part, with its box in sheet pixels. */
export function readDrawingAnchors(files: PartFiles, drawingPath: string, json: SheetJSON): { box: { x: number; y: number; w: number; h: number }; node: XmlNode }[] {
  const xml = files.read(drawingPath);
  if (!xml) return [];
  const { colStart, rowStart } = jsonGrid(json);
  const marker = (n: XmlNode | undefined) => ({
    x: colStart(number(kid(n, "col"))) + number(kid(n, "colOff")) / EMU,
    y: rowStart(number(kid(n, "row"))) + number(kid(n, "rowOff")) / EMU,
  });
  const out: { box: { x: number; y: number; w: number; h: number }; node: XmlNode }[] = [];
  for (const anchor of parseXml(xml).children) {
    let box: { x: number; y: number; w: number; h: number } | null = null;
    const ext = kid(anchor, "ext");
    const size = { w: Number(ext?.attrs.cx ?? 0) / EMU, h: Number(ext?.attrs.cy ?? 0) / EMU };
    if (anchor.name === "twoCellAnchor") {
      const from = marker(kid(anchor, "from"));
      const to = marker(kid(anchor, "to"));
      box = { x: from.x, y: from.y, w: to.x - from.x, h: to.y - from.y };
    } else if (anchor.name === "oneCellAnchor") box = { ...marker(kid(anchor, "from")), ...size };
    else if (anchor.name === "absoluteAnchor") {
      const pos = kid(anchor, "pos");
      box = { x: Number(pos?.attrs.x ?? 0) / EMU, y: Number(pos?.attrs.y ?? 0) / EMU, ...size };
    }
    if (box) out.push({ box, node: anchor });
  }
  return out;
}

export function readSheetCharts(files: PartFiles, drawingPath: string, json: SheetJSON, uids: Map<string, number>): ChartDef[] {
  const rels = files.rels(drawingPath);
  const out: ChartDef[] = [];
  for (const { box, node } of readDrawingAnchors(files, drawingPath, json))
    for (const frame of findAll(node, "graphicFrame")) {
      const target = rels.get(find(frame, "chart")?.attrs.id ?? "")?.target;
      const chartXml = target ? files.read(target) : null;
      const parsed = chartXml ? parseChartXml(chartXml) : null;
      const made = parsed && chartFromParsed(parsed, json.name, uids, box);
      if (made) out.push(made);
    }
  return out;
}

/** A shape anchored over a box of the sheet (moving with its cells, keeping its size). */
export function anchorXml(sheet: Sheet, box: { x: number; y: number; w: number; h: number }, inner: string): string {
  const { colAt, rowAt } = sheetGrid(sheet);
  const at = (col: { index: number; offset: number }, row: { index: number; offset: number }) =>
    `<xdr:col>${col.index}</xdr:col><xdr:colOff>${Math.round(col.offset * EMU)}</xdr:colOff><xdr:row>${row.index}</xdr:row><xdr:rowOff>${Math.round(row.offset * EMU)}</xdr:rowOff>`;
  return `<xdr:twoCellAnchor editAs="oneCell"><xdr:from>${at(colAt(box.x), rowAt(box.y))}</xdr:from><xdr:to>${at(colAt(box.x + box.w), rowAt(box.y + box.h))}</xdr:to>${inner}<xdr:clientData/></xdr:twoCellAnchor>`;
}

// ----------------------------------------------------------------------------------- writing

const ref = (sheetName: string, a: Area) => `${quoteSheet(sheetName)}!$${cellName(a.r1, a.c1).replace(/(\d+)$/, "$$$1")}${a.r1 === a.r2 && a.c1 === a.c2 ? "" : `:$${cellName(a.r2, a.c2).replace(/(\d+)$/, "$$$1")}`}`;
const colour = (c: string) => (/^#?[0-9a-f]{6}$/i.test(c) ? c.replace("#", "").toUpperCase() : "4472C4");
const numberText = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(15))));

function strCache(texts: string[]): string {
  return `<c:strCache><c:ptCount val="${texts.length}"/>${texts.map((t, i) => `<c:pt idx="${i}"><c:v>${escapeXml(t)}</c:v></c:pt>`).join("")}</c:strCache>`;
}

function numCache(values: number[]): string {
  const pts = values.map((v, i) => (Number.isFinite(v) ? `<c:pt idx="${i}"><c:v>${numberText(v)}</c:v></c:pt>` : "")).join("");
  return `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${values.length}"/>${pts}</c:numCache>`;
}

const AX_CAT = 50010;
const AX_VAL = 50020;

function axes(kind: ChartDef["kind"]): string {
  const valAx = (id: number, cross: number, pos: string, grid: boolean) =>
    `<c:valAx><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${pos}"/>${grid ? "<c:majorGridlines/>" : ""}<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="${cross}"/><c:crosses val="autoZero"/><c:crossBetween val="${kind === "scatter" ? "midCat" : "between"}"/></c:valAx>`;
  if (kind === "scatter") return valAx(AX_CAT, AX_VAL, "b", false) + valAx(AX_VAL, AX_CAT, "l", true);
  const horizontal = kind === "bar" || kind === "stackedbar";
  const catAx = `<c:catAx><c:axId val="${AX_CAT}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? "l" : "b"}"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="${AX_VAL}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`;
  return catAx + valAx(AX_VAL, AX_CAT, horizontal ? "b" : "l", true);
}

/** A chart part for one chart, or null when it has no numbers to show. */
export function chartXml(wb: Workbook, owner: Sheet, chart: ChartDef): string | null {
  const source = chartSource(wb, owner, chart);
  if (!source) return null;
  const scatter = chart.kind === "scatter";
  const d = chartData(wb, source, chart.data, chart.byRows, { header: chart.header, labels: chart.labels, scatter });
  if (!d.refs.series.length) return null;
  const name = source.name;
  const cat = d.refs.categories;
  const series = d.refs.series.map((s, k) => {
    const shown = d.series[k]!;
    const tx = s.name ? `<c:tx><c:strRef><c:f>${escapeXml(ref(name, s.name))}</c:f>${strCache([shown.name])}</c:strRef></c:tx>` : "";
    const fill = `<a:solidFill><a:srgbClr val="${colour(shown.color)}"/></a:solidFill>`;
    const head = `<c:idx val="${k}"/><c:order val="${k}"/>${tx}`;
    const values = `<c:numRef><c:f>${escapeXml(ref(name, s.values))}</c:f>${numCache(shown.values)}</c:numRef>`;
    if (scatter) {
      const xVal = cat ? `<c:xVal><c:numRef><c:f>${escapeXml(ref(name, cat))}</c:f>${numCache(d.xs ?? [])}</c:numRef></c:xVal>` : "";
      return `<c:ser>${head}<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="5"/><c:spPr>${fill}<a:ln><a:noFill/></a:ln></c:spPr></c:marker>${xVal}<c:yVal>${values}</c:yVal><c:smooth val="0"/></c:ser>`;
    }
    const catXml = cat ? `<c:cat><c:strRef><c:f>${escapeXml(ref(name, cat))}</c:f>${strCache(d.categories)}</c:strRef></c:cat>` : "";
    const val = `<c:val>${values}</c:val>`;
    if (chart.kind === "line") return `<c:ser>${head}<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${colour(shown.color)}"/></a:solidFill><a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>${catXml}${val}<c:smooth val="0"/></c:ser>`;
    if (chart.kind === "pie" || chart.kind === "doughnut") {
      // each slice its own colour, as the app draws it (a file without a theme has no automatic ones)
      const slices = shown.values
        .map((_, i) => `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${colour(SERIES_COLORS[i % SERIES_COLORS.length]!)}"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>`)
        .join("");
      return `<c:ser>${head}${slices}${catXml}${val}</c:ser>`;
    }
    if (chart.kind === "area") return `<c:ser>${head}<c:spPr>${fill}</c:spPr>${catXml}${val}</c:ser>`;
    return `<c:ser>${head}<c:spPr>${fill}</c:spPr><c:invertIfNegative val="0"/>${catXml}${val}</c:ser>`;
  });
  const axIds = `<c:axId val="${AX_CAT}"/><c:axId val="${AX_VAL}"/>`;
  let plot: string;
  if (chart.kind === "pie") plot = `<c:pieChart><c:varyColors val="1"/>${series[0]}<c:firstSliceAng val="0"/></c:pieChart>`;
  else if (chart.kind === "doughnut") plot = `<c:doughnutChart><c:varyColors val="1"/>${series[0]}<c:firstSliceAng val="0"/><c:holeSize val="55"/></c:doughnutChart>${""}`;
  else if (chart.kind === "line") plot = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series.join("")}<c:marker val="1"/>${axIds}</c:lineChart>${axes("line")}`;
  else if (chart.kind === "area") plot = `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${series.join("")}${axIds}</c:areaChart>${axes("area")}`;
  else if (scatter) plot = `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${series.join("")}${axIds}</c:scatterChart>${axes("scatter")}`;
  else {
    const stacked = chart.kind === "stacked" || chart.kind === "stackedbar";
    plot = `<c:barChart><c:barDir val="${chart.kind === "bar" || chart.kind === "stackedbar" ? "bar" : "col"}"/><c:grouping val="${stacked ? "stacked" : "clustered"}"/><c:varyColors val="0"/>${series.join("")}<c:gapWidth val="${stacked ? 60 : 150}"/>${stacked ? '<c:overlap val="100"/>' : ""}${axIds}</c:barChart>${axes(chart.kind)}`;
  }
  const title = chart.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1400" b="0"/></a:pPr><a:r><a:rPr lang="en-US" sz="1400" b="0"/><a:t>${escapeXml(chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>`
    : '<c:autoTitleDeleted val="1"/>';
  const legend = chart.legend ? '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>' : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:roundedCorners val="0"/><c:chart>${title}<c:plotArea><c:layout/>${plot}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr></c:chartSpace>`;
}

/** A sheet's charts as a drawing part, its relationships and one chart part each. `drawing` and
    `firstChart` number the parts across the workbook. */
/** The sheet's drawing: its charts, and `more` shapes (slicers, pictures) with the relationships
 * they need (`moreRels`). Null when it has none. */
export function writeSheetCharts(wb: Workbook, sheet: Sheet, drawing: number, firstChart: number, more: string[] = [], moreRels: string[] = []): { files: [string, string][]; charts: string[]; drawingPath: string } | null {
  const anchors: string[] = [];
  const rels: string[] = [];
  const files: [string, string][] = [];
  const charts: string[] = [];
  for (const chart of sheet.charts) {
    const xml = chartXml(wb, sheet, chart);
    if (!xml) continue;
    const n = firstChart + charts.length;
    const path = `xl/charts/chart${n}.xml`;
    files.push([path, xml]);
    charts.push(path);
    const id = `rId${charts.length}`;
    rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${n}.xml"/>`);
    anchors.push(
      anchorXml(sheet, chart,
        `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${charts.length + 1}" name="${escapeXml(chart.title || `Chart ${charts.length}`)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
        `<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${id}"/></a:graphicData></a:graphic></xdr:graphicFrame>`),
    );
  }
  anchors.push(...more);
  rels.push(...moreRels);
  if (!anchors.length) return null;
  const drawingPath = `xl/drawings/drawing${drawing}.xml`;
  files.push([drawingPath, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${anchors.join("")}</xdr:wsDr>`]);
  files.push([`xl/drawings/_rels/drawing${drawing}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`]);
  return { files, charts, drawingPath };
}

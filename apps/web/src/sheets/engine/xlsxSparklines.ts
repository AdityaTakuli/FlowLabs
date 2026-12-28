// Sparklines in .xlsx files: the worksheet extension Excel 2010 added ([MS-XLSX] 2.4.8
// sparklineGroups, 2.6.7 CT_SparklineGroup), read into a sheet's groups and written back.
import { type Area, cellName, parseArea, quoteSheet } from "./address";
import { uid } from "./features";
import { SPARK_COLOR, SPARK_POINT } from "./sparklines";
import { parseChartRef } from "./xlsxCharts";
import { escapeXml, kid, kids, type XmlNode } from "./zip";
import type { Sheet, Sparkline, SparklineGroup, Workbook } from "./workbook";

export const SPARKLINE_EXT = "{05C60535-1F16-4fd2-B633-F4F36F0B64E0}";
const X14 = "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main";
const XM = "http://schemas.microsoft.com/office/excel/2006/main";

const yes = (v: string | undefined) => v === "1" || v === "true";

/** A worksheet's sparkline groups. `color` reads a colour element (theme colours included), and
 * `uids` finds the sheet a sparkline's data is on. */
export function readSparklines(root: XmlNode, ownSheet: string, uids: Map<string, number>, color: (n: XmlNode | undefined) => string | undefined): SparklineGroup[] {
  const ext = kids(kid(root, "extLst"), "ext").find((e) => e.attrs.uri?.toUpperCase() === SPARKLINE_EXT.toUpperCase());
  const out: SparklineGroup[] = [];
  for (const node of kids(kid(ext, "sparklineGroups"), "sparklineGroup")) {
    const a = node.attrs;
    const items: Sparkline[] = [];
    for (const sp of kids(kid(node, "sparklines"), "sparkline")) {
      const ref = parseChartRef(kid(sp, "f")?.text ?? "");
      const at = parseArea((kid(sp, "sqref")?.text ?? "").trim());
      if (!ref || !at) continue;
      const own = !ref.sheet || ref.sheet.toLowerCase() === ownSheet.toLowerCase();
      const sheet = own ? undefined : uids.get(ref.sheet!.toLowerCase());
      if (!own && sheet === undefined) continue; // data on a sheet the file does not have
      items.push({ row: at.r1, col: at.c1, data: ref.area, ...(sheet === undefined ? {} : { sheet }) });
    }
    if (!items.length) continue;
    const axis = (type: string | undefined, manual: string | undefined): SparklineGroup["min"] => (type === "group" ? "group" : type === "custom" && manual !== undefined ? Number(manual) : undefined);
    const group: SparklineGroup = {
      id: uid(),
      kind: a.type === "column" ? "column" : a.type === "stacked" ? "winloss" : "line",
      items,
      color: color(kid(node, "colorSeries")) ?? SPARK_COLOR,
      negativeColor: color(kid(node, "colorNegative")) ?? SPARK_POINT,
      axisColor: color(kid(node, "colorAxis")),
      markerColor: color(kid(node, "colorMarkers")),
      firstColor: color(kid(node, "colorFirst")),
      lastColor: color(kid(node, "colorLast")),
      highColor: color(kid(node, "colorHigh")),
      lowColor: color(kid(node, "colorLow")),
      markers: yes(a.markers) || undefined,
      high: yes(a.high) || undefined,
      low: yes(a.low) || undefined,
      first: yes(a.first) || undefined,
      last: yes(a.last) || undefined,
      negative: yes(a.negative) || undefined,
      axis: yes(a.displayXAxis) || undefined,
      hidden: yes(a.displayHidden) || undefined,
      rtl: yes(a.rightToLeft) || undefined,
      // the schema's default for empty cells is zero; Excel writes "gap" when it means a gap
      empty: a.displayEmptyCellsAs === "gap" ? undefined : a.displayEmptyCellsAs === "span" ? "span" : "zero",
      min: axis(a.minAxisType, a.manualMin),
      max: axis(a.maxAxisType, a.manualMax),
      weight: a.lineWeight !== undefined && Number(a.lineWeight) !== 0.75 ? Number(a.lineWeight) : undefined,
    };
    for (const k of Object.keys(group) as (keyof SparklineGroup)[]) if (group[k] === undefined) delete group[k];
    out.push(group);
  }
  return out;
}

const rgb = (c: string | undefined, fallback: string) => `FF${(c && /^#?[0-9a-f]{6}$/i.test(c) ? c : fallback).replace("#", "").toUpperCase()}`;
const range = (a: Area) => (a.r1 === a.r2 && a.c1 === a.c2 ? cellName(a.r1, a.c1) : `${cellName(a.r1, a.c1)}:${cellName(a.r2, a.c2)}`);

/** The worksheet extension with a sheet's sparklines, or "" when it has none. */
export function sparklinesXml(wb: Workbook, sheet: Sheet): string {
  const groups = sheet.sparklines.flatMap((g) => {
    const items = g.items.flatMap((it) => {
      const src = it.sheet === undefined ? sheet : wb.sheet(it.sheet);
      return src ? [`<x14:sparkline><xm:f>${escapeXml(`${quoteSheet(src.name)}!${range(it.data)}`)}</xm:f><xm:sqref>${cellName(it.row, it.col)}</xm:sqref></x14:sparkline>`] : [];
    });
    if (!items.length) return [];
    const attrs: string[] = [];
    if (g.kind !== "line") attrs.push(`type="${g.kind === "column" ? "column" : "stacked"}"`);
    if (g.weight !== undefined && g.weight !== 0.75) attrs.push(`lineWeight="${g.weight}"`);
    attrs.push(`displayEmptyCellsAs="${g.empty ?? "gap"}"`);
    for (const [flag, name] of [[g.markers, "markers"], [g.high, "high"], [g.low, "low"], [g.first, "first"], [g.last, "last"], [g.negative, "negative"], [g.axis, "displayXAxis"], [g.hidden, "displayHidden"], [g.rtl, "rightToLeft"]] as const)
      if (flag) attrs.push(`${name}="1"`);
    for (const [end, value] of [["min", g.min], ["max", g.max]] as const) {
      if (value === "group") attrs.push(`${end}AxisType="group"`);
      else if (typeof value === "number") attrs.push(`manual${end === "min" ? "Min" : "Max"}="${value}" ${end}AxisType="custom"`);
    }
    const colors =
      `<x14:colorSeries rgb="${rgb(g.color, SPARK_COLOR)}"/><x14:colorNegative rgb="${rgb(g.negativeColor, SPARK_POINT)}"/><x14:colorAxis rgb="${rgb(g.axisColor, "#000000")}"/>` +
      `<x14:colorMarkers rgb="${rgb(g.markerColor, g.color || SPARK_COLOR)}"/><x14:colorFirst rgb="${rgb(g.firstColor, SPARK_POINT)}"/><x14:colorLast rgb="${rgb(g.lastColor, SPARK_POINT)}"/>` +
      `<x14:colorHigh rgb="${rgb(g.highColor, SPARK_POINT)}"/><x14:colorLow rgb="${rgb(g.lowColor, SPARK_POINT)}"/>`;
    return [`<x14:sparklineGroup ${attrs.join(" ")}>${colors}<x14:sparklines>${items.join("")}</x14:sparklines></x14:sparklineGroup>`];
  });
  return groups.length ? `<ext xmlns:x14="${X14}" uri="${SPARKLINE_EXT}"><x14:sparklineGroups xmlns:xm="${XM}">${groups.join("")}</x14:sparklineGroups></ext>` : "";
}

// Table slicers in .xlsx files ([MS-XLSX] 2.4.9 slicerList, 2.6.70 CT_SlicerCacheDefinition, 2.4.48
// tableSlicerCache). A slicer is in four places: a slicer cache (which table column it lists) linked
// from the workbook, a slicer part (its caption and look) linked from its sheet, a shape in the
// sheet's drawing (where it is), and the table's AutoFilter (what it keeps). PivotTables are not
// kept in .xlsx files by FlowLabs, so neither are their slicers.
import { escapeXml, kid, kids, parseXml, type XmlNode } from "./zip";
import { anchorXml, readDrawingAnchors, type PartFiles } from "./xlsxCharts";
import { slicerTarget } from "./slicers";
import { uid } from "./features";
import type { Sheet, SheetJSON, SlicerDef, Workbook } from "./workbook";

export const NS = {
  x14: "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main",
  x15: "http://schemas.microsoft.com/office/spreadsheetml/2010/11/main",
  x: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  mc: "http://schemas.openxmlformats.org/markup-compatibility/2006",
  xr10: "http://schemas.microsoft.com/office/spreadsheetml/2016/revision10",
  sle: "http://schemas.microsoft.com/office/drawing/2010/slicer",
  sle15: "http://schemas.microsoft.com/office/drawing/2012/slicer",
};
export const REL = {
  slicer: "http://schemas.microsoft.com/office/2007/relationships/slicer",
  slicerCache: "http://schemas.microsoft.com/office/2007/relationships/slicerCache",
};
export const TYPE = { slicer: "application/vnd.ms-excel.slicer+xml", slicerCache: "application/vnd.ms-excel.slicerCache+xml" };
const EXT = {
  sheetSlicers: "{3A4CF648-6AED-40f4-86FF-DC5316D8AED3}", // table slicers on a sheet (x15)
  workbookCaches: "{46BE6895-7355-4a93-B00E-2C351335B9C9}", // table slicer caches (x15)
  tableCache: "{2F2917AC-EB37-4324-AD4E-5DD8C200BD13}",
  hideEmpty: "{470722E0-AACD-4C17-9CDC-17EF765DBC7E}",
};
const EMU_PER_PX = 9525;

// ----------------------------------------------------------------------------------- reading

export interface SlicerCache {
  /** The table's id in the file (its table part's id attribute). */
  tableId: string;
  /** The column's place in the table, from 1. */
  column: number;
  sourceName: string;
  desc: boolean;
  hideEmpty: boolean;
}

function findDeep(n: XmlNode | undefined, name: string): XmlNode | undefined {
  if (!n) return undefined;
  if (n.name === name) return n;
  for (const c of n.children) {
    const found = findDeep(c, name);
    if (found) return found;
  }
  return undefined;
}

/** The workbook's table slicer caches, by name. */
export function readSlicerCaches(files: PartFiles, wbRels: Map<string, { target: string; type: string }>): Map<string, SlicerCache> {
  const out = new Map<string, SlicerCache>();
  for (const rel of wbRels.values()) {
    if (!rel.type.endsWith("/slicerCache")) continue;
    const xml = files.read(rel.target);
    if (!xml) continue;
    const root = parseXml(xml);
    const table = findDeep(root, "tableSlicerCache");
    if (!table || !root.attrs.name) continue; // a PivotTable's slicer
    out.set(root.attrs.name, {
      tableId: table.attrs.tableId ?? "",
      column: Number(table.attrs.column ?? 1),
      sourceName: root.attrs.sourceName ?? "",
      desc: table.attrs.sortOrder === "descending",
      hideEmpty: Boolean(findDeep(root, "slicerCacheHideItemsWithNoData")) || kids(kid(root, "extLst"), "ext").some((e) => e.attrs.uri?.toUpperCase() === EXT.hideEmpty.toUpperCase()),
    });
  }
  return out;
}

/** A sheet's table slicers: from its slicer parts, placed where its drawing puts them. */
export function readSheetSlicers(
  files: PartFiles,
  sheetRels: Map<string, { target: string; type: string }>,
  json: SheetJSON,
  drawingPath: string | undefined,
  caches: Map<string, SlicerCache>,
  tables: Map<string, { name: string; columns: string[] }>,
): SlicerDef[] {
  const boxes = new Map<string, { x: number; y: number; w: number; h: number }>();
  if (drawingPath)
    for (const { box, node } of readDrawingAnchors(files, drawingPath, json)) {
      const sle = findDeep(node, "slicer");
      if (sle?.attrs.name) boxes.set(sle.attrs.name, box);
    }
  const out: SlicerDef[] = [];
  let placed = 0;
  for (const rel of sheetRels.values()) {
    if (!rel.type.endsWith("/slicer")) continue;
    const xml = files.read(rel.target);
    if (!xml) continue;
    for (const node of kids(parseXml(xml), "slicer")) {
      const cache = caches.get(node.attrs.cache ?? "");
      const table = cache && tables.get(cache.tableId);
      if (!cache || !table) continue;
      const index = Math.max(0, cache.column - 1);
      const name = node.attrs.name ?? cache.sourceName;
      const box = boxes.get(name) ?? { x: 24 + placed * 200, y: 24, w: 184, h: 240 };
      placed++;
      const columns = Number(node.attrs.columnCount ?? 1);
      out.push({
        id: uid(), source: { table: table.name }, column: table.columns[index] ?? cache.sourceName, index,
        caption: node.attrs.caption ?? cache.sourceName, name,
        x: Math.round(box.x), y: Math.round(box.y), w: Math.max(120, Math.round(box.w)), h: Math.max(90, Math.round(box.h)),
        ...(columns > 1 ? { columns } : {}), ...(cache.desc ? { sort: "desc" as const } : {}), ...(cache.hideEmpty ? { hideEmpty: true } : {}),
      });
    }
  }
  return out;
}

// ----------------------------------------------------------------------------------- writing

export interface PlannedSlicer {
  slicer: SlicerDef;
  /** Unique across the workbook, as Excel needs. */
  name: string;
  cache: string;
}

/** Excel's cache names: Slicer_ and the name, with only letters, digits, . and _ . */
function cacheName(name: string, taken: Set<string>): string {
  let base = "Slicer_" + name.replace(/[^\p{L}\p{N}._]/gu, "_");
  if (!/^Slicer_[\p{L}_]/u.test(base)) base = "Slicer__" + base.slice(7);
  let out = base;
  for (let n = 1; taken.has(out.toLowerCase()); n++) out = `${base}${n}`;
  taken.add(out.toLowerCase());
  return out;
}

/** Every table slicer to write, by sheet, with the cache parts they need. */
export function planSlicers(wb: Workbook, tableIds: Map<string, number>): { bySheet: Map<number, PlannedSlicer[]>; caches: { name: string; xml: string }[] } {
  const bySheet = new Map<number, PlannedSlicer[]>();
  const caches: { name: string; xml: string }[] = [];
  const names = new Set<string>();
  const cacheNames = new Set<string>();
  for (const sheet of wb.sheets)
    for (const slicer of sheet.slicers) {
      if (!("table" in slicer.source)) continue;
      const target = slicerTarget(wb, slicer);
      if (typeof target === "string" || target.kind !== "table") continue;
      const tableId = tableIds.get(target.table.name.toLowerCase());
      if (tableId === undefined) continue;
      let name = slicer.name ?? slicer.caption ?? target.header;
      for (let n = 1; names.has(name.toLowerCase()); n++) name = `${slicer.name ?? target.header} ${n}`;
      names.add(name.toLowerCase());
      const cache = cacheName(name, cacheNames);
      const column = target.col - target.table.area.c1 + 1;
      caches.push({
        name: cache,
        xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<slicerCacheDefinition xmlns="${NS.x14}" xmlns:mc="${NS.mc}" mc:Ignorable="x" xmlns:x="${NS.x}" name="${escapeXml(cache)}" sourceName="${escapeXml(target.header)}"><extLst><x:ext uri="${EXT.tableCache}" xmlns:x15="${NS.x15}"><x15:tableSlicerCache tableId="${tableId}" column="${column}"${slicer.sort === "desc" ? ' sortOrder="descending"' : ""}/></x:ext></extLst></slicerCacheDefinition>`,
      });
      const list = bySheet.get(sheet.uid) ?? [];
      list.push({ slicer, name, cache });
      bySheet.set(sheet.uid, list);
    }
  return { bySheet, caches };
}

/** A sheet's slicer part. */
export function slicerPartXml(planned: PlannedSlicer[]): string {
  const rows = planned.map(({ slicer, name, cache }) => {
    const columns = Math.max(1, slicer.columns ?? 1);
    return `<slicer name="${escapeXml(name)}" cache="${escapeXml(cache)}" caption="${escapeXml(slicer.caption)}"${columns > 1 ? ` columnCount="${columns}"` : ""} rowHeight="${26 * EMU_PER_PX}"/>`;
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<slicers xmlns="${NS.x14}" xmlns:mc="${NS.mc}" mc:Ignorable="x" xmlns:x="${NS.x}">${rows.join("")}</slicers>`;
}

/** The drawing shapes for a sheet's slicers: the slicer for Excel 2013 and later, and a text box
 * for programs without slicers. */
export function slicerAnchors(sheet: Sheet, planned: PlannedSlicer[], firstId: number): string[] {
  return planned.map(({ slicer, name }, i) => {
    const id = firstId + i;
    const frame =
      `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${id}" name="${escapeXml(name)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
      `<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${NS.sle}"><sle:slicer xmlns:sle="${NS.sle}" name="${escapeXml(name)}"/></a:graphicData></a:graphic></xdr:graphicFrame>`;
    const fallback =
      `<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="${id}" name=""/><xdr:cNvSpPr txBox="1"><a:spLocks noTextEdit="1"/></xdr:cNvSpPr></xdr:nvSpPr>` +
      `<xdr:spPr><a:xfrm><a:off x="${Math.round(slicer.x * EMU_PER_PX)}" y="${Math.round(slicer.y * EMU_PER_PX)}"/><a:ext cx="${Math.round(slicer.w * EMU_PER_PX)}" cy="${Math.round(slicer.h * EMU_PER_PX)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:prstClr val="white"/></a:solidFill><a:ln w="1"><a:solidFill><a:prstClr val="green"/></a:solidFill></a:ln></xdr:spPr>` +
      `<xdr:txBody><a:bodyPr vertOverflow="clip" horzOverflow="clip"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1100"/><a:t>This shape represents a table slicer. Table slicers are supported in Excel 2013 and later.</a:t></a:r></a:p></xdr:txBody></xdr:sp>`;
    return anchorXml(sheet, slicer, `<mc:AlternateContent xmlns:mc="${NS.mc}"><mc:Choice xmlns:sle15="${NS.sle15}" Requires="sle15">${frame}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`);
  });
}

/** The worksheet extension listing its slicer part. */
export const sheetSlicerExt = (rid: string) => `<ext xmlns:x15="${NS.x15}" uri="${EXT.sheetSlicers}"><x14:slicerList xmlns:x14="${NS.x14}"><x14:slicer r:id="${rid}"/></x14:slicerList></ext>`;

/** The workbook extension listing its slicer caches. */
export const workbookSlicerExt = (rids: string[]) => `<ext xmlns:x15="${NS.x15}" uri="${EXT.workbookCaches}"><x15:slicerCaches xmlns:x14="${NS.x14}">${rids.map((r) => `<x14:slicerCache r:id="${r}"/>`).join("")}</x15:slicerCaches></ext>`;

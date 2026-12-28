// Slicers: buttons that filter a table or a PivotTable by one column's values, as Excel's do. A
// table's slicer is another view of the table's AutoFilter (its column's list of values); a
// PivotTable's slicer keeps its own list in the PivotTable (`sliced`), apart from its filters.
import type { Area } from "./address";
import { buildPivot, pivotFields, rowsPassing, setColumnFilter, tableColumns, uid, usedArea } from "./features";
import { compareValues, type Scalar } from "./values";
import type { PivotDef, Sheet, SlicerDef, TableDef, Workbook } from "./workbook";

export type SlicerTarget =
  | { kind: "table"; sheet: Sheet; table: TableDef; col: number; header: string; body: Area }
  | { kind: "pivot"; sheet: Sheet; pivot: PivotDef; src: Sheet; col: number; header: string; body: Area };

export function tableByName(wb: Workbook, name: string): { sheet: Sheet; table: TableDef } | undefined {
  const lower = name.toLowerCase();
  for (const sheet of wb.sheets) {
    const table = sheet.tables.find((t) => t.name.toLowerCase() === lower);
    if (table) return { sheet, table };
  }
  return undefined;
}

/** The column a slicer lists: by its header, or by its place when the header was renamed. */
function columnIndex(headers: string[], s: SlicerDef): number {
  const lower = s.column.toLowerCase();
  const found = headers.findIndex((h) => h.toLowerCase() === lower);
  return found >= 0 ? found : s.index < headers.length ? s.index : -1;
}

/** What a slicer filters, or why it can't (its table or PivotTable is gone). */
export function slicerTarget(wb: Workbook, s: SlicerDef): SlicerTarget | string {
  if ("table" in s.source) {
    const found = tableByName(wb, s.source.table);
    if (!found) return `The table ${s.source.table} is gone.`;
    const { sheet, table } = found;
    const headers = tableColumns(wb, sheet, table);
    const i = columnIndex(headers, s);
    if (i < 0) return `The column ${s.column} is no longer in ${table.name}.`;
    const a = table.area;
    return { kind: "table", sheet, table, col: a.c1 + i, header: headers[i]!, body: { r1: a.r1 + 1, r2: a.r2 - (table.totals ? 1 : 0), c1: a.c1, c2: a.c2 } };
  }
  const sheet = wb.sheet(s.source.sheet);
  const pivot = sheet?.pivots.find((p) => p.id === (s.source as { pivot: string }).pivot);
  if (!sheet || !pivot) return "The PivotTable for this slicer is gone.";
  const src = wb.sheet(pivot.source.sheet);
  if (!src) return "The PivotTable's data is gone.";
  const headers = pivotFields(wb, pivot);
  const i = columnIndex(headers, s);
  if (i < 0) return `The column ${s.column} is no longer in the PivotTable's data.`;
  const a = usedArea(wb, src, pivot.source.area);
  return { kind: "pivot", sheet, pivot, src, col: i, header: headers[i]!, body: { r1: a.r1 + 1, r2: a.r2, c1: a.c1, c2: a.c2 } };
}

export interface SlicerItem {
  /** The value as the cells show it ("" for empty cells). */
  text: string;
  label: string;
  selected: boolean;
  /** No row has it once the other filters apply (drawn dimmed, as Excel does). */
  empty: boolean;
}

/** The area a table's filter covers: its header and rows, not its totals row. */
export function tableFilterArea(t: TableDef): Area {
  return { ...t.area, r2: t.area.r2 - (t.totals ? 1 : 0) };
}

/** Whether the sheet's AutoFilter is this table's (a sheet has one). */
const ownsFilter = (sheet: Sheet, t: TableDef) => Boolean(sheet.filter && sheet.filter.area.r1 === t.area.r1 && sheet.filter.area.c1 === t.area.c1);

/** The values a slicer kept (null: all of them). */
export function kept(target: SlicerTarget): string[] | null {
  if (target.kind === "table") return (ownsFilter(target.sheet, target.table) && target.sheet.filter!.columns[target.col]?.values) || null;
  return target.pivot.sliced?.find((x) => x.col === target.col)?.values ?? null;
}

/** A slicer's buttons, in order, and whether it filters anything. `all` is every value (with those
 * hidden as having no data), and `keep` what it keeps (null: everything). */
export function slicerItems(wb: Workbook, s: SlicerDef): { items: SlicerItem[]; filtered: boolean; target: SlicerTarget; all: string[]; keep: string[] | null } | string {
  const target = slicerTarget(wb, s);
  if (typeof target === "string") return target;
  const sheet = target.kind === "table" ? target.sheet : target.src;
  const col = target.kind === "table" ? target.col : target.body.c1 + target.col;
  // the rows the other filters leave: an item none of them has is "empty"
  let others: (r: number) => boolean;
  if (target.kind === "table") {
    const pass = ownsFilter(target.sheet, target.table) ? rowsPassing(wb, target.sheet, target.col) : null;
    others = (r) => !pass || pass.has(r);
  } else {
    const p = target.pivot;
    const lists = [...p.filters, ...(p.sliced ?? []).filter((x) => x.col !== target.col)].filter((x) => x.values);
    others = (r) => lists.every((x) => x.values!.includes(wb.display(sheet, r, target.body.c1 + x.col).text));
  }
  const seen = new Map<string, { value: Scalar; empty: boolean }>();
  for (let r = target.body.r1; r <= target.body.r2; r++) {
    const shown = wb.display(sheet, r, col);
    const item = seen.get(shown.text);
    const has = others(r);
    if (!item) seen.set(shown.text, { value: shown.value, empty: !has });
    else if (has) item.empty = false;
    if (seen.size > 5000) break;
  }
  const keep = kept(target);
  const desc = s.sort === "desc";
  let items = [...seen.entries()].map(([text, v]) => ({ text, value: v.value, empty: v.empty }));
  items.sort((a, b) => {
    // items with no data go last, then empty cells, as Excel orders them
    if (a.empty !== b.empty) return a.empty ? 1 : -1;
    if (a.text === "" || b.text === "") return a.text === "" ? 1 : -1;
    const c = compareValues(a.value, b.value);
    return desc ? -c : c;
  });
  const all = items.map((x) => x.text);
  if (s.hideEmpty) items = items.filter((x) => !x.empty);
  return {
    items: items.map((x) => ({ text: x.text, label: x.text === "" ? "(blank)" : x.text, selected: !keep || keep.includes(x.text), empty: x.empty })),
    filtered: Boolean(keep),
    target,
    all,
    keep,
  };
}

/** What a click on an item keeps (null: everything), from every value (`all`) and what is kept now
 * (`keep`, null: everything). One click keeps just that item; with Ctrl or Multi-Select on, it
 * toggles the item, and the last one kept can't be turned off. */
export function nextSelection(all: string[], keep: string[] | null, clicked: string, additive: boolean): string[] | null {
  if (!additive) return all.length === 1 ? null : [clicked];
  const current = keep ?? all;
  const next = current.includes(clicked) ? current.filter((x) => x !== clicked) : [...current, clicked];
  if (!next.length) return keep;
  return all.every((x) => next.includes(x)) ? null : next;
}

/** Keep these values (null: clear the slicer's filter). */
export function selectSlicer(wb: Workbook, s: SlicerDef, values: string[] | null) {
  const target = slicerTarget(wb, s);
  if (typeof target === "string") return;
  wb.transact(values ? "Slicer" : "Clear slicer", () => {
    if (target.kind === "table") {
      const { sheet, table } = target;
      const f = sheet.filter;
      const area = tableFilterArea(table);
      // a sheet has one AutoFilter: the table takes it over, unless another range's filter is on
      if (f && !ownsFilter(sheet, table) && Object.values(f.columns).some((spec) => spec.values || spec.cond || spec.top || spec.color)) {
        const other = sheet.tables.find((t) => ownsFilter(sheet, t));
        throw new Error(`${other ? `The table ${other.name}` : "Another range on this sheet"} is filtered, and a sheet has one filter at a time. Clear that filter first, or move one of the tables to its own sheet.`);
      }
      if (!f || !ownsFilter(sheet, table) || f.area.r2 !== area.r2 || f.area.c2 !== area.c2)
        wb.setSheetProp(sheet, "filter", { area, columns: ownsFilter(sheet, table) ? f!.columns : {} });
      setColumnFilter(wb, sheet, target.col, values ? { values } : null);
    } else {
      const sliced = (target.pivot.sliced ?? []).filter((x) => x.col !== target.col);
      if (values) sliced.push({ col: target.col, values });
      buildPivot(wb, target.sheet, { ...target.pivot, sliced });
    }
  });
}

/** Slicers for some columns of a table or PivotTable, placed side by side from (x, y). */
export function insertSlicers(wb: Workbook, sheet: Sheet, source: SlicerDef["source"], headers: string[], picked: number[], at: { x: number; y: number }): SlicerDef[] {
  const names = new Set(wb.sheets.flatMap((s) => s.slicers.map((x) => (x.name ?? x.caption).toLowerCase())));
  const made = picked.map((index, i) => {
    const header = headers[index] ?? `Column${index + 1}`;
    let name = header;
    for (let n = 1; names.has(name.toLowerCase()); n++) name = `${header} ${n}`;
    names.add(name.toLowerCase());
    return { id: uid(), source, column: header, index, caption: header, name, x: at.x + i * 200, y: at.y, w: 184, h: 240 } satisfies SlicerDef;
  });
  wb.transact(made.length === 1 ? "Insert slicer" : "Insert slicers", () => wb.setSheetProp(sheet, "slicers", [...sheet.slicers, ...made]));
  return made;
}

export function updateSlicer(wb: Workbook, sheet: Sheet, s: SlicerDef) {
  wb.transact("Slicer settings", () => wb.setSheetProp(sheet, "slicers", sheet.slicers.map((x) => (x.id === s.id ? s : x))));
}

/** Remove a slicer, and the filter it set (nothing else would show why rows are missing). */
export function removeSlicer(wb: Workbook, sheet: Sheet, id: string) {
  const s = sheet.slicers.find((x) => x.id === id);
  wb.transact("Delete slicer", () => {
    const target = s && slicerTarget(wb, s);
    if (s && target && typeof target !== "string" && kept(target)) selectSlicer(wb, s, null);
    wb.setSheetProp(sheet, "slicers", sheet.slicers.filter((x) => x.id !== id));
  });
}

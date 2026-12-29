// Data → Subtotal, as in Excel: at each change in one column of a list, a row that totals other
// columns with SUBTOTAL (which leaves other subtotals out), a grand total under the list, and an
// outline: level 1 shows the grand total, 2 the subtotals too, 3 every row. Running it again on
// another column without "Replace" nests subtotals inside the ones there; Remove all takes them out.
import { type Area, colName, key } from "./address";
import { MAX_LEVEL } from "./outline";
import { ProtectedError, type Sheet, type Workbook } from "./workbook";

export const SUBTOTAL_FUNCTIONS: { id: number; label: string; word: string }[] = [
  { id: 9, label: "Sum", word: "Total" },
  { id: 3, label: "Count", word: "Count" },
  { id: 1, label: "Average", word: "Average" },
  { id: 4, label: "Max", word: "Max" },
  { id: 5, label: "Min", word: "Min" },
  { id: 6, label: "Product", word: "Product" },
  { id: 2, label: "Count numbers", word: "Count" },
  { id: 7, label: "StdDev", word: "StdDev" },
  { id: 8, label: "StdDevp", word: "StdDevp" },
  { id: 10, label: "Var", word: "Var" },
  { id: 11, label: "Varp", word: "Varp" },
];

export interface SubtotalOptions {
  /** At each change in this column… */
  by: number;
  /** …use this SUBTOTAL function (9 is Sum)… */
  fn: number;
  /** …on these columns. */
  columns: number[];
  /** Take out the subtotals there first (otherwise new ones go inside them). */
  replace: boolean;
}

const SUBTOTAL = /^\s*SUBTOTAL\s*\(/i;

/** Whether a row of a list holds a SUBTOTAL formula (a row Subtotal made). */
export function isSubtotalRow(sheet: Sheet, row: number, list: Area): boolean {
  for (let c = list.c1; c <= list.c2; c++) {
    const f = sheet.cells.get(key(row, c))?.f;
    if (f !== undefined && SUBTOTAL.test(f)) return true;
  }
  return false;
}

/** Whether a list has subtotals. */
export function hasSubtotals(sheet: Sheet, list: Area): boolean {
  for (let r = list.r1 + 1; r <= list.r2; r++) if (isSubtotalRow(sheet, r, list)) return true;
  return false;
}

function checkList(sheet: Sheet, list: Area) {
  if (sheet.protection) throw new ProtectedError(sheet, "subtotals can't be added or removed");
  if (list.r2 - list.r1 < 1) throw new Error("Subtotal needs a list: a row of headers with rows of data under it.");
  if (sheet.tables.some((t) => t.area.r1 <= list.r2 && list.r1 <= t.area.r2 && t.area.c1 <= list.c2 && list.c1 <= t.area.c2))
    throw new Error("Subtotals can't go in a table (tables total themselves: Table → Total row).");
}

/** Add subtotals to a list (its first row holds the headers); returns the list's new area. */
export function addSubtotals(wb: Workbook, sheet: Sheet, list: Area, opts: SubtotalOptions): Area {
  checkList(sheet, list);
  const fn = SUBTOTAL_FUNCTIONS.find((f) => f.id === opts.fn);
  if (!fn) throw new Error("Choose a function.");
  if (opts.by < list.c1 || opts.by > list.c2) throw new Error("Choose the column to group by from the list.");
  const columns = [...new Set(opts.columns)].filter((c) => c >= list.c1 && c <= list.c2 && c !== opts.by).sort((a, b) => a - b);
  if (!columns.length) throw new Error("Choose at least one column to add a subtotal to.");
  let out!: Area;
  wb.transact("Subtotal", () => {
    const area = opts.replace ? takeOut(wb, sheet, list) : list;
    const rows: number[] = [];
    for (let r = area.r1 + 1; r <= area.r2; r++) rows.push(r);
    const fresh = !rows.some((r) => isSubtotalRow(sheet, r, area));
    // runs of the same value in the column, inside the subtotals there already (when nesting)
    const groups: { start: number; end: number; text: string }[] = [];
    let current: { start: number; end: number; text: string } | null = null;
    for (const r of rows) {
      if (isSubtotalRow(sheet, r, area)) {
        current = null;
        continue;
      }
      const text = wb.display(sheet, r, opts.by).text;
      if (current && current.text.trim().toLowerCase() === text.trim().toLowerCase() && current.end === r - 1) current.end = r;
      else groups.push((current = { start: r, end: r, text }));
    }
    if (!groups.length) throw new Error("The list has no rows to subtotal.");
    const levelsBefore = new Map(sheet.rowLevels);
    const deepest = Math.max(0, ...groups.map((g) => levelsBefore.get(g.start) ?? 0));
    if (deepest + (fresh ? 2 : 1) > MAX_LEVEL) throw new Error(`Subtotals nest ${MAX_LEVEL - 1} deep at most.`);
    const writeRow = (row: number, from: number, start: number, end: number, label: string) => {
      const style = (c: number) => wb.style(sheet.cells.get(key(from, c))?.s);
      wb.putCell(sheet, row, opts.by, { v: label, s: wb.styleId({ ...style(opts.by), bold: true, format: undefined }) });
      for (const c of columns) wb.putCell(sheet, row, c, { v: null, f: `SUBTOTAL(${fn.id},${colName(c)}${start + 1}:${colName(c)}${end + 1})`, s: sheet.cells.get(key(from, c))?.s });
    };
    // a row under each group, and the grand total under the list, all in one go
    const added = groups.length;
    const last = area.r2 + added;
    wb.shiftMany(sheet, "rows", [...groups.map((g) => ({ at: g.end + 1, count: 1 })), ...(fresh ? [{ at: area.r2 + 1, count: 1 }] : [])]);
    groups.forEach((g, i) => writeRow(g.end + 1 + i, g.end + i, g.start + i, g.end + i, `${g.text} ${fn.word}`.trim()));
    if (fresh) writeRow(last + 1, last, area.r1 + 1, last, `Grand ${fn.word}`);
    // the outline: each group's rows one level deeper than its subtotal row; the grand total outside it all
    const levels = new Map(sheet.rowLevels);
    const bump = (a: number, b: number) => {
      for (let r = a; r <= b; r++) levels.set(r, (levels.get(r) ?? 0) + 1);
    };
    groups.forEach((g, i) => {
      const start = g.start + i;
      const end = g.end + i;
      const level = levels.get(end) ?? 0;
      if (level) levels.set(end + 1, level);
      bump(start, end);
    });
    if (fresh) bump(area.r1 + 1, last);
    wb.setSheetProp(sheet, "rowLevels", levels);
    out = { ...area, r2: last + (fresh ? 1 : 0) };
  });
  return out;
}

/** Data → Subtotal → Remove all: the subtotal rows go, and the list's outline with them. */
export function removeSubtotals(wb: Workbook, sheet: Sheet, list: Area): Area {
  checkList(sheet, list);
  if (!hasSubtotals(sheet, list)) throw new Error("This list has no subtotals.");
  let out!: Area;
  wb.transact("Remove subtotals", () => (out = takeOut(wb, sheet, list)));
  return out;
}

function takeOut(wb: Workbook, sheet: Sheet, list: Area): Area {
  const gone: number[] = [];
  for (let r = list.r1 + 1; r <= list.r2; r++) if (isSubtotalRow(sheet, r, list)) gone.push(r);
  // the list's outline goes too, showing the rows its collapsed groups hid
  const levels = new Map(sheet.rowLevels);
  const collapsed = new Set(sheet.collapsedRows);
  const hidden = new Set(sheet.hiddenRows);
  for (let r = list.r1; r <= list.r2 + 1; r++) {
    if (levels.has(r)) hidden.delete(r);
    levels.delete(r);
    collapsed.delete(r);
  }
  wb.setSheetProp(sheet, "rowLevels", levels);
  wb.setSheetProp(sheet, "collapsedRows", collapsed);
  wb.setSheetProp(sheet, "hiddenRows", hidden);
  wb.shiftMany(sheet, "rows", gone.map((r) => ({ at: r, count: -1 })));
  return { ...list, r2: list.r2 - gone.length };
}

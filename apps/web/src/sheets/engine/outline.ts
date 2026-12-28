// Grouping rows and columns (Excel's Data → Group, the outline): each row or column has a level, a
// group is a run of rows at that level or deeper, and its summary row is the one just below it (its
// summary column, the one just right). Collapsing a group hides its rows and marks its summary.
import type { Sheet, Workbook } from "./workbook";

export type Axis = "rows" | "cols";
export const MAX_LEVEL = 7;

export interface OutlineGroup {
  start: number;
  end: number;
  level: number;
  /** The row (or column) its button is on: just after the group. */
  summary: number;
  collapsed: boolean;
}

const levelsOf = (sheet: Sheet, axis: Axis) => (axis === "rows" ? sheet.rowLevels : sheet.colLevels);
const collapsedOf = (sheet: Sheet, axis: Axis) => (axis === "rows" ? sheet.collapsedRows : sheet.collapsedCols);
const hiddenOf = (sheet: Sheet, axis: Axis) => (axis === "rows" ? sheet.hiddenRows : sheet.hiddenCols);

const top = (levels: Map<number, number>) => {
  let most = 0;
  for (const v of levels.values()) if (v > most) most = v;
  return most;
};

/** Every group, outer ones first, in order. A group is collapsed when its summary is marked and its
 * rows are hidden (nested groups ending on the same row share a summary row). */
export function outlineGroups(sheet: Sheet, axis: Axis): OutlineGroup[] {
  const levels = levelsOf(sheet, axis);
  if (!levels.size) return [];
  const collapsed = collapsedOf(sheet, axis);
  const hidden = hiddenOf(sheet, axis);
  const indexes = [...levels.keys()].filter((i) => levels.get(i)! > 0).sort((a, b) => a - b);
  const out: OutlineGroup[] = [];
  const deepest = top(levels);
  const allHidden = (a: number, b: number) => {
    for (let i = a; i <= b; i++) if (!hidden.has(i)) return false;
    return true;
  };
  for (let level = 1; level <= deepest; level++) {
    let start = -1;
    let prev = -2;
    const close = () => {
      if (start >= 0) out.push({ start, end: prev, level, summary: prev + 1, collapsed: collapsed.has(prev + 1) && allHidden(start, prev) });
    };
    for (const i of indexes) {
      if (levels.get(i)! < level) continue;
      if (i !== prev + 1) {
        close();
        start = i;
      }
      prev = i;
    }
    close();
  }
  return out;
}

export function maxLevel(sheet: Sheet, axis: Axis): number {
  return top(levelsOf(sheet, axis));
}

/** A whole-column (or whole-sheet) selection groups the used rows, not all million of them. */
function clip(wb: Workbook, sheet: Sheet, axis: Axis, start: number, end: number): number {
  if (end - start < 100_000) return end;
  const used = axis === "rows" ? wb.bounds(sheet).rows : wb.bounds(sheet).cols;
  return Math.max(start, Math.min(end, used - 1));
}

/** The groups whose button is on this row (or column), innermost last. */
export function groupsAt(sheet: Sheet, axis: Axis, index: number): OutlineGroup[] {
  return outlineGroups(sheet, axis).filter((g) => g.summary === index);
}

function setLevels(wb: Workbook, sheet: Sheet, axis: Axis, next: Map<number, number>) {
  wb.setSheetProp(sheet, axis === "rows" ? "rowLevels" : "colLevels", next);
}

/** Group rows (or columns) start..end: one level deeper, up to 7. */
export function groupLines(wb: Workbook, sheet: Sheet, axis: Axis, start: number, end: number) {
  end = clip(wb, sheet, axis, start, end);
  const levels = levelsOf(sheet, axis);
  let room = false;
  for (let i = start; i <= end && !room; i++) room = (levels.get(i) ?? 0) < MAX_LEVEL;
  if (!room) throw new Error(`Groups go ${MAX_LEVEL} levels deep at most.`);
  const next = new Map(levels);
  for (let i = start; i <= end; i++) next.set(i, Math.min(MAX_LEVEL, (next.get(i) ?? 0) + 1));
  wb.transact(axis === "rows" ? "Group rows" : "Group columns", () => setLevels(wb, sheet, axis, next));
}

/** Ungroup rows (or columns) start..end: one level less. A collapsed group they leave shows again. */
export function ungroupLines(wb: Workbook, sheet: Sheet, axis: Axis, start: number, end: number) {
  end = clip(wb, sheet, axis, start, end);
  const levels = levelsOf(sheet, axis);
  let grouped = false;
  for (let i = start; i <= end && !grouped; i++) grouped = (levels.get(i) ?? 0) > 0;
  if (!grouped) throw new Error(`These ${axis === "rows" ? "rows" : "columns"} are not in a group.`);
  wb.transact(axis === "rows" ? "Ungroup rows" : "Ungroup columns", () => {
    for (const g of outlineGroups(sheet, axis)) if (g.collapsed && g.start <= end && start <= g.end) setCollapsed(wb, sheet, axis, g, false);
    const next = new Map(levelsOf(sheet, axis));
    for (let i = start; i <= end; i++) {
      const v = (next.get(i) ?? 0) - 1;
      if (v > 0) next.set(i, v);
      else next.delete(i);
    }
    setLevels(wb, sheet, axis, next);
  });
}

/** Collapse a group (hide its rows) or expand it (show them, but not those of collapsed groups inside). */
export function setCollapsed(wb: Workbook, sheet: Sheet, axis: Axis, group: OutlineGroup, collapse: boolean) {
  wb.transact(collapse ? "Collapse group" : "Expand group", () => {
    const collapsed = new Set(collapsedOf(sheet, axis));
    const hidden = new Set(hiddenOf(sheet, axis));
    if (collapse) {
      collapsed.add(group.summary);
      for (let i = group.start; i <= group.end; i++) hidden.add(i);
    } else {
      collapsed.delete(group.summary);
      const inner = outlineGroups(sheet, axis).filter((g) => g.level > group.level && g.start >= group.start && g.end <= group.end && collapsed.has(g.summary));
      for (let i = group.start; i <= group.end; i++) if (!inner.some((g) => i >= g.start && i <= g.end)) hidden.delete(i);
    }
    wb.setSheetProp(sheet, axis === "rows" ? "collapsedRows" : "collapsedCols", collapsed);
    wb.setSheetProp(sheet, axis === "rows" ? "hiddenRows" : "hiddenCols", hidden);
  });
}

/** Excel's level buttons: show levels below `level` and collapse the groups at it and deeper
 * (1 shows only what no group holds; one past the deepest level shows everything). */
export function showLevel(wb: Workbook, sheet: Sheet, axis: Axis, level: number) {
  const levels = levelsOf(sheet, axis);
  wb.transact(`Show level ${level}`, () => {
    const collapsed = new Set(collapsedOf(sheet, axis));
    const hidden = new Set(hiddenOf(sheet, axis));
    for (const g of outlineGroups(sheet, axis)) {
      if (g.level >= level) collapsed.add(g.summary);
      else collapsed.delete(g.summary);
    }
    for (const [i, v] of levels) {
      if (v >= level) hidden.add(i);
      else hidden.delete(i);
    }
    wb.setSheetProp(sheet, axis === "rows" ? "collapsedRows" : "collapsedCols", collapsed);
    wb.setSheetProp(sheet, axis === "rows" ? "hiddenRows" : "hiddenCols", hidden);
  });
}

/** Remove the whole outline, showing what its collapsed groups hid. */
export function clearOutline(wb: Workbook, sheet: Sheet, axis: Axis) {
  wb.transact("Clear outline", () => {
    for (const g of outlineGroups(sheet, axis)) if (g.collapsed) setCollapsed(wb, sheet, axis, g, false);
    setLevels(wb, sheet, axis, new Map());
    wb.setSheetProp(sheet, axis === "rows" ? "collapsedRows" : "collapsedCols", new Set());
  });
}

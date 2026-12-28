// Where the outline's controls are drawn and clicked: a − or + button on each group's summary row
// (or column) header, by level, bracket lines along grouped headers, and level buttons (1 2 3…) in
// the corner. The renderer and the pointer share these boxes.
import { groupsAt, maxLevel, type Axis, type OutlineGroup } from "../engine/outline";
import type { Sheet } from "../engine/workbook";
import { cellRect, HEADER_H, HEADER_W, hit, type Layout } from "./layout";

export const BTN = 10;
type Box = { x: number; y: number; w: number; h: number };

/** A row group's button in its summary row's header (left edge, one step right per level). */
export function rowButton(box: { y: number; h: number }, level: number): Box {
  return { x: 1 + (level - 1) * 6, y: box.y + Math.max(0, (box.h - BTN) / 2), w: BTN, h: BTN };
}
/** A column group's button in its summary column's header (top left, one step right per level). */
export function colButton(box: { x: number }, level: number): Box {
  return { x: box.x + 2 + (level - 1) * (BTN + 2), y: 2, w: BTN, h: BTN };
}
/** The bracket line beside grouped rows, and above grouped columns. */
export const rowLineX = (level: number) => 1 + (level - 1) * 6 + BTN / 2;
export const colLineY = (level: number) => 2 + (level - 1) * 3;

/** The level buttons in the corner: rows' along the top, columns' below them. */
export function levelButtons(sheet: Sheet): { axis: Axis; level: number; box: Box }[] {
  const out: { axis: Axis; level: number; box: Box }[] = [];
  const rows = maxLevel(sheet, "rows");
  const cols = maxLevel(sheet, "cols");
  const row = (axis: Axis, n: number, y: number) => {
    const room = HEADER_W - 16;
    const step = Math.min(BTN + 1, room / (n + 1));
    for (let level = 1; level <= n + 1; level++) out.push({ axis, level, box: { x: 2 + (level - 1) * step, y, w: Math.min(BTN, step - 1), h: BTN } });
  };
  if (rows) row("rows", rows, 1);
  if (cols) row("cols", cols, rows ? HEADER_H - BTN - 1 : 1);
  return out;
}

const inside = (b: Box, x: number, y: number) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

/** What a click in the headers does to the outline, if anything. */
export function outlineAt(sheet: Sheet, layout: Layout, x: number, y: number, scrollX: number, scrollY: number): { kind: "toggle"; axis: Axis; group: OutlineGroup } | { kind: "level"; axis: Axis; level: number } | null {
  if (!sheet.rowLevels.size && !sheet.colLevels.size) return null;
  const h = hit(layout, x, y, scrollX, scrollY);
  if (h.inHeaderRow && h.inHeaderCol) {
    const b = levelButtons(sheet).find((l) => inside(l.box, x, y));
    return b ? { kind: "level", axis: b.axis, level: b.level } : null;
  }
  if (h.inHeaderCol && sheet.rowLevels.size) {
    const box = cellRect(layout, h.row, 0, scrollX, scrollY);
    const g = groupsAt(sheet, "rows", h.row).find((x0) => inside(rowButton(box, x0.level), x, y));
    return g ? { kind: "toggle", axis: "rows", group: g } : null;
  }
  if (h.inHeaderRow && sheet.colLevels.size) {
    const box = cellRect(layout, 0, h.col, scrollX, scrollY);
    const g = groupsAt(sheet, "cols", h.col).find((x0) => inside(colButton(box, x0.level), x, y));
    return g ? { kind: "toggle", axis: "cols", group: g } : null;
  }
  return null;
}

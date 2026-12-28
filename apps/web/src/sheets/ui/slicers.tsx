// Slicers on the sheet: floating boxes of buttons that filter a table or PivotTable, moved and
// resized like charts. Also the Insert Slicers window and a slicer's settings.
import { useState } from "react";
import { pivotAt, pivotFields, tableAt, tableColumns } from "../engine/features";
import { sparklineAt } from "../engine/sparklines";
import { insertSlicers, nextSelection, removeSlicer, selectSlicer, slicerItems, slicerTarget, updateSlicer } from "../engine/slicers";
import { DEFAULT_COL_WIDTH, DEFAULT_ROW_HEIGHT, type Sheet, type SlicerDef, type Workbook } from "../engine/workbook";
import { Modal } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { dragBox } from "./layout";
import type { Selection } from "./render";

interface Props {
  wb: Workbook;
  sheet: Sheet;
  sel: Selection;
  onClose: () => void;
  run: (fn: () => void) => void;
  notify: (m: string, level?: "info" | "ok" | "error") => void;
}

type Box = { x: number; y: number; w: number; h: number };

export function SlicerLayer({ wb, sheet, scrollX, scrollY, offsetX, offsetY, selected, onSelect, onEdit, run }: { wb: Workbook; sheet: Sheet; scrollX: number; scrollY: number; offsetX: number; offsetY: number; selected: string | null; onSelect: (id: string | null) => void; onEdit: (s: SlicerDef) => void; run: (fn: () => void) => void }) {
  const [moving, setMoving] = useState<{ id: string; dx: number; dy: number; resize: boolean; start: Box } | null>(null);
  const [live, setLive] = useState<(Box & { id: string }) | null>(null);
  if (!sheet.slicers.length) return null;
  return (
    <>
      {sheet.slicers.map((s) => {
        const box = live?.id === s.id ? live : s;
        const result = slicerItems(wb, s);
        const filtered = typeof result !== "string" && result.filtered;
        return (
          <div
            key={s.id}
            className={`sheet-slicer ${selected === s.id ? "selected" : ""}`}
            style={{ left: offsetX + box.x - scrollX, top: offsetY + box.y - scrollY, width: box.w, height: box.h }}
            role="group"
            aria-label={`Slicer: ${s.caption}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              onSelect(s.id);
              const el = e.target as HTMLElement;
              if (el.closest(".slicer-item, .slicer-tool")) return;
              const resize = el.classList.contains("sheet-chart-grip");
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              setMoving({ id: s.id, dx: e.clientX, dy: e.clientY, resize, start: { x: s.x, y: s.y, w: s.w, h: s.h } });
            }}
            onPointerMove={(e) => {
              if (!moving || moving.id !== s.id) return;
              setLive({ id: s.id, ...dragBox(moving, e, 120, 90) });
            }}
            onDoubleClick={(e) => {
              // on the box, not its header: the box holds the pointer while it is pressed
              const head = e.currentTarget.querySelector(".slicer-head")?.getBoundingClientRect();
              if (head && e.clientY <= head.bottom && !(e.target as HTMLElement).closest(".slicer-tool")) {
                e.stopPropagation();
                onEdit(s);
              }
            }}
            onPointerUp={(e) => {
              // where the pointer let go (the last move may not have been drawn yet)
              const end = moving && moving.id === s.id ? dragBox(moving, e, 120, 90) : null;
              if (end && live) wb.transact(moving!.resize ? "Resize slicer" : "Move slicer", () => wb.setSheetProp(sheet, "slicers", sheet.slicers.map((x) => (x.id === s.id ? { ...x, ...end } : x))));
              setMoving(null);
              setLive(null);
            }}
          >
            <div className="slicer-head" title="Drag to move. Double-click for settings.">
              <span className="slicer-caption">{s.caption}</span>
              <button className={`slicer-tool ghost icon-only small ${s.multi ? "on" : ""}`} title="Multi-Select: clicks add or take away items" aria-label="Multi-Select" aria-pressed={Boolean(s.multi)} onClick={() => run(() => updateSlicer(wb, sheet, { ...s, multi: !s.multi }))}>
                <Icon name="check" size={13} />
              </button>
              <button className="slicer-tool ghost icon-only small" title="Clear filter" aria-label="Clear filter" disabled={!filtered} onClick={() => run(() => selectSlicer(wb, s, null))}>
                <Icon name="close" size={13} />
              </button>
            </div>
            {typeof result === "string" ? (
              <p className="slicer-gone">{result}</p>
            ) : (
              <div className="slicer-items" style={{ gridTemplateColumns: `repeat(${Math.max(1, s.columns ?? 1)}, minmax(0, 1fr))` }}>
                {result.items.map((item) => (
                  <button
                    key={item.text}
                    className={`slicer-item ${item.selected && result.filtered ? "on" : ""} ${item.empty ? "empty" : ""}`}
                    aria-pressed={item.selected}
                    title={item.empty ? `${item.label}: no rows, with the other filters` : item.label}
                    onClick={(e) => run(() => selectSlicer(wb, s, nextSelection(result.all, result.keep, item.text, Boolean(s.multi) || e.ctrlKey || e.metaKey)))}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
            {selected === s.id && <span className="sheet-chart-grip" aria-hidden="true" />}
          </div>
        );
      })}
    </>
  );
}

/** Where new slicers go: right of the table or PivotTable, level with its top, past the columns
 * beside it that have something in its rows (values or sparklines). */
function besideArea(wb: Workbook, sheet: Sheet, area: { r1: number; r2: number; c2: number }): { x: number; y: number } {
  const used = (c: number) => {
    for (let r = area.r1; r <= Math.min(area.r2, area.r1 + 2000); r++) if (wb.value(sheet, r, c) !== null || sparklineAt(sheet, r, c)) return true;
    return false;
  };
  let first = area.c2 + 1;
  while (first < area.c2 + 40 && used(first)) first++;
  let x = 0;
  for (let c = 0; c < first; c++) x += sheet.hiddenCols.has(c) ? 0 : (sheet.colWidths.get(c) ?? DEFAULT_COL_WIDTH);
  let y = 0;
  for (let r = 0; r < area.r1; r++) y += sheet.hiddenRows.has(r) || sheet.filterHidden.has(r) ? 0 : (sheet.rowHeights.get(r) ?? DEFAULT_ROW_HEIGHT);
  return { x: x + 16, y };
}

export function InsertSlicerDialog(p: Props) {
  const { row, col } = p.sel.active;
  const table = tableAt(p.sheet, row, col);
  const pivot = table ? undefined : pivotAt(p.sheet, row, col);
  const headers = table ? tableColumns(p.wb, p.sheet, table) : pivot ? pivotFields(p.wb, pivot) : [];
  const [picked, setPicked] = useState<number[]>([]);
  const insert = () => {
    if (!picked.length) return p.notify("Tick the columns to make slicers for.", "error");
    p.run(() => {
      if (table) insertSlicers(p.wb, p.sheet, { table: table.name }, headers, picked, besideArea(p.wb, p.sheet, table.area));
      else if (pivot) {
        const out = pivot.output ?? { r1: pivot.row, c1: pivot.col, r2: pivot.row, c2: pivot.col };
        insertSlicers(p.wb, p.sheet, { pivot: pivot.id, sheet: p.sheet.uid }, headers, picked, besideArea(p.wb, p.sheet, out));
      }
    });
    p.onClose();
  };
  return (
    <Modal title="Insert slicers" onClose={p.onClose} footer={
      <>
        <span className="spacer" />
        <button onClick={p.onClose}>{headers.length ? "Cancel" : "Close"}</button>
        {headers.length > 0 && <button className="primary" onClick={insert}>Insert</button>}
      </>
    }>
      {headers.length ? (
        <>
          <p className="dim small" style={{ marginTop: 0 }}>A slicer for each column you tick, to filter {table ? `the table ${table.name}` : "this PivotTable"} with a click.</p>
          <div className="sheet-check-list">
            {headers.map((h, i) => (
              <label key={i} className="row small">
                <input type="checkbox" checked={picked.includes(i)} onChange={(e) => setPicked(e.target.checked ? [...picked, i].sort((a, b) => a - b) : picked.filter((x) => x !== i))} /> {h || `Column ${i + 1}`}
              </label>
            ))}
          </div>
        </>
      ) : (
        <p className="dim" style={{ marginTop: 0 }}>Slicers filter a table or a PivotTable. Click a cell in one first. To make a table, select your data and choose Data → Format as table.</p>
      )}
    </Modal>
  );
}

export function SlicerDialog({ slicer, ...p }: Props & { slicer: SlicerDef }) {
  const [s, setS] = useState(slicer);
  const target = slicerTarget(p.wb, slicer);
  return (
    <Modal title="Slicer settings" onClose={p.onClose} footer={
      <>
        <button className="danger" onClick={() => { p.run(() => removeSlicer(p.wb, p.sheet, slicer.id)); p.onClose(); }}>Delete slicer</button>
        <span className="spacer" />
        <button onClick={p.onClose}>Cancel</button>
        <button className="primary" onClick={() => { p.run(() => updateSlicer(p.wb, p.sheet, { ...s, caption: s.caption.trim() || s.column })); p.onClose(); }}>Save</button>
      </>
    }>
      <p className="dim small" style={{ marginTop: 0 }}>{typeof target === "string" ? target : `Filters ${target.kind === "table" ? `the table ${target.table.name}` : "a PivotTable"} by ${target.header}.`}</p>
      <div className="sheet-format-grid">
        <div className="field"><label htmlFor="slicer-caption">Header</label><input id="slicer-caption" value={s.caption} onChange={(e) => setS({ ...s, caption: e.target.value })} /></div>
        <div className="field"><label htmlFor="slicer-columns">Buttons side by side</label><input id="slicer-columns" type="number" min={1} max={20} value={s.columns ?? 1} onChange={(e) => setS({ ...s, columns: Math.max(1, Math.min(20, Math.round(Number(e.target.value) || 1))) })} /></div>
        <div className="field">
          <label htmlFor="slicer-sort">Order</label>
          <select id="slicer-sort" value={s.sort ?? "asc"} onChange={(e) => setS({ ...s, sort: e.target.value === "desc" ? "desc" : undefined })}>
            <option value="asc">A to Z, smallest first</option>
            <option value="desc">Z to A, largest first</option>
          </select>
        </div>
        <label className="row small"><input type="checkbox" checked={Boolean(s.hideEmpty)} onChange={(e) => setS({ ...s, hideEmpty: e.target.checked })} /> Hide items with no data</label>
      </div>
    </Modal>
  );
}

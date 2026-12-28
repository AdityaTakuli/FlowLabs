// The Sparklines window: insert sparklines from a data range into a location range, or change a
// group's type, marked points, colours, axis and scale, as Excel's Sparkline tab does.
import { useState } from "react";
import { type Area, cellName, parseArea, quoteSheet } from "../engine/address";
import { rangeOnSheet } from "../engine/features";
import { insertSparklines, makeSparklines, removeSparklines, sparklineCells, sparklineData, sparklineSource, updateSparklines } from "../engine/sparklines";
import type { Sheet, SparklineGroup, Workbook } from "../engine/workbook";
import { Modal } from "../../components/ui";
import type { Selection } from "./render";

interface Props {
  wb: Workbook;
  sheet: Sheet;
  sel: Selection;
  onClose: () => void;
  run: (fn: () => void) => void;
  notify: (m: string, level?: "info" | "ok" | "error") => void;
}

const KINDS: { id: SparklineGroup["kind"]; label: string }[] = [
  { id: "line", label: "Line" },
  { id: "column", label: "Column" },
  { id: "winloss", label: "Win/Loss" },
];

const rangeText = (a: Area) => (a.r1 === a.r2 && a.c1 === a.c2 ? cellName(a.r1, a.c1) : `${cellName(a.r1, a.c1)}:${cellName(a.r2, a.c2)}`);
const isNumber = (wb: Workbook, sheet: Sheet, r: number, c: number) => typeof wb.value(sheet, r, c) === "number";

/** What the window starts with: the selected numbers and the column beside them, or for one empty
 * cell, the numbers to its left. */
function suggest(wb: Workbook, sheet: Sheet, sel: Selection): { data: string; location: string } {
  const a = sel.ranges[sel.ranges.length - 1] ?? { r1: sel.active.row, r2: sel.active.row, c1: sel.active.col, c2: sel.active.col };
  if (a.r1 !== a.r2 || a.c1 !== a.c2) {
    const data = { ...a, r2: Math.min(a.r2, a.r1 + 5000) };
    return { data: rangeText(data), location: rangeText({ r1: data.r1, r2: data.r2, c1: data.c2 + 1, c2: data.c2 + 1 }) };
  }
  const { row, col } = sel.active;
  let c = col - 1;
  while (c >= 0 && isNumber(wb, sheet, row, c)) c--;
  const data = c < col - 1 ? rangeText({ r1: row, r2: row, c1: c + 1, c2: col - 1 }) : "";
  return { data, location: cellName(row, col) };
}

export function SparklineDialog({ edit, ...p }: Props & { edit?: { group: SparklineGroup; row: number; col: number } }) {
  const start = edit ? null : suggest(p.wb, p.sheet, p.sel);
  const [g, setG] = useState<SparklineGroup>(edit?.group ?? makeSparklines("line", p.sheet, { r1: 0, r2: 0, c1: 0, c2: 1 }, p.sheet, { r1: 0, r2: 0, c1: 2, c2: 2 }));
  const dataSheet = edit ? sparklineSource(p.wb, p.sheet, edit.group.items[0]!) : p.sheet;
  const firstData = edit ? `${dataSheet && dataSheet !== p.sheet ? `${quoteSheet(dataSheet.name)}!` : ""}${rangeText(sparklineData(edit.group))}` : start!.data;
  const firstLocation = edit ? rangeText(sparklineCells(edit.group)) : start!.location;
  const [dataRef, setDataRef] = useState(firstData);
  const [locRef, setLocRef] = useState(firstLocation);
  const set = (patch: Partial<SparklineGroup>) => setG({ ...g, ...patch });
  const scale = (v: SparklineGroup["min"]) => (v === undefined ? "own" : v === "group" ? "group" : "custom");

  const save = () => {
    const moved = !edit || dataRef !== firstData || locRef !== firstLocation;
    if (!moved) {
      p.run(() => updateSparklines(p.wb, p.sheet, g));
      p.onClose();
      return;
    }
    const data = rangeOnSheet(p.wb, p.sheet, dataRef.trim());
    if (!data) return p.notify("Type the data range, such as B2:G5, or Data!B2:G5 for cells on the sheet called Data.", "error");
    const location = parseArea(locRef.trim().replace(/\$/g, ""));
    if (!location) return p.notify("Type where the sparklines go, such as H2:H5 (on this sheet).", "error");
    let made: SparklineGroup;
    try {
      made = makeSparklines(g.kind, p.sheet, data.data, data.sheet, location);
    } catch (error) {
      return p.notify((error as Error).message, "error");
    }
    p.run(() => p.wb.transact(edit ? "Edit sparklines" : "Insert sparklines", () => {
      if (edit) removeSparklines(p.wb, p.sheet, edit.group.id);
      insertSparklines(p.wb, p.sheet, { ...g, id: edit?.group.id ?? made.id, items: made.items });
    }));
    p.onClose();
  };

  const line = g.kind === "line";
  return (
    <Modal title={edit ? "Sparklines" : "Insert sparklines"} onClose={p.onClose} wide footer={
      <>
        {edit && g.items.length > 1 && <button onClick={() => { p.run(() => removeSparklines(p.wb, p.sheet, edit.group.id, { row: edit.row, col: edit.col })); p.onClose(); }}>Clear this one</button>}
        {edit && <button className="danger" onClick={() => { p.run(() => removeSparklines(p.wb, p.sheet, edit.group.id)); p.onClose(); }}>{g.items.length > 1 ? `Clear all ${g.items.length}` : "Clear"}</button>}
        <span className="spacer" />
        <button onClick={p.onClose}>Cancel</button>
        <button className="primary" onClick={save}>{edit ? "Save" : "Insert"}</button>
      </>
    }>
      <div className="sheet-chart-kinds" role="radiogroup" aria-label="Type">
        {KINDS.map((k) => <button key={k.id} role="radio" aria-checked={g.kind === k.id} className={g.kind === k.id ? "on" : ""} onClick={() => set({ kind: k.id, negative: k.id === "winloss" ? true : g.negative })}>{k.label}</button>)}
      </div>
      <div className="sheet-format-grid">
        <div className="field"><label htmlFor="spark-data">Data</label><input id="spark-data" className="mono" value={dataRef} onChange={(e) => setDataRef(e.target.value)} placeholder="B2:G5" /></div>
        <div className="field"><label htmlFor="spark-where">Location</label><input id="spark-where" className="mono" value={locRef} onChange={(e) => setLocRef(e.target.value)} placeholder="H2:H5" /></div>
      </div>
      <p className="faint small" style={{ margin: "4px 0 12px" }}>One sparkline for each row of the data (or each column), in the location's cells.</p>
      <div className="spark-options">
        <fieldset>
          <legend>Show</legend>
          {line && <label className="row small"><input type="checkbox" checked={Boolean(g.markers)} onChange={(e) => set({ markers: e.target.checked })} /> Markers</label>}
          <label className="row small"><input type="checkbox" checked={Boolean(g.high)} onChange={(e) => set({ high: e.target.checked })} /> High point</label>
          <label className="row small"><input type="checkbox" checked={Boolean(g.low)} onChange={(e) => set({ low: e.target.checked })} /> Low point</label>
          <label className="row small"><input type="checkbox" checked={Boolean(g.first)} onChange={(e) => set({ first: e.target.checked })} /> First point</label>
          <label className="row small"><input type="checkbox" checked={Boolean(g.last)} onChange={(e) => set({ last: e.target.checked })} /> Last point</label>
          <label className="row small"><input type="checkbox" checked={Boolean(g.negative)} onChange={(e) => set({ negative: e.target.checked })} /> Negative points</label>
          <label className="row small"><input type="checkbox" checked={Boolean(g.axis)} onChange={(e) => set({ axis: e.target.checked })} /> Axis at zero</label>
        </fieldset>
        <fieldset>
          <legend>Colours</legend>
          <label className="row small"><input type="color" value={g.color} onChange={(e) => set({ color: e.target.value, markerColor: e.target.value })} /> Sparkline</label>
          <label className="row small"><input type="color" value={g.negativeColor ?? "#ed7d31"} onChange={(e) => set({ negativeColor: e.target.value })} /> Negative points</label>
          <label className="row small"><input type="color" value={g.highColor ?? "#ed7d31"} onChange={(e) => set({ highColor: e.target.value, lowColor: e.target.value, firstColor: e.target.value, lastColor: e.target.value })} /> High, low, first and last</label>
        </fieldset>
        <fieldset>
          <legend>Scale and gaps</legend>
          {(["min", "max"] as const).map((end) => (
            <div key={end} className="row small spark-scale">
              <span>{end === "min" ? "Lowest" : "Highest"}</span>
              <select aria-label={end === "min" ? "Lowest value" : "Highest value"} value={scale(g[end])} onChange={(e) => set({ [end]: e.target.value === "own" ? undefined : e.target.value === "group" ? "group" : 0 })}>
                <option value="own">Each sparkline's own</option>
                <option value="group">The same for all</option>
                <option value="custom">This number</option>
              </select>
              {typeof g[end] === "number" && <input type="number" aria-label={end === "min" ? "Lowest value number" : "Highest value number"} value={g[end] as number} onChange={(e) => set({ [end]: Number(e.target.value) })} />}
            </div>
          ))}
          <div className="row small spark-scale">
            <span>Empty cells</span>
            <select aria-label="Empty cells" value={g.empty ?? "gap"} onChange={(e) => set({ empty: e.target.value as SparklineGroup["empty"] })}>
              <option value="gap">Leave a gap</option>
              <option value="zero">Show as zero</option>
              {line && <option value="span">Join the line</option>}
            </select>
          </div>
          {line && (
            <div className="row small spark-scale">
              <span>Line</span>
              <select aria-label="Line weight" value={String(g.weight ?? 0.75)} onChange={(e) => set({ weight: Number(e.target.value) })}>
                {[0.5, 0.75, 1, 1.5, 2.25, 3].map((w) => <option key={w} value={String(w)}>{w} pt</option>)}
              </select>
            </div>
          )}
          <label className="row small"><input type="checkbox" checked={Boolean(g.hidden)} onChange={(e) => set({ hidden: e.target.checked })} /> Show data in hidden rows and columns</label>
          <label className="row small"><input type="checkbox" checked={Boolean(g.rtl)} onChange={(e) => set({ rtl: e.target.checked })} /> Right to left</label>
        </fieldset>
      </div>
    </Modal>
  );
}

// What-If Analysis: Goal Seek finds the number for one cell that makes a formula give a target.
import { useState } from "react";
import { cellName, key, parseArea } from "../engine/address";
import { goalSeek, type GoalSeekResult } from "../engine/goalseek";
import { formatValue } from "../engine/format";
import type { Sheet, Workbook } from "../engine/workbook";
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

const one = (text: string) => {
  const a = parseArea(text.trim().replace(/\$/g, ""));
  return a && a.r1 === a.r2 && a.c1 === a.c2 ? { row: a.r1, col: a.c1 } : null;
};

export function GoalSeekDialog(p: Props) {
  const [setRef, setSetRef] = useState(cellName(p.sel.active.row, p.sel.active.col));
  const [goal, setGoal] = useState("");
  const [changeRef, setChangeRef] = useState("");
  const [found, setFound] = useState<(GoalSeekResult & { change: { row: number; col: number } }) | null>(null);
  const shown = (v: number, at: { row: number; col: number }) => formatValue(v, p.wb.style(p.sheet.cells.get(key(at.row, at.col))?.s).format ?? "General").text;

  const seek = () => {
    const target = one(setRef);
    const change = one(changeRef);
    const value = Number(goal.replace(/,/g, ""));
    if (!target) return p.notify("Type the cell with the formula, such as B6.", "error");
    if (!goal.trim() || !Number.isFinite(value)) return p.notify("Type the number the formula should give.", "error");
    if (!change) return p.notify("Type the cell to change, such as B2 (on this sheet).", "error");
    try {
      setFound({ ...goalSeek(p.wb, p.sheet, target, value, change), change });
    } catch (error) {
      p.notify((error as Error).message, "error");
    }
  };
  const keep = () => {
    if (!found) return;
    p.run(() => p.wb.transact("Goal Seek", () => p.wb.setValue(p.sheet, found.change.row, found.change.col, found.value)));
    p.onClose();
  };

  return (
    <Modal title="Goal Seek" onClose={p.onClose} footer={
      <>
        <span className="spacer" />
        <button onClick={p.onClose}>Cancel</button>
        {found ? (
          <>
            <button onClick={() => setFound(null)}>Back</button>
            <button className="primary" onClick={keep} disabled={!Number.isFinite(found.value)}>Keep it</button>
          </>
        ) : (
          <button className="primary" onClick={seek}>Find</button>
        )}
      </>
    }>
      {found ? (
        <div role="status">
          <p style={{ marginTop: 0 }}>
            {found.found ? "Found a value that works." : `No value gives exactly ${goal} within ${found.iterations} tries. This is the closest:`}
          </p>
          <div className="sheet-format-grid">
            <div className="field"><span className="field-label">{cellName(found.change.row, found.change.col)} (the cell to change)</span><strong className="mono">{shown(found.value, found.change)}</strong></div>
            <div className="field"><span className="field-label">{setRef.toUpperCase()} (the formula) gives</span><strong className="mono">{formatValue(found.result).text}</strong></div>
          </div>
          <p className="faint small">Keep it to put the value in {cellName(found.change.row, found.change.col)} (Ctrl+Z takes it back), or go back and try another target.</p>
        </div>
      ) : (
        <>
          <p className="dim small" style={{ marginTop: 0 }}>Finds the number for one cell that makes a formula give the value you want: say, the interest rate that makes a loan's payment 500.</p>
          <div className="sheet-format-grid">
            <div className="field"><label htmlFor="gs-set">Set cell</label><input id="gs-set" className="mono" value={setRef} onChange={(e) => setSetRef(e.target.value)} placeholder="B6" autoFocus /></div>
            <div className="field"><label htmlFor="gs-to">To value</label><input id="gs-to" className="mono" inputMode="decimal" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="500" /></div>
            <div className="field"><label htmlFor="gs-change">By changing cell</label><input id="gs-change" className="mono" value={changeRef} onChange={(e) => setChangeRef(e.target.value)} placeholder="B2" onKeyDown={(e) => e.key === "Enter" && seek()} /></div>
          </div>
        </>
      )}
    </Modal>
  );
}

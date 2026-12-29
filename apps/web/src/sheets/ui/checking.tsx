// Checking formulas: Evaluate Formula (one step at a time), error checking (the green marks, the
// button beside a marked cell, and stepping through every mark), and Go To Special.
import { useMemo, useRef, useState } from "react";
import { type Area, cellName, key } from "../engine/address";
import { cellIssues, convertToNumber, copyNeighbourFormula, ignoreIssue, includeAdjacent, inconsistentWith, issueText, sheetIssues } from "../engine/checks";
import { FormulaSteps } from "../engine/evalsteps";
import { goToSpecial, type SpecialKind, type SpecialOptions, type ValueTypes } from "../engine/goto";
import { setLocked } from "../engine/protect";
import type { ErrorKind, Sheet, Workbook } from "../engine/workbook";
import { Icon } from "../../components/Icon";
import { Modal } from "../../components/ui";
import { currentRegion } from "./commands";
import type { Selection } from "./render";

type Notify = (m: string, level?: "info" | "ok" | "error") => void;

// ---------------------------------------------------------------------------- Evaluate Formula

export function EvaluateFormula({ wb, sheet, row, col, onClose }: { wb: Workbook; sheet: Sheet; row: number; col: number; onClose: () => void }) {
  const stack = useRef<FormulaSteps[]>([new FormulaSteps(wb, sheet, row, col)]);
  const [, redraw] = useState(0);
  const top = stack.current[stack.current.length - 1]!;
  const view = top.view();
  const refresh = () => redraw((n) => n + 1);
  const where = (s: FormulaSteps) => `${s.sheet.name}!${cellName(s.row, s.col)}`;
  const stepIn = () => {
    if (!view.stepIn) return;
    const target = wb.sheet(view.stepIn.sheet);
    if (target) stack.current.push(new FormulaSteps(wb, target, view.stepIn.row, view.stepIn.col));
    refresh();
  };
  const stepOut = () => {
    if (stack.current.length < 2) return;
    stack.current.pop();
    // the reference stepped into now shows its value
    stack.current[stack.current.length - 1]!.step();
    refresh();
  };
  return (
    <Modal title="Evaluate formula" onClose={onClose} wide footer={
      <>
        <button disabled={!view.stepIn} onClick={stepIn}>Step in</button>
        <button disabled={stack.current.length < 2} onClick={stepOut}>Step out</button>
        <span className="spacer" />
        <button onClick={onClose}>Close</button>
        {view.done ? (
          <button className="primary" onClick={() => { top.restart(); refresh(); }}>Restart</button>
        ) : (
          <button className="primary" autoFocus onClick={() => { top.step(); refresh(); }}>Evaluate</button>
        )}
      </>
    }>
      <p className="dim small" style={{ marginTop: 0 }}>Evaluate works out the underlined part and shows its value; Step in shows the formula of the cell it refers to.</p>
      {stack.current.map((s, i) => {
        const v = i === stack.current.length - 1 ? view : s.view();
        return (
          <div key={i} className="field sheet-eval">
            <span className="field-label">{where(s)}{i < stack.current.length - 1 ? " (stepped in from here)" : ""}</span>
            <div className="sheet-eval-text mono" aria-live="polite">
              {v.done ? <strong>{v.text}</strong> : (
                <>
                  {v.text.slice(0, v.start)}
                  <u>{v.text.slice(v.start, v.end)}</u>
                  {v.text.slice(v.end)}
                </>
              )}
            </div>
          </div>
        );
      })}
      {view.done && stack.current.length === 1 && <p className="faint small">That's the cell's result. Restart to go through it again.</p>}
    </Modal>
  );
}

// ----------------------------------------------------------------------------- error checking

/** The fixes a mark offers, besides Ignore error. */
function fixesFor(wb: Workbook, sheet: Sheet, row: number, col: number, kind: ErrorKind, onEvaluate: (row: number, col: number) => void): { label: string; run: () => string | void }[] {
  switch (kind) {
    case "error":
      return [{ label: "Show calculation steps", run: () => onEvaluate(row, col) }];
    case "text-number":
      return [{ label: "Convert to number", run: () => void convertToNumber(wb, sheet, [{ row, col }]) }];
    case "inconsistent": {
      const from = inconsistentWith(sheet, row, col);
      return [{ label: from === "left" ? "Copy formula from the left" : "Copy formula from above", run: () => copyNeighbourFormula(wb, sheet, row, col) }];
    }
    case "omits":
      return [{ label: "Include the cells next to it", run: () => includeAdjacent(wb, sheet, row, col) }];
    case "unlocked":
      return [{ label: "Lock the cell", run: () => setLocked(wb, sheet, [{ r1: row, c1: col, r2: row, c2: col }], true) }];
  }
}

/** The button beside a marked cell, and its menu: what the mark means, the fix, Ignore error. */
export function ErrorTag({ wb, sheet, row, col, x, y, run, onEvaluate, onAll }: { wb: Workbook; sheet: Sheet; row: number; col: number; x: number; y: number; run: (fn: () => void) => void; onEvaluate: (row: number, col: number) => void; onAll: () => void }) {
  const [open, setOpen] = useState(false);
  const kinds = cellIssues(wb, sheet, row, col);
  if (!kinds.length) return null;
  const value = wb.value(sheet, row, col);
  return (
    <div className="sheet-error-tag" style={{ left: x, top: y }}>
      <button className={`sheet-error-tag-button${open ? " on" : ""}`} aria-label={`${issueText(kinds[0]!, value).title}: what to do`} aria-expanded={open} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen((v) => !v)}>
        <Icon name="warning" size={12} />
      </button>
      {open && (
        <div className="sheet-pop sheet-error-menu" role="menu" onMouseDown={(e) => e.preventDefault()}>
          {kinds.map((k) => {
            const t = issueText(k, value);
            return (
              <div key={k} className="sheet-error-item">
                <strong>{t.title}</strong>
                <p className="faint small">{t.help}</p>
                {fixesFor(wb, sheet, row, col, k, onEvaluate).map((f) => (
                  <button key={f.label} role="menuitem" onClick={() => { setOpen(false); run(() => void f.run()); }}>{f.label}</button>
                ))}
                <button role="menuitem" onClick={() => { setOpen(false); run(() => ignoreIssue(wb, sheet, [{ row, col }], k)); }}>Ignore error</button>
              </div>
            );
          })}
          <hr />
          <button role="menuitem" onClick={() => { setOpen(false); onAll(); }}>Check the whole sheet…</button>
        </div>
      )}
    </div>
  );
}

/** Formulas → Error checking: every mark on the sheet, one at a time. */
export function ErrorChecking({ wb, sheet, sel, run, notify, onSelect, onEvaluate, onClose }: { wb: Workbook; sheet: Sheet; sel: Selection; run: (fn: () => void) => void; notify: Notify; onSelect: (row: number, col: number) => void; onEvaluate: (row: number, col: number) => void; onClose: () => void }) {
  const [version, setVersion] = useState(0);
  const marks = useMemo(() => sheetIssues(wb, sheet), [wb, sheet, version]);
  // start at the active cell, or the first mark after it
  const [at, setAt] = useState(() => Math.max(0, marks.findIndex((m) => m.row > sel.active.row || (m.row === sel.active.row && m.col >= sel.active.col))));
  const i = Math.min(at, marks.length - 1);
  const mark = marks[i];
  const go = (n: number) => {
    const next = marks[(n + marks.length) % marks.length];
    if (!next) return;
    setAt((n + marks.length) % marks.length);
    onSelect(next.row, next.col);
  };
  const apply = (fn: () => string | void) => {
    run(() => void fn());
    setVersion((v) => v + 1);
  };
  if (!mark)
    return (
      <Modal title="Error checking" onClose={onClose} footer={<><span className="spacer" /><button className="primary" onClick={onClose}>Close</button></>}>
        <p style={{ marginTop: 0 }}>No marks on “{sheet.name}”: nothing looks like a mistake.</p>
        <p className="faint small">It checks for formulas giving errors, numbers kept as text, formulas unlike their neighbours, totals that leave out cells next to their range, and formulas that aren't locked.</p>
      </Modal>
    );
  const value = wb.value(sheet, mark.row, mark.col);
  const kind = mark.kinds[0]!;
  const t = issueText(kind, value);
  const cell = sheet.cells.get(key(mark.row, mark.col));
  return (
    <Modal title="Error checking" onClose={onClose} footer={
      <>
        <button disabled={marks.length < 2} onClick={() => go(i - 1)}>Previous</button>
        <button disabled={marks.length < 2} onClick={() => go(i + 1)}>Next</button>
        <span className="spacer" />
        <button onClick={onClose}>Close</button>
      </>
    }>
      <p className="faint small" style={{ marginTop: 0 }}>{i + 1} of {marks.length} on “{sheet.name}”</p>
      <div className="field"><span className="field-label">Cell {cellName(mark.row, mark.col)}</span><span className="mono">{cell?.f !== undefined ? `=${cell.f}` : String(cell?.v ?? "")}</span></div>
      <h3 className="sheet-error-title">{t.title}</h3>
      <p className="dim small">{t.help}</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        {fixesFor(wb, sheet, mark.row, mark.col, kind, (r, c) => { onClose(); onEvaluate(r, c); }).map((f) => (
          <button key={f.label} onClick={() => apply(f.run)}>{f.label}</button>
        ))}
        <button onClick={() => { apply(() => ignoreIssue(wb, sheet, [{ row: mark.row, col: mark.col }], kind)); notify(`${cellName(mark.row, mark.col)}: that mark is off now.`, "ok"); }}>Ignore error</button>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------ Go To Special

const KINDS: [SpecialKind, string][] = [
  ["notes", "Notes"],
  ["constants", "Constants"],
  ["formulas", "Formulas"],
  ["blanks", "Blanks"],
  ["region", "Current region"],
  ["array", "Current array"],
  ["row-differences", "Row differences"],
  ["column-differences", "Column differences"],
  ["precedents", "Precedents"],
  ["dependents", "Dependents"],
  ["last", "Last cell"],
  ["visible", "Visible cells only"],
  ["conditional", "Conditional formats"],
  ["validation", "Data validation"],
];

export function GoToSpecial({ wb, sheet, sel, notify, onSelect, onClose }: { wb: Workbook; sheet: Sheet; sel: Selection; notify: Notify; onSelect: (areas: Area[]) => void; onClose: () => void }) {
  const [kind, setKind] = useState<SpecialKind>("constants");
  const [types, setTypes] = useState<ValueTypes>({ numbers: true, text: true, logicals: true, errors: true });
  const [allLevels, setAllLevels] = useState(false);
  const [same, setSame] = useState(false);
  const go = () => {
    const opts: SpecialOptions = { kind, types, allLevels, same };
    try {
      const areas = goToSpecial(wb, sheet, sel, opts, (r, c) => currentRegion(wb, sheet, r, c));
      onSelect(areas);
      onClose();
    } catch (e) {
      notify((e as Error).message, "info");
    }
  };
  const typed = kind === "constants" || kind === "formulas";
  const levels = kind === "precedents" || kind === "dependents";
  const sameable = kind === "conditional" || kind === "validation";
  return (
    <Modal title="Go to special" onClose={onClose} wide footer={<><span className="spacer" /><button onClick={onClose}>Cancel</button><button className="primary" onClick={go}>OK</button></>}>
      <p className="dim small" style={{ marginTop: 0 }}>Selects the cells of one kind, within the selection (or on the whole sheet when one cell is selected).</p>
      <div className="sheet-check-list two sheet-special" role="radiogroup" aria-label="Select">
        {KINDS.map(([k, label]) => (
          <label key={k} className="row small">
            <input type="radio" name="special" checked={kind === k} onChange={() => setKind(k)} onDoubleClick={go} /> {label}
          </label>
        ))}
      </div>
      <div className="row small sheet-special-more">
        {typed && (["numbers", "text", "logicals", "errors"] as (keyof ValueTypes)[]).map((t) => (
          <label key={t} className="row small"><input type="checkbox" checked={types[t]} onChange={(e) => setTypes({ ...types, [t]: e.target.checked })} /> {t === "logicals" ? "Logicals (TRUE, FALSE)" : t[0]!.toUpperCase() + t.slice(1)}</label>
        ))}
        {levels && (
          <>
            <label className="row small"><input type="radio" name="levels" checked={!allLevels} onChange={() => setAllLevels(false)} /> Direct only</label>
            <label className="row small"><input type="radio" name="levels" checked={allLevels} onChange={() => setAllLevels(true)} /> All levels</label>
          </>
        )}
        {sameable && (
          <>
            <label className="row small"><input type="radio" name="same" checked={!same} onChange={() => setSame(false)} /> All</label>
            <label className="row small"><input type="radio" name="same" checked={same} onChange={() => setSame(true)} /> Same as the active cell</label>
          </>
        )}
      </div>
    </Modal>
  );
}

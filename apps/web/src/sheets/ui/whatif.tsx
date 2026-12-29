// What-If Analysis: Goal Seek finds the number for one cell that makes a formula give a target;
// a data table works a formula out for many values of one input or two; the Scenario Manager
// keeps named sets of values to switch between and compare.
import { useMemo, useState } from "react";
import { type Area, cellName, key, parseArea } from "../engine/address";
import { goalSeek, type GoalSeekResult } from "../engine/goalseek";
import { formatValue } from "../engine/format";
import { createDataTable, currentValues, dataTableAt, deleteScenario, MAX_RESULT_CELLS, MAX_SCENARIO_CELLS, removeDataTable, saveScenario, scenarioSummary, scenarioValue, showScenario } from "../engine/whatif";
import type { Scenario, Sheet, Workbook } from "../engine/workbook";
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

// ------------------------------------------------------------------------------ data tables

const areaText = (a: Area) => (a.r1 === a.r2 && a.c1 === a.c2 ? cellName(a.r1, a.c1) : `${cellName(a.r1, a.c1)}:${cellName(a.r2, a.c2)}`);

export function DataTableDialog(p: Props) {
  const existing = dataTableAt(p.sheet, p.sel.active.row, p.sel.active.col);
  const area = p.sel.ranges[p.sel.ranges.length - 1]!;
  const [rowRef, setRowRef] = useState("");
  const [colRef, setColRef] = useState("");
  const make = () => {
    const rowIn = rowRef.trim() ? one(rowRef) : null;
    const colIn = colRef.trim() ? one(colRef) : null;
    if (rowRef.trim() && !rowIn) return p.notify("Type the row input cell as one cell on this sheet, such as B2.", "error");
    if (colRef.trim() && !colIn) return p.notify("Type the column input cell as one cell on this sheet, such as B1.", "error");
    p.run(() => {
      const results = createDataTable(p.wb, p.sheet, area, rowIn, colIn);
      const n = (results.r2 - results.r1 + 1) * (results.c2 - results.c1 + 1);
      p.notify(`The data table fills ${areaText(results)} (${n.toLocaleString()} ${n === 1 ? "result" : "results"}), and follows its formulas from now on.`, "ok");
      p.onClose();
    });
  };
  if (existing)
    return (
      <Modal title="Data table" onClose={p.onClose} footer={<><span className="spacer" /><button onClick={p.onClose}>Close</button><button className="danger" onClick={() => p.run(() => { removeDataTable(p.wb, p.sheet, p.sel.active.row, p.sel.active.col); p.notify("The data table is gone; its input values and formulas stay.", "ok"); p.onClose(); })}>Remove data table</button></>}>
        <p style={{ marginTop: 0 }}>{areaText(existing)} is a data table: its cells are worked out from <span className="mono">={p.sheet.cells.get(key(existing.r1, existing.c1))?.f}</span>, so they can't be typed over one by one.</p>
        <p className="faint small">To change it, change the values along its edges or the formula it works out. Remove it to make a new one.</p>
      </Modal>
    );
  return (
    <Modal title="Data table" onClose={p.onClose} footer={<><span className="spacer" /><button onClick={p.onClose}>Cancel</button><button className="primary" onClick={make}>OK</button></>}>
      <p className="dim small" style={{ marginTop: 0 }}>Works a formula out for many values of an input cell, in {areaText(area)}:</p>
      <ul className="dim small sheet-whatif-help">
        <li>Values down the first column, formulas along the top row: give the column input cell.</li>
        <li>Values along the top row, formulas down the first column: give the row input cell.</li>
        <li>Two inputs: one formula in the top-left corner, values along the top and down the side: give both.</li>
      </ul>
      <div className="sheet-format-grid">
        <div className="field"><label htmlFor="dt-row">Row input cell</label><input id="dt-row" className="mono" value={rowRef} onChange={(e) => setRowRef(e.target.value)} placeholder="B2" autoFocus /><span className="faint small">Where the top row's values go in turn</span></div>
        <div className="field"><label htmlFor="dt-col">Column input cell</label><input id="dt-col" className="mono" value={colRef} onChange={(e) => setColRef(e.target.value)} placeholder="B1" onKeyDown={(e) => e.key === "Enter" && make()} /><span className="faint small">Where the first column's values go in turn</span></div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------ Scenario Manager

/** "B1:B3, D5" → the cells, in order; past `limit` the list stops at limit + 1 (too many). */
export function cellsOf(text: string, limit = MAX_SCENARIO_CELLS): { row: number; col: number }[] | null {
  const out: { row: number; col: number }[] = [];
  for (const part of text.split(/[,;]/).map((x) => x.trim()).filter(Boolean)) {
    const a = parseArea(part.replace(/\$/g, ""));
    if (!a) return null;
    for (let r = a.r1; r <= a.r2; r++)
      for (let c = a.c1; c <= a.c2; c++) {
        if (!out.some((q) => q.row === r && q.col === c)) out.push({ row: r, col: c });
        if (out.length > limit) return out;
      }
  }
  return out;
}

const cellsText = (cells: { row: number; col: number }[]) => cells.map((c) => cellName(c.row, c.col)).join(", ");
const typed = (v: number | string | boolean | null) => (v === null ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v));

export function ScenarioManager(p: Props & { onSwitch: (uid: number) => void }) {
  type Mode = { kind: "list" } | { kind: "edit"; was: Scenario | null; step: 1 | 2; name: string; cells: string; comment: string; values: string[] } | { kind: "summary"; results: string };
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [picked, setPicked] = useState<string | null>(p.sheet.scenarios[0]?.name ?? null);
  const [, redraw] = useState(0);
  const list = p.sheet.scenarios;
  const current = list.find((s) => s.name === picked) ?? null;
  const selection = useMemo(() => p.sel.ranges.map(areaText).join(", "), [p.sel]);
  const act = (fn: () => void) => {
    p.run(fn);
    redraw((n) => n + 1);
  };

  if (mode.kind === "edit") {
    const cells = cellsOf(mode.cells);
    const next = () => {
      if (!mode.name.trim()) return p.notify("Give the scenario a name.", "error");
      if (!cells || !cells.length) return p.notify("Type the changing cells on this sheet, such as B1:B3 or B1, B4.", "error");
      if (cells.length > MAX_SCENARIO_CELLS) return p.notify(`A scenario can change ${MAX_SCENARIO_CELLS} cells at most.`, "error");
      const keep = mode.was && cellsText(mode.was.cells) === cellsText(cells) ? mode.was.values : currentValues(p.wb, p.sheet, cells);
      setMode({ ...mode, step: 2, values: keep.map(typed) });
    };
    const save = () => {
      act(() => {
        saveScenario(p.wb, p.sheet, { name: mode.name, cells: cells!, values: mode.values.map(scenarioValue), comment: mode.comment }, mode.was?.name);
        setPicked(mode.name.trim());
        setMode({ kind: "list" });
      });
    };
    const formulas = (cells ?? []).filter((c) => p.sheet.cells.get(key(c.row, c.col))?.f !== undefined);
    return (
      <Modal title={mode.was ? "Edit scenario" : "Add scenario"} onClose={p.onClose} footer={
        <>
          <span className="spacer" />
          <button onClick={() => (mode.step === 2 ? setMode({ ...mode, step: 1 }) : setMode({ kind: "list" }))}>Back</button>
          {mode.step === 1 ? <button className="primary" onClick={next}>Next</button> : <button className="primary" onClick={save}>Save</button>}
        </>
      }>
        {mode.step === 1 ? (
          <div className="sheet-format-grid">
            <div className="field"><label htmlFor="sc-name">Scenario name</label><input id="sc-name" value={mode.name} onChange={(e) => setMode({ ...mode, name: e.target.value })} placeholder="Best case" autoFocus /></div>
            <div className="field"><label htmlFor="sc-cells">Changing cells</label><input id="sc-cells" className="mono" value={mode.cells} onChange={(e) => setMode({ ...mode, cells: e.target.value })} placeholder="B1:B3, B5" /></div>
            <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="sc-comment">Comment</label><input id="sc-comment" value={mode.comment} onChange={(e) => setMode({ ...mode, comment: e.target.value })} placeholder="Optional" onKeyDown={(e) => e.key === "Enter" && next()} /></div>
            {formulas.length > 0 && <p className="faint small" style={{ gridColumn: "1 / -1", margin: 0 }}>{cellsText(formulas)} {formulas.length === 1 ? "holds a formula" : "hold formulas"}: showing the scenario puts values there instead.</p>}
          </div>
        ) : (
          <>
            <p className="dim small" style={{ marginTop: 0 }}>The value each changing cell gets in “{mode.name.trim()}”.</p>
            <div className="sheet-format-grid">
              {cells!.map((c, i) => (
                <div className="field" key={i}>
                  <label htmlFor={`sc-v${i}`}>{cellName(c.row, c.col)}</label>
                  <input id={`sc-v${i}`} className="mono" value={mode.values[i] ?? ""} autoFocus={i === 0} onChange={(e) => setMode({ ...mode, values: mode.values.map((v, j) => (j === i ? e.target.value : v)) })} onKeyDown={(e) => e.key === "Enter" && i === cells!.length - 1 && save()} />
                </div>
              ))}
            </div>
          </>
        )}
      </Modal>
    );
  }

  if (mode.kind === "summary") {
    const make = () => {
      const results = mode.results.trim() ? cellsOf(mode.results, MAX_RESULT_CELLS) : [];
      if (!results) return p.notify("Type the result cells on this sheet, such as B10 or B10:B12 (or leave it empty).", "error");
      if (results.length > MAX_RESULT_CELLS) return p.notify(`Choose ${MAX_RESULT_CELLS} result cells at most.`, "error");
      act(() => {
        const made = scenarioSummary(p.wb, p.sheet, results);
        p.notify(`The summary is on the sheet “${made.name}”.`, "ok");
        p.onClose();
        p.onSwitch(made.uid);
      });
    };
    return (
      <Modal title="Scenario summary" onClose={p.onClose} footer={<><span className="spacer" /><button onClick={() => setMode({ kind: "list" })}>Back</button><button className="primary" onClick={make}>OK</button></>}>
        <p className="dim small" style={{ marginTop: 0 }}>A new sheet with each scenario's changing cells beside the values they have now, and what the result cells would show with each one.</p>
        <div className="field"><label htmlFor="sc-results">Result cells</label><input id="sc-results" className="mono" value={mode.results} onChange={(e) => setMode({ ...mode, results: e.target.value })} placeholder="B4, B10:B12" autoFocus onKeyDown={(e) => e.key === "Enter" && make()} /></div>
      </Modal>
    );
  }

  return (
    <Modal title="Scenario Manager" onClose={p.onClose} wide footer={
      <>
        <button onClick={() => setMode({ kind: "edit", was: null, step: 1, name: "", cells: selection, comment: "", values: [] })}>Add…</button>
        <button disabled={!current} onClick={() => current && setMode({ kind: "edit", was: current, step: 1, name: current.name, cells: cellsText(current.cells), comment: current.comment ?? "", values: [] })}>Edit…</button>
        <button disabled={!current} onClick={() => current && act(() => { deleteScenario(p.wb, p.sheet, current.name); setPicked(p.sheet.scenarios[0]?.name ?? null); })}>Delete</button>
        <button disabled={!list.length} onClick={() => setMode({ kind: "summary", results: cellName(p.sel.active.row, p.sel.active.col) })}>Summary…</button>
        <span className="spacer" />
        <button onClick={p.onClose}>Close</button>
        <button className="primary" disabled={!current} onClick={() => current && act(() => {
          showScenario(p.wb, p.sheet, current.name);
          p.notify(`Showing “${current.name}”: ${cellsText(current.cells)} changed. Ctrl+Z puts them back.`, "ok");
        })}>Show</button>
      </>
    }>
      {list.length ? (
        <div className="sheet-scenarios">
          <div className="sheet-scenario-list" role="listbox" aria-label="Scenarios">
            {list.map((s) => (
              <button key={s.name} role="option" aria-selected={s.name === picked} className={s.name === picked ? "on" : ""} onClick={() => setPicked(s.name)} onDoubleClick={() => act(() => showScenario(p.wb, p.sheet, s.name))}>{s.name}</button>
            ))}
          </div>
          {current && (
            <div className="sheet-scenario-info">
              <div className="field"><span className="field-label">Changing cells</span><span className="mono">{cellsText(current.cells)}</span></div>
              <div className="field"><span className="field-label">Values</span><span className="mono">{current.values.map((v) => typed(v) || "(empty)").join(", ")}</span></div>
              {current.comment && <div className="field"><span className="field-label">Comment</span><span>{current.comment}</span></div>}
            </div>
          )}
        </div>
      ) : (
        <p className="dim" style={{ marginTop: 0 }}>No scenarios yet. A scenario is a set of values for some cells (a best case, a worst case) that you can switch to and compare. Select the cells that change, then Add.</p>
      )}
    </Modal>
  );
}

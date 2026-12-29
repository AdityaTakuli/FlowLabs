// Data → Subtotal, Format → Protect sheet, and Formulas → Watch Window.
import { useMemo, useState } from "react";
import { type Area, cellName, key } from "../engine/address";
import { hasPassword, protectSheet, unprotectSheet } from "../engine/protect";
import { addSubtotals, hasSubtotals, removeSubtotals, SUBTOTAL_FUNCTIONS } from "../engine/subtotal";
import { ALLOW_LABELS, DEFAULT_ALLOW, type ProtectionAllow, type Sheet, type Workbook } from "../engine/workbook";
import { Icon } from "../../components/Icon";
import { Modal } from "../../components/ui";
import { currentRegion } from "./commands";
import type { Selection } from "./render";

interface Props {
  wb: Workbook;
  sheet: Sheet;
  sel: Selection;
  onClose: () => void;
  run: (fn: () => void) => void;
  notify: (m: string, level?: "info" | "ok" | "error") => void;
}

/** The list Subtotal works on: the selected block, or the block of data around the active cell. */
export function subtotalList(wb: Workbook, sheet: Sheet, sel: Selection): Area {
  const a = sel.ranges[sel.ranges.length - 1]!;
  if (a.r1 !== a.r2 || a.c1 !== a.c2) {
    const { rows, cols } = wb.bounds(sheet);
    return { ...a, r2: Math.min(a.r2, Math.max(a.r1, rows - 1)), c2: Math.min(a.c2, Math.max(a.c1, cols - 1)) };
  }
  return currentRegion(wb, sheet, sel.active.row, sel.active.col);
}

export function SubtotalDialog(p: Props & { onDone: (area: Area) => void }) {
  const list = useMemo(() => subtotalList(p.wb, p.sheet, p.sel), [p.wb, p.sheet, p.sel]);
  const headers = useMemo(() => {
    const out: { col: number; name: string; numeric: boolean }[] = [];
    for (let c = list.c1; c <= list.c2; c++) {
      let numeric = false;
      for (let r = list.r1 + 1; r <= Math.min(list.r2, list.r1 + 20) && !numeric; r++) numeric = typeof p.wb.value(p.sheet, r, c) === "number";
      out.push({ col: c, name: p.wb.display(p.sheet, list.r1, c).text || `Column ${cellName(0, c).replace(/\d+$/, "")}`, numeric });
    }
    return out;
  }, [list, p.wb, p.sheet]);
  const [by, setBy] = useState(list.c1);
  const [fn, setFn] = useState(9);
  const lastNumber = [...headers].reverse().find((h) => h.numeric && h.col !== list.c1);
  const [columns, setColumns] = useState<number[]>(lastNumber ? [lastNumber.col] : []);
  const [replace, setReplace] = useState(true);
  const existing = hasSubtotals(p.sheet, list);
  const small = list.r2 - list.r1 < 1;

  const ok = () => {
    p.run(() => {
      const area = addSubtotals(p.wb, p.sheet, list, { by, fn, columns, replace });
      p.onDone(area);
      p.onClose();
    });
  };
  const removeAll = () => {
    p.run(() => {
      const area = removeSubtotals(p.wb, p.sheet, list);
      p.onDone(area);
      p.onClose();
    });
  };

  return (
    <Modal title="Subtotal" onClose={p.onClose} footer={
      <>
        {existing && <button onClick={removeAll}>Remove all</button>}
        <span className="spacer" />
        <button onClick={p.onClose}>Cancel</button>
        <button className="primary" onClick={ok} disabled={small || !columns.filter((c) => c !== by).length}>OK</button>
      </>
    }>
      {small ? (
        <p className="dim" style={{ marginTop: 0 }}>Select a list first: a row of headers with rows of data under it, sorted by the column to group by.</p>
      ) : (
        <>
          <p className="dim small" style={{ marginTop: 0 }}>
            For {cellName(list.r1, list.c1)}:{cellName(list.r2, list.c2)}. Adds a row at each change in a column (sort by it first), a grand total, and an outline to show only the totals.
          </p>
          <div className="sheet-format-grid">
            <div className="field">
              <label htmlFor="st-by">At each change in</label>
              <select id="st-by" value={by} onChange={(e) => setBy(Number(e.target.value))}>
                {headers.map((h) => <option key={h.col} value={h.col}>{h.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="st-fn">Use function</label>
              <select id="st-fn" value={fn} onChange={(e) => setFn(Number(e.target.value))}>
                {SUBTOTAL_FUNCTIONS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </div>
          </div>
          <div className="field">
            <span className="field-label">Add subtotal to</span>
            <div className="sheet-check-list" role="group" aria-label="Add subtotal to">
              {headers.map((h) => (
                <label key={h.col} className="row small">
                  <input
                    type="checkbox"
                    disabled={h.col === by}
                    checked={columns.includes(h.col) && h.col !== by}
                    onChange={(e) => setColumns(e.target.checked ? [...columns, h.col] : columns.filter((c) => c !== h.col))}
                  />
                  {h.name}
                </label>
              ))}
            </div>
          </div>
          {existing && (
            <label className="row small">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Replace current subtotals (untick to nest new ones inside them)
            </label>
          )}
        </>
      )}
    </Modal>
  );
}

const ALLOW_ORDER: (keyof ProtectionAllow)[] = ["selectLocked", "selectUnlocked", "formatCells", "formatColumns", "formatRows", "insertColumns", "insertRows", "deleteColumns", "deleteRows", "sort", "autoFilter", "pivotTables", "objects"];

/** Protect a sheet (a password is optional) or, when it is protected, unprotect it. */
export function ProtectDialog(p: Omit<Props, "sel">) {
  const protectedNow = Boolean(p.sheet.protection);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [allow, setAllow] = useState<ProtectionAllow>({ ...DEFAULT_ALLOW });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ok = () => {
    setError(null);
    if (protectedNow) {
      setBusy(true);
      // hashing takes a moment (100,000 rounds): let the button show it first
      window.setTimeout(() => {
        let opened = false;
        try {
          opened = unprotectSheet(p.wb, p.sheet, password);
        } catch (e) {
          return setError(e instanceof Error ? e.message : String(e));
        } finally {
          setBusy(false);
        }
        if (!opened) return setError("That password isn't right. Passwords care about capital letters.");
        p.notify(`“${p.sheet.name}” isn't protected now.`, "ok");
        p.onClose();
      }, 20);
      return;
    }
    if (password !== again) return setError("The passwords don't match.");
    setBusy(true);
    window.setTimeout(() => {
      setBusy(false);
      p.run(() => {
        protectSheet(p.wb, p.sheet, password, allow);
        p.notify(`“${p.sheet.name}” is protected. Only unlocked cells can change.`, "ok");
        p.onClose();
      });
    }, 20);
  };

  return (
    <Modal title={protectedNow ? "Unprotect sheet" : "Protect sheet"} onClose={p.onClose} footer={
      <>
        <span className="spacer" />
        <button onClick={p.onClose}>Cancel</button>
        <button className="primary" onClick={ok} disabled={busy}>{busy ? "Checking…" : protectedNow ? "Unprotect" : "Protect"}</button>
      </>
    }>
      {protectedNow ? (
        <div className="field">
          <label htmlFor="pr-pw">Password for “{p.sheet.name}”</label>
          <input id="pr-pw" type="password" value={password} autoFocus onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ok()} />
        </div>
      ) : (
        <>
          <p className="dim small" style={{ marginTop: 0 }}>
            Locked cells (every cell, unless you unlock it in Format cells → Protection) can't change while the sheet is protected. A password keeps others from unprotecting it; it doesn't encrypt anything, and if you lose it, it can't be found again.
          </p>
          <div className="sheet-format-grid">
            <div className="field">
              <label htmlFor="pr-pw">Password (optional)</label>
              <input id="pr-pw" type="password" value={password} autoFocus autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="pr-again">Type it again</label>
              <input id="pr-again" type="password" value={again} autoComplete="new-password" disabled={!password} onChange={(e) => setAgain(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ok()} />
            </div>
          </div>
          <div className="field">
            <span className="field-label">Everyone may still</span>
            <div className="sheet-check-list two" role="group" aria-label="Everyone may still">
              {ALLOW_ORDER.map((k) => (
                <label key={k} className="row small">
                  <input type="checkbox" checked={allow[k]} onChange={(e) => setAllow({ ...allow, [k]: e.target.checked })} /> {ALLOW_LABELS[k]}
                </label>
              ))}
            </div>
          </div>
        </>
      )}
      {error && <p className="sheet-error small" role="alert">{error}</p>}
    </Modal>
  );
}

/** Unprotect from a menu: at once when there's no password, otherwise through the dialog. */
export function startUnprotect(wb: Workbook, sheet: Sheet, openDialog: () => void, notify: Props["notify"]) {
  if (hasPassword(sheet.protection)) return openDialog();
  unprotectSheet(wb, sheet);
  notify(`“${sheet.name}” isn't protected now.`, "ok");
}

/** Formulas → Watch Window: cells to keep an eye on while working elsewhere, with their values live. */
export function WatchWindow({ wb, sheet, sel, onGo, onClose, run }: Omit<Props, "notify"> & { onGo: (sheet: number, row: number, col: number) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const rows = wb.sheets.flatMap((s) => s.watches.map((w) => ({ s, ...w, id: `${s.uid}:${w.row}:${w.col}` })));
  const add = () =>
    run(() => {
      const have = new Set(sheet.watches.map((w) => `${w.row}:${w.col}`));
      const next = [...sheet.watches];
      for (const a of sel.ranges)
        for (let r = a.r1; r <= Math.min(a.r2, a.r1 + 200); r++)
          for (let c = a.c1; c <= Math.min(a.c2, a.c1 + 50); c++) {
            if (next.length >= 200) break;
            if (!have.has(`${r}:${c}`)) next.push({ row: r, col: c }), have.add(`${r}:${c}`);
          }
      wb.transact("Add watch", () => wb.setSheetProp(sheet, "watches", next));
    });
  const remove = () => {
    const row = rows.find((x) => x.id === picked);
    if (!row) return;
    run(() => wb.transact("Delete watch", () => wb.setSheetProp(row.s, "watches", row.s.watches.filter((w) => !(w.row === row.row && w.col === row.col)))));
    setPicked(null);
  };
  return (
    <section className="sheet-watch" aria-label="Watch Window">
      <header>
        <strong>Watch Window</strong>
        <button className="small" onClick={add} title="Watch the selected cells">Add watch</button>
        <button className="small" onClick={remove} disabled={!picked}>Delete watch</button>
        <span className="spacer" />
        <button className="ghost icon-only small" onClick={onClose} aria-label="Close the Watch Window"><Icon name="close" size={12} /></button>
      </header>
      {rows.length ? (
        <div className="sheet-watch-body">
          <table>
            <thead><tr><th>Sheet</th><th>Cell</th><th>Value</th><th>Formula</th></tr></thead>
            <tbody>
              {rows.map((x) => {
                const cell = x.s.cells.get(key(x.row, x.col));
                const hidden = Boolean(x.s.protection && wb.style(cell?.s).hideFormula);
                return (
                  <tr key={x.id} className={picked === x.id ? "on" : ""} onClick={() => setPicked(x.id)} onDoubleClick={() => onGo(x.s.uid, x.row, x.col)} title="Double-click to go to the cell">
                    <td className="ellipsis">{x.s.name}</td>
                    <td className="mono">{cellName(x.row, x.col)}</td>
                    <td className="mono">{wb.display(x.s, x.row, x.col).text}</td>
                    <td className="mono ellipsis">{cell?.f !== undefined && !hidden ? `=${cell.f}` : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="faint small sheet-watch-empty">Select cells and choose Add watch to see their values here while you work on other sheets.</p>
      )}
    </section>
  );
}

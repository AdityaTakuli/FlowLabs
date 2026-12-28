// The chart builder: a field list to drag from, shelves (X, Y, Colour, Size, Detail, Filters), a
// chart type picker and the chart. Click a field to put it where it most likely goes; drag it onto a
// shelf to choose; drag a field off its shelf (back onto the list) to take it away.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useApp } from "../context";
import { Icon } from "../components/Icon";
import type { SqlDialect } from "../components/CodeEditor";
import { CodeEditor } from "../components/LazyCodeEditor";
import { Notice, Spinner, Switch } from "../components/ui";
import type { DatasetMeta, DbConnection, SourceKind } from "../types";
import { BiChart } from "./BiChart";
import { CalcEditor } from "./CalcEditor";
import { FilterChip, NewFilterButton, newFilterFor } from "./FilterEditor";
import { MarkGlyph, TypeGlyph } from "./glyphs";
import { MenuItem, Popover } from "./Popover";
import {
  aggOptions, AGG_LABELS, autoTitle, CURRENCIES, drop, fitCalcRefs, formatNumber, isNumeric, LINE_MARKS, markProblem, MARKS, MAX_REF_LINES, movePill, num, parseAmount, quickAdd, REF_KINDS, refLabel, refLineLabel, refsOf, remove, removeCalc, resolveMark,
  ROWS, saveCalc, SHELF_LABELS, TIME_LABELS, TIME_PARTS, TIME_TRUNCS, update, type ChartSource, type ChartSpec, type FieldInfo, type FieldRef, type Filter, type Mark, type NumberFormat, type RefLine, type Shelf,
} from "./spec";

function withoutFormat(ref: FieldRef): FieldRef {
  const { format: _format, ...rest } = ref;
  return rest;
}
import { SnapshotNote } from "./SnapshotNote";
import { useChartResult, useFields } from "./useBi";

const DRAG = "application/x-flowlabs-bi";
type Dragged = { field: string } | { shelf: Shelf; index: number };

function readDrag(event: React.DragEvent): Dragged | null {
  try {
    return JSON.parse(event.dataTransfer.getData(DRAG)) as Dragged;
  } catch {
    return null;
  }
}

const hasDrag = (event: React.DragEvent) => event.dataTransfer.types.includes(DRAG);

/** How a measure's numbers are written: automatic, a number, a percentage or money, with decimals. */
function FormatPicker({ format, onChange }: { format?: NumberFormat | null; onChange: (format: NumberFormat | null) => void }) {
  const style = format?.style ?? "auto";
  const decimals = format?.decimals ?? null;
  const make = (next: Omit<Partial<NumberFormat>, "style"> & { style?: NumberFormat["style"] | "auto" }): NumberFormat | null => {
    const chosen = next.style ?? style;
    if (chosen === "auto") return null;
    const out: NumberFormat = { style: chosen };
    const d = "decimals" in next ? next.decimals : decimals;
    if (d !== null && d !== undefined) out.decimals = d;
    if (chosen === "currency") out.currency = next.currency ?? format?.currency ?? "USD";
    return out;
  };
  return (
    <div className="bi-format">
      <label className="bi-menu-input">
        Numbers
        <select value={style} onChange={(e) => onChange(make({ style: e.target.value as NumberFormat["style"] | "auto" }))} aria-label="Number format">
          <option value="auto">Automatic</option>
          <option value="number">Number</option>
          <option value="percent">Percent</option>
          <option value="currency">Money</option>
        </select>
      </label>
      {style === "currency" && (
        <label className="bi-menu-input">
          Currency
          <select value={format?.currency ?? "USD"} onChange={(e) => onChange(make({ currency: e.target.value }))} aria-label="Currency">
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      )}
      {style !== "auto" && (
        <label className="bi-menu-input">
          Decimals
          <select value={decimals === null ? "auto" : String(decimals)} onChange={(e) => onChange(make({ decimals: e.target.value === "auto" ? null : Number(e.target.value) }))} aria-label="Decimals">
            <option value="auto">Automatic</option>
            {[0, 1, 2, 3, 4].map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
      )}
      <span className="faint small bi-format-sample">
        {style === "percent" ? "0.265 shows as " : "Shows as "}
        {formatNumber(style === "percent" ? 0.2649 : 12345.678, format, false)}
      </span>
    </div>
  );
}

function PillMenu({ spec, shelf, index, refItem, field, onChange, onFilter, close }: { spec: ChartSpec; shelf: Shelf; index: number; refItem: FieldRef; field?: FieldInfo; onChange: (spec: ChartSpec) => void; onFilter: (filter: Filter) => void; close: () => void }) {
  const set = (next: FieldRef) => {
    onChange(update(spec, shelf, index, next));
    close();
  };
  const key = shelf === "y" ? `y${index}` : shelf === "detail" ? `d${index}` : shelf;
  const sortBy = (descending: boolean) => {
    onChange({ ...spec, sort: { key, descending } });
    close();
  };
  const rows = refItem.field === ROWS;
  const summed = Boolean(field?.aggregate);
  return (
    <div role="menu" className="bi-menu">
      <div className="bi-menu-head">{rows ? "Rows" : refItem.field}</div>
      {summed ? (
        <p className="faint small bi-menu-note">A calculation that sums rows up: it is used as it is.</p>
      ) : refItem.agg ? (
        <>
          {!rows &&
            aggOptions(field?.type).map((agg) => (
              <MenuItem key={agg} active={refItem.agg === agg} onClick={() => set({ field: refItem.field, agg, ...(refItem.format ? { format: refItem.format } : {}) })}>
                {AGG_LABELS[agg]}
              </MenuItem>
            ))}
          {!rows && shelf !== "size" && (
            <>
              <hr />
              <MenuItem onClick={() => set({ field: refItem.field, time: field?.type === "date" ? (shelf === "x" ? "month" : "year") : null })} title="Group the rows by its values instead of summing it up">
                Use as a category
              </MenuItem>
            </>
          )}
        </>
      ) : (
        <>
          {field?.type === "date" && (
            <>
              {TIME_TRUNCS.map((time) => (
                <MenuItem key={time} active={refItem.time === time} onClick={() => set({ field: refItem.field, time })}>
                  {TIME_LABELS[time]}
                </MenuItem>
              ))}
              <MenuItem active={!refItem.time} onClick={() => set({ field: refItem.field })}>
                Exact date
              </MenuItem>
              <hr />
              {TIME_PARTS.map((time) => (
                <MenuItem key={time} active={refItem.time === time} onClick={() => set({ field: refItem.field, time })}>
                  {TIME_LABELS[time]}
                </MenuItem>
              ))}
            </>
          )}
          {isNumeric(field?.type) && (
            <>
              <MenuItem active={!refItem.bin} onClick={() => set({ field: refItem.field })}>
                Exact values
              </MenuItem>
              <MenuItem active={refItem.bin === "auto"} onClick={() => set({ field: refItem.field, bin: "auto" })}>
                Bins (automatic size)
              </MenuItem>
              <label className="bi-menu-input">
                Bins of
                <input
                  type="number"
                  min={0}
                  step="any"
                  defaultValue={typeof refItem.bin === "number" ? refItem.bin : ""}
                  placeholder="size"
                  onKeyDown={(e) => {
                    const value = Number((e.target as HTMLInputElement).value);
                    if (e.key === "Enter" && value > 0) set({ field: refItem.field, bin: value });
                  }}
                  aria-label="Bin size"
                />
              </label>
            </>
          )}
          <hr />
          <MenuItem onClick={() => set({ field: refItem.field, agg: field && isNumeric(field.type) ? "sum" : field?.type === "boolean" ? "avg" : "count_distinct" })} title="Sum it up into a number">
            Use as a number ({field && isNumeric(field.type) ? "sum" : field?.type === "boolean" ? "share true" : "distinct count"})
          </MenuItem>
        </>
      )}
      {(refItem.agg || summed || (isNumeric(field?.type) && !refItem.bin)) && (
        <>
          <hr />
          <FormatPicker format={refItem.format} onChange={(format) => onChange(update(spec, shelf, index, format ? { ...refItem, format } : withoutFormat(refItem)))} />
        </>
      )}
      <hr />
      <MenuItem active={spec.sort?.key === key && spec.sort.descending} onClick={() => sortBy(true)}>
        Sort by this, high to low
      </MenuItem>
      <MenuItem active={spec.sort?.key === key && !spec.sort.descending} onClick={() => sortBy(false)}>
        Sort by this, low to high
      </MenuItem>
      {!rows && field && !summed && (
        <MenuItem
          onClick={() => {
            close();
            if (field) onFilter(newFilterFor(field));
          }}
        >
          Filter on {refItem.field}…
        </MenuItem>
      )}
      <MenuItem
        onClick={() => {
          onChange(remove(spec, shelf, index));
          close();
        }}
      >
        <span className="error-text">Remove</span>
      </MenuItem>
    </div>
  );
}

function Pill({ spec, shelf, index, refItem, fields, onChange, onFilter }: { spec: ChartSpec; shelf: Shelf; index: number; refItem: FieldRef; fields: Record<string, FieldInfo>; onChange: (spec: ChartSpec) => void; onFilter: (filter: Filter) => void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const field = fields[refItem.field];
  const missing = refItem.field !== ROWS && !field && Object.keys(fields).length > 0;
  return (
    <>
      <button
        ref={anchor}
        className={`bi-pill ${refItem.agg ? "measure" : "dimension"} ${missing ? "missing" : ""}`}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG, JSON.stringify({ shelf, index }));
          e.dataTransfer.effectAllowed = "move";
        }}
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={missing ? `${refItem.field} is not in this data` : "Click for options; drag to move, or off the shelf to remove"}
      >
        <span className="ellipsis">{refLabel(refItem)}</span>
        <Icon name="chevronDown" size={10} />
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} width={230}>
          <PillMenu spec={spec} shelf={shelf} index={index} refItem={refItem} field={field} onChange={onChange} onFilter={onFilter} close={() => setOpen(false)} />
        </Popover>
      )}
    </>
  );
}

function ShelfRow({ shelf, spec, fields, onChange, onFilter, hint }: { shelf: Shelf; spec: ChartSpec; fields: Record<string, FieldInfo>; onChange: (spec: ChartSpec) => void; onFilter: (filter: Filter) => void; hint: string }) {
  const [over, setOver] = useState(false);
  const refs = refsOf(spec).filter((r) => r.shelf === shelf);
  return (
    <div
      className={`bi-shelf ${over ? "over" : ""}`}
      onDragOver={(e) => {
        if (!hasDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const dragged = readDrag(e);
        if (!dragged) return;
        e.preventDefault();
        if ("field" in dragged) {
          const info = dragged.field === ROWS ? ROWS : fields[dragged.field];
          if (info) onChange(drop(spec, shelf, info, fields));
        } else onChange(movePill(spec, dragged, shelf));
      }}
      data-shelf={shelf}
    >
      <span className="bi-shelf-label">{SHELF_LABELS[shelf]}</span>
      <div className="bi-shelf-pills">
        {refs.length ? (
          refs.map((r) => <Pill key={`${r.shelf}${r.index}`} spec={spec} shelf={r.shelf} index={r.index} refItem={r.ref} fields={fields} onChange={onChange} onFilter={onFilter} />)
        ) : (
          <span className="bi-shelf-hint">{hint}</span>
        )}
      </div>
    </div>
  );
}

function FieldList({ fields, rows, spec, onChange, search, errors, onCalc }: { fields: FieldInfo[]; rows: number | null; spec: ChartSpec; onChange: (spec: ChartSpec) => void; search: string; errors?: Record<string, string>; onCalc: (name?: string) => void }) {
  const byName = Object.fromEntries(fields.map((f) => [f.name, f]));
  const used = new Set(refsOf(spec).map((r) => r.ref.field));
  const match = (name: string) => !search || name.toLowerCase().includes(search.toLowerCase());
  const plain = fields.filter((f) => f.formula === undefined && match(f.name));
  const dims = plain.filter((f) => f.role === "dimension");
  const measures = plain.filter((f) => f.role === "measure");
  const calcs = (spec.calcs ?? []).filter((c) => match(c.name));
  const item = (f: FieldInfo | typeof ROWS) => {
    const name = f === ROWS ? ROWS : f.name;
    return (
      <li key={name} className={f !== ROWS && f.formula !== undefined ? "bi-calc-item" : undefined}>
        <button
          className={`bi-field ${used.has(name) ? "used" : ""}`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG, JSON.stringify({ field: name }));
            e.dataTransfer.effectAllowed = "copyMove";
          }}
          onClick={() => onChange(quickAdd(spec, f, byName))}
          title={
            f === ROWS
              ? "The number of rows. Click to add, or drag onto a shelf."
              : f.formula !== undefined
                ? `${f.name} = ${f.formula}${f.aggregate ? " (summed up already)" : ""}. Click to add, or drag onto a shelf.`
                : `${f.name}: ${f.type}${f.from_text ? " (written as text)" : ""}${f.distinct !== null ? `, about ${f.distinct.toLocaleString()} values` : ""}. Click to add, or drag onto a shelf.`
          }
        >
          <TypeGlyph type={f === ROWS ? "integer" : f.type} rows={f === ROWS} />
          <span className="ellipsis">{f === ROWS ? "Rows" : f.name}</span>
          {f === ROWS && rows !== null && <span className="faint small num">{num(rows)}</span>}
        </button>
        {f !== ROWS && f.formula !== undefined && (
          <button className="ghost icon-only bi-calc-edit" onClick={() => onCalc(f.name)} aria-label={`Edit the calculation ${f.name}`} title="Edit this calculation">
            <Icon name="edit" size={12} />
          </button>
        )}
      </li>
    );
  };
  return (
    <>
      <h4 className="bi-group">Categories and dates</h4>
      <ul className="bi-field-list">{dims.map(item)}</ul>
      {!dims.length && <p className="faint small bi-none">{search ? "None match" : "None"}</p>}
      <h4 className="bi-group">Numbers</h4>
      <ul className="bi-field-list">
        {(!search || "rows".includes(search.toLowerCase())) && item(ROWS)}
        {measures.map(item)}
      </ul>
      <h4 className="bi-group">Calculations</h4>
      <ul className="bi-field-list">
        {calcs.map((c) => {
          const found = byName[c.name];
          if (found?.formula !== undefined) return item(found);
          const problem = errors?.[c.name];
          return (
            <li key={c.name} className="bi-calc-item">
              <button className="bi-field broken" onClick={() => onCalc(c.name)} title={problem ? `${c.name} does not work: ${problem}` : `${c.name}: checking`}>
                <span className="bi-glyph" aria-hidden>
                  {problem ? <Icon name="warning" size={11} /> : <Icon name="function" size={11} />}
                </span>
                <span className="ellipsis">{c.name}</span>
              </button>
              <button className="ghost icon-only bi-calc-edit" onClick={() => onCalc(c.name)} aria-label={`Edit the calculation ${c.name}`} title="Edit this calculation">
                <Icon name="edit" size={12} />
              </button>
            </li>
          );
        })}
      </ul>
      <button className="ghost small bi-add-calc" onClick={() => onCalc()} title="A new field worked out from the others, like [profit] / [sales]">
        <Icon name="function" size={12} /> Calculation
      </button>
    </>
  );
}

/** The editor's dialect for a connection (sources.py names CodeMirror's dialects). */
function dialectOf(kinds: SourceKind[], kind: string | undefined): SqlDialect {
  const editor = kinds.find((k) => k.id === kind)?.editor;
  return editor === "postgresql" || editor === "mysql" || editor === "sqlite" ? editor : "standard";
}

const SQL_CHOICE = "__sql";
const DB_CHOICE = "__db:";

function SourcePicker({ spec, datasets, onChange }: { spec: ChartSpec; datasets: DatasetMeta[]; onChange: (spec: ChartSpec) => void }) {
  const { engine } = useApp();
  const [connections, setConnections] = useState<DbConnection[]>([]);
  const [kinds, setKinds] = useState<SourceKind[]>([]);
  const [tables, setTables] = useState<string[]>([]);
  const current = spec.source;
  const [editing, setEditing] = useState<{ sql: string; connection_id?: string } | null>(current.sql ? { sql: current.sql, connection_id: current.connection_id } : null);
  useEffect(() => {
    // the browser version has no connections: the list stays empty
    engine.call<DbConnection[]>("sql.connections").then(setConnections, () => setConnections([]));
    engine.call<SourceKind[]>("sql.kinds").then(setKinds, () => setKinds([]));
  }, [engine]);
  const connectionId = editing?.connection_id;
  useEffect(() => {
    if (!connectionId) {
      setTables([]);
      return;
    }
    let live = true;
    engine.call<{ name: string }[]>("sql.connection_tables", { connection_id: connectionId }).then(
      (found) => live && setTables(found.map((t) => t.name).slice(0, 200)),
      () => live && setTables([]),
    );
    return () => {
      live = false;
    };
  }, [engine, connectionId]);
  const connection = connections.find((c) => c.id === connectionId);
  const value = editing ? (editing.connection_id ? DB_CHOICE + editing.connection_id : SQL_CHOICE) : current.dataset_id ?? "";
  const fresh = (source: ChartSource): ChartSpec => ({ ...spec, source, x: null, y: [], color: null, size: null, detail: [], filters: [], sort: null });
  const useQuery = () => {
    if (!editing?.sql.trim()) return;
    const source: ChartSource = editing.connection_id ? { connection_id: editing.connection_id, sql: editing.sql, label: connection?.name ?? "Database" } : { sql: editing.sql, label: "Query" };
    const sameData = Boolean(current.sql) && (current.connection_id ?? "") === (editing.connection_id ?? "");
    onChange(sameData ? { ...spec, source } : fresh(source));
  };
  return (
    <div className="bi-source">
      <select
        value={value}
        aria-label="Data for this chart"
        onChange={(e) => {
          const choice = e.target.value;
          if (choice === SQL_CHOICE) return setEditing({ sql: !current.connection_id && current.sql ? current.sql : "select *\nfrom " });
          if (choice.startsWith(DB_CHOICE)) {
            const id = choice.slice(DB_CHOICE.length);
            return setEditing({ sql: current.connection_id === id && current.sql ? current.sql : "select *\nfrom ", connection_id: id });
          }
          const d = datasets.find((x) => x.id === choice);
          setEditing(null);
          if (d) onChange(fresh({ dataset_id: d.id, label: d.name }));
        }}
      >
        {!value && <option value="">Choose data…</option>}
        <optgroup label="Datasets">
          {datasets.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
          <option value={SQL_CHOICE}>A query on your datasets…</option>
        </optgroup>
        {connections.length > 0 && (
          <optgroup label="Databases">
            {connections.map((c) => (
              <option key={c.id} value={DB_CHOICE + c.id}>
                {c.name} ({c.kind_label})…
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {editing !== null && (
        <div className="bi-source-sql">
          {editing.connection_id && tables.length > 0 && (
            <select value="" aria-label="Start from a table" onChange={(e) => e.target.value && setEditing({ ...editing, sql: `select *\nfrom ${e.target.value}` })}>
              <option value="">Start from a table…</option>
              {tables.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          )}
          <CodeEditor
            label="Query for this chart"
            language="sql"
            dialect={editing.connection_id ? dialectOf(kinds, connection?.kind) : "postgresql"}
            value={editing.sql}
            onChange={(sql) => setEditing({ ...editing, sql })}
            minLines={4}
            onRun={useQuery}
          />
          <div className="row">
            <span className="faint small">
              {editing.connection_id
                ? `One SELECT in ${connection?.kind_label ?? "the database"}'s SQL. It runs read-only; charts keep a snapshot of its rows until you refresh it.`
                : "One SELECT on your datasets, by their table names."}
            </span>
            <span className="spacer" />
            <button className="small primary" disabled={!editing.sql.trim()} onClick={useQuery}>
              Use this query
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Lines across the values: statistics of what the chart draws, or values of your own (targets). */
function LinesButton({ spec, mark, onChange }: { spec: ChartSpec; mark: Exclude<Mark, "auto">; onChange: (spec: ChartSpec) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [name, setName] = useState("");
  const anchor = useRef<HTMLButtonElement>(null);
  const lines = spec.options?.lines ?? [];
  const measure = mark === "scatter" ? spec.y[0] : spec.y.find((r) => r.agg) ?? spec.y[0];
  const format = measure?.format ?? null;
  const percentBars = mark === "bar" && Boolean(spec.options?.percent) && (spec.y.length > 1 || Boolean(spec.color && !spec.color.agg && spec.x));
  const several = mark !== "scatter" && !(spec.options?.stacked || (mark === "area" && spec.options?.stacked !== false)) && (spec.y.length > 1 || Boolean(spec.color && !spec.color.agg && spec.x));
  const setLines = (next: RefLine[]) => onChange({ ...spec, options: { ...spec.options, lines: next.length ? next : undefined } });
  const parsed = parseAmount(value);
  const full = lines.length >= MAX_REF_LINES;
  const addValue = () => {
    if (parsed === null || full) return;
    setLines([...lines, { kind: "value", value: parsed, ...(name.trim() ? { label: name.trim() } : {}) }]);
    setValue("");
    setName("");
  };
  return (
    <>
      <button ref={anchor} className={`small ghost bi-lines-button ${lines.length ? "on" : ""}`} onClick={() => setOpen(!open)} aria-haspopup="dialog" aria-expanded={open}>
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <path d="M2 13h12M3.5 13V9M7 13V5M10.5 13V8" />
          <path d="M1.5 6.5h13" strokeDasharray="2 2" />
        </svg>
        Lines{lines.length ? ` · ${lines.length}` : ""}
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} width={286} className="bi-lines">
          <div className="bi-menu">
          <div className="bi-menu-head">Lines across the values</div>
          {percentBars && <p className="faint small bi-menu-note">A 100% chart does not show lines: every bar reaches 100%.</p>}
          {lines.map((line, i) => (
            <div key={i} className="bi-line-row">
              <span className={`bi-line-swatch ${line.kind === "value" ? "target" : ""}`} aria-hidden />
              <span className="ellipsis">{refLineLabel(line, format)}</span>
              <span className="spacer" />
              <button className="icon-btn small" aria-label={`Remove ${refLineLabel(line, format)}`} title="Remove" onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                <Icon name="close" size={11} />
              </button>
            </div>
          ))}
          {lines.length > 0 && <hr />}
          {REF_KINDS.filter((k) => k.kind !== "value").map((k) => (
            <MenuItem key={k.kind} disabled={full || lines.some((l) => l.kind === k.kind)} onClick={() => setLines([...lines, { kind: k.kind }])}>
              {k.label}
            </MenuItem>
          ))}
          {several && <p className="faint small bi-menu-note">Each series gets its own line, in its colour.</p>}
          <hr />
          <form
            className="bi-line-value"
            onSubmit={(e) => {
              e.preventDefault();
              addValue();
            }}
          >
            <span className="faint small">A value of your own, like a target</span>
            <div className="bi-line-inputs">
              <input aria-label="Line value" placeholder={format?.style === "percent" ? "25%" : "100K"} value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" />
              <input aria-label="Line name" placeholder="Target" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
              <button type="submit" className="small" disabled={parsed === null || full}>
                Add
              </button>
            </div>
            {value.trim() && parsed === null && <span className="error-text small">Type a number, like 1,500, 2.5M or 25%</span>}
            {parsed !== null && <span className="faint small">Draws a line at {formatNumber(parsed, format, false)}</span>}
          </form>
          </div>
        </Popover>
      )}
    </>
  );
}

function Options({ spec, mark, onChange }: { spec: ChartSpec; mark: Exclude<Mark, "auto">; onChange: (spec: ChartSpec) => void }) {
  const options = spec.options ?? {};
  const setOption = (key: "stacked" | "percent" | "horizontal" | "donut", value: boolean | undefined) => onChange({ ...spec, options: { ...options, [key]: value } });
  const series = spec.y.length > 1 || Boolean(spec.color && !spec.color.agg && spec.x);
  const sortable = spec.x && !spec.x.agg && spec.y.some((r) => r.agg);
  const sortValue = spec.sort ? `${spec.sort.key}:${spec.sort.descending ? "d" : "a"}` : "";
  return (
    <div className="bi-options">
      {mark === "bar" && (
        <>
          {series && <Switch on={Boolean(options.stacked)} onChange={(on) => setOption("stacked", on)} label="Stacked" />}
          {series && <Switch on={Boolean(options.percent)} onChange={(on) => setOption("percent", on)} label="100%" />}
          <Switch on={Boolean(options.horizontal)} onChange={(on) => setOption("horizontal", on)} label="Horizontal" />
        </>
      )}
      {mark === "area" && series && <Switch on={options.stacked !== false} onChange={(on) => setOption("stacked", on)} label="Stacked" />}
      {mark === "pie" && <Switch on={options.donut !== false} onChange={(on) => setOption("donut", on)} label="Hole in the middle" />}
      {LINE_MARKS.includes(mark) && spec.y.length > 0 && <LinesButton spec={spec} mark={mark} onChange={onChange} />}
      {sortable && (
        <label className="bi-inline">
          Sort
          <select
            value={sortValue}
            onChange={(e) => {
              if (!e.target.value) return onChange({ ...spec, sort: null });
              const [key, way] = e.target.value.split(":");
              onChange({ ...spec, sort: { key: key!, descending: way === "d" } });
            }}
          >
            <option value="">Automatic</option>
            <option value="y0:d">{refLabel(spec.y[0]!)}, high to low</option>
            <option value="y0:a">{refLabel(spec.y[0]!)}, low to high</option>
            <option value="x:a">{refLabel(spec.x!)}, A to Z</option>
            <option value="x:d">{refLabel(spec.x!)}, Z to A</option>
          </select>
        </label>
      )}
      {sortable && (
        <label className="bi-inline">
          Show
          <select value={spec.limit ?? ""} onChange={(e) => onChange({ ...spec, limit: e.target.value ? Number(e.target.value) : null })}>
            <option value="">All</option>
            {[3, 5, 10, 20, 50].map((n) => (
              <option key={n} value={n}>
                Top {n}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

export function Builder({ spec, onChange, datasets, lockSource, extraFilters, actions, height, onOpenSql }: { spec: ChartSpec; onChange: (spec: ChartSpec) => void; datasets?: DatasetMeta[]; lockSource?: boolean; extraFilters?: Filter[]; actions?: ReactNode; height?: number; onOpenSql?: (sql: string) => void }) {
  const { notify } = useApp();
  const [search, setSearch] = useState("");
  const [showSql, setShowSql] = useState(false);
  const [newFilter, setNewFilter] = useState<Filter | null>(null);
  const [listOver, setListOver] = useState(false);
  const [calcEditing, setCalcEditing] = useState<{ name?: string } | null>(null);
  const { data, error: fieldsError, byName } = useFields(spec.source, spec.calcs);
  const { result, drawn, error, loading } = useChartResult(spec, extraFilters);
  // a calculation changed between summed up and row by row: its pills follow
  useEffect(() => {
    if (!data) return;
    const fitted = fitCalcRefs(spec, byName);
    if (fitted !== spec) onChange(fitted);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the fields change
  }, [byName]);
  const mark = resolveMark(spec, byName);
  const fields = data?.fields ?? [];
  const addFilter = (filter: Filter) => {
    onChange({ ...spec, filters: [...spec.filters, filter] });
    setNewFilter(filter);
  };
  const shelfHint: Record<Shelf, string> = {
    x: "Drop a category, a date or a number",
    y: "Drop numbers to sum up",
    color: "Split by a category, or shade by a number",
    size: "A number for the size of points",
    detail: "More categories (a row for each)",
  };
  const notes = useMemo(() => {
    if (!result) return null;
    if (result.sampled) return `A sample of ${result.rows.length.toLocaleString()} of ${result.total?.toLocaleString()} rows`;
    if (result.raw && result.truncated) return `The first ${result.rows.length.toLocaleString()} of ${result.total?.toLocaleString()} rows`;
    if (result.truncated) return `The first ${result.rows.length.toLocaleString()} groups`;
    return `${result.rows.length.toLocaleString()} ${result.raw ? (result.rows.length === 1 ? "row" : "rows") : result.rows.length === 1 ? "group" : "groups"}`;
  }, [result]);
  return (
    <div className="bi-builder" style={height ? { height } : undefined}>
      <aside
        className={`bi-side ${listOver ? "over" : ""}`}
        onDragOver={(e) => {
          if (!hasDrag(e)) return;
          e.preventDefault();
          setListOver(true);
        }}
        onDragLeave={() => setListOver(false)}
        onDrop={(e) => {
          setListOver(false);
          const dragged = readDrag(e);
          if (dragged && "shelf" in dragged) onChange(remove(spec, dragged.shelf, dragged.index));
        }}
        aria-label="Fields"
      >
        {!lockSource && datasets && <SourcePicker spec={spec} datasets={datasets} onChange={onChange} />}
        <label className="guide-search bi-search">
          <Icon name="search" size={13} />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a field" aria-label="Find a field" />
        </label>
        <div className="bi-side-scroll">
          {fieldsError ? (
            <Notice level="error">{fieldsError}</Notice>
          ) : !data && (spec.source.dataset_id || spec.source.sql) ? (
            <Spinner />
          ) : (
            <FieldList fields={fields} rows={data?.rows ?? null} spec={spec} onChange={onChange} search={search} errors={data?.calc_errors} onCalc={(name) => setCalcEditing({ name })} />
          )}
        </div>
        {calcEditing && (
          <CalcEditor
            source={spec.source}
            calcs={spec.calcs ?? []}
            editing={calcEditing.name}
            fields={fields}
            onClose={() => setCalcEditing(null)}
            onSave={(calc, previous) => {
              onChange(saveCalc(spec, calc, previous));
              setCalcEditing(null);
            }}
            onDelete={
              calcEditing.name === undefined
                ? undefined
                : () => {
                    onChange(removeCalc(spec, calcEditing.name!));
                    setCalcEditing(null);
                  }
            }
          />
        )}
        <p className="bi-side-tip faint small">Click a field to add it, or drag it onto a shelf. Drag a field back here to remove it.</p>
      </aside>
      <section className="bi-main">
        <div className="bi-toolbar">
          <div className="bi-marks" role="radiogroup" aria-label="Chart type">
            {MARKS.map((m) => {
              const problem = m.id === "auto" ? null : markProblem(m.id, spec);
              const chosen = spec.mark === m.id;
              return (
                <button
                  key={m.id}
                  role="radio"
                  aria-checked={chosen}
                  className={`bi-mark ${chosen ? "active" : ""} ${m.id !== "auto" && spec.mark === "auto" && mark === m.id ? "auto-pick" : ""} ${problem ? "unfit" : ""}`}
                  onClick={() => onChange({ ...spec, mark: m.id })}
                  title={`${m.label}: ${m.hint}${problem ? `. ${problem}` : ""}`}
                  aria-label={m.label}
                >
                  <MarkGlyph mark={m.id} />
                </button>
              );
            })}
          </div>
          <span className="faint small bi-mark-name">{spec.mark === "auto" ? `Automatic: ${MARKS.find((m) => m.id === mark)?.label}` : MARKS.find((m) => m.id === spec.mark)?.label}</span>
          <span className="spacer" />
          {actions}
        </div>
        <div className="bi-shelves">
          <ShelfRow shelf="x" spec={spec} fields={byName} onChange={onChange} onFilter={addFilter} hint={shelfHint.x} />
          <ShelfRow shelf="y" spec={spec} fields={byName} onChange={onChange} onFilter={addFilter} hint={shelfHint.y} />
          <ShelfRow shelf="color" spec={spec} fields={byName} onChange={onChange} onFilter={addFilter} hint={shelfHint.color} />
          {(mark === "scatter" || spec.size) && <ShelfRow shelf="size" spec={spec} fields={byName} onChange={onChange} onFilter={addFilter} hint={shelfHint.size} />}
          {(mark === "scatter" || mark === "table" || (spec.detail?.length ?? 0) > 0) && <ShelfRow shelf="detail" spec={spec} fields={byName} onChange={onChange} onFilter={addFilter} hint={shelfHint.detail} />}
          <div className="bi-shelf filters">
            <span className="bi-shelf-label">Filters</span>
            <div className="bi-shelf-pills">
              {spec.filters.map((filter, i) => (
                <FilterChip
                  key={i}
                  filter={filter}
                  source={spec.source}
                  calcs={spec.calcs}
                  field={byName[filter.field]}
                  startOpen={filter === newFilter}
                  onChange={(next) => onChange({ ...spec, filters: spec.filters.map((f, j) => (j === i ? next : f)) })}
                  onRemove={() => onChange({ ...spec, filters: spec.filters.filter((_, j) => j !== i) })}
                />
              ))}
              <NewFilterButton fields={fields.filter((f) => !f.aggregate)} onPick={addFilter} />
            </div>
          </div>
        </div>
        <Options spec={spec} mark={mark} onChange={onChange} />
        <div className="bi-canvas card">
          <div className="bi-canvas-head">
            <input
              className="bi-title-input"
              value={spec.title ?? ""}
              placeholder={autoTitle(spec)}
              onChange={(e) => onChange({ ...spec, title: e.target.value })}
              aria-label="Chart title"
              spellCheck={false}
            />
            {loading && <Spinner />}
          </div>
          {error ? <Notice level="error">{error}</Notice> : null}
          <div className="bi-canvas-body">{drawn && <BiChart spec={drawn} result={result} fields={byName} />}</div>
          <div className="bi-canvas-foot faint small">
            <span>{notes}</span>
            {result && <span className="num">{result.elapsed_ms} ms</span>}
            {result?.extract && <SnapshotNote source={spec.source} snapshot={result.extract} />}
            <span className="spacer" />
            {result && onOpenSql && (
              <button className="ghost small" onClick={() => onOpenSql(result.sql)} title="Open this chart's query in the SQL editor">
                <Icon name="external" size={12} /> Open in SQL
              </button>
            )}
            {result && (
              <button className="ghost small" onClick={() => setShowSql(!showSql)} aria-expanded={showSql}>
                <Icon name="database" size={12} /> {showSql ? "Hide SQL" : "SQL"}
              </button>
            )}
          </div>
          {showSql && result && (
            <div className="bi-sql">
              <pre>{result.sql}</pre>
              <button
                className="ghost small"
                onClick={() => {
                  void navigator.clipboard?.writeText(result.sql).then(() => notify("Copied the query.", "ok"), () => notify("Could not copy; select the text instead.", "error"));
                }}
              >
                <Icon name="copy" size={12} /> Copy
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

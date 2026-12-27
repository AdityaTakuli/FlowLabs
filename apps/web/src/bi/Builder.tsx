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
import { FilterChip, NewFilterButton, newFilterFor } from "./FilterEditor";
import { MarkGlyph, TypeGlyph } from "./glyphs";
import { MenuItem, Popover } from "./Popover";
import {
  aggOptions, AGG_LABELS, autoTitle, drop, isNumeric, markProblem, MARKS, movePill, num, quickAdd, refLabel, refsOf, remove, resolveMark,
  ROWS, SHELF_LABELS, TIME_LABELS, TIME_PARTS, TIME_TRUNCS, update, type ChartSource, type ChartSpec, type FieldInfo, type FieldRef, type Filter, type Mark, type Shelf,
} from "./spec";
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
  return (
    <div role="menu" className="bi-menu">
      <div className="bi-menu-head">{rows ? "Rows" : refItem.field}</div>
      {refItem.agg ? (
        <>
          {!rows &&
            aggOptions(field?.type).map((agg) => (
              <MenuItem key={agg} active={refItem.agg === agg} onClick={() => set({ field: refItem.field, agg })}>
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
      <hr />
      <MenuItem active={spec.sort?.key === key && spec.sort.descending} onClick={() => sortBy(true)}>
        Sort by this, high to low
      </MenuItem>
      <MenuItem active={spec.sort?.key === key && !spec.sort.descending} onClick={() => sortBy(false)}>
        Sort by this, low to high
      </MenuItem>
      {!rows && field && (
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

function FieldList({ fields, rows, spec, onChange, search }: { fields: FieldInfo[]; rows: number | null; spec: ChartSpec; onChange: (spec: ChartSpec) => void; search: string }) {
  const byName = Object.fromEntries(fields.map((f) => [f.name, f]));
  const used = new Set(refsOf(spec).map((r) => r.ref.field));
  const match = (f: FieldInfo) => !search || f.name.toLowerCase().includes(search.toLowerCase());
  const dims = fields.filter((f) => f.role === "dimension" && match(f));
  const measures = fields.filter((f) => f.role === "measure" && match(f));
  const item = (f: FieldInfo | typeof ROWS) => {
    const name = f === ROWS ? ROWS : f.name;
    return (
      <li key={name}>
        <button
          className={`bi-field ${used.has(name) ? "used" : ""}`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG, JSON.stringify({ field: name }));
            e.dataTransfer.effectAllowed = "copyMove";
          }}
          onClick={() => onChange(quickAdd(spec, f, byName))}
          title={f === ROWS ? "The number of rows. Click to add, or drag onto a shelf." : `${f.name}: ${f.type}${f.from_text ? " (written as text)" : ""}${f.distinct !== null ? `, about ${f.distinct.toLocaleString()} values` : ""}. Click to add, or drag onto a shelf.`}
        >
          <TypeGlyph type={f === ROWS ? "integer" : f.type} rows={f === ROWS} />
          <span className="ellipsis">{f === ROWS ? "Rows" : f.name}</span>
          {f === ROWS && rows !== null && <span className="faint small num">{num(rows)}</span>}
        </button>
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

function Options({ spec, mark, onChange }: { spec: ChartSpec; mark: Exclude<Mark, "auto">; onChange: (spec: ChartSpec) => void }) {
  const options = spec.options ?? {};
  const setOption = (key: keyof NonNullable<ChartSpec["options"]>, value: boolean | undefined) => onChange({ ...spec, options: { ...options, [key]: value } });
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
  const { data, error: fieldsError, byName } = useFields(spec.source);
  const { result, drawn, error, loading } = useChartResult(spec, extraFilters);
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
            <FieldList fields={fields} rows={data?.rows ?? null} spec={spec} onChange={onChange} search={search} />
          )}
        </div>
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
                  field={byName[filter.field]}
                  startOpen={filter === newFilter}
                  onChange={(next) => onChange({ ...spec, filters: spec.filters.map((f, j) => (j === i ? next : f)) })}
                  onRemove={() => onChange({ ...spec, filters: spec.filters.filter((_, j) => j !== i) })}
                />
              ))}
              <NewFilterButton fields={fields} onPick={addFilter} />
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

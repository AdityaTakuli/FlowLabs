// Filters: a chip per filter on the Filters shelf (and a dashboard's filter bar). Categories filter by
// ticking values (most common first, with a search); numbers and dates by a range; text can also match
// what it contains.
import { useEffect, useRef, useState } from "react";
import { useApp } from "../context";
import { Icon } from "../components/Icon";
import { Segmented, Spinner } from "../components/ui";
import { Popover } from "./Popover";
import { filterLabel, isChecked, newFilterFor, num, toggleValue, usesRange, valueLabel, type Calc, type ChartSource, type FieldInfo, type Filter } from "./spec";
import { TypeGlyph } from "./glyphs";

export { newFilterFor };

interface Values {
  field: string;
  type: string;
  values: [unknown, number][];
  distinct: number;
  min: unknown;
  max: unknown;
  nulls: number;
}

function ValueList({ filter, source, calcs, field, onChange }: { filter: Filter; source: ChartSource; calcs?: Calc[]; field?: FieldInfo; onChange: (filter: Filter) => void }) {
  const { engine } = useApp();
  const [search, setSearch] = useState("");
  const [data, setData] = useState<Values | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      engine.call<Values>("bi.values", { source, field: filter.field, search, time: filter.time ?? null, calcs: calcs?.length ? calcs : null }).then(
        (found) => live && setData(found),
        (e: Error) => live && setError(e.message),
      );
    }, search ? 200 : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the source's identity is its content
  }, [engine, JSON.stringify(source), JSON.stringify(calcs ?? []), filter.field, filter.time, search]);
  const column = { type: (data?.type ?? field?.type ?? "text") as FieldInfo["type"], time: filter.time ?? null, bin: filter.bin ?? null, role: "dimension" as const };
  return (
    <div className="bi-values">
      <div className="row">
        <label className="guide-search bi-search grow">
          <Icon name="search" size={12} />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a value" aria-label="Find a value" autoFocus />
        </label>
      </div>
      <div className="row small">
        <button className="link" onClick={() => onChange({ ...filter, op: "not_in", values: [] })}>All</button>
        <button className="link" onClick={() => onChange({ ...filter, op: "in", values: [] })}>None</button>
        <span className="spacer" />
        {data && <span className="faint">{data.distinct.toLocaleString()} values</span>}
      </div>
      {error && <p className="error-text small">{error}</p>}
      {!data && !error && <Spinner />}
      <ul className="bi-value-list" role="listbox" aria-multiselectable>
        {data?.values.map(([value, count], i) => {
          const checked = isChecked(filter, value);
          return (
            <li key={i}>
              <label>
                <input type="checkbox" checked={checked} onChange={() => onChange(toggleValue(filter, value))} />
                <span className={`ellipsis ${value === null ? "faint" : ""}`}>{valueLabel(value, column)}</span>
                <span className="faint num small">{num(count)}</span>
              </label>
              <button className="link small bi-only" onClick={() => onChange({ ...filter, op: "in", values: [value] })} title="Keep only this value">
                Only
              </button>
            </li>
          );
        })}
      </ul>
      {data && data.distinct > data.values.length && <p className="faint small">The {data.values.length} most common are listed; search for others.</p>}
    </div>
  );
}

function RangeEditor({ filter, source, calcs, field, onChange }: { filter: Filter; source: ChartSource; calcs?: Calc[]; field?: FieldInfo; onChange: (filter: Filter) => void }) {
  const { engine } = useApp();
  const [bounds, setBounds] = useState<{ min: unknown; max: unknown } | null>(null);
  useEffect(() => {
    let live = true;
    engine.call<Values>("bi.values", { source, field: filter.field, calcs: calcs?.length ? calcs : null }).then((found) => live && setBounds({ min: found.min, max: found.max }), () => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the source's identity is its content
  }, [engine, JSON.stringify(source), JSON.stringify(calcs ?? []), filter.field]);
  const date = field?.type === "date";
  const show = (v: unknown) => (v === null || v === undefined ? "" : date ? String(v).slice(0, 10) : String(v));
  const read = (text: string) => (text === "" ? null : date ? text : Number(text));
  return (
    <div className="bi-range">
      <label>
        From
        <input type={date ? "date" : "number"} step="any" value={show(filter.min)} placeholder={show(bounds?.min)} onChange={(e) => onChange({ ...filter, op: "range", min: read(e.target.value) })} />
      </label>
      <label>
        To
        <input type={date ? "date" : "number"} step="any" value={show(filter.max)} placeholder={show(bounds?.max)} onChange={(e) => onChange({ ...filter, op: "range", max: read(e.target.value) })} />
      </label>
      {bounds && (
        <p className="faint small">
          The data runs from {date ? show(bounds.min) : num(bounds.min)} to {date ? show(bounds.max) : num(bounds.max)}.
        </p>
      )}
    </div>
  );
}

export function FilterPanel({ filter, source, calcs, field, onChange }: { filter: Filter; source: ChartSource; calcs?: Calc[]; field?: FieldInfo; onChange: (filter: Filter) => void }) {
  const range = usesRange(field);
  const mode = filter.op === "contains" ? "contains" : filter.op === "null" || filter.op === "not_null" ? "empty" : filter.op === "range" ? "range" : "values";
  const options = [
    ...(range ? [{ value: "range", label: "Range" }] : []),
    { value: "values", label: "Values" },
    ...(field?.type === "text" ? [{ value: "contains", label: "Contains" }] : []),
    { value: "empty", label: "Empty" },
  ];
  return (
    <div className="bi-filter-panel">
      <div className="bi-menu-head row">
        <TypeGlyph type={field?.type} />
        <span className="ellipsis">{filter.field}</span>
      </div>
      <Segmented
        value={mode}
        options={options}
        onChange={(next) => {
          if (next === "range") onChange({ field: filter.field, op: "range", min: null, max: null });
          else if (next === "values") onChange({ field: filter.field, op: "not_in", values: [], time: filter.time ?? null });
          else if (next === "contains") onChange({ field: filter.field, op: "contains", value: "" });
          else onChange({ field: filter.field, op: "not_null" });
        }}
      />
      {mode === "range" && <RangeEditor filter={filter} source={source} calcs={calcs} field={field} onChange={onChange} />}
      {mode === "values" && <ValueList filter={filter} source={source} calcs={calcs} field={field} onChange={onChange} />}
      {mode === "contains" && (
        <label className="bi-range">
          Text
          <input value={filter.value ?? ""} onChange={(e) => onChange({ ...filter, value: e.target.value })} placeholder="Part of the value" autoFocus />
        </label>
      )}
      {mode === "empty" && (
        <Segmented
          value={filter.op === "null" ? "null" : "not_null"}
          options={[
            { value: "not_null", label: "Has a value" },
            { value: "null", label: "Is empty" },
          ]}
          onChange={(op) => onChange({ field: filter.field, op })}
        />
      )}
    </div>
  );
}

export function FilterChip({ filter, source, calcs, field, onChange, onRemove, startOpen, label }: { filter: Filter; source: ChartSource; calcs?: Calc[]; field?: FieldInfo; onChange: (filter: Filter) => void; onRemove: () => void; startOpen?: boolean; label?: string }) {
  const [open, setOpen] = useState(Boolean(startOpen));
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <span className="bi-filter-chip">
      <button ref={anchor} onClick={() => setOpen(!open)} aria-haspopup="dialog" aria-expanded={open} title="Change this filter">
        <Icon name="filter" size={11} />
        <span className="ellipsis">{label ?? filterLabel(filter, field ? { type: field.type, time: filter.time ?? null, bin: filter.bin ?? null, role: "dimension" } : undefined)}</span>
      </button>
      <button className="bi-chip-x" onClick={onRemove} aria-label={`Remove the filter on ${filter.field}`}>
        <Icon name="close" size={10} />
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} width={290}>
          <FilterPanel filter={filter} source={source} calcs={calcs} field={field} onChange={onChange} />
        </Popover>
      )}
    </span>
  );
}

export function FieldPicker({ fields, onPick, title = "Filter on" }: { fields: FieldInfo[]; onPick: (field: FieldInfo) => void; title?: string }) {
  const [search, setSearch] = useState("");
  const shown = fields.filter((f) => !search || f.name.toLowerCase().includes(search.toLowerCase()));
  return (
    <div className="bi-menu">
      <div className="bi-menu-head">{title}</div>
      <label className="guide-search bi-search">
        <Icon name="search" size={12} />
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a field" aria-label="Find a field" autoFocus />
      </label>
      <div className="bi-pick-list">
        {shown.map((f) => (
          <button key={f.name} className="bi-menu-item" onClick={() => onPick(f)}>
            <TypeGlyph type={f.type} />
            <span className="ellipsis">{f.name}</span>
          </button>
        ))}
        {!shown.length && <p className="faint small">No field matches.</p>}
      </div>
    </div>
  );
}


export function NewFilterButton({ fields, onPick, label = "Filter" }: { fields: FieldInfo[]; onPick: (filter: Filter) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={anchor} className="ghost small bi-add-filter" onClick={() => setOpen(!open)} disabled={!fields.length} aria-haspopup="menu" aria-expanded={open}>
        <Icon name="plus" size={11} /> {label}
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} width={240}>
          <FieldPicker
            fields={fields}
            onPick={(field) => {
              setOpen(false);
              onPick(newFilterFor(field));
            }}
          />
        </Popover>
      )}
    </>
  );
}

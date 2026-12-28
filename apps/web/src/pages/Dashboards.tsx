// Dashboards: charts and notes on a grid, like Tableau or Power BI. Build a chart from any dataset
// (or a query on them) with the builder, place and size it, filter the whole dashboard, and click a
// bar, slice or point to filter the other charts by it. Dashboards save themselves (core/bi.py).
import { motion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../context";
import { Icon } from "../components/Icon";
import { Markdown } from "../components/Markdown";
import { SectionNav, TopBar } from "../components/TopBar";
import { Notice, Segmented, Spinner } from "../components/ui";
import { ago, uid } from "../format";
import type { DatasetMeta } from "../types";
import { SaveState, type SaveState as Saving } from "../sheets/ui/useWorkbook";
import { BiChart, type Pick } from "../bi/BiChart";
import { Builder } from "../bi/Builder";
import { FieldPicker, FilterChip, newFilterFor } from "../bi/FilterEditor";
import { COLUMNS, freeSpot, moveTile, resizeTile, ROW_PX } from "../bi/layout";
import { MenuItem, Popover } from "../bi/Popover";
import { collectShare, shareFileName, shareHtml, viewerFiles } from "../bi/share";
import { saveBlob } from "../engine/engine";
import { version } from "../../package.json";
import { chartTitle, emptyDashboard, emptySpec, fieldsKey, filterLabel, sourceKey, valueLabel, type ChartSpec, type DashFilter, type Dashboard, type DashboardMeta, type FieldInfo, type Filter, type Tile } from "../bi/spec";
import { loadFields, refreshSource, useChartResult } from "../bi/useBi";
import { useAiTarget } from "../components/AiPanel";
import { dashboardChange, describeDashboard, tileSize } from "./dashboardAi";

const GAP = 12;

export function openDashboard(id: string | null) {
  const query = new URLSearchParams({ page: "dashboards" });
  if (id) query.set("dashboard", id);
  window.history.pushState(null, "", `?${query}`);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function Dashboards({ goHome, dashboardId }: { goHome: () => void; dashboardId: string | null }) {
  return (
    <div className="shell dash-shell">
      <TopBar onHome={goHome} help="dashboards">
        <SectionNav current="dashboards" onProjects={goHome} />
      </TopBar>
      {dashboardId ? <Editor dashboardId={dashboardId} /> : <Library />}
    </div>
  );
}

function useTabularDatasets(): DatasetMeta[] {
  const { engine } = useApp();
  const [datasets, setDatasets] = useState<DatasetMeta[]>([]);
  useEffect(() => {
    engine.call<DatasetMeta[]>("datasets.list").then((all) => setDatasets(all.filter((d) => d.kind === "tabular")), () => undefined);
  }, [engine]);
  return datasets;
}

function Library() {
  const { engine, fail } = useApp();
  const [list, setList] = useState<DashboardMeta[] | null>(null);
  const [busy, setBusy] = useState(false);
  const datasets = useTabularDatasets();
  const load = useCallback(() => {
    engine.call<DashboardMeta[]>("dashboards.list").then(setList, (e) => {
      fail(e);
      setList([]);
    });
  }, [engine, fail]);
  useEffect(load, [load]);
  const names = new Map(datasets.map((d) => [d.id, d.name]));
  const create = async () => {
    setBusy(true);
    try {
      const meta = await engine.call<DashboardMeta>("dashboards.save", { dashboard: emptyDashboard(), name: "Untitled dashboard" });
      openDashboard(meta.id);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="sheets-home">
      <header className="sheets-home-head">
        <div>
          <h1>Dashboards</h1>
          <p className="dim">Charts from your datasets on one page. Drag fields to build a chart, arrange charts on a grid, filter them together, and click a bar or slice to filter the rest by it.</p>
        </div>
        <div className="row wrap">
          <button className="primary" onClick={() => void create()} disabled={busy}>
            {busy ? <Spinner /> : <Icon name="plus" size={13} />} New dashboard
          </button>
        </div>
      </header>
      {list === null ? (
        <Spinner />
      ) : list.length === 0 ? (
        <div className="sheets-empty">
          <Icon name="chart" size={28} />
          <p>No dashboards yet.</p>
          <p className="dim small">{datasets.length ? "A new dashboard starts empty: add a chart, pick a dataset, then click or drag its fields." : "Import a dataset on the Projects page first; dashboards chart your datasets."}</p>
        </div>
      ) : (
        <ul className="sheets-list">
          {list.map((d) => (
            <li key={d.id}>
              <button className="sheets-card" onClick={() => openDashboard(d.id)}>
                <span className="sheets-thumb dash-thumb" aria-hidden="true"><Icon name="chart" size={18} /></span>
                <span className="sheets-card-text">
                  <b className="ellipsis">{d.name}</b>
                  <span className="faint small">
                    {d.charts} {d.charts === 1 ? "chart" : "charts"}
                    {d.datasets.length ? ` · ${d.datasets.map((id) => names.get(id) ?? "a deleted dataset").join(", ")}` : ""} · edited {ago(d.updated)}
                    {d.project_id ? " · from a project" : ""}
                  </span>
                </span>
              </button>
              <span className="sheets-actions">
                <button className="ghost icon-only small" aria-label={`Rename ${d.name}`} title="Rename" onClick={async () => {
                  const name = window.prompt("Dashboard name", d.name);
                  if (!name || name === d.name) return;
                  try {
                    await engine.call("dashboards.rename", { dashboard_id: d.id, name });
                    load();
                  } catch (error) {
                    fail(error);
                  }
                }}>
                  <Icon name="edit" size={13} />
                </button>
                <button className="ghost icon-only small" aria-label={`Duplicate ${d.name}`} title="Duplicate" onClick={async () => {
                  try {
                    await engine.call("dashboards.duplicate", { dashboard_id: d.id });
                    load();
                  } catch (error) {
                    fail(error);
                  }
                }}>
                  <Icon name="copy" size={13} />
                </button>
                <button className="ghost icon-only small" aria-label={`Delete ${d.name}`} title="Delete" onClick={async () => {
                  if (!window.confirm(`Delete the dashboard “${d.name}”? Its datasets stay. This cannot be undone.`)) return;
                  try {
                    await engine.call("dashboards.delete", { dashboard_id: d.id });
                    load();
                  } catch (error) {
                    fail(error);
                  }
                }}>
                  <Icon name="trash" size={13} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

/** The dashboard, saved a moment after each change and when you leave. */
function useDashboard(dashboardId: string) {
  const { engine } = useApp();
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [meta, setMeta] = useState<DashboardMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [save, setSave] = useState<Saving>("saved");
  const pending = useRef<Dashboard | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => {
    engine.call<{ meta: DashboardMeta; dashboard: Dashboard }>("dashboards.get", { dashboard_id: dashboardId }).then(
      (found) => {
        setDashboard({ ...emptyDashboard(), ...found.dashboard, filters: found.dashboard.filters ?? [] });
        setMeta(found.meta);
      },
      (e: Error) => setError(e.message),
    );
  }, [engine, dashboardId]);
  const flush = useCallback(async () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    setSave("saving");
    try {
      setMeta(await engine.call<DashboardMeta>("dashboards.save", { dashboard: next, dashboard_id: dashboardId }));
      setSave(pending.current ? "unsaved" : "saved");
    } catch {
      setSave("error");
    }
  }, [engine, dashboardId]);
  const change = useCallback(
    (update: (d: Dashboard) => Dashboard) => {
      setDashboard((old) => {
        if (!old) return old;
        const next = update(old);
        pending.current = next;
        return next;
      });
      setSave("unsaved");
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), 700);
    },
    [flush],
  );
  useEffect(() => {
    const leave = () => void flush();
    window.addEventListener("beforeunload", leave);
    return () => {
      window.removeEventListener("beforeunload", leave);
      void flush();
    };
  }, [flush]);
  const rename = useCallback(
    async (name: string) => {
      setMeta(await engine.call<DashboardMeta>("dashboards.rename", { dashboard_id: dashboardId, name }));
    },
    [engine, dashboardId],
  );
  return { dashboard, meta, error, save, change, rename, flush };
}

interface Selection {
  tile: string;
  filter: Filter;
  key: string;
  value: unknown;
  label: string;
}

function TileView({ tile, filters, selection, onPick, editing, onEdit, onRemove, onDuplicate, onText, fieldsBySource }: {
  tile: Tile;
  filters: Filter[];
  selection: Selection | null;
  onPick: (tile: Tile, pick: Pick) => void;
  editing: boolean;
  onEdit: () => void;
  onRemove: () => void;
  onDuplicate: () => void;
  onText: (text: string) => void;
  fieldsBySource: Record<string, Record<string, FieldInfo>>;
}) {
  const chart = tile.kind === "chart" ? tile.chart! : null;
  const extra = useMemo(() => [...filters, ...(selection && selection.tile !== tile.id ? [selection.filter] : [])], [filters, selection, tile.id]);
  const { result, drawn, error, loading } = useChartResult(chart, extra, 60);
  const [draft, setDraft] = useState<string | null>(null);
  const fields = chart ? fieldsBySource[fieldsKey(chart)] : undefined;
  if (tile.kind === "text")
    return (
      <div className="dash-text" onDoubleClick={() => editing && setDraft(tile.text ?? "")}>
        {draft !== null ? (
          <textarea
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              onText(draft);
              setDraft(null);
            }}
            aria-label="Text"
            placeholder="Write a heading or a note. # makes a heading, **bold**, - a list."
          />
        ) : tile.text?.trim() ? (
          <Markdown text={tile.text} />
        ) : (
          <p className="faint">{editing ? "Double-click to write a note." : ""}</p>
        )}
        {editing && (
          <div className="dash-tile-tools floating">
            <button className="ghost small icon-only" onClick={() => setDraft(tile.text ?? "")} aria-label="Edit the text" title="Edit">
              <Icon name="edit" size={12} />
            </button>
            <button className="ghost small icon-only" onClick={onRemove} aria-label="Remove the text" title="Remove">
              <Icon name="trash" size={12} />
            </button>
          </div>
        )}
      </div>
    );
  return (
    <>
      <div className="dash-tile-head" data-drag-handle>
        <b className="ellipsis" title={chartTitle(chart!)}>{chartTitle(chart!)}</b>
        {loading && <Spinner />}
        <span className="spacer" />
        {editing && (
          <span className="dash-tile-tools">
            <button className="ghost small icon-only" onClick={onEdit} aria-label="Edit the chart" title="Edit">
              <Icon name="edit" size={12} />
            </button>
            <button className="ghost small icon-only" onClick={onDuplicate} aria-label="Duplicate the chart" title="Duplicate">
              <Icon name="copy" size={12} />
            </button>
            <button className="ghost small icon-only" onClick={onRemove} aria-label="Remove the chart" title="Remove">
              <Icon name="trash" size={12} />
            </button>
          </span>
        )}
      </div>
      <div className="dash-tile-body">
        {error ? (
          <Notice level="error">{error}</Notice>
        ) : drawn ? (
          <BiChart
            spec={drawn}
            result={result}
            fields={fields}
            onPick={(pick) => onPick(tile, pick)}
            picked={selection && selection.tile === tile.id ? { key: selection.key, values: [selection.value] } : null}
          />
        ) : null}
      </div>
    </>
  );
}

function ChartEditor({ initial, datasets, onDone, onCancel, filters }: { initial: ChartSpec; datasets: DatasetMeta[]; onDone: (spec: ChartSpec) => void; onCancel: () => void; filters: Filter[] }) {
  const [spec, setSpec] = useState(initial);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && !document.querySelector(".bi-popover") && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  return (
    <motion.div className="dash-editor" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 380, damping: 34 }} role="dialog" aria-label="Chart">
      <Builder
        spec={spec}
        onChange={setSpec}
        datasets={datasets}
        extraFilters={filters}
        actions={
          <>
            <button className="small" onClick={onCancel}>Cancel</button>
            <button className="small primary" onClick={() => onDone(spec)} disabled={!spec.source.dataset_id && !spec.source.sql}>
              <Icon name="check" size={12} /> Done
            </button>
          </>
        }
      />
    </motion.div>
  );
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setWidth(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

interface Gesture {
  id: string;
  kind: "move" | "resize";
  startX: number;
  startY: number;
  tile: Tile;
  dx: number;
  dy: number;
}

function Grid({ dashboard, editing, change, filters, selection, onPick, onEdit, fieldsBySource }: {
  dashboard: Dashboard;
  editing: boolean;
  change: (update: (d: Dashboard) => Dashboard) => void;
  filters: Filter[];
  selection: Selection | null;
  onPick: (tile: Tile, pick: Pick) => void;
  onEdit: (tile: Tile) => void;
  fieldsBySource: Record<string, Record<string, FieldInfo>>;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const colW = (width - GAP * (COLUMNS - 1)) / COLUMNS;
  const stepX = colW + GAP;
  const stepY = ROW_PX + GAP;
  const narrow = width > 0 && width < 640;
  const target = (g: Gesture): { x: number; y: number } | { w: number; h: number } =>
    g.kind === "move"
      ? { x: Math.round(g.tile.x + g.dx / stepX), y: Math.max(0, Math.round(g.tile.y + g.dy / stepY)) }
      : { w: Math.round(g.tile.w + g.dx / stepX), h: Math.round(g.tile.h + g.dy / stepY) };
  const preview = useMemo(() => {
    if (!gesture) return dashboard.tiles;
    const t = target(gesture);
    return "x" in t ? moveTile(dashboard.tiles, gesture.id, t.x, t.y, false) : resizeTile(dashboard.tiles, gesture.id, t.w, t.h, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- target reads only the gesture and the steps
  }, [dashboard.tiles, gesture, stepX, stepY]);
  const begin = (event: React.PointerEvent, tile: Tile, kind: Gesture["kind"]) => {
    if (!editing || narrow || event.button !== 0) return;
    if (kind === "move" && (event.target as HTMLElement).closest("button, input, textarea, a, select")) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    setGesture({ id: tile.id, kind, startX: event.clientX, startY: event.clientY, tile, dx: 0, dy: 0 });
  };
  const moveTo = (event: React.PointerEvent) => gesture && setGesture({ ...gesture, dx: event.clientX - gesture.startX, dy: event.clientY - gesture.startY });
  const end = () => {
    if (!gesture) return;
    const t = target(gesture);
    const id = gesture.id;
    setGesture(null);
    if (Math.abs(gesture.dx) < 3 && Math.abs(gesture.dy) < 3) return;
    change((d) => ({ ...d, tiles: "x" in t ? moveTile(d.tiles, id, t.x, t.y) : resizeTile(d.tiles, id, t.w, t.h) }));
  };
  const height = narrow ? undefined : Math.max(1, ...preview.map((t) => t.y + t.h)) * stepY + 40;
  const order = narrow ? [...preview].sort((a, b) => a.y - b.y || a.x - b.x) : preview;
  return (
    <div ref={ref} className={`dash-grid ${editing ? "editing" : ""} ${narrow ? "narrow" : ""} ${gesture ? "dragging" : ""}`} style={{ height }}>
      {editing && !narrow && gesture && (
        <div className="dash-ghost" style={{ left: preview.find((t) => t.id === gesture.id)!.x * stepX, top: preview.find((t) => t.id === gesture.id)!.y * stepY, width: preview.find((t) => t.id === gesture.id)!.w * stepX - GAP, height: preview.find((t) => t.id === gesture.id)!.h * stepY - GAP }} />
      )}
      {width > 0 &&
        order.map((tile) => {
          const active = gesture?.id === tile.id;
          const base = active ? gesture!.tile : tile;
          const box = narrow
            ? { position: "relative" as const, height: tile.h * ROW_PX * 0.9 }
            : active && gesture!.kind === "move"
              ? { left: base.x * stepX + gesture!.dx, top: base.y * stepY + gesture!.dy, width: base.w * stepX - GAP, height: base.h * stepY - GAP }
              : active
                ? { left: base.x * stepX, top: base.y * stepY, width: Math.max(colW, base.w * stepX - GAP + gesture!.dx), height: Math.max(ROW_PX, base.h * stepY - GAP + gesture!.dy) }
                : { left: tile.x * stepX, top: tile.y * stepY, width: tile.w * stepX - GAP, height: tile.h * stepY - GAP };
          return (
            <motion.div
              key={tile.id}
              className={`dash-tile ${tile.kind} ${active ? "active" : ""}`}
              style={narrow ? box : { position: "absolute" }}
              initial={false}
              animate={narrow ? undefined : box}
              transition={active ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 38 }}
              onPointerDown={(e) => {
                const handle = (e.target as HTMLElement).closest("[data-drag-handle]") || tile.kind === "text";
                if (handle && !(e.target as HTMLElement).closest("textarea")) begin(e, tile, "move");
              }}
              onPointerMove={moveTo}
              onPointerUp={end}
              onPointerCancel={() => setGesture(null)}
              data-tile={tile.id}
            >
              <TileView
                tile={tile}
                filters={filters}
                selection={selection}
                onPick={onPick}
                editing={editing}
                onEdit={() => onEdit(tile)}
                onRemove={() => change((d) => ({ ...d, tiles: d.tiles.filter((t) => t.id !== tile.id) }))}
                onDuplicate={() =>
                  change((d) => {
                    const spot = freeSpot(d.tiles, tile.w, tile.h);
                    return { ...d, tiles: [...d.tiles, { ...structuredClone(tile), id: uid("t"), ...spot }] };
                  })
                }
                onText={(text) => change((d) => ({ ...d, tiles: d.tiles.map((t) => (t.id === tile.id ? { ...t, text } : t)) }))}
                fieldsBySource={fieldsBySource}
              />
              {editing && !narrow && (
                <span
                  className="dash-resize"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    begin(e, tile, "resize");
                  }}
                  aria-hidden
                  title="Drag to resize"
                />
              )}
            </motion.div>
          );
        })}
    </div>
  );
}

function DashboardFilters({ dashboard, change, fieldsBySource, sources }: { dashboard: Dashboard; change: (update: (d: Dashboard) => Dashboard) => void; fieldsBySource: Record<string, Record<string, FieldInfo>>; sources: TileSource[] }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  // a field in any chart's data; the first data that has it lists its values
  const all = new Map<string, { field: FieldInfo; source: ChartSpec["source"] }>();
  // the data's own fields: a chart's calculations are its own
  for (const { key, source } of sources) for (const field of Object.values(fieldsBySource[key] ?? {})) if (field.formula === undefined && !all.has(field.name)) all.set(field.name, { field, source });
  return (
    <>
      {dashboard.filters.map((filter) => {
        const found = all.get(filter.field);
        if (!found) return null;
        return (
          <FilterChip
            key={filter.id}
            filter={filter}
            source={found.source}
            field={found.field}
            startOpen={fresh === filter.id}
            onChange={(next) => change((d) => ({ ...d, filters: d.filters.map((f) => (f.id === filter.id ? { ...next, id: filter.id } : f)) }))}
            onRemove={() => change((d) => ({ ...d, filters: d.filters.filter((f) => f.id !== filter.id) }))}
          />
        );
      })}
      <button ref={anchor} className="ghost small bi-add-filter" onClick={() => setOpen(!open)} disabled={!all.size} title={all.size ? "Filter every chart that has this field" : "Add a chart first"}>
        <Icon name="filter" size={12} /> Filter
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} width={240}>
          <FieldPicker
            title="Filter every chart by"
            fields={[...all.values()].map((v) => v.field)}
            onPick={(field) => {
              setOpen(false);
              const filter: DashFilter = { ...newFilterFor(field), id: uid("f") };
              setFresh(filter.id);
              change((d) => ({ ...d, filters: [...d.filters, filter] }));
            }}
          />
        </Popover>
      )}
    </>
  );
}

/** Charts on database connections draw snapshots of their queries: run them all again. */
/** Share: one HTML file that opens anywhere (a snapshot of the charts), or print. */
function ShareMenu({ name, dashboard, filters, fieldsBySource }: { name: string; dashboard: Dashboard; filters: Filter[]; fieldsBySource: Record<string, Record<string, FieldInfo>> }) {
  const { engine, notify, fail } = useApp();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const saveHtml = async () => {
    setOpen(false);
    setBusy(true);
    try {
      const known = Object.assign({}, ...Object.values(fieldsBySource)) as Record<string, FieldInfo>;
      const words = filters.map((f) => {
        const field = known[f.field];
        return filterLabel(f, field ? { type: field.type, time: f.time ?? null, bin: f.bin ?? null, role: "dimension" } : undefined);
      });
      const [shared, viewer] = await Promise.all([collectShare(engine, name, dashboard, filters, words, version), viewerFiles()]);
      const file = shareFileName(name);
      await saveBlob(new Blob([shareHtml(shared, viewer.js, viewer.css)], { type: "text/html" }), file);
      notify(`Saved ${file}: it opens in any browser, without FlowLabs`, "ok");
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button ref={anchor} className="ghost small" onClick={() => setOpen(!open)} disabled={busy} aria-haspopup="menu" aria-expanded={open} title="Share this dashboard">
        {busy ? <Spinner /> : <Icon name="upload" size={13} />} Share
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} width={270}>
          <div role="menu" className="bi-menu">
            <MenuItem onClick={() => void saveHtml()} disabled={!dashboard.tiles.length} title="One file with the charts as they are now: send it, or open it in any browser">
              <span className="bi-menu-two">
                <span>HTML file</span>
                <span className="faint small">A snapshot that opens in any browser</span>
              </span>
            </MenuItem>
            <MenuItem
              onClick={() => {
                setOpen(false);
                window.print();
              }}
            >
              <span className="bi-menu-two">
                <span>Print or PDF</span>
                <span className="faint small">Your system's print window</span>
              </span>
            </MenuItem>
          </div>
        </Popover>
      )}
    </>
  );
}

interface TileSource {
  key: string;
  source: ChartSpec["source"];
  calcs?: ChartSpec["calcs"];
}

function RefreshDatabases({ sources }: { sources: ChartSpec["source"][] }) {
  const { engine, fail } = useApp();
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setBusy(true);
    try {
      for (const source of sources) await refreshSource(engine, source);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button className="small" onClick={() => void refresh()} disabled={busy} title="Run the charts' database queries again">
      {busy ? <Spinner /> : <Icon name="refresh" size={12} />} Refresh
    </button>
  );
}

function Editor({ dashboardId }: { dashboardId: string }) {
  const { engine } = useApp();
  const { dashboard, meta, error, save, change, rename } = useDashboard(dashboardId);
  const datasets = useTabularDatasets();
  const [name, setName] = useState<string | null>(null);
  const [mode, setMode] = useState<"edit" | "view">("edit");
  const [editingTile, setEditingTile] = useState<{ tile: Tile | null; spec: ChartSpec } | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [fieldsBySource, setFieldsBySource] = useState<Record<string, Record<string, FieldInfo>>>({});
  // each chart's fields, with its calculations
  const sources = useMemo((): TileSource[] => {
    const seen = new Map<string, TileSource>();
    for (const tile of dashboard?.tiles ?? []) if (tile.kind === "chart" && tile.chart) seen.set(fieldsKey(tile.chart), { key: fieldsKey(tile.chart), source: tile.chart.source, calcs: tile.chart.calcs });
    return [...seen.values()];
  }, [dashboard?.tiles]);
  const databases = useMemo(() => [...new Map(sources.filter((s) => s.source.connection_id).map((s) => [sourceKey(s.source), s.source])).values()], [sources]);
  useEffect(() => {
    let live = true;
    for (const { key, source, calcs } of sources) {
      if (fieldsBySource[key]) continue;
      loadFields(engine, source, calcs).then(
        (found) => live && setFieldsBySource((old) => ({ ...old, [key]: Object.fromEntries(found.fields.map((f) => [f.name, f])) })),
        () => live && setFieldsBySource((old) => ({ ...old, [key]: {} })),
      );
    }
    return () => {
      live = false;
    };
  }, [engine, sources, fieldsBySource]);
  const filters = useMemo(() => (dashboard?.filters ?? []).map(({ id: _id, ...f }) => f as Filter), [dashboard?.filters]);
  const latest = useRef(dashboard);
  latest.current = dashboard;

  const usual = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tile of dashboard?.tiles ?? []) {
      const id = tile.chart?.source.dataset_id;
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const id = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? datasets[0]?.id;
    const d = datasets.find((x) => x.id === id);
    return d ? { dataset_id: d.id, label: d.name } : {};
  }, [dashboard?.tiles, datasets]);

  const addChart = (spec: ChartSpec) =>
    change((d) => {
      const { w, h } = tileSize(spec);
      return { ...d, tiles: [...d.tiles, { id: uid("t"), kind: "chart", chart: spec, ...freeSpot(d.tiles, w, h), w, h }] };
    });

  useAiTarget({
    label: meta ? `Dashboard ${meta.name}` : "Dashboard",
    view: "dashboard",
    can: ["dashboard"],
    suggestions: ["Add a chart of the totals by month", "Add the three numbers that matter most here", "Which chart should I add next?"],
    context: () => ({ text: latest.current ? describeDashboard(meta?.name ?? "Dashboard", latest.current) : "", dashboard: latest.current }),
    apply: async (action) => {
      if (action.type !== "dashboard" || !latest.current) throw new Error("not a dashboard change");
      const made = dashboardChange(action, latest.current);
      change(() => made.next);
      return { undo: () => change(made.undo), note: made.note };
    },
  });

  if (error)
    return (
      <div className="sheets-home">
        <p className="error-text">{error}</p>
        <button onClick={() => openDashboard(null)}>Back to Dashboards</button>
      </div>
    );
  if (!dashboard || !meta)
    return (
      <div className="sheets-loading">
        <Spinner /> Opening the dashboard…
      </div>
    );
  const editing = mode === "edit";
  return (
    <main className={`dash ${editing ? "" : "viewing"}`}>
      <div className="dash-bar">
        <button className="ghost icon-only small" onClick={() => openDashboard(null)} aria-label="All dashboards" title="All dashboards">
          <Icon name="arrowLeft" size={14} />
        </button>
        <input
          className="sheet-title-input"
          value={name ?? meta.name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            if (name !== null && name.trim() && name !== meta.name) void rename(name.trim());
            setName(null);
          }}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          aria-label="Dashboard name"
          spellCheck={false}
        />
        <SaveState state={save} />
        <span className="spacer" />
        <Segmented value={mode} onChange={setMode} options={[{ value: "edit", label: "Edit" }, { value: "view", label: "View" }]} />
        {editing && (
          <>
            <button className="small" onClick={() => change((d) => ({ ...d, tiles: [...d.tiles, { id: uid("t"), kind: "text", text: "", ...freeSpot(d.tiles, 12, 2), w: 12, h: 2 }] }))}>
              <Icon name="edit" size={12} /> Text
            </button>
            <button className="small primary" onClick={() => setEditingTile({ tile: null, spec: emptySpec(usual) })}>
              <Icon name="plus" size={12} /> Chart
            </button>
          </>
        )}
        {databases.length > 0 && <RefreshDatabases sources={databases} />}
        <ShareMenu name={meta?.name ?? "Dashboard"} dashboard={dashboard} filters={filters} fieldsBySource={fieldsBySource} />
      </div>
      <div className="dash-filters">
        <DashboardFilters dashboard={dashboard} change={change} fieldsBySource={fieldsBySource} sources={sources} />
        {selection && (
          <span className="bi-filter-chip selection">
            <button onClick={() => setSelection(null)} title="Clear the selection">
              <Icon name="target" size={11} />
              <span className="ellipsis">{selection.label}</span>
            </button>
            <button className="bi-chip-x" onClick={() => setSelection(null)} aria-label="Clear the selection">
              <Icon name="close" size={10} />
            </button>
          </span>
        )}
        {!selection && dashboard.tiles.some((t) => t.kind === "chart") && <span className="faint small dash-hint">Click a bar, slice or point to filter the other charts by it.</span>}
      </div>
      <div className="dash-scroll">
        {dashboard.tiles.length === 0 ? (
          <div className="sheets-empty dash-empty">
            <Icon name="chart" size={28} />
            <p>This dashboard is empty.</p>
            <p className="dim small">Add a chart: pick a dataset or a database, then click or drag its fields onto the shelves.</p>
            <button className="primary" onClick={() => setEditingTile({ tile: null, spec: emptySpec(usual) })}>
              <Icon name="plus" size={13} /> Add a chart
            </button>
          </div>
        ) : (
          <Grid
            dashboard={dashboard}
            editing={editing}
            change={change}
            filters={filters}
            selection={selection}
            fieldsBySource={fieldsBySource}
            onPick={(tile, pick) => {
              const same = selection && selection.tile === tile.id && selection.key === pick.column.key && JSON.stringify(selection.value) === JSON.stringify(pick.value);
              if (same) return setSelection(null);
              setSelection({
                tile: tile.id,
                key: pick.column.key,
                value: pick.value,
                label: `${pick.column.time ? pick.column.label : pick.column.field} is ${valueLabel(pick.value, pick.column)}`,
                filter: { field: pick.column.field, op: "in", values: [pick.value], time: pick.column.time, bin: pick.column.bin },
              });
            }}
            onEdit={(tile) => tile.chart && setEditingTile({ tile, spec: tile.chart })}
          />
        )}
      </div>
      {editingTile && (
        <ChartEditor
          initial={editingTile.spec}
          datasets={datasets}
          filters={filters}
          onCancel={() => setEditingTile(null)}
          onDone={(spec) => {
            const tile = editingTile.tile;
            setEditingTile(null);
            if (tile) change((d) => ({ ...d, tiles: d.tiles.map((t) => (t.id === tile.id ? { ...t, chart: spec } : t)) }));
            else addChart(spec);
          }}
        />
      )}
    </main>
  );
}

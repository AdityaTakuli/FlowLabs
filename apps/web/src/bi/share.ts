// Share a dashboard as one HTML file: the charts' results as they are now, drawn by a small viewer
// (src/share/viewer.tsx, built into share/viewer.js) that needs no FlowLabs and no network. The file
// holds what the charts draw and nothing else: no queries, connections or rows they do not show.
import type { Engine } from "../engine/engine";
import { chartTitle, type ChartResult, type ChartSpec, type Dashboard, type FieldInfo, type Filter, type Tile } from "./spec";
import { loadFields, querySpec } from "./useBi";

export const SHARE_FORMAT = "flowlabs-shared-dashboard";

export interface SharedTile {
  id: string;
  kind: Tile["kind"];
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  title?: string;
  chart?: ChartSpec;
  result?: ChartResult;
  error?: string;
  fields?: Record<string, FieldInfo>;
}

export interface SharedDashboard {
  format: typeof SHARE_FORMAT;
  version: 1;
  name: string;
  made: string;
  app: string;
  /** What the dashboard was filtered by when the file was made, in words. */
  filters: string[];
  tiles: SharedTile[];
}

/** What a chart needs to be drawn again: its shelves and options, not where its data came from. */
export function drawable(spec: ChartSpec): ChartSpec {
  const { source, filters: _filters, calcs: _calcs, ...rest } = spec;
  return { ...rest, source: { label: source.label }, filters: [] };
}

/** A result without its query: the file shows charts, not how they were made. */
function plainResult(result: ChartResult): ChartResult {
  return { ...result, sql: "", table: "" };
}

/** Fields as the chart reads them: names, types and roles only. */
function plainFields(fields: Record<string, FieldInfo> | undefined, spec: ChartSpec): Record<string, FieldInfo> {
  const used = new Set([spec.x, ...spec.y, spec.color, spec.size, ...(spec.detail ?? [])].filter(Boolean).map((r) => r!.field));
  const out: Record<string, FieldInfo> = {};
  for (const [name, f] of Object.entries(fields ?? {})) if (used.has(name)) out[name] = { name: f.name, type: f.type, role: f.role, distinct: f.distinct, ...(f.aggregate ? { aggregate: true } : {}) };
  return out;
}

export async function collectShare(engine: Engine, name: string, dashboard: Dashboard, filters: Filter[], filterWords: string[], app: string): Promise<SharedDashboard> {
  const charts = dashboard.tiles.filter((t) => t.kind === "chart" && t.chart);
  const answers = charts.length ? await engine.call<{ result?: ChartResult; error?: string }[]>("bi.query_many", { items: charts.map((t) => ({ spec: querySpec(t.chart!), filters })) }) : [];
  const fields = await Promise.all(
    charts.map((t) =>
      loadFields(engine, t.chart!.source, t.chart!.calcs).then(
        (found) => Object.fromEntries(found.fields.map((f) => [f.name, f])) as Record<string, FieldInfo>,
        () => undefined,
      ),
    ),
  );
  const byTile = new Map(charts.map((t, i) => [t.id, { answer: answers[i], fields: fields[i] }]));
  return {
    format: SHARE_FORMAT,
    version: 1,
    name,
    made: new Date().toISOString(),
    app,
    filters: filterWords,
    tiles: dashboard.tiles.map((tile): SharedTile => {
      const place = { id: tile.id, kind: tile.kind, x: tile.x, y: tile.y, w: tile.w, h: tile.h };
      if (tile.kind !== "chart" || !tile.chart) return { ...place, text: tile.text ?? "" };
      const found = byTile.get(tile.id);
      const result = found?.answer?.result;
      return {
        ...place,
        title: chartTitle(tile.chart),
        chart: drawable(tile.chart),
        ...(result ? { result: plainResult(result) } : { error: found?.answer?.error ?? "This chart could not be drawn" }),
        fields: plainFields(found?.fields, tile.chart),
      };
    }),
  };
}

/** Text that can sit inside a <script> element: "</script" (any case) and "<!--" cannot end it early. */
export function scriptSafe(text: string): string {
  return text.replace(/<(\/script|!--)/gi, "<\\$1");
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/** The whole file: the viewer's style and script, and the dashboard as JSON. */
export function shareHtml(shared: SharedDashboard, viewerJs: string, viewerCss: string): string {
  const data = JSON.stringify(shared).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta name="generator" content="FlowLabs ${escapeHtml(shared.app)}">`,
    `<title>${escapeHtml(shared.name)}</title>`,
    `<style>${viewerCss.replace(/<\/style/gi, "<\\/style")}</style>`,
    "</head>",
    "<body>",
    '<div id="root"></div>',
    `<script type="application/json" id="flowlabs-share">${data}</script>`,
    `<script>${scriptSafe(viewerJs)}</script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/** The viewer as the app ships it (vite.share.config.ts builds it into share/). */
export async function viewerFiles(): Promise<{ js: string; css: string }> {
  const get = async (file: string) => {
    const response = await fetch(new URL(`share/${file}`, document.baseURI));
    if (!response.ok) throw new Error(`the dashboard viewer is missing (share/${file}): build the app again`);
    return response.text();
  };
  const [js, css] = await Promise.all([get("viewer.js"), get("viewer.css")]);
  return { js, css };
}

export function shareFileName(name: string): string {
  const base = name.trim().replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Dashboard";
  return `${base}.html`;
}

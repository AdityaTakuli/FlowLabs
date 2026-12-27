// The AI panel's changes to a dashboard (checked by the engine, core/ai_bi.py), each with the change
// that takes it back.
import { uid } from "../format";
import { freeSpot, moveTile } from "../bi/layout";
import type { ChartSpec, Dashboard, Tile } from "../bi/spec";

export interface DashboardAction {
  type: "dashboard";
  change: "add_chart" | "update_chart" | "remove_tile";
  item: string;
  chart: ChartSpec | null;
  label: string;
  dropped: string[];
}

export interface DashboardChange {
  next: Dashboard;
  undo: (current: Dashboard) => Dashboard;
  note?: string;
}

export function tileSize(chart: ChartSpec): { w: number; h: number } {
  if (chart.mark === "kpi" || (chart.mark === "auto" && !chart.x && !chart.color && chart.y.every((r) => r.agg))) return { w: 3, h: 2 };
  if (chart.mark === "table") return { w: 12, h: 4 };
  return { w: 6, h: 4 };
}

function withDefaults(chart: ChartSpec): ChartSpec {
  return { ...chart, y: chart.y ?? [], detail: chart.detail ?? [], filters: chart.filters ?? [], options: chart.options ?? {} };
}

export function dashboardChange(action: DashboardAction, dashboard: Dashboard): DashboardChange {
  if (action.change === "add_chart") {
    if (!action.chart) throw new Error("the change has no chart");
    const chart = withDefaults(action.chart);
    const size = tileSize(chart);
    const tile: Tile = { id: uid("t"), kind: "chart", chart, ...freeSpot(dashboard.tiles, size.w, size.h), ...size };
    return {
      next: { ...dashboard, tiles: [...dashboard.tiles, tile] },
      undo: (current) => ({ ...current, tiles: current.tiles.filter((t) => t.id !== tile.id) }),
    };
  }
  const index = dashboard.tiles.findIndex((t) => t.id === action.item);
  const old = dashboard.tiles[index];
  if (!old) throw new Error("that tile is not on the dashboard any more");
  if (action.change === "update_chart") {
    if (!action.chart) throw new Error("the change has no chart");
    const chart = withDefaults(action.chart);
    return {
      next: { ...dashboard, tiles: dashboard.tiles.map((t) => (t.id === old.id ? { ...t, chart } : t)) },
      undo: (current) => ({ ...current, tiles: current.tiles.map((t) => (t.id === old.id ? { ...t, chart: old.chart } : t)) }),
    };
  }
  return {
    next: { ...dashboard, tiles: dashboard.tiles.filter((t) => t.id !== old.id) },
    undo: (current) => {
      if (current.tiles.some((t) => t.id === old.id)) return current;
      const tiles = [...current.tiles];
      tiles.splice(Math.min(index, tiles.length), 0, old);
      return { ...current, tiles: moveTile(tiles, old.id, old.x, old.y) };
    },
  };
}

/** One line for the AI about what is open; the engine lists the tiles and fields itself. */
export function describeDashboard(name: string, dashboard: Dashboard): string {
  const charts = dashboard.tiles.filter((t) => t.kind === "chart").length;
  const filters = dashboard.filters.length;
  return `The dashboard “${name}” has ${charts} chart${charts === 1 ? "" : "s"}${filters ? ` and ${filters} dashboard filter${filters === 1 ? "" : "s"} (they apply to every chart with that field)` : ""}.`;
}

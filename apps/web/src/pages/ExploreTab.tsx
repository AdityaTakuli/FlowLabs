// Analyze → Explore: the chart builder on the project's data (the table `data`). The chart stays while
// you switch tabs; "Add to dashboard" puts it on the project's dashboard or another one.
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "../context";
import { useAiTarget } from "../components/AiPanel";
import { Icon } from "../components/Icon";
import { Spinner } from "../components/ui";
import { Builder } from "../bi/Builder";
import { MenuItem, Popover } from "../bi/Popover";
import { emptySpec, type ChartSpec, type Dashboard, type DashboardMeta } from "../bi/spec";
import type { ProjectApi } from "./ProjectPage";
import { openDashboard } from "./Dashboards";
import { dashboardChange } from "./dashboardAi";

const KEY = "flowlabs-explore-";

function read(projectId: string, datasetId: string): ChartSpec | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY + projectId) ?? "null") as ChartSpec | null;
    return saved && saved.source?.dataset_id === datasetId ? saved : null;
  } catch {
    return null;
  }
}

export function ExploreView({ api, onOpenSql }: { api: ProjectApi; onOpenSql: (sql: string) => void }) {
  const { engine, fail, notify } = useApp();
  const datasetId = api.project.dataset_id;
  const source = { dataset_id: datasetId, table: "data", label: "this project's data" };
  const [spec, setSpec] = useState<ChartSpec>(() => read(api.project.id, datasetId) ?? emptySpec(source));
  const [menu, setMenu] = useState<DashboardMeta[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<DashboardMeta | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const latest = useRef(spec);
  latest.current = spec;

  // a new dataset for the project starts a new chart
  useEffect(() => {
    if (spec.source.dataset_id !== datasetId) setSpec(read(api.project.id, datasetId) ?? emptySpec({ dataset_id: datasetId, table: "data", label: "this project's data" }));
  }, [datasetId, api.project.id, spec.source.dataset_id]);
  useEffect(() => {
    try {
      localStorage.setItem(KEY + api.project.id, JSON.stringify(spec));
    } catch {
      /* not kept between visits */
    }
  }, [spec, api.project.id]);

  const openMenu = useCallback(async () => {
    try {
      setMenu(await engine.call<DashboardMeta[]>("dashboards.list"));
    } catch (error) {
      fail(error);
    }
  }, [engine, fail]);

  const add = async (dashboard: DashboardMeta | null, ownProject: boolean) => {
    setMenu(null);
    setAdding(true);
    try {
      const meta = await engine.call<DashboardMeta>("dashboards.add_chart", {
        chart: spec,
        dashboard_id: dashboard?.id ?? null,
        name: dashboard ? undefined : ownProject ? `${api.project.name} dashboard` : "Untitled dashboard",
        project_id: ownProject ? api.project.id : null,
      });
      setAdded(meta);
      notify(`Added the chart to ${meta.name}.`, "ok");
    } catch (error) {
      fail(error);
    } finally {
      setAdding(false);
    }
  };

  useAiTarget({
    label: `Explore: ${api.project.name}`,
    view: "the Explore view of a project: one chart of the project's data, which can then go on a dashboard",
    can: ["dashboard"],
    suggestions: ["Chart the target by its strongest category", "Show how the numbers change over time", "Which fields should I look at first?"],
    context: () => {
      const dashboard: Dashboard = { format: "flowlabs-dashboard", version: 1, filters: [], tiles: [{ id: "explore", kind: "chart", chart: latest.current, x: 0, y: 0, w: 12, h: 6 }] };
      return { text: `The chart on screen is tile "explore": change it with update_chart (item "explore"). The project's data is the dataset ${datasetId}; it predicts ${api.project.target || "nothing yet"}.`, dashboard };
    },
    apply: (action) => {
      if (action.type !== "dashboard") throw new Error("not a chart change");
      const before = latest.current;
      if (action.change === "remove_tile") {
        setSpec(emptySpec(before.source));
        return { undo: () => setSpec(before) };
      }
      const made = dashboardChange({ ...action, change: "add_chart" }, { format: "flowlabs-dashboard", version: 1, tiles: [], filters: [] });
      const chart = made.next.tiles[0]?.chart;
      if (!chart) throw new Error("the change has no chart");
      setSpec({ ...chart, source: { ...before.source } });
      return { undo: () => setSpec(before) };
    },
  });

  return (
    <div className="explore">
      <Builder
        spec={spec}
        onChange={setSpec}
        lockSource
        onOpenSql={onOpenSql}
        actions={
          <>
            {added && (
              <button className="ghost small" onClick={() => openDashboard(added.id)} title={`Open ${added.name}`}>
                <Icon name="external" size={12} /> Open {added.name}
              </button>
            )}
            <button className="small" onClick={() => setSpec(emptySpec(source))} disabled={!spec.x && !spec.y.length && !spec.color && !spec.filters.length}>
              Clear
            </button>
            <button ref={anchor} className="small primary" onClick={() => (menu ? setMenu(null) : void openMenu())} disabled={adding} aria-haspopup="menu" aria-expanded={menu !== null}>
              {adding ? <Spinner /> : <Icon name="plus" size={12} />} Add to dashboard
            </button>
            {menu && (
              <Popover anchor={anchor} onClose={() => setMenu(null)} width={260}>
                <div className="bi-menu" role="menu">
                  <div className="bi-menu-head">Add this chart to</div>
                  {(() => {
                    const own = menu.find((d) => d.project_id === api.project.id);
                    return (
                      <>
                        <MenuItem onClick={() => void add(own ?? null, true)}>{own ? own.name : `${api.project.name} dashboard (new)`}</MenuItem>
                        {menu.filter((d) => d !== own).slice(0, 12).map((d) => (
                          <MenuItem key={d.id} onClick={() => void add(d, false)}>
                            {d.name}
                          </MenuItem>
                        ))}
                        <hr />
                        <MenuItem onClick={() => void add(null, false)}>A new dashboard</MenuItem>
                      </>
                    );
                  })()}
                </div>
              </Popover>
            )}
          </>
        }
      />
    </div>
  );
}

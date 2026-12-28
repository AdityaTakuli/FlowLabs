// The viewer inside a shared dashboard file (bi/share.ts writes it): the dashboard's tiles where they
// were, drawn by the app's own charts, with tooltips, in light or dark. It reads the JSON beside it
// and asks nothing of a network.
import { StrictMode, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import "../styles.css";
import "./viewer.css";
import { BiChart } from "../bi/BiChart";
import { COLUMNS, ROW_PX } from "../bi/layout";
import { SHARE_FORMAT, type SharedDashboard, type SharedTile } from "../bi/share";
import { Markdown } from "../components/Markdown";
import { Icon } from "../components/Icon";

const GAP = 12;

function read(): SharedDashboard | string {
  try {
    const data = JSON.parse(document.getElementById("flowlabs-share")?.textContent ?? "") as SharedDashboard;
    if (data.format !== SHARE_FORMAT) return "This file does not hold a FlowLabs dashboard.";
    if (data.version > 1) return "This dashboard was made by a newer FlowLabs: open it there, or update FlowLabs.";
    return data;
  } catch {
    return "This file's dashboard could not be read: it may be cut short.";
  }
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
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

function Tile({ tile }: { tile: SharedTile }) {
  if (tile.kind === "text") return <div className="dash-text">{tile.text?.trim() ? <Markdown text={tile.text} /> : null}</div>;
  return (
    <>
      <div className="dash-tile-head">
        <b className="ellipsis" title={tile.title}>{tile.title}</b>
      </div>
      <div className="dash-tile-body">
        {tile.result && tile.chart ? (
          <BiChart spec={tile.chart} result={tile.result} fields={tile.fields} />
        ) : (
          <div className="notice error">
            <Icon name="error" />
            <span>{tile.error ?? "This chart could not be drawn"}</span>
          </div>
        )}
      </div>
    </>
  );
}

function Grid({ tiles }: { tiles: SharedTile[] }) {
  const [ref, width] = useWidth();
  const narrow = width > 0 && width < 640;
  const colW = (width - GAP * (COLUMNS - 1)) / COLUMNS;
  const stepX = colW + GAP;
  const stepY = ROW_PX + GAP;
  const height = narrow ? undefined : Math.max(1, ...tiles.map((t) => t.y + t.h)) * stepY;
  const order = narrow ? [...tiles].sort((a, b) => a.y - b.y || a.x - b.x) : tiles;
  return (
    <div ref={ref} className={`dash-grid ${narrow ? "narrow" : ""}`} style={{ height }}>
      {width > 0 &&
        order.map((tile) => (
          <div
            key={tile.id}
            className={`dash-tile ${tile.kind}`}
            data-tile={tile.id}
            style={narrow ? { position: "relative", height: tile.h * ROW_PX * 0.9 } : { position: "absolute", left: tile.x * stepX, top: tile.y * stepY, width: tile.w * stepX - GAP, height: tile.h * stepY - GAP }}
          >
            <Tile tile={tile} />
          </div>
        ))}
    </div>
  );
}

function ThemeButton() {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches));
  return (
    <button
      className="ghost small icon-only"
      onClick={() => {
        document.documentElement.dataset.theme = dark ? "light" : "dark";
        setDark(!dark);
      }}
      aria-label={dark ? "Light theme" : "Dark theme"}
      title={dark ? "Light theme" : "Dark theme"}
    >
      <Icon name={dark ? "sun" : "moon"} />
    </button>
  );
}

function Viewer() {
  const data = read();
  if (typeof data === "string")
    return (
      <main className="share-page">
        <div className="notice error">
          <Icon name="error" />
          <span>{data}</span>
        </div>
      </main>
    );
  const made = new Date(data.made);
  const when = Number.isNaN(made.getTime()) ? "" : made.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return (
    <main className="share-page">
      <header className="share-head">
        <div>
          <h1>{data.name}</h1>
          <p className="faint small">
            A snapshot{when ? ` from ${when}` : ""}: the charts show the data as it was then.
            {data.filters.length > 0 && <> Filtered by {data.filters.join("; ")}.</>}
          </p>
        </div>
        <span className="spacer" />
        <button className="ghost small" onClick={() => window.print()} title="Print, or save as a PDF">
          <Icon name="download" size={13} /> Print
        </button>
        <ThemeButton />
      </header>
      <Grid tiles={data.tiles} />
      <footer className="share-foot faint small">Made with FlowLabs {data.app}</footer>
    </main>
  );
}

document.title = (() => {
  const data = read();
  return typeof data === "string" ? "Dashboard" : data.name;
})();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <Viewer />
    </MotionConfig>
  </StrictMode>,
);

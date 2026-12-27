// Small pictures for field types and chart types.
import { Icon } from "../components/Icon";
import type { FieldInfo, Mark } from "./spec";

export function TypeGlyph({ type, rows }: { type?: FieldInfo["type"]; rows?: boolean }) {
  const text = rows ? "#" : type === "date" ? "" : type === "boolean" ? "◐" : type === "text" ? "Abc" : "#";
  return (
    <span className={`bi-glyph ${rows ? "rows" : type ?? ""}`} aria-hidden>
      {type === "date" && !rows ? <Icon name="clock" size={11} /> : text}
    </span>
  );
}

export function MarkGlyph({ mark }: { mark: Mark }) {
  const common = { width: 18, height: 14, viewBox: "0 0 18 14", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (mark) {
    case "bar":
      return <svg {...common}><path d="M3 13V7M7 13V3M11 13V6M15 13V9" strokeWidth={2.4} /></svg>;
    case "line":
      return <svg {...common}><path d="M1.5 11 6 6l3.5 3L16.5 2.5" /></svg>;
    case "area":
      return <svg {...common}><path d="M1.5 12.5V9L6 5l3.5 3 7-5.5v10z" fill="currentColor" fillOpacity={0.35} /></svg>;
    case "scatter":
      return <svg {...common} stroke="none" fill="currentColor"><circle cx="4" cy="10" r="1.6" /><circle cx="8" cy="6" r="1.6" /><circle cx="12" cy="8" r="1.6" /><circle cx="14" cy="3" r="1.6" /><circle cx="6" cy="3.5" r="1.2" /></svg>;
    case "pie":
      return <svg {...common}><circle cx="9" cy="7" r="5" /><path d="M9 2v5h5" /></svg>;
    case "heatmap":
      return <svg {...common} stroke="none" fill="currentColor"><rect x="2" y="1.5" width="4" height="4" rx="1" opacity={0.9} /><rect x="7" y="1.5" width="4" height="4" rx="1" opacity={0.4} /><rect x="12" y="1.5" width="4" height="4" rx="1" opacity={0.65} /><rect x="2" y="7.5" width="4" height="4" rx="1" opacity={0.35} /><rect x="7" y="7.5" width="4" height="4" rx="1" opacity={0.8} /><rect x="12" y="7.5" width="4" height="4" rx="1" opacity={0.2} /></svg>;
    case "kpi":
      return <svg {...common}><path d="M3 4h2v7M9 4h4l-3 7" strokeWidth={1.7} /></svg>;
    case "table":
      return <svg {...common}><rect x="1.5" y="1.5" width="15" height="11" rx="2" /><path d="M1.5 5.5h15M1.5 9h15M7 1.5v11" /></svg>;
    default:
      return <svg {...common}><path d="M9 1.5l1.6 3.4 3.7.5-2.7 2.6.7 3.7L9 10l-3.3 1.7.7-3.7-2.7-2.6 3.7-.5z" /></svg>;
  }
}


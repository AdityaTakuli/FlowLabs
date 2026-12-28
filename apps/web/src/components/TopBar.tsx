import { motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { useApp } from "../context";
import type { AiStatus } from "../types";
import { AI_CHANGED, useAiPanel } from "./AiPanel";
import { androidBridge } from "../engine/engine";
import { Icon } from "./Icon";
import { UpdateButton } from "./Updates";

/** The F drawn as two streams, the short one ending in the signal dot (scripts/make_icons.py draws
    the same shapes for the app icons and the favicon). Small sizes get heavier strokes. */
export function LogoMark({ size = 28 }: { size?: number }) {
  const small = size < 40;
  const width = small ? 8 : 7;
  return (
    <span className="logo-mark" style={{ width: size, height: size }} aria-hidden>
      <svg width={size * 0.94} height={size * 0.94} viewBox="0 0 64 64" fill="none" strokeLinecap="round">
        <path d="M46 15H25a9 9 0 0 0-9 9v26" stroke="currentColor" strokeWidth={width} />
        <path d={small ? "M16 33h14" : "M16 33h17"} stroke="currentColor" strokeWidth={width} />
        <circle cx={small ? 45.5 : 43.5} cy={33} r={small ? 5.5 : 5} fill="var(--signal)" />
      </svg>
    </span>
  );
}

export function EngineChip() {
  const { engine, info, openEngine } = useApp();
  const gpu = info.gpus?.[0];
  const label = engine.kind === "browser" ? (androidBridge() ? "This phone" : "Browser") : engine.kind === "local" ? "This computer" : engine.label;
  return (
    <button className="engine-chip" onClick={openEngine} title="Engine: where your models train. Click to change.">
      <span className="dot ok" />
      <Icon name={engine.kind === "browser" ? "globe" : engine.kind === "local" ? "laptop" : "link"} size={14} />
      <span className="engine-label">{label}</span>
      <span className="faint engine-spec">{gpu ? "GPU" : `${info.cpus} CPU`}</span>
    </button>
  );
}

type Theme = "system" | "light" | "dark";
const THEME_KEY = "flowlabs-theme";
const NEXT_THEME: Record<Theme, Theme> = { system: "light", light: "dark", dark: "system" };
const THEME_NAMES: Record<Theme, string> = { system: "Match system", light: "Light", dark: "Dark" };

/** The chosen appearance, or none to follow the system. Applied before the first paint (see main.tsx). */
export function applyStoredTheme() {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === "light" || stored === "dark") document.documentElement.dataset.theme = stored;
  } catch {
    /* storage blocked: follow the system */
  }
}

function storedTheme(): Theme {
  const set = document.documentElement.dataset.theme;
  return set === "light" || set === "dark" ? set : "system";
}

/** Follows the system by default. Some Linux desktops don't pass their dark setting to the app window,
    so people can still pick Light or Dark, and come back to Match system. */
function ThemeButton() {
  const [theme, setTheme] = useState<Theme>(storedTheme);
  const next = NEXT_THEME[theme];
  return (
    <button
      className="ghost icon-only"
      onClick={() => {
        if (next === "system") delete document.documentElement.dataset.theme;
        else document.documentElement.dataset.theme = next;
        try {
          if (next === "system") localStorage.removeItem(THEME_KEY);
          else localStorage.setItem(THEME_KEY, next);
        } catch {
          /* not remembered, still switched */
        }
        setTheme(next);
      }}
      title={`Appearance: ${THEME_NAMES[theme]}. Click for ${THEME_NAMES[next]}.`}
      aria-label={`Appearance: ${THEME_NAMES[theme]}. Switch to ${THEME_NAMES[next]}`}
    >
      <Icon name={theme === "system" ? "appearance" : theme === "dark" ? "moon" : "sun"} />
    </button>
  );
}

/** Opens and closes the AI panel (Ctrl+L), with a dot when an AI is connected. Desktop only: the
    browser version cannot reach AI providers. */
function AiButton() {
  const { engine } = useApp();
  const panel = useAiPanel();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const desktop = engine.kind !== "browser";
  useEffect(() => {
    if (!desktop) return;
    const load = () => engine.call<AiStatus>("ai.status").then(setStatus, () => setStatus(null));
    void load();
    window.addEventListener(AI_CHANGED, load);
    return () => window.removeEventListener(AI_CHANGED, load);
  }, [engine, desktop]);
  if (!desktop || !status || !panel) return null;
  return (
    <button
      className={`ghost small ai-button ${panel.open ? "active" : ""}`}
      onClick={() => panel.setOpen((open) => !open)}
      aria-pressed={panel.open}
      title={`${panel.open ? "Close" : "Open"} the AI panel (Ctrl+L)${status.configured ? `. It uses ${status.provider_label} (${status.model}).` : ""}`}
    >
      <Icon name="sparkles" size={13} /> AI
      <span className={`dot ${status.configured ? "ok" : ""}`} aria-label={status.configured ? "connected" : "not connected"} />
    </button>
  );
}

/** Opens the guide at the topic for the page you are on. */
function HelpButton({ topic }: { topic: string }) {
  const { openGuide } = useApp();
  return (
    <button className="ghost icon-only help-button" onClick={() => openGuide(topic)} title="Guide for this page" aria-label="Guide for this page">
      <Icon name="help" />
    </button>
  );
}

export function TopBar({ children, actions, onHome, help }: { children?: ReactNode; actions?: ReactNode; onHome?: () => void; help?: string }) {
  return (
    <header className="topbar">
      <button className="brand" onClick={onHome} disabled={!onHome} aria-label="FlowLabs home">
        <LogoMark />
        <span className="brand-name">FlowLabs</span>
      </button>
      {children}
      <span className="spacer" />
      {actions}
      <UpdateButton />
      <AiButton />
      <EngineChip />
      {help && <HelpButton topic={help} />}
      <ThemeButton />
    </header>
  );
}

/** Projects | Sheets | Dashboards | Databases | Guide, as a pill switch whose thumb slides between the pages. */
type Section = "projects" | "sheets" | "dashboards" | "databases" | "guide";

export function SectionNav({ current, onProjects, onDatabases, onGuide }: { current: Section; onProjects: () => void; onDatabases?: () => void; onGuide?: () => void }) {
  const { openGuide } = useApp();
  const goDatabases = onDatabases ?? (() => {
    window.history.pushState(null, "", "?page=databases");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  const item = (id: Section, label: ReactNode, go: () => void) => (
    <button className={`ghost small ${current === id ? "active" : ""}`} aria-current={current === id ? "page" : undefined} onClick={current === id ? undefined : go}>
      {current === id && <motion.span layoutId="section-thumb" className="nav-thumb" transition={{ type: "spring", stiffness: 480, damping: 38 }} />}
      {label}
    </button>
  );
  return (
    <nav className="top-nav" aria-label="Sections">
      {item("projects", "Projects", onProjects)}
      {item("sheets", <><Icon name="table" size={13} /> Sheets</>, () => {
        window.history.pushState(null, "", "?page=sheets");
        window.dispatchEvent(new PopStateEvent("popstate"));
      })}
      {item("dashboards", <><Icon name="chart" size={13} /> Dashboards</>, () => {
        window.history.pushState(null, "", "?page=dashboards");
        window.dispatchEvent(new PopStateEvent("popstate"));
      })}
      {item("databases", <><Icon name="server" size={13} /> Databases</>, goDatabases)}
      {item("guide", <><Icon name="book" size={13} /> Guide</>, onGuide ?? (() => openGuide("getting-started")))}
    </nav>
  );
}

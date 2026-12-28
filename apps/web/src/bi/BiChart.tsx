// Draws a chart result: bars, lines, areas, scatter, donut, heatmap, table and big numbers, in the
// app's chart style (charts/charts.tsx), sized to the box they are in. Clicking a bar, slice, point or
// cell picks its value (a dashboard filters its other charts by it).
import { motion, useReducedMotion } from "motion/react";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { figure } from "../charts/charts";
import { formatNumber, markProblem, refsOf, resolveMark, TIME_PARTS, valueLabel, withFormats, type ChartResult, type ChartSpec, type FieldInfo, type Mark, type ResultColumn } from "./spec";
import { niceDomain, niceTicks, placedOnly, referenceLines, SERIES_COLOURS, shapeHeat, shapePoints, shapeSeries, shapeSlices, spreadLabels, type DrawnLine, type SeriesData, type Shaped } from "./shape";

const EASE = [0.22, 1, 0.36, 1] as const;
const CHAR = 6.4; // about how wide a character of axis text is

export interface Pick {
  column: ResultColumn;
  value: unknown;
}

interface Common {
  width: number;
  height: number;
  onPick?: (pick: Pick) => void;
  /** Values picked on this chart, by column key: the others draw faded. */
  picked?: { key: string; values: unknown[] } | null;
  animate: boolean;
}

function useBox<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setBox({ width: Math.floor(element.clientWidth), height: Math.floor(element.clientHeight) });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, box] as const;
}

interface TipState {
  x: number;
  y: number;
  content: ReactNode;
}

function useTip() {
  const [tip, setTip] = useState<TipState | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const show = (event: { clientX: number; clientY: number }, content: ReactNode) => {
    const box = host.current?.getBoundingClientRect();
    if (!box) return;
    setTip({ x: event.clientX - box.left, y: event.clientY - box.top, content });
  };
  const hide = () => setTip(null);
  const view = tip ? (
    <div className="bi-tip" style={{ left: tip.x, top: tip.y, transform: `translate(${tip.x > (host.current?.clientWidth ?? 0) / 2 ? "calc(-100% - 12px)" : "12px"}, -50%)` }}>
      {tip.content}
    </div>
  ) : null;
  return { host, show, hide, view };
}

function TipRow({ colour, label, value }: { colour?: string; label: ReactNode; value: ReactNode }) {
  return (
    <div className="bi-tip-row">
      {colour && <i style={{ background: colour }} />}
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}

const isPicked = (picked: Common["picked"], key: string, value: unknown) =>
  !picked || picked.key !== key || picked.values.some((v) => v === value || (v instanceof Object && JSON.stringify(v) === JSON.stringify(value)));

function shorten(text: string, room: number): string {
  const fits = Math.max(3, Math.floor(room / CHAR));
  return text.length > fits ? `${text.slice(0, Math.max(2, fits - 1))}…` : text;
}

function Legend({ items, onPick }: { items: { label: string; colour: string; value?: unknown; extra?: string }[]; onPick?: (value: unknown) => void }) {
  if (items.length < 2) return null;
  return (
    <div className="legend bi-legend">
      {items.map((item, i) => (
        <span key={i} className={onPick && item.value !== undefined ? "pickable" : undefined} onClick={onPick && item.value !== undefined ? () => onPick(item.value) : undefined}>
          <i style={{ background: item.colour }} />
          {item.label}
          {item.extra && <b className="num">&nbsp;{item.extra}</b>}
        </span>
      ))}
    </div>
  );
}

/** A series' values in the format of the measure they are (the first one when colour splits it). */
function seriesFormat(shaped: Shaped, s: SeriesData): (v: unknown) => string {
  const format = (shaped.measures.find((m) => m.key === s.key) ?? shaped.measures[0])?.format;
  return (v) => formatNumber(v, format);
}

/** A column's values in its format. */
function columnFormat(column: ResultColumn | null | undefined): (v: unknown) => string {
  return (v) => formatNumber(v, column?.format);
}

/** An axis' ticks in the column's format, all written alike (0, 50K, 100K). */
function tickFormat(column: ResultColumn | null | undefined, ticks: number[]): (v: unknown) => string {
  const scale = Math.max(0, ...ticks.map((t) => Math.abs(t)));
  return (v) => formatNumber(v, column?.format, true, scale);
}

/** Reference lines across the value axis: along "y" they run across the chart (labels at the right
    end), along "x" up and down it (horizontal bars; labels at the top). */
/** Room to keep right of a chart for its lines' labels, so they sit beside the lines' ends and
    never on the data (none on a narrow chart: the labels go inside). */
function refRoom(drawn: DrawnLine[], width: number): number {
  if (!drawn.length || width < 360) return 0;
  return Math.min(130, Math.max(...drawn.map((d) => d.text.length)) * CHAR + 12);
}

function RefLines({ drawn, scale, along, from, to, edge, animate, outside = false }: { drawn: DrawnLine[]; scale: (v: number) => number; along: "x" | "y"; from: number; to: number; edge: number; animate: boolean; outside?: boolean }) {
  if (!drawn.length) return null;
  const colour = (d: DrawnLine) => (d.target ? "var(--signal)" : d.colour ?? "var(--ink)");
  const at = drawn.map((d) => scale(d.at));
  // across: beside the line's end (outside) or just above it, below when there is no room above,
  // kept apart; up and down: labels in rows when close
  const labelY = along === "y" ? spreadLabels(at.map((y) => (outside ? y + 4 : y - 5 < 11 ? y + 13 : y - 5)), 13, 10, edge - 2) : [];
  const rows: number[] = [];
  if (along === "x") {
    const ends: number[] = [];
    drawn.forEach((d, i) => {
      const left = at[i]!;
      let row = ends.findIndex((end) => end < left - 4);
      if (row < 0) row = ends.length;
      ends[row] = left + d.text.length * CHAR + 10;
      rows.push(row);
    });
  }
  return (
    <motion.g className="bi-ref" pointerEvents="none" initial={animate ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ delay: animate ? 0.45 : 0, duration: 0.4 }}>
      {drawn.map((d, i) => {
        const p = at[i]!;
        const stroke = colour(d);
        if (along === "y") {
          return (
            <g key={d.key} data-ref={d.target ? "target" : "stat"}>
              <line x1={from} x2={to} y1={p} y2={p} stroke={stroke} strokeWidth={1.5} strokeDasharray={d.target ? undefined : "5 4"} />
              <text className="bi-ref-label" x={outside ? to + 6 : to} y={labelY[i]} textAnchor={outside ? "start" : "end"} style={{ fill: stroke }}>{d.text}</text>
            </g>
          );
        }
        const wide = d.text.length * CHAR + 8;
        const flip = p + wide > edge;
        return (
          <g key={d.key} data-ref={d.target ? "target" : "stat"}>
            <line x1={p} x2={p} y1={from} y2={to} stroke={stroke} strokeWidth={1.5} strokeDasharray={d.target ? undefined : "5 4"} />
            <text className="bi-ref-label" x={flip ? p - 4 : p + 4} y={from + 10 + rows[i]! * 13} textAnchor={flip ? "end" : "start"} style={{ fill: stroke }}>{d.text}</text>
          </g>
        );
      })}
    </motion.g>
  );
}

// ------------------------------------------------------------------------------------- bars

function categoryAxisRoom(labels: string[]) {
  return Math.min(160, Math.max(40, Math.max(0, ...labels.map((l) => l.length)) * CHAR + 12));
}

function Bars({ shaped, options, width, height, onPick, picked, animate }: Common & { shaped: Shaped; options: ChartSpec["options"] }) {
  const tip = useTip();
  const { categories, series, axis, split } = shaped;
  const stacked = Boolean(options?.stacked || options?.percent) && series.length > 1;
  const percent = Boolean(options?.percent) && series.length > 1;
  const binned = Boolean(axis?.bin);
  const labels = categories.map((c) => c.label);
  const horizontal = options?.horizontal ?? (!binned && axis?.type !== "date" && !(axis?.time && TIME_PARTS.includes(axis.time)) && (categories.length > 14 || (categories.length > 6 && Math.max(0, ...labels.map((l) => l.length)) * CHAR > width / categories.length)));
  const totals = categories.map((_, i) => series.reduce((a, s) => a + Math.abs(s.values[i] ?? 0), 0));
  const value = (s: number, i: number) => {
    const v = series[s]!.values[i] ?? 0;
    return percent ? (totals[i] ? v / totals[i]! : 0) : v;
  };
  // lines across a 100% chart would all say 100%: they are left out there
  const drawn = percent
    ? []
    : referenceLines(
        options?.lines,
        stacked
          ? [{ values: categories.map((_, i) => series.reduce((a, _s, si) => a + value(si, i), 0)), format: columnFormat(shaped.measures[0]) }]
          : series.map((s) => ({ values: s.values, colour: s.colour, format: seriesFormat(shaped, s) })),
      );
  const extents: number[] = drawn.map((d) => d.at);
  categories.forEach((_, i) => {
    if (stacked) {
      let pos = 0;
      let neg = 0;
      series.forEach((_s, s) => {
        const v = value(s, i);
        if (v >= 0) pos += v;
        else neg += v;
      });
      extents.push(pos, neg);
    } else series.forEach((_s, s) => extents.push(value(s, i)));
  });
  const [lo, hi] = percent ? [0, 1] : niceDomain(extents);
  const ticks = niceTicks(lo, hi, horizontal ? 4 : Math.max(2, Math.min(5, Math.floor(height / 50))));
  const valueTick = tickFormat(shaped.measures[0], ticks);
  const fmtTick = (v: number) => (percent ? `${Math.round(v * 100)}%` : valueTick(v));
  const legend = series.length > 1 ? series.map((s) => ({ label: s.name, colour: s.colour, value: s.value })) : [];
  const pickSplit = split && onPick ? (v: unknown) => onPick({ column: split, value: v }) : undefined;
  const legendH = legend.length ? 26 : 0;
  const H = Math.max(80, height - legendH);
  const show = (event: React.MouseEvent, i: number) =>
    tip.show(
      event,
      <>
        <div className="bi-tip-title">{categories[i]!.label}</div>
        {series.map((s, si) => (
          <TipRow key={s.key} colour={series.length > 1 ? s.colour : undefined} label={s.name} value={s.values[i] === null ? "–" : `${seriesFormat(shaped, s)(s.values[i])}${percent && totals[i] ? ` (${Math.round((value(si, i)) * 100)}%)` : ""}`} />
        ))}
      </>,
    );
  const pick = (i: number) => axis && onPick && onPick({ column: axis, value: categories[i]!.value });
  const faded = (i: number, s: number) => !(axis ? isPicked(picked, axis.key, categories[i]!.value) : true) || !(split ? isPicked(picked, split.key, series[s]!.value) : true);

  if (horizontal) {
    const left = categoryAxisRoom(labels);
    const P = { l: left, r: 16, t: 6, b: 22 };
    const band = Math.max(16, Math.min(34, (H - P.t - P.b) / Math.max(1, categories.length)));
    const innerH = band * categories.length;
    const totalH = innerH + P.t + P.b;
    const sx = (v: number) => P.l + ((v - lo) / (hi - lo || 1)) * (width - P.l - P.r);
    const groupGap = band * 0.24;
    const barH = stacked || series.length === 1 ? band - groupGap : (band - groupGap) / series.length;
    return (
      <div ref={tip.host} className="bi-chart-box">
        <div className="bi-scroll" style={{ height: H }}>
          <svg className="chart" width={width} height={totalH} onMouseLeave={tip.hide}>
            {ticks.map((t) => (
              <g key={t}>
                <line className="gridline" x1={sx(t)} x2={sx(t)} y1={P.t} y2={P.t + innerH} />
                <text x={sx(t)} y={P.t + innerH + 14} textAnchor="middle">{fmtTick(t)}</text>
              </g>
            ))}
            <line className="axis" x1={sx(0)} x2={sx(0)} y1={P.t} y2={P.t + innerH} />
            {categories.map((c, i) => {
              const y = P.t + i * band + groupGap / 2;
              let pos = 0;
              let neg = 0;
              return (
                <g key={i} className={onPick ? "pickable" : undefined} onMouseMove={(e) => show(e, i)} onClick={() => pick(i)}>
                  <rect x={0} y={P.t + i * band} width={width} height={band} fill="transparent" />
                  <text x={P.l - 8} y={y + (band - groupGap) / 2 + 3.5} textAnchor="end" className="bi-cat">{shorten(c.label, P.l - 12)}</text>
                  {series.map((s, si) => {
                    const v = value(si, i);
                    let x0: number;
                    let x1: number;
                    if (stacked && v >= 0) {
                      x0 = pos;
                      pos += v;
                      x1 = pos;
                    } else if (stacked) {
                      x1 = neg;
                      neg += v;
                      x0 = neg;
                    } else [x0, x1] = [Math.min(0, v), Math.max(0, v)];
                    const by = stacked || series.length === 1 ? y : y + si * barH;
                    return (
                      <motion.rect
                        key={s.key}
                        x={sx(x0)}
                        y={by}
                        width={Math.max(v ? 1 : 0, sx(x1) - sx(x0))}
                        height={Math.max(1, barH - (stacked ? 0 : 1))}
                        rx={Math.min(5, barH / 3)}
                        fill={s.colour}
                        opacity={faded(i, si) ? 0.25 : 1}
                        style={{ transformBox: "fill-box", transformOrigin: v < 0 ? "right" : "left" }}
                        initial={animate ? { scaleX: 0 } : false}
                        animate={{ scaleX: 1 }}
                        transition={{ delay: Math.min(0.5, i * 0.025), duration: 0.6, ease: EASE }}
                      />
                    );
                  })}
                </g>
              );
            })}
            <RefLines drawn={drawn} scale={sx} along="x" from={P.t} to={P.t + innerH} edge={width - P.r} animate={animate} />
          </svg>
        </div>
        <Legend items={legend} onPick={pickSplit} />
        {tip.view}
      </div>
    );
  }

  const left = Math.max(...ticks.map((t) => fmtTick(t).length)) * CHAR + 14;
  const room = refRoom(drawn, width);
  const P = { l: left, r: 10 + room, t: 10, b: 24 };
  const innerW = width - P.l - P.r;
  const band = innerW / Math.max(1, categories.length);
  const groupGap = binned ? Math.min(2, band * 0.1) : band * Math.min(0.36, 0.18 + 2 / Math.max(4, categories.length));
  const sy = (v: number) => H - P.b - ((v - lo) / (hi - lo || 1)) * (H - P.t - P.b);
  const barW = stacked || series.length === 1 ? band - groupGap : (band - groupGap) / series.length;
  const every = Math.max(1, Math.ceil((Math.max(...labels.map((l) => Math.min(l.length, 16))) * CHAR + 10) / band));
  return (
    <div ref={tip.host} className="bi-chart-box">
      <svg className="chart" width={width} height={H} onMouseLeave={tip.hide}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="gridline" x1={P.l} x2={width - P.r} y1={sy(t)} y2={sy(t)} />
            <text x={P.l - 7} y={sy(t) + 3} textAnchor="end">{fmtTick(t)}</text>
          </g>
        ))}
        <line className="axis" x1={P.l} x2={width - P.r} y1={sy(0)} y2={sy(0)} />
        {categories.map((c, i) => {
          const x = P.l + i * band + groupGap / 2;
          let pos = 0;
          let neg = 0;
          return (
            <g key={i} className={onPick ? "pickable" : undefined} onMouseMove={(e) => show(e, i)} onClick={() => pick(i)}>
              <rect x={P.l + i * band} y={P.t} width={band} height={H - P.t - P.b} fill="transparent" />
              {series.map((s, si) => {
                const v = value(si, i);
                let y0: number;
                let y1: number;
                if (stacked && v >= 0) {
                  y0 = pos;
                  pos += v;
                  y1 = pos;
                } else if (stacked) {
                  y1 = neg;
                  neg += v;
                  y0 = neg;
                } else [y0, y1] = [Math.min(0, v), Math.max(0, v)];
                const bx = stacked || series.length === 1 ? x : x + si * barW;
                const w = Math.max(1, barW - (stacked || series.length === 1 ? 0 : 1));
                return (
                  <motion.rect
                    key={s.key}
                    x={bx}
                    y={sy(y1)}
                    width={w}
                    height={Math.max(v ? 1 : 0, sy(y0) - sy(y1))}
                    rx={binned ? 2 : Math.min(6, w / 3)}
                    fill={s.colour}
                    opacity={faded(i, si) ? 0.25 : 1}
                    style={{ transformBox: "fill-box", transformOrigin: v < 0 ? "top" : "bottom" }}
                    initial={animate ? { scaleY: 0 } : false}
                    animate={{ scaleY: 1 }}
                    transition={{ delay: Math.min(0.5, i * 0.025), type: "spring", stiffness: 170, damping: 22 }}
                  />
                );
              })}
              {binned
                ? (i % every === 0) && <text x={P.l + i * band} y={H - P.b + 14} textAnchor="middle">{columnFormat(axis)(c.value)}</text>
                : (i % every === 0) && <text x={P.l + (i + 0.5) * band} y={H - P.b + 14} textAnchor="middle" className="bi-cat">{shorten(c.label, band * every - 6)}</text>}
            </g>
          );
        })}
        <RefLines drawn={drawn} scale={sy} along="y" from={P.l} to={width - P.r} edge={H - P.b} animate={animate} outside={room > 0} />
      </svg>
      <Legend items={legend} onPick={pickSplit} />
      {tip.view}
    </div>
  );
}

// ----------------------------------------------------------------------------- lines and areas

function linePath(points: [number, number][]): string {
  return points.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("");
}

function Lines({ shaped: given, area, options, width, height, onPick, picked, animate }: Common & { shaped: Shaped; area: boolean; options: ChartSpec["options"] }) {
  const tip = useTip();
  const [hover, setHover] = useState<number | null>(null);
  const timeAxis = given.axis?.type === "date" && !(given.axis.time && TIME_PARTS.includes(given.axis.time));
  const numericAxis = (given.axis?.type === "integer" || given.axis?.type === "number") && !(given.axis.time && TIME_PARTS.includes(given.axis.time));
  const shaped = timeAxis || numericAxis ? placedOnly(given) : given;
  const { categories, series, axis, split } = shaped;
  const stacked = area && series.length > 1 && options?.stacked !== false;
  const positions = categories.map((c, i) => (timeAxis ? Date.parse(String(c.value)) : numericAxis && typeof c.value === "number" ? c.value : i));
  const continuous = (timeAxis || numericAxis) && positions.every((p) => Number.isFinite(p));
  const xs = continuous ? positions : categories.map((_, i) => i);
  const stackTop = categories.map(() => 0);
  const layers = series.map((s) =>
    s.values.map((v, i) => {
      if (!stacked) return [0, v] as [number, number | null];
      const base = stackTop[i]!;
      stackTop[i] = base + (v ?? 0);
      return [base, base + (v ?? 0)] as [number, number | null];
    }),
  );
  const values = layers.flatMap((l) => l.flatMap(([a, b]) => (b === null ? [] : [a, b])));
  const drawn = referenceLines(
    options?.lines,
    stacked
      ? [{ values: stackTop, format: columnFormat(shaped.measures[0]) }]
      : series.map((s) => ({ values: s.values, colour: s.colour, format: seriesFormat(shaped, s) })),
  );
  const [lo, hi] = niceDomain([...values, ...drawn.map((d) => d.at)], area);
  const legend = series.length > 1 ? series.map((s) => ({ label: s.name, colour: s.colour, value: s.value })) : [];
  const legendH = legend.length ? 26 : 0;
  const H = Math.max(80, height - legendH);
  const ticks = niceTicks(lo, hi, Math.max(2, Math.min(5, Math.floor(H / 50))));
  const yFormat = tickFormat(shaped.measures[0], ticks);
  const left = Math.max(...ticks.map((t) => yFormat(t).length)) * CHAR + 14;
  const room = refRoom(drawn, width);
  const P = { l: left, r: 14 + room, t: 10, b: 24 };
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const sx = (v: number) => (x1 === x0 ? (width + P.l - P.r) / 2 : P.l + ((v - x0) / (x1 - x0)) * (width - P.l - P.r));
  const sy = (v: number) => H - P.b - ((v - lo) / (hi - lo || 1)) * (H - P.t - P.b);
  const labelRoom = Math.max(...categories.map((c) => Math.min(c.label.length, 14))) * CHAR + 14;
  // labels where they fit, left to right, so uneven dates never overlap
  const shownLabels = new Set<number>();
  let lastEdge = -Infinity;
  xs.forEach((v, i) => {
    const px = sx(v);
    if (px - labelRoom / 2 >= lastEdge && px + labelRoom / 2 <= width + 6) {
      shownLabels.add(i);
      lastEdge = px + labelRoom / 2;
    }
  });
  const numericTicks = continuous && numericAxis ? niceTicks(x0, x1, Math.max(2, Math.floor((width - P.l - P.r) / 90))) : null;
  const draw = animate ? { initial: { pathLength: 0 }, animate: { pathLength: 1 }, transition: { duration: 0.9, ease: EASE } } : {};
  const nearest = (clientX: number, box: DOMRect) => {
    const px = clientX - box.left;
    let best = 0;
    xs.forEach((v, i) => {
      if (Math.abs(sx(v) - px) < Math.abs(sx(xs[best]!) - px)) best = i;
    });
    return best;
  };
  return (
    <div ref={tip.host} className="bi-chart-box">
      <svg
        className={`chart ${onPick ? "pickable" : ""}`}
        width={width}
        height={H}
        onMouseMove={(e) => {
          const i = nearest(e.clientX, e.currentTarget.getBoundingClientRect());
          setHover(i);
          tip.show(
            e,
            <>
              <div className="bi-tip-title">{categories[i]?.label}</div>
              {series.map((s) => (
                <TipRow key={s.key} colour={series.length > 1 ? s.colour : undefined} label={s.name} value={seriesFormat(shaped, s)(s.values[i])} />
              ))}
            </>,
          );
        }}
        onMouseLeave={() => {
          setHover(null);
          tip.hide();
        }}
        onClick={() => hover !== null && axis && onPick?.({ column: axis, value: categories[hover]!.value })}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="gridline" x1={P.l} x2={width - P.r} y1={sy(t)} y2={sy(t)} />
            <text x={P.l - 7} y={sy(t) + 3} textAnchor="end">{yFormat(t)}</text>
          </g>
        ))}
        <line className="axis" x1={P.l} x2={width - P.r} y1={H - P.b} y2={H - P.b} />
        {numericTicks
          ? numericTicks.map((t) => <text key={t} x={sx(t)} y={H - P.b + 14} textAnchor="middle">{tickFormat(axis, numericTicks)(t)}</text>)
          : categories.map((c, i) => (shownLabels.has(i) ? <text key={i} x={sx(xs[i]!)} y={H - P.b + 14} textAnchor="middle" className="bi-cat">{shorten(c.label, labelRoom)}</text> : null))}
        {[...series].map((s, si) => ({ s, si })).reverse().map(({ s, si }) => {
          const pts = layers[si]!.map(([, top], i) => (top === null ? null : ([sx(xs[i]!), sy(top)] as [number, number])));
          const segments: [number, number][][] = [];
          let current: [number, number][] = [];
          pts.forEach((p) => {
            if (p) current.push(p);
            else if (current.length) {
              segments.push(current);
              current = [];
            }
          });
          if (current.length) segments.push(current);
          const fade = split ? !isPicked(picked, split.key, s.value) : false;
          return (
            <g key={s.key} opacity={fade ? 0.25 : 1}>
              {area &&
                segments.map((seg, k) => {
                  const startIndex = pts.indexOf(seg[0]!);
                  const bases = seg.map((_, j) => sy(layers[si]![startIndex + j]![0]));
                  const d = `${linePath(seg)}L${seg.map((p, j) => `${p[0].toFixed(1)},${bases[j]!.toFixed(1)}`).reverse().join("L")}Z`;
                  return <motion.path key={k} d={d} fill={s.colour} fillOpacity={stacked ? 0.55 : 0.2} initial={animate ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ delay: 0.3, duration: 0.5 }} />;
                })}
              {segments.map((seg, k) => (
                <motion.path key={k} d={linePath(seg)} fill="none" stroke={s.colour} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" {...draw} />
              ))}
              {categories.length <= 40 && !stacked &&
                pts.map((p, i) => (p ? <circle key={i} cx={p[0]} cy={p[1]} r={2.6} fill="var(--sheet)" stroke={s.colour} strokeWidth={1.6} opacity={axis && !isPicked(picked, axis.key, categories[i]!.value) ? 0.3 : 1} /> : null))}
            </g>
          );
        })}
        <RefLines drawn={drawn} scale={sy} along="y" from={P.l} to={width - P.r} edge={H - P.b} animate={animate} outside={room > 0} />
        {hover !== null && xs[hover] !== undefined && (
          <g pointerEvents="none">
            <line x1={sx(xs[hover]!)} x2={sx(xs[hover]!)} y1={P.t} y2={H - P.b} stroke="var(--rule-strong)" />
            {series.map((s, si) => {
              const top = layers[si]![hover]![1];
              return top === null ? null : <circle key={s.key} cx={sx(xs[hover]!)} cy={sy(top)} r={4} fill={s.colour} stroke="var(--sheet)" strokeWidth={2} />;
            })}
          </g>
        )}
      </svg>
      <Legend items={legend} onPick={split && onPick ? (v) => onPick({ column: split, value: v }) : undefined} />
      {tip.view}
    </div>
  );
}

// ------------------------------------------------------------------------------------ scatter

function ScatterPlot({ result, options, width, height, onPick, picked, animate }: Common & { result: ChartResult; options: ChartSpec["options"] }) {
  const tip = useTip();
  const shaped = useMemo(() => shapePoints(result), [result]);
  const { points, groups, x, y, colour, size } = shaped;
  const legend = groups.map((g) => ({ label: g.label, colour: g.colour, value: g.value }));
  const legendH = legend.length > 1 ? 26 : 0;
  const H = Math.max(80, height - legendH);
  const fx = columnFormat(x);
  const fy = columnFormat(y);
  const drawn = referenceLines(options?.lines, [{ values: points.map((p) => p.y), format: fy }]);
  const [ylo, yhi] = niceDomain([...points.map((p) => p.y), ...drawn.map((d) => d.at)], false);
  const [xlo, xhi] = niceDomain(points.map((p) => p.x), false);
  const yt = niceTicks(ylo, yhi, Math.max(2, Math.min(5, Math.floor(H / 50))));
  const yTick = tickFormat(y, yt);
  const left = Math.max(...yt.map((t) => yTick(t).length)) * CHAR + 14;
  const room = refRoom(drawn, width);
  const P = { l: left, r: 14 + room, t: 10, b: 34 };
  const xt = niceTicks(xlo, xhi, Math.max(2, Math.floor((width - P.l - P.r) / 90)));
  const sx = (v: number) => P.l + ((v - xlo) / (xhi - xlo || 1)) * (width - P.l - P.r);
  const sy = (v: number) => H - P.b - ((v - ylo) / (yhi - ylo || 1)) * (H - P.t - P.b);
  const sizes = points.map((p) => p.size ?? 0);
  const smax = Math.max(1e-12, ...sizes.map(Math.abs));
  const radius = (s: number | null) => (size ? 3 + Math.sqrt(Math.abs(s ?? 0) / smax) * 11 : points.length > 2000 ? 2 : 3.2);
  const details = result.columns.map((c, i) => ({ c, i })).filter(({ c }) => c.key.startsWith("d"));
  const reduced = useReducedMotion();
  const fewEnough = animate && !reduced && points.length <= 600;
  return (
    <div ref={tip.host} className="bi-chart-box">
      <svg className="chart" width={width} height={H} onMouseLeave={tip.hide}>
        {yt.map((t) => (
          <g key={t}>
            <line className="gridline" x1={P.l} x2={width - P.r} y1={sy(t)} y2={sy(t)} />
            <text x={P.l - 7} y={sy(t) + 3} textAnchor="end">{yTick(t)}</text>
          </g>
        ))}
        {xt.map((t) => (
          <text key={t} x={sx(t)} y={H - P.b + 14} textAnchor="middle">{tickFormat(x, xt)(t)}</text>
        ))}
        <line className="axis" x1={P.l} x2={width - P.r} y1={H - P.b} y2={H - P.b} />
        <text x={(width + P.l) / 2} y={H - 4} textAnchor="middle">{x?.label}</text>
        <text x={P.l + 4} y={P.t + 8}>{y?.label}</text>
        {points.map((p, i) => {
          const fade = colour?.role === "dimension" && !isPicked(picked, "color", p.group);
          return (
            <motion.circle
              key={i}
              cx={sx(p.x)}
              cy={sy(p.y)}
              r={radius(p.size)}
              fill={p.colour}
              fillOpacity={fade ? 0.12 : size ? 0.45 : 0.6}
              stroke={size ? p.colour : "none"}
              strokeOpacity={0.8}
              className={onPick && colour?.role === "dimension" ? "pickable" : undefined}
              initial={fewEnough ? { opacity: 0 } : false}
              animate={{ opacity: 1 }}
              transition={{ delay: fewEnough ? (i / points.length) * 0.5 : 0, duration: 0.2 }}
              onMouseMove={(e) =>
                tip.show(
                  e,
                  <>
                    {colour && <div className="bi-tip-title">{colour.role === "dimension" ? valueLabel(p.group, colour) : `${colour.label}: ${columnFormat(colour)(p.row[result.columns.indexOf(colour)])}`}</div>}
                    <TipRow label={x?.label} value={fx(p.x)} />
                    <TipRow label={y?.label} value={fy(p.y)} />
                    {size && <TipRow label={size.label} value={columnFormat(size)(p.size)} />}
                    {details.map(({ c, i: di }) => <TipRow key={c.key} label={c.label} value={valueLabel(p.row[di], c)} />)}
                  </>,
                )
              }
              onClick={() => colour?.role === "dimension" && onPick?.({ column: colour, value: p.group })}
            />
          );
        })}
        <RefLines drawn={drawn} scale={sy} along="y" from={P.l} to={width - P.r} edge={H - P.b} animate={animate} outside={room > 0} />
      </svg>
      <Legend items={legend} onPick={colour?.role === "dimension" && onPick ? (v) => onPick({ column: colour, value: v }) : undefined} />
      {tip.view}
    </div>
  );
}

// -------------------------------------------------------------------------------------- donut

function arc(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const sweep = a1 - a0;
  if (sweep >= Math.PI * 2 - 1e-6) a1 = a0 + Math.PI * 2 - 1e-4;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const p = (r: number, a: number) => `${(cx + r * Math.sin(a)).toFixed(2)},${(cy - r * Math.cos(a)).toFixed(2)}`;
  return `M${p(r1, a0)}A${r1},${r1} 0 ${large} 1 ${p(r1, a1)}L${p(r0, a1)}A${r0},${r0} 0 ${large} 0 ${p(r0, a0)}Z`;
}

function Donut({ result, options, width, height, onPick, picked, animate }: Common & { result: ChartResult; options: ChartSpec["options"] }) {
  const tip = useTip();
  const [hover, setHover] = useState<number | null>(null);
  const { slices, measure, category } = useMemo(() => shapeSlices(result), [result]);
  const total = slices.reduce((a, s) => a + s.amount, 0);
  const side = width >= 360 && width > height * 1.3;
  const size = Math.max(80, Math.min(side ? width * 0.55 : width, side ? height : height - Math.min(slices.length, 6) * 20 - 10) - 8);
  const r1 = size / 2;
  const r0 = options?.donut === false ? 0 : r1 * 0.62;
  let angle = 0;
  const shown = hover !== null ? slices[hover] : null;
  return (
    <div ref={tip.host} className={`bi-chart-box bi-donut ${side ? "side" : ""}`}>
      <svg width={size} height={size} className="chart" onMouseLeave={() => { setHover(null); tip.hide(); }}>
        {slices.map((s, i) => {
          const a0 = angle;
          angle += (s.amount / (total || 1)) * Math.PI * 2;
          const fade = category && !s.other && !isPicked(picked, category.key, s.value);
          return (
            <motion.path
              key={i}
              d={arc(r1, r1, r0, hover === i ? r1 : r1 - 3, a0 + 0.006, angle - 0.006)}
              fill={s.colour}
              opacity={fade ? 0.25 : 1}
              className={onPick && !s.other ? "pickable" : undefined}
              initial={animate ? { opacity: 0, scale: 0.92 } : false}
              animate={{ opacity: fade ? 0.25 : 1, scale: 1 }}
              style={{ transformOrigin: `${r1}px ${r1}px` }}
              transition={{ delay: Math.min(0.5, i * 0.05), duration: 0.45, ease: EASE }}
              onMouseMove={(e) => {
                setHover(i);
                tip.show(e, <TipRow colour={s.colour} label={s.label} value={`${columnFormat(measure)(s.amount)} · ${Math.round((s.amount / (total || 1)) * 100)}%`} />);
              }}
              onClick={() => category && !s.other && onPick?.({ column: category, value: s.value })}
            />
          );
        })}
        {r0 > 30 && (
          <foreignObject x={r1 - r0} y={r1 - 26} width={r0 * 2} height={52}>
            <div className="bi-donut-centre">
              <div className="figure" style={{ fontSize: Math.max(14, Math.min(30, r0 / 2.6)) }}>{figure(columnFormat(measure)(shown ? shown.amount : total))}</div>
              <div className="faint ellipsis">{shown ? shown.label : measure?.agg === "sum" || measure?.agg === "count" ? "Total" : measure?.label}</div>
            </div>
          </foreignObject>
        )}
      </svg>
      <ul className="bi-donut-legend">
        {slices.slice(0, side ? 12 : 6).map((s, i) => (
          <li key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} className={onPick && !s.other ? "pickable" : undefined} onClick={() => category && !s.other && onPick?.({ column: category, value: s.value })}>
            <i style={{ background: s.colour }} />
            <span className="ellipsis">{s.label}</span>
            <b className="num">{Math.round((s.amount / (total || 1)) * 100)}%</b>
          </li>
        ))}
      </ul>
      {tip.view}
    </div>
  );
}

// ------------------------------------------------------------------------------------ heatmap

function HeatGrid({ result, width, height, onPick, picked, animate }: Common & { result: ChartResult }) {
  const tip = useTip();
  const heat = useMemo(() => shapeHeat(result), [result]);
  const { rows, columns, matrix, present, measure, rowColumn, columnColumn } = heat;
  const left = categoryAxisRoom(rows.map((r) => r.label));
  const top = 8;
  const bottomRoom = 24;
  const cw = Math.max(8, (width - left - 8) / Math.max(1, columns.length));
  const ch = Math.max(10, Math.min(48, (height - top - bottomRoom) / Math.max(1, rows.length)));
  const flat = matrix.flatMap((r, i) => r.filter((_, j) => present[i]![j]));
  const lo = Math.min(0, ...flat);
  const hi = Math.max(...flat, 1e-12);
  const shade = (v: number) => {
    const t = hi === lo ? 1 : (v - lo) / (hi - lo);
    return `color-mix(in srgb, var(--c-blue) ${Math.round(8 + 87 * t)}%, var(--sheet-2))`;
  };
  const every = Math.max(1, Math.ceil((Math.max(...columns.map((c) => Math.min(c.label.length, 12))) * CHAR + 8) / cw));
  const totalH = top + rows.length * ch + bottomRoom;
  return (
    <div ref={tip.host} className="bi-chart-box">
      <div className="bi-scroll" style={{ height }}>
        <svg className="chart" width={width} height={totalH} onMouseLeave={tip.hide}>
          {rows.map((r, i) => (
            <text key={i} x={left - 8} y={top + i * ch + ch / 2 + 3.5} textAnchor="end" className="bi-cat">{shorten(r.label, left - 12)}</text>
          ))}
          {columns.map((c, j) => (j % every === 0 ? <text key={j} x={left + j * cw + cw / 2} y={top + rows.length * ch + 15} textAnchor="middle" className="bi-cat">{shorten(c.label, cw * every - 4)}</text> : null))}
          {rows.map((r, i) =>
            columns.map((c, j) => {
              const has = present[i]![j];
              const v = matrix[i]![j]!;
              const strong = has && (v - lo) / (hi - lo || 1) > 0.55;
              const fade = (columnColumn && !isPicked(picked, columnColumn.key, c.value)) || (rowColumn && !isPicked(picked, rowColumn.key, r.value));
              return (
                <g key={`${i}-${j}`} className={onPick ? "pickable" : undefined} opacity={fade ? 0.3 : 1}
                  onMouseMove={(e) => tip.show(e, <><div className="bi-tip-title">{r.label} · {c.label}</div><TipRow label={measure?.label} value={has ? columnFormat(measure)(v) : "–"} /></>)}
                  onClick={() => columnColumn && onPick?.({ column: columnColumn, value: c.value })}
                >
                  <motion.rect
                    x={left + j * cw + 1}
                    y={top + i * ch + 1}
                    width={cw - 2}
                    height={ch - 2}
                    rx={Math.min(6, Math.min(cw, ch) / 5)}
                    fill={has ? shade(v) : "var(--sheet-2)"}
                    initial={animate ? { opacity: 0 } : false}
                    animate={{ opacity: 1 }}
                    transition={{ delay: Math.min(0.6, (i + j) * 0.02), duration: 0.3 }}
                  />
                  {has && cw > 34 && ch > 16 && (
                    <text x={left + j * cw + cw / 2} y={top + i * ch + ch / 2 + 3.5} textAnchor="middle" style={{ fill: strong ? "#fff" : "var(--text-dim)", fontWeight: strong ? 600 : 400 }}>
                      {columnFormat(measure)(v)}
                    </text>
                  )}
                </g>
              );
            }),
          )}
        </svg>
      </div>
      {tip.view}
    </div>
  );
}

// -------------------------------------------------------------------------------------- table

function ResultTable({ result, height, onPick, picked }: Common & { result: ChartResult }) {
  const [sort, setSort] = useState<{ index: number; descending: boolean } | null>(null);
  const rows = useMemo(() => {
    if (!sort) return result.rows;
    const out = [...result.rows];
    out.sort((a, b) => {
      const x = a[sort.index];
      const y = b[sort.index];
      if (x === y) return 0;
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      const order = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return sort.descending ? -order : order;
    });
    return out;
  }, [result.rows, sort]);
  const tops = result.columns.map((c, i) => (c.role === "measure" ? Math.max(1e-12, ...result.rows.map((r) => Math.abs(typeof r[i] === "number" ? (r[i] as number) : 0))) : 0));
  return (
    <div className="bi-table table-wrap" style={{ maxHeight: height }}>
      <table>
        <thead>
          <tr>
            {result.columns.map((c, i) => (
              <th key={c.key} className={`sortable ${c.role === "measure" || c.type === "integer" || c.type === "number" ? "num" : ""}`} aria-sort={sort?.index === i ? (sort.descending ? "descending" : "ascending") : "none"}>
                <button onClick={() => setSort(sort?.index === i ? (sort.descending ? null : { index: i, descending: true }) : { index: i, descending: false })}>{c.label}</button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, 2000).map((row, r) => (
            <tr key={r}>
              {row.map((v, i) => {
                const c = result.columns[i]!;
                const measure = c.role === "measure" && typeof v === "number";
                const fade = c.role === "dimension" && !isPicked(picked, c.key, v);
                return (
                  <td key={i} className={`${measure || typeof v === "number" ? "num" : ""} ${v === null ? "cell-null" : ""} ${onPick && c.role === "dimension" ? "pickable" : ""}`} style={fade ? { opacity: 0.4 } : undefined} onClick={() => c.role === "dimension" && onPick?.({ column: c, value: v })}>
                    {measure && <span className="bi-cell-bar" style={{ width: `${(Math.abs(v as number) / tops[i]!) * 100}%` }} />}
                    <span className="bi-cell-text">{valueLabel(v, c)}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------------------------ numbers

function Kpis({ result, width, height }: Common & { result: ChartResult }) {
  const shaped = useMemo(() => shapeSeries(result), [result]);
  const trend = shaped.axis && shaped.categories.length > 1;
  const count = Math.max(1, shaped.series.length);
  const each = width / count;
  const big = Math.max(22, Math.min(64, Math.min(each / 5, height / (trend ? 3.4 : 2.4))));
  return (
    <div className="bi-kpis" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
      {shaped.series.map((s) => {
        const values = s.values;
        const last = [...values].reverse().find((v) => v !== null) ?? null;
        const lastIndex = values.lastIndexOf(last);
        const before = lastIndex > 0 ? [...values.slice(0, lastIndex)].reverse().find((v) => v !== null) ?? null : null;
        const change = trend && before !== null && last !== null && before !== 0 ? (last - before) / Math.abs(before) : null;
        const shown = trend ? last : values[0] ?? null;
        const finite = values.filter((v): v is number => v !== null);
        const lo = Math.min(...finite);
        const hi = Math.max(...finite);
        const sw = Math.max(60, each - 40);
        const sh = Math.max(20, Math.min(56, height * 0.22));
        const spark = trend && finite.length > 1 ? values.map((v, i) => (v === null ? null : [(i / (values.length - 1)) * sw, sh - ((v - lo) / (hi - lo || 1)) * (sh - 4) - 2] as [number, number])).filter((p): p is [number, number] => p !== null) : null;
        return (
          <div key={s.key} className="bi-kpi">
            {count > 1 && <div className="bi-kpi-label ellipsis">{s.name}</div>}
            <div className="figure bi-kpi-value" style={{ fontSize: big }}>{figure(seriesFormat(shaped, s)(shown))}</div>
            {trend && (
              <div className="bi-kpi-sub">
                {change !== null && <span className={change >= 0 ? "ok-text" : "error-text"}>{change >= 0 ? "▲" : "▼"} {Math.abs(change * 100).toFixed(1)}%</span>}
                <span className="faint">{shaped.categories[lastIndex]?.label}</span>
              </div>
            )}
            {spark && (
              <svg width={sw} height={sh} className="chart bi-spark">
                <path d={linePath(spark)} fill="none" stroke="var(--signal)" strokeWidth={1.8} strokeLinejoin="round" />
                <circle cx={spark.at(-1)![0]} cy={spark.at(-1)![1]} r={3} fill="var(--signal)" />
              </svg>
            )}
          </div>
        );
      })}
    </div>
  );
}

// -------------------------------------------------------------------------------------- chart

export function BiChart({
  spec,
  result,
  fields,
  onPick,
  picked,
  animate = true,
}: {
  spec: ChartSpec;
  result: ChartResult | null;
  fields?: Record<string, FieldInfo>;
  onPick?: (pick: Pick) => void;
  picked?: Common["picked"];
  animate?: boolean;
}) {
  const [ref, box] = useBox<HTMLDivElement>();
  const mark = resolveMark(spec, fields) as Exclude<Mark, "auto">;
  const problem = markProblem(mark, spec);
  const formatted = useMemo(() => (result ? withFormats(result, spec) : null), [result, spec]);
  const shaped = useMemo(() => (formatted ? shapeSeries(formatted) : null), [formatted]);
  const common: Common = { width: box.width, height: box.height, onPick, picked, animate };
  let body: ReactNode = null;
  if (!refsOf(spec).length) body = <p className="bi-empty">Click a field on the left, or drag it onto a shelf.</p>;
  else if (problem && spec.mark !== "auto") body = <p className="bi-empty">{problem}</p>;
  else if (!result) body = null;
  else if (!result.rows.length) body = <p className="bi-empty">No rows match the filters.</p>;
  else if (box.width > 0 && box.height > 0) {
    if (mark === "bar") body = <Bars {...common} shaped={shaped!} options={spec.options} />;
    else if (mark === "line" || mark === "area") body = <Lines {...common} shaped={shaped!} area={mark === "area"} options={spec.options} />;
    else if (mark === "scatter") body = <ScatterPlot {...common} result={formatted!} options={spec.options} />;
    else if (mark === "pie") body = <Donut {...common} result={formatted!} options={spec.options} />;
    else if (mark === "heatmap") body = <HeatGrid {...common} result={formatted!} />;
    else if (mark === "kpi") body = <Kpis {...common} result={formatted!} />;
    else body = <ResultTable {...common} result={formatted!} />;
  }
  return (
    <div ref={ref} className="bi-chart" data-mark={mark}>
      {body}
    </div>
  );
}

export { SERIES_COLOURS };

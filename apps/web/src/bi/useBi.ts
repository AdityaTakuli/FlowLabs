// Fields and results from the engine (core/bi.py). A data source's fields are asked once per session
// (forget() asks again); a chart runs a moment after its spec stops changing, and late answers to
// older specs are dropped.
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../context";
import type { Engine } from "../engine/engine";
import { refsOf, sourceKey, type ChartResult, type ChartSource, type ChartSpec, type FieldInfo, type Filter, type SourceFields } from "./spec";

const fieldCache = new Map<string, Promise<SourceFields>>();

// Charts on a database connection draw a snapshot; Refresh takes a new one and every chart on that
// data runs again.
const refreshed = new Map<string, number>();
const listeners = new Set<() => void>();

export async function refreshSource(engine: Engine, source: ChartSource): Promise<void> {
  await engine.call("bi.refresh", { source });
  const key = sourceKey(source);
  fieldCache.delete(key);
  refreshed.set(key, (refreshed.get(key) ?? 0) + 1);
  listeners.forEach((listen) => listen());
}

function useRefreshed(key: string): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listen = () => setTick((n) => n + 1);
    listeners.add(listen);
    return () => {
      listeners.delete(listen);
    };
  }, []);
  return refreshed.get(key) ?? 0;
}

export function loadFields(engine: Engine, source: ChartSource): Promise<SourceFields> {
  const key = sourceKey(source);
  let found = fieldCache.get(key);
  if (!found) {
    found = engine.call<SourceFields>("bi.fields", { source });
    found.catch(() => fieldCache.delete(key));
    fieldCache.set(key, found);
  }
  return found;
}

export function forgetFields(source?: ChartSource) {
  if (source) fieldCache.delete(sourceKey(source));
  else fieldCache.clear();
}

export function useFields(source: ChartSource | null): { data: SourceFields | null; error: string | null; byName: Record<string, FieldInfo> } {
  const { engine } = useApp();
  const key = source ? sourceKey(source) : "";
  const epoch = useRefreshed(key);
  const [state, setState] = useState<{ key: string; data: SourceFields | null; error: string | null }>({ key: "", data: null, error: null });
  useEffect(() => {
    if (!source || (!source.dataset_id && !source.sql)) return;
    let live = true;
    loadFields(engine, source).then(
      (data) => live && setState({ key, data, error: null }),
      (error: Error) => live && setState({ key, data: null, error: error.message }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key stands for the source
  }, [engine, key, epoch]);
  const current = state.key === key ? state : { data: null, error: null };
  const byName = useMemo(() => Object.fromEntries((current.data?.fields ?? []).map((f) => [f.name, f])), [current.data]);
  return { data: current.data, error: current.error, byName };
}

/** What the engine needs from a spec: the drawing options and title do not change the query. */
export function querySpec(spec: ChartSpec): Omit<ChartSpec, "options" | "title"> {
  const { options: _options, title: _title, ...rest } = spec;
  return rest;
}

/** The chart's result, and the spec to draw it with: the fields of the spec that made the result
    (while a new one runs) with the current mark, options and title, so a chart never draws a result
    on fields it was not made for. */
export function useChartResult(spec: ChartSpec | null, filters?: Filter[], delay = 140): { result: ChartResult | null; drawn: ChartSpec | null; error: string | null; loading: boolean } {
  const { engine } = useApp();
  const epoch = useRefreshed(spec ? sourceKey(spec.source) : "");
  // a chart with no fields yet has nothing to ask
  const payload = spec && (spec.source.dataset_id || spec.source.sql) && refsOf(spec).length ? JSON.stringify({ spec: querySpec(spec), filters: filters ?? [], epoch }) : null;
  const [state, setState] = useState<{ payload: string | null; result: ChartResult | null; error: string | null }>({ payload: null, result: null, error: null });
  const [loading, setLoading] = useState(false);
  const turn = useRef(0);
  useEffect(() => {
    if (!payload) return;
    const mine = ++turn.current;
    setLoading(true);
    const timer = setTimeout(() => {
      const { epoch: _epoch, ...params } = JSON.parse(payload) as { epoch: number };
      engine.call<ChartResult>("bi.query", params).then(
        (result) => {
          if (mine !== turn.current) return;
          setState({ payload, result, error: null });
          setLoading(false);
        },
        (error: Error) => {
          if (mine !== turn.current) return;
          setState((old) => ({ payload, result: old.result, error: error.message }));
          setLoading(false);
        },
      );
    }, delay);
    return () => clearTimeout(timer);
  }, [engine, payload, delay]);
  const drawn = useMemo(() => {
    if (!spec || !state.payload || !payload) return null;
    const made = (JSON.parse(state.payload) as { spec: ChartSpec }).spec;
    return { ...made, mark: spec.mark, options: spec.options, title: spec.title };
  }, [spec, state.payload, payload]);
  return { result: payload ? state.result : null, drawn, error: payload && state.payload === payload ? state.error : null, loading };
}

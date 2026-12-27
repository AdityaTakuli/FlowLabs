// A chart on a database connection draws a snapshot of its query: when it was taken, and Refresh.
import { useState } from "react";
import { useApp } from "../context";
import { Icon } from "../components/Icon";
import { Spinner } from "../components/ui";
import type { ChartSource, Snapshot } from "./spec";
import { refreshSource } from "./useBi";

export function snapshotTime(fetched: string): string {
  const when = new Date(fetched);
  if (Number.isNaN(when.getTime())) return "";
  const today = new Date().toDateString() === when.toDateString();
  return when.toLocaleString(undefined, today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function SnapshotNote({ source, snapshot, compact = false }: { source: ChartSource; snapshot: Snapshot; compact?: boolean }) {
  const { engine, fail } = useApp();
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setBusy(true);
    try {
      await refreshSource(engine, source);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  const title = `${snapshot.rows.toLocaleString()} rows from ${source.label ?? "the database"}${snapshot.capped ? " (the query has more: a chart keeps the first ones)" : ""}, taken ${snapshotTime(snapshot.fetched)} in ${snapshot.seconds}s`;
  return (
    <span className="bi-snapshot" title={title}>
      {!compact && (
        <span>
          Snapshot {snapshotTime(snapshot.fetched)}
          {snapshot.capped ? `, first ${snapshot.rows.toLocaleString()} rows` : ""}
        </span>
      )}
      <button className="ghost small" onClick={() => void refresh()} disabled={busy} aria-label={`Refresh the data from ${source.label ?? "the database"}`}>
        {busy ? <Spinner /> : <Icon name="refresh" size={12} />} {compact ? "" : "Refresh"}
      </button>
    </span>
  );
}

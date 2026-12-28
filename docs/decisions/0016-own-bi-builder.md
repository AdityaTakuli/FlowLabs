# 0016 — Our own BI builder, with DuckDB doing the grouping

**Status:** accepted · 2026-12-27

## Context
FlowLabs should cover SQL, spreadsheets, BI and ML in one app. The BI part needs a Tableau-like way
to make charts by dragging fields, dashboards that hold several of them, and filters across charts.
Embedding Graphic Walker (Apache 2.0) would have been quicker. But it has its own look, its own
state format and its own computation layer, and the AI panel could not drive it well.

## Decision
- **Build the builder ourselves.** Shelves (X, Y, Colour, Size, Detail, Filters) hold field refs
  `{field, agg?, time?, bin?}`; a chart is a JSON spec (`apps/web/src/bi/spec.ts`), stored as is in
  `<workspace>/dashboards/<id>.json`.
- **The engine compiles a spec to one SQL query** (`core/bi.py`) and DuckDB runs it on the dataset
  (or on a user's `SELECT`, as a CTE). The browser only draws grouped rows: at most 20,000 groups,
  5,000 sampled points for scatter plots (`reservoir`, fixed seed) and 1,000 table rows.
- **No user text reaches the SQL unchecked.** Field names must exist in the data and are quoted;
  aggregations, time units and filter operators come from fixed lists; values are literals escaped
  by type. Chart queries must be a single `SELECT`/`WITH`/`FROM`/`VALUES` statement.
- **Text that holds dates or numbers is read as such** by sampling: 90% of a sample must parse
  (`try_strptime` with common formats, or `try_cast`), and codes with leading zeros stay text.
- **Charts are drawn by our own SVG components** (`bi/BiChart.tsx`), in the app's look, light and
  dark. The dashboard grid is our own 12-column layout with vertical compaction (`bi/layout.ts`).
- **The AI panel gets a `dashboard` action** (`core/ai_bi.py`): add, change or remove a chart.
  Its chart JSON is cleaned (unknown fields are named and dropped) and must compile before it is
  shown, and every change has an undo.

## Consequences
- One chart model for dashboards, project Explore and the AI, and charts look like the rest of the app.
- We maintain the chart types ourselves; new ones (maps, box plots) are our work.
- **Charts on database connections draw a snapshot.** The user's query (in the database's own
  dialect) runs read-only through the connection's driver; up to 1,000,000 rows are kept in memory,
  keyed by the connection's settings and the query, until Refresh. The same DuckDB compiler then
  runs on the snapshot, so there is one SQL dialect to get right, filters never reach the database,
  and every source FlowLabs can connect to works. The cost: data can be stale (the chart shows when
  it was taken), and very large tables need a query that sums them up first. Live queries pushed
  down to each database's dialect can come later.
- **Calculated fields are a small formula language of our own** (`core/calc.py`), not SQL
  expressions. A Pratt parser accepts fields in `[brackets]`, quoted values, operators and a fixed
  list of functions, and writes DuckDB SQL; anything else (a `;`, a subquery, a cast, an unknown
  function) is refused before DuckDB sees it. DuckDB then checks the types with a `LIMIT 0` query,
  and its errors are put in words. One language serves datasets, queries and database snapshots,
  as the compiler does. A formula that sums rows up (`sum([a]) / sum([b])`) is a measure used as it
  is in each group; one that does not is a field like any other. Calculations live in the chart's
  spec, so a chart carries its own; shared, named calculations per dataset can come later.
- **A dashboard is shared as one HTML file**, not a link to a server: FlowLabs runs on the user's
  computer, so there is nothing to host. The app ships a small viewer (`src/share/viewer.tsx`,
  built by `vite.share.config.ts` into `share/`) that draws the same chart components; the file
  holds the viewer, the styles and each chart's result as JSON, and asks nothing of a network. It
  is a snapshot: it carries what the charts draw, not rows, queries or connections, and its filters
  cannot change.

"""The AI panel on a dashboard: what it is told (the tiles and the fields of your datasets) and the
chart changes it may make, checked here the way the builder would place them (bi.py).

A change is ``add_chart``, ``update_chart`` (``item`` = a tile id) or ``remove_tile``. A chart is JSON
in ``params_json``. Fields that do not exist are left out (and named in ``dropped``), sums of text
become distinct counts, and the chart must compile to a query before the panel offers it.
"""

from __future__ import annotations

import json
import math
from typing import Any

from . import bi, datasets
from .util import UserError
from .workspace import Workspace

CHANGES = ("add_chart", "update_chart", "remove_tile")
MAX_ACTIONS = 8
MAX_DATASETS = 12
MAX_FIELDS = 80

ABILITY = """- "dashboard" changes the open dashboard. "change" is one of: "add_chart" (params_json = the chart), \
"update_chart" ("item" = the tile id; params_json = the whole new chart) or "remove_tile" ("item" = the tile id). \
A chart is a JSON object as text: {{"dataset_id": "...", "title": "...", "mark": "auto", "x": {{"field": "...", \
"time": "month"}}, "y": [{{"field": "...", "agg": "sum"}}], "color": null, "size": null, "detail": [], "filters": \
[], "sort": null, "limit": null}}. Use dataset ids and exact field names from the lists below. A field with "agg" \
(sum, avg, median, min, max, count, count_distinct) is a number to sum up; {{"field": "*", "agg": "count"}} counts \
rows; a field without "agg" is a category the rows are grouped by. Dates take "time": year, quarter, month, week, \
day, month_of_year or weekday; numbers can take "bin": "auto". "mark": auto (picks one), bar, line, area, scatter, \
pie, heatmap, table or kpi. Bars and lines: a category or date on x, measures on y, optionally a category on color. \
kpi: measures on y only (a date on x adds a trend). pie: a category on x, one measure on y. heatmap: categories on x \
and y, a measure on color. scatter: numbers on x and y without agg. Filters: {{"field", "op": "in" or "not_in", \
"values": [...]}}, {{"field", "op": "range", "min", "max"}} or {{"field", "op": "contains", "value"}}. sort: \
{{"key": "y0" or "x", "descending": true}}; limit keeps the top n categories. A chart may add calculated fields, \
"calcs": [{{"name": "Margin", "formula": "sum([profit]) / sum([sales])"}}], then use them by name like any field. \
Formulas write fields in [brackets] and text in 'quotes', with + - * / ^, comparisons, and/or/not, if(test, a, b), \
round, abs, lower, upper, contains, left, right, year, month, datediff('day', [a], [b]), number(), text(). A formula \
with sum/avg/min/max/count/countd/median is summed up already: put it on y without "agg". A number field may take \
"format": {{"style": "percent"}} (0.25 shows as 25%), {{"style": "currency", "currency": "USD"}} or {{"style": \
"number", "decimals": 1}}. Bars, lines, areas and scatter charts can draw lines across the values: "options": \
{{"lines": [{{"kind": "average"}}, {{"kind": "value", "value": 50000, "label": "Target"}}]}}, where kind is average, \
median, min, max or value. Prefer a few clear charts, give each a short title, and say what each shows."""


def _source_fields(ws: Workspace, dataset_id: str | dict[str, Any]) -> list[bi.Field] | None:
    """A dataset's fields, or those of a chart's own data (a query) when given its source."""
    try:
        src = bi._open(ws, dataset_id if isinstance(dataset_id, dict) else {"dataset_id": dataset_id})
    except UserError:
        return None
    try:
        return bi._fields(src)
    except UserError:
        return None
    finally:
        src.close()


def _tabular(ws: Workspace) -> list[dict[str, Any]]:
    return [m for m in datasets.list_datasets(ws) if m.get("kind") == "tabular"]


def _ref_text(ref: Any) -> str:
    if not isinstance(ref, dict):
        return ""
    name = str(ref.get("field") or "")
    if name == bi.ROWS:
        return "count of rows"
    if ref.get("agg") == bi.CALC:
        return name
    if ref.get("agg"):
        return f"{ref['agg']}({name})"
    if ref.get("time"):
        return f"{ref['time']} of {name}"
    if ref.get("bin"):
        return f"{name} in bins"
    return name


def _chart_text(chart: dict[str, Any], names: dict[str, str]) -> str:
    source = chart.get("source") or {}
    if not isinstance(source, dict):
        where = "?"
    elif source.get("connection_id"):
        where = f"a query on the database {source.get('label') or 'connection'}"
    elif source.get("sql"):
        where = "a query on your datasets"
    else:
        where = names.get(str(source.get("dataset_id")), "a dataset that is gone")
    parts = []
    for shelf in ("x", "color", "size"):
        if chart.get(shelf):
            parts.append(f"{shelf}={_ref_text(chart[shelf])}")
    ys = [t for t in (_ref_text(r) for r in chart.get("y") or []) if t]
    if ys:
        parts.append("y=" + ", ".join(ys))
    filters = chart.get("filters") or []
    if filters:
        parts.append(f"{len(filters)} filter{'s' if len(filters) > 1 else ''}")
    lines = (chart.get("options") or {}).get("lines") if isinstance(chart.get("options"), dict) else None
    if isinstance(lines, list) and lines:
        parts.append("lines: " + ", ".join(
            f"{line.get('label') or line.get('kind')}" + (f" at {line.get('value')}" if line.get("kind") == "value" else "")
            for line in lines[:MAX_LINES] if isinstance(line, dict)
        ))  # fmt: skip
    calcs = [c for c in chart.get("calcs") or [] if isinstance(c, dict)]
    if calcs:
        parts.append("calcs: " + "; ".join(f"{c.get('name')} = {c.get('formula')}" for c in calcs[:10]))
    return f"“{_title(chart)}”, {chart.get('mark') or 'auto'} on {where}: {'; '.join(parts) or 'no fields'}"


def describe(ws: Workspace, dashboard: dict[str, Any]) -> str:
    """The tiles with their ids and charts, then the datasets with their fields."""
    tabular = _tabular(ws)
    names = {str(m["id"]): str(m.get("name") or m["id"]) for m in tabular}
    lines = ["The dashboard's tiles (use these ids):"]
    tiles = dashboard.get("tiles") or []
    for tile in tiles:
        if not isinstance(tile, dict):
            continue
        if tile.get("kind") == "chart" and isinstance(tile.get("chart"), dict):
            lines.append(f"  - id {tile.get('id')}: {_chart_text(tile['chart'], names)}")
        else:
            lines.append(f"  - id {tile.get('id')}: a text note: {str(tile.get('text') or '')[:80]!r}")
    for tile in tiles:
        chart = tile.get("chart") if isinstance(tile, dict) else None
        source = chart.get("source") if isinstance(chart, dict) else None
        if isinstance(source, dict) and source.get("sql"):
            found = _source_fields(ws, source)
            if found:
                shown = ", ".join(f"{f.name} {f.type}{'*' if f.role == 'measure' else ''}" for f in found[:MAX_FIELDS])
                lines.append(
                    f"    fields of tile {tile.get('id')}'s query (change it with update_chart, no dataset_id): {shown}"
                )
    if not tiles:
        lines.append("  (none yet)")
    used = [str((t.get("chart") or {}).get("source", {}).get("dataset_id")) for t in tiles if isinstance(t, dict)]
    ordered = sorted(tabular, key=lambda m: (str(m["id"]) not in used, str(m.get("name"))))
    lines.append("Datasets you can chart (dataset_id: name, rows; fields as name type, * marks numbers to sum up):")
    for meta in ordered[:MAX_DATASETS]:
        found = _source_fields(ws, str(meta["id"]))
        if found is None:
            continue
        shown = ", ".join(f"{f.name} {f.type}{'*' if f.role == 'measure' else ''}" for f in found[:MAX_FIELDS])
        more = f" (+{len(found) - MAX_FIELDS} more)" if len(found) > MAX_FIELDS else ""
        lines.append(f"  - {meta['id']}: {meta.get('name')}, {meta.get('rows')} rows; fields: {shown}{more}")
    if len(ordered) > MAX_DATASETS:
        lines.append(f"  (and {len(ordered) - MAX_DATASETS} more datasets)")
    return "\n".join(lines)


def _raw_chart(raw: Any) -> dict[str, Any] | None:
    if isinstance(raw, dict):
        return raw
    try:
        parsed = json.loads(str(raw or ""))
    except ValueError:
        return None
    return parsed if isinstance(parsed, dict) else None


FORMAT_STYLES = ("number", "percent", "currency")
LINE_KINDS = ("average", "median", "min", "max", "value")
MAX_LINES = 6  # spec.ts MAX_REF_LINES


def _clean_lines(given: Any) -> list[dict[str, Any]]:
    """Reference lines as the builder writes them (spec.ts RefLine): known kinds, a finite number for
    a value of your own, a short label."""
    out: list[dict[str, Any]] = []
    for line in given if isinstance(given, list) else []:
        if not isinstance(line, dict) or line.get("kind") not in LINE_KINDS or len(out) >= MAX_LINES:
            continue
        clean: dict[str, Any] = {"kind": line["kind"]}
        if line["kind"] == "value":
            value = line.get("value")
            if isinstance(value, str):
                try:
                    value = float(value.replace(",", ""))
                except ValueError:
                    continue
            if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value):
                continue
            clean["value"] = value
        label = str(line.get("label") or "").strip()[:40]
        if label:
            clean["label"] = label
        out.append(clean)
    return out


def _clean_options(given: Any) -> dict[str, Any]:
    if not isinstance(given, dict):
        return {}
    options: dict[str, Any] = {k: bool(v) for k, v in given.items() if k in ("stacked", "percent", "horizontal", "donut")}
    lines = _clean_lines(given.get("lines"))
    if lines:
        options["lines"] = lines
    return options


def _clean_format(given: Any) -> dict[str, Any] | None:
    """A number format as the builder writes it (spec.ts NumberFormat), or None."""
    if not isinstance(given, dict) or given.get("style") not in FORMAT_STYLES:
        return None
    out: dict[str, Any] = {"style": given["style"]}
    decimals = given.get("decimals")
    if isinstance(decimals, (int, float)) and not isinstance(decimals, bool) and 0 <= decimals <= 6:
        out["decimals"] = int(decimals)
    if given["style"] == "currency":
        code = str(given.get("currency") or "USD").upper()
        out["currency"] = code if len(code) == 3 and code.isalpha() else "USD"
    return out


def _clean_ref(
    given: Any, by_name: dict[str, bi.Field], dropped: list[str], measure: bool = False
) -> dict[str, Any] | None:
    if isinstance(given, str):
        given = {"field": given}
    if not isinstance(given, dict):
        return None
    name = str(given.get("field") or "")
    agg = given.get("agg") if given.get("agg") in bi.AGGREGATES else None
    number_format = _clean_format(given.get("format"))
    if name == bi.ROWS:
        return {"field": bi.ROWS, "agg": "count", **({"format": number_format} if number_format else {})}
    field = by_name.get(name)
    if field is None:
        if name:
            dropped.append(name)
        return None
    if field.aggregate:  # a calculation that is summed up already
        return {"field": name, "agg": bi.CALC, **({"format": number_format} if number_format else {})}
    if measure and not agg:
        agg = "sum" if field.numeric else "avg" if field.type == "boolean" else "count_distinct"
    if agg in bi.NUMERIC_AGGS and not (field.numeric or field.type == "boolean"):
        agg = "count_distinct"
    ref: dict[str, Any] = {"field": name}
    if agg:
        ref["agg"] = agg
        if number_format:
            ref["format"] = number_format
    else:
        time = given.get("time")
        if field.type == "date" and (time in bi.TIME_UNITS or time in bi.TIME_PARTS):
            ref["time"] = time
        if field.numeric and given.get("bin"):
            ref["bin"] = "auto" if given["bin"] == "auto" else given["bin"]
        elif field.numeric and number_format:  # a number as it is (a scatter's axis)
            ref["format"] = number_format
    return ref


def _clean_chart(
    ws: Workspace, raw: dict[str, Any], fallback: dict[str, Any] | None
) -> tuple[dict[str, Any], list[str]] | None:
    source = raw.get("source") if isinstance(raw.get("source"), dict) else None
    dataset_id = str(raw.get("dataset_id") or (source or {}).get("dataset_id") or "")
    old_source = (fallback or {}).get("source") or {}
    keep_query = not dataset_id and bool(old_source.get("sql"))  # a chart on a query keeps its query
    if not dataset_id and fallback:
        dataset_id = str(old_source.get("dataset_id") or "")
    tabular = {str(m["id"]): m for m in _tabular(ws)}
    if keep_query:
        new_source = {k: old_source[k] for k in ("connection_id", "dataset_id", "sql", "label") if old_source.get(k)}
    elif dataset_id in tabular:
        new_source = {"dataset_id": dataset_id, "label": tabular[dataset_id].get("name"),
                      **({"table": old_source["table"]} if old_source.get("dataset_id") == dataset_id and old_source.get("table") else {})}  # fmt: skip
    else:
        return None
    same_data = {k: v for k, v in new_source.items() if k != "label"} == {
        k: v for k, v in old_source.items() if k in ("connection_id", "dataset_id", "sql", "table")
    }
    given_calcs = raw.get("calcs") if isinstance(raw.get("calcs"), list) else None
    if given_calcs is None and fallback and same_data:  # a changed chart keeps its calculations
        given_calcs = fallback.get("calcs") if isinstance(fallback.get("calcs"), list) else None
    dropped: list[str] = []
    try:
        src = bi._open(ws, new_source)
    except UserError:
        return None
    try:
        base = bi._fields(src)
        made, broken = bi._calc_fields(src, base, given_calcs)
    except UserError:
        return None
    finally:
        src.close()
    dropped += list(broken)
    by_name = {f.name: f for f in [*base, *made]}
    calcs = [{"name": f.name, "formula": f.formula} for f in made]
    given_y = raw.get("y")
    ys: list[Any] = given_y if isinstance(given_y, list) else [given_y] if given_y else []
    given_detail = raw.get("detail")
    details: list[Any] = given_detail if isinstance(given_detail, list) else []
    chart: dict[str, Any] = {
        "source": new_source,
        "title": str(raw.get("title") or "").strip()[:120],
        "mark": raw.get("mark") if raw.get("mark") in bi.MARKS else "auto",
        "x": _clean_ref(raw.get("x"), by_name, dropped),
        "y": [r for r in (_clean_ref(g, by_name, dropped) for g in ys[:6]) if r],
        "color": _clean_ref(raw.get("color"), by_name, dropped),
        "size": _clean_ref(raw.get("size"), by_name, dropped, measure=True),
        "detail": [r for r in (_clean_ref(g, by_name, dropped) for g in details[:4]) if r],
        "filters": [],
        "sort": None,
        "limit": None,
        "options": _clean_options(raw.get("options")),
    }  # fmt: skip
    if calcs:
        chart["calcs"] = calcs
    for given in raw.get("filters") or [] if isinstance(raw.get("filters"), list) else []:
        if not isinstance(given, dict) or str(given.get("field") or "") not in by_name:
            if isinstance(given, dict) and given.get("field"):
                dropped.append(str(given["field"]))
            continue
        try:
            bi._filter_sql(given, by_name)
        except UserError:
            continue
        chart["filters"].append(
            {k: given[k] for k in ("field", "op", "values", "min", "max", "value", "time") if k in given}
        )
    sort = raw.get("sort")
    if isinstance(sort, dict) and str(sort.get("key") or "") in ("x", "color", "size", *(f"y{i}" for i in range(6))):
        chart["sort"] = {"key": str(sort["key"]), "descending": bool(sort.get("descending"))}
    try:
        limit = int(raw.get("limit") or 0)
    except (TypeError, ValueError):
        limit = 0
    chart["limit"] = limit if 0 < limit <= 1000 else None
    # it must make a query, the way the builder would run it
    src = bi._open(ws, chart["source"])
    try:
        bi.compile_query(src, chart, by_name)
    except UserError:
        return None
    finally:
        src.close()
    return chart, sorted(set(dropped))


def _ref_label(ref: dict[str, Any]) -> str:
    """As the builder labels a field (spec.ts refLabel)."""
    name = str(ref.get("field") or "")
    if name == bi.ROWS or ref.get("agg") == bi.CALC:
        return "Rows" if name == bi.ROWS else name
    if ref.get("agg") in bi.AGG_LABELS:
        return f"{bi.AGG_LABELS[ref['agg']]} of {name}"
    if ref.get("time") in bi.TIME_LABELS:
        return f"{bi.TIME_LABELS[ref['time']]} of {name}"
    return name


def _words(words: list[str]) -> str:
    return words[0] if len(words) == 1 else f"{', '.join(words[:-1])} and {words[-1]}" if words else ""


def _title(chart: dict[str, Any]) -> str:
    """The title a chart's tile shows: its own, or the builder's (spec.ts autoTitle)."""
    if str(chart.get("title") or "").strip():
        return str(chart["title"]).strip()
    ys = [r for r in chart.get("y") or [] if isinstance(r, dict)]
    color = chart.get("color") if isinstance(chart.get("color"), dict) else None
    measures = [_ref_label(r) for r in ys if r.get("agg") or r.get("field") == bi.ROWS]
    plain = [r for r in (chart.get("x"), next((r for r in ys if not r.get("agg") and r.get("field") != bi.ROWS), None),
                         color if color and not color.get("agg") else None) if isinstance(r, dict)]  # fmt: skip
    by = list(dict.fromkeys(
        f"{bi.TIME_LABELS[r['time']].lower()} of {r['field']}" if r.get("time") in bi.TIME_LABELS else str(r.get("field"))
        for r in plain
    ))  # fmt: skip
    if color and color.get("agg"):
        measures.append(_ref_label(color))
    if not measures:
        return _words(by) or "New chart"
    return f"{_words(measures)} by {_words(by)}" if by else _words(measures)


def validate(ws: Workspace, raw: Any, dashboard: dict[str, Any]) -> dict[str, Any] | None:
    if not isinstance(raw, dict) or raw.get("type") != "dashboard":
        return None
    change = raw.get("change")
    if change not in CHANGES:
        return None
    tiles = {str(t.get("id")): t for t in dashboard.get("tiles") or [] if isinstance(t, dict)}
    item = str(raw.get("item") or "")
    if change == "remove_tile":
        tile = tiles.get(item)
        if tile is None:
            return None
        what = _title(tile["chart"]) if isinstance(tile.get("chart"), dict) else "the text note"
        return {
            "type": "dashboard",
            "change": change,
            "item": item,
            "chart": None,
            "label": f"Remove {what}",
            "dropped": [],
        }
    old = tiles.get(item) if change == "update_chart" else None
    if change == "update_chart" and (old is None or not isinstance(old.get("chart"), dict)):
        return None
    chart = _raw_chart(raw.get("params_json"))
    if chart is None:
        return None
    cleaned = _clean_chart(ws, chart, old.get("chart") if old else None)
    if cleaned is None:
        return None
    spec, dropped = cleaned
    verb = "Change" if change == "update_chart" else "Add chart:"
    return {"type": "dashboard", "change": change, "item": item if old else "", "chart": spec,
            "label": f"{verb} {_title(spec)}", "dropped": dropped}  # fmt: skip


def actions(ws: Workspace, raw: Any, dashboard: dict[str, Any] | None) -> list[dict[str, Any]]:
    if not isinstance(dashboard, dict):
        return []
    found = []
    for item in raw if isinstance(raw, list) else []:
        checked = validate(ws, item, dashboard)
        if checked:
            found.append(checked)
        if len(found) >= MAX_ACTIONS:
            break
    return found

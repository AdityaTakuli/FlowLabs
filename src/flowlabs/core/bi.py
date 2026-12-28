"""Charts and dashboards (the BI builder), engine side.

A chart is a spec: which data, which fields on which shelf, the filters. The app draws it; here a
spec becomes one DuckDB query over a dataset, a query on your datasets, or a snapshot of a query on
a database connection (run there read-only, kept in memory until refreshed), and dashboards are
kept in the workspace:

<root>/dashboards/<id>.json       tiles (charts and text), their places, the dashboard's filters
<root>/dashboards/<id>.meta.json  its name, dates and datasets, for the list

A shelf holds a field reference ``{"field", "agg", "time", "bin"}``. With ``agg`` it is a measure
(sum, average, count...), without one a dimension: the rows are grouped by every dimension. When a
chart has no measure at all its rows come back as they are (a sample, for large data). Field names,
functions and values are checked and quoted here, so a spec can never be anything but a SELECT.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import threading
import time as clock
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pandas as pd

from . import calc, datasets, sql
from .util import UserError, frame_rows, new_id, now
from .workspace import Workspace

ROWS = "*"  # the "Rows" measure: count(*)
CALC = "calc"  # the app marks an aggregate calculation on a shelf with this "agg"
MAX_ROWS = 20_000  # groups a chart can draw
MAX_POINTS = 5_000  # raw rows (scatter points, lines without a measure)
MAX_TABLE = 1_000  # raw rows in a table
MAX_VALUES = 200  # values listed in a filter
AUTO_BINS = 20
AUTO = -1.0  # a bin size to work out from the data
DATE_SAMPLE = 2_000
DATE_SHARE = 0.9  # a text column is a date column when this share of its values read as dates

AGGREGATES = {
    "sum": "sum({})",
    "avg": "avg({})",
    "median": "median({})",
    "min": "min({})",
    "max": "max({})",
    "count": "count({})",
    "count_distinct": "count(distinct {})",
}
AGG_LABELS = {"sum": "Sum", "avg": "Average", "median": "Median", "min": "Minimum", "max": "Maximum",
              "count": "Count", "count_distinct": "Distinct"}  # fmt: skip
NUMERIC_AGGS = {"sum", "avg", "median"}
TIME_UNITS = ("year", "quarter", "month", "week", "day", "hour", "minute")
TIME_PARTS = {"month_of_year": "month({})", "weekday": "isodow({})", "hour_of_day": "hour({})"}
TIME_LABELS = {"year": "Year", "quarter": "Quarter", "month": "Month", "week": "Week", "day": "Day", "hour": "Hour",
               "minute": "Minute", "month_of_year": "Month of year", "weekday": "Weekday",
               "hour_of_day": "Hour of day"}  # fmt: skip
# dates written as text; ISO dates read with a plain cast
DATE_FORMATS = ("%d/%m/%Y", "%m/%d/%Y", "%d-%m-%Y", "%d.%m.%Y", "%Y/%m/%d", "%d/%m/%Y %H:%M", "%m/%d/%Y %H:%M",
                "%d %b %Y", "%b %d, %Y", "%d %B %Y", "%B %d, %Y")  # fmt: skip
FILTER_OPS = ("in", "not_in", "range", "contains", "null", "not_null")
MARKS = ("auto", "bar", "line", "area", "scatter", "pie", "heatmap", "table", "kpi")
SHELVES = ("x", "y", "color", "size", "detail")

INTEGER_TYPES = ("TINYINT", "SMALLINT", "INTEGER", "BIGINT", "HUGEINT", "UTINYINT", "USMALLINT", "UINTEGER",
                 "UBIGINT", "UHUGEINT", "INT")  # fmt: skip
NUMBER_TYPES = ("FLOAT", "DOUBLE", "DECIMAL", "REAL", "NUMERIC")


def quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def text_literal(value: Any) -> str:
    return "'" + str(value).replace("'", "''") + "'"


@dataclass
class Field:
    name: str
    type: str  # integer, number, text, date, boolean
    parse: str | None = None  # how a date written as text is read: "cast" or a strptime format
    distinct: int | None = None
    formula: str | None = None  # a calculated field: what the user wrote
    sql: str | None = None  # ... and its SQL
    aggregate: bool = False  # a formula that sums rows up: a measure as it is

    @property
    def expr(self) -> str:
        if self.sql is not None:
            return f"({self.sql})"
        return parsed(quote(self.name), self.parse)

    @property
    def numeric(self) -> bool:
        return self.type in ("integer", "number")

    @property
    def role(self) -> str:
        """Numbers are measures, except IDs and whole numbers with only a few values (classes,
        ratings, 0/1)."""
        if self.aggregate:
            return "measure"
        if self.type == "integer" and looks_like_id(self.name):
            return "dimension"
        if self.type == "integer" and self.distinct is not None and self.distinct <= 12:
            return "dimension"
        return "measure" if self.numeric else "dimension"

    def public(self) -> dict[str, Any]:
        out: dict[str, Any] = {"name": self.name, "type": self.type, "role": self.role, "distinct": self.distinct}
        if self.parse:
            out["from_text"] = True
        if self.formula is not None:
            out["formula"] = self.formula
            out["aggregate"] = self.aggregate
        return out


def looks_like_id(name: str) -> bool:
    """``id``, ``order_id``, ``Customer ID``, ``customerId``: numbers that name rows, not amounts."""
    return bool(re.fullmatch(r"id|.*[_\s-]id", name, re.IGNORECASE) or re.fullmatch(r".*[a-z]Id", name))


NUMBER_TEXT = "number"  # Field.parse for numbers written as text ("1,909.47", "$12")


def parsed(q: str, parse: str | None) -> str:
    """A text column read as what it holds: numbers, ISO dates (a cast), or dates in a format (ISO
    ones in the same column still count: exports often mix them)."""
    if parse == NUMBER_TEXT:
        return f"try_cast(regexp_replace(trim({q}), '[$€£¥,[:space:]]', '', 'g') as double)"
    if parse == "cast":
        return f"try_cast({q} as timestamp)"
    if parse:
        return f"coalesce(try_strptime({q}, {text_literal(parse)}), try_cast({q} as timestamp))"
    return q


def _kind(duck_type: str) -> str:
    t = duck_type.upper()
    if t.startswith(INTEGER_TYPES):
        return "integer"
    if t.startswith(NUMBER_TYPES):
        return "number"
    if t.startswith(("DATE", "TIMESTAMP")):
        return "date"
    if t == "BOOLEAN":
        return "boolean"
    return "text"


# ------------------------------------------------------------------------------------- sources


@dataclass
class Source:
    ws: Workspace
    connection: Any
    table: str  # what the query reads FROM
    ctes: list[tuple[str, str]]
    key: tuple[Any, ...] | None  # for the field cache (datasets and snapshots)
    extract: Extract | None = None  # a database query's rows

    def close(self) -> None:
        self.connection.close()


_FIELD_CACHE: dict[tuple[Any, ...], list[Field]] = {}


def _identifier(name: Any) -> str | None:
    text = str(name or "")
    return text if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", text) else None


def _dataset_table(ws: Workspace, dataset_id: str) -> str:
    for name, meta in sql.dataset_tables(ws).items():
        if meta.get("id") == dataset_id:
            return name
    return sql.PROJECT_TABLE


# ------------------------------------------------------------------------- database snapshots

EXTRACT_ROWS = 1_000_000  # rows a chart on a database connection keeps
MAX_EXTRACTS = 12


@dataclass
class Extract:
    frame: pd.DataFrame
    fetched: str
    capped: bool  # the query had more rows than EXTRACT_ROWS
    seconds: float


_EXTRACTS: dict[tuple[str, str, str], Extract] = {}
_EXTRACT_LOCK = threading.Lock()


def _one_select(query: str) -> str:
    text = query.rstrip().rstrip(";").strip()
    if len(sql.split_statements(text)) != 1 or sql.first_word(text) not in ("select", "with", "from", "values"):
        raise UserError("a chart's query must be one SELECT statement")
    return text


def _extract_key(ws: Workspace, connection_id: str, query: str) -> tuple[str, str, str]:
    connection = sql._get_connection(ws, connection_id)
    # edited settings (another database, another user) make a new snapshot
    settings = json.dumps(
        {k: connection.get(k) for k in ("kind", "values", "secret_names")}, sort_keys=True, default=str
    )
    return (connection_id, hashlib.sha256(settings.encode()).hexdigest()[:16], query)


def _extract(ws: Workspace, connection_id: str, query: str, refresh: bool = False) -> Extract:
    """The rows of a query on a connection: run there once (read-only), then kept in memory."""
    key = _extract_key(ws, connection_id, query)
    with _EXTRACT_LOCK:
        found = None if refresh else _EXTRACTS.get(key)
    if found is not None:
        return found
    connection = {**sql._get_connection(ws, connection_id), "allow_changes": False}
    started = clock.perf_counter()
    frame, total, message = sql._run_connection(ws, connection, query, EXTRACT_ROWS)
    if frame is None:
        raise UserError(message or "the query returned no rows to chart")
    frame = sql._plain_values(frame.copy())
    frame.columns = [str(c) for c in frame.columns]
    if len(set(frame.columns)) != len(frame.columns):
        raise UserError("the query has two columns of the same name: give one of them another name (AS)")
    made = Extract(frame, now(), total is None, round(clock.perf_counter() - started, 2))
    with _EXTRACT_LOCK:
        _EXTRACTS.pop(key, None)
        _EXTRACTS[key] = made
        for stale in [k for k in _EXTRACTS if k[0] == connection_id and k[2] == query and k != key]:
            _EXTRACTS.pop(stale)
        while len(_EXTRACTS) > MAX_EXTRACTS:
            _EXTRACTS.pop(next(iter(_EXTRACTS)))
    return made


def refresh(ws: Workspace, source: Any) -> dict[str, Any]:
    """Run a chart's database query again; the charts on it draw the new rows."""
    if not isinstance(source, dict) or not source.get("connection_id"):
        raise UserError("only charts on a database connection have data to refresh")
    made = _extract(ws, str(source["connection_id"]), _one_select(str(source.get("sql") or "")), refresh=True)
    return _extract_public(made)


def _extract_public(made: Extract) -> dict[str, Any]:
    return {"rows": len(made.frame), "capped": made.capped, "fetched": made.fetched, "seconds": made.seconds}


def _open(ws: Workspace, source: Any) -> Source:
    """A DuckDB connection with the chart's data as a table: a dataset under its SQL name (or the
    name given, ``data`` in a project), a query on your datasets as a CTE, or the snapshot of a
    query on a database connection."""
    if not isinstance(source, dict):
        raise UserError("choose the data for this chart")
    duckdb = sql._duckdb()
    dataset_id = source.get("dataset_id")
    query = str(source.get("sql") or "").strip()
    if source.get("connection_id"):
        if not query:
            raise UserError("write the query this chart runs on the database")
        made = _extract(ws, str(source["connection_id"]), _one_select(query))
        connection = duckdb.connect()
        connection.register("chart_source", made.frame)
        return Source(
            ws,
            connection,
            "chart_source",
            [],
            ("extract", str(source["connection_id"]), query, made.fetched, id(made.frame)),
            made,
        )
    if query:
        text = _one_select(query)
        connection = sql._local_connection(ws, text, str(dataset_id) if dataset_id else None)
        return Source(ws, connection, "chart_source", [("chart_source", text)], None)
    if not dataset_id:
        raise UserError("choose the data for this chart")
    dataset_id = str(dataset_id)
    if not dataset_id.replace("_", "").isalnum() or not datasets.meta_path(ws, dataset_id).is_file():
        raise UserError("the chart's dataset is gone: choose another one")
    frame = datasets.load_frame(ws, dataset_id)
    table = _identifier(source.get("table")) or _dataset_table(ws, dataset_id)
    connection = duckdb.connect()
    connection.register(table, frame)
    path = datasets.data_file(ws, dataset_id)
    return Source(ws, connection, table, [], (dataset_id, str(path), path.stat().st_mtime, id(frame)))


def _with(ctes: list[tuple[str, str]]) -> str:
    return ("with " + ",\n".join(f"{quote(n)} as (\n{body}\n)" for n, body in ctes) + "\n") if ctes else ""


def _text_parse(src: Source, names: list[str]) -> dict[str, str]:
    """Text columns that hold numbers or dates: name -> NUMBER_TEXT, "cast" or a strptime format.
    Codes with leading zeros (zip codes, ids) stay text."""
    if not names:
        return {}
    options: list[str] = [NUMBER_TEXT, "cast", *DATE_FORMATS]
    parts = []
    for i, name in enumerate(names):
        q = quote(name)
        parts.append(f"count({q}) as n{i}")
        parts.append(f"count(*) filter (where regexp_matches({q}, '^0[0-9]')) as z{i}")
        parts.extend(f"count({parsed(q, option)}) as p{i}_{j}" for j, option in enumerate(options))
    query = f"{_with(src.ctes)}select {', '.join(parts)} from (select * from {quote(src.table)} limit {DATE_SAMPLE})"
    try:
        row = src.connection.sql(query).fetchall()[0]
    except Exception:  # noqa: BLE001 - the columns stay text when DuckDB cannot read them
        return {}
    per = 2 + len(options)
    found: dict[str, str] = {}
    for i, name in enumerate(names):
        values = row[i * per : (i + 1) * per]
        total, zeros, counts = values[0] or 0, values[1] or 0, values[2:]
        if not total:
            continue
        if not zeros and (counts[0] or 0) / total >= DATE_SHARE:
            found[name] = NUMBER_TEXT
            continue
        dates = list(zip(options[1:], counts[1:], strict=True))
        best, hits = max(dates, key=lambda c: c[1] or 0)
        if (hits or 0) / total >= DATE_SHARE:
            found[name] = best
    return found


def _fields(src: Source) -> list[Field]:
    if src.key is not None and src.key in _FIELD_CACHE:
        return _FIELD_CACHE[src.key]
    try:
        relation = src.connection.sql(f"{_with(src.ctes)}select * from {quote(src.table)}")
    except Exception as error:  # noqa: BLE001
        message = sql._tidy_message(str(error))
        missing = re.search(r"Table with name (\S+) does not exist", message)
        if missing:
            tables = ", ".join(sorted(sql.dataset_tables(src.ws))) or "none yet: import a dataset first"
            message = f"there is no table {missing.group(1)}. Your tables: {tables}"
        raise UserError(f"the chart's query did not run: {message}") from error
    names = [str(c) for c in relation.columns]
    kinds = [_kind(str(t)) for t in relation.types]
    parse = _text_parse(src, [n for n, k in zip(names, kinds, strict=True) if k == "text"])
    read_as = {n: "number" if p == NUMBER_TEXT else "date" for n, p in parse.items()}
    fields = [Field(n, read_as.get(n, k), parse.get(n)) for n, k in zip(names, kinds, strict=True)]
    if fields:
        counts = ", ".join(f"approx_count_distinct({f.expr})" for f in fields)
        try:
            row = src.connection.sql(f"{_with(src.ctes)}select {counts} from {quote(src.table)}").fetchall()[0]
            for f, n in zip(fields, row, strict=True):
                f.distinct = int(n) if n is not None else None
        except Exception:  # noqa: BLE001 - counts only help pick dimensions
            pass
    if src.key is not None:
        _FIELD_CACHE[src.key] = fields
        while len(_FIELD_CACHE) > 32:
            _FIELD_CACHE.pop(next(iter(_FIELD_CACHE)))
    return fields


MAX_CALCS = 30
_TYPE_WORDS = {"VARCHAR": "text", "BOOLEAN": "yes/no", "DATE": "a date", "TIMESTAMP": "a date",
               "TIMESTAMP WITH TIME ZONE": "a date", "INTERVAL": "a time span", "NULL": "nothing"}  # fmt: skip


def _plain_calc_error(message: str) -> str:
    """DuckDB's binder errors in words: "+ does not work on text and a number"."""
    text = sql._tidy_message(message).split("\n")[0]
    found = re.search(r"No function matches the given name and argument types '([^(]+)\((.*?)\)'", text)
    if found:
        kinds = [_TYPE_WORDS.get(t.strip(), "a number") for t in found.group(2).split(",") if t.strip()]
        what = " and ".join(dict.fromkeys(kinds)) or "these values"
        return (f"{found.group(1)} does not work on {what}: turn values into numbers with number() "
                "or into text with text()")  # fmt: skip
    return re.sub(r"^\w+ Error: ", "", text)


def _calc_fields(src: Source, base: list[Field], calcs: Any) -> tuple[list[Field], dict[str, str]]:
    """A chart's calculated fields, in order: each may use the data's fields and the ones before it.
    Ones that do not work are left out, with what is wrong."""
    if not calcs:
        return [], {}
    if not isinstance(calcs, list):
        raise UserError("calculations are a list")
    duckdb = sql._duckdb()
    known = {f.name: calc.Known(f.expr, f.type, False) for f in base}
    made: list[Field] = []
    errors: dict[str, str] = {}
    for given in calcs[:MAX_CALCS]:
        if not isinstance(given, dict):
            continue
        name = " ".join(str(given.get("name") or "").split())[:64]
        try:
            if not name:
                raise UserError("a calculation needs a name")
            if name == ROWS or name in known:
                raise UserError(f"there is already a field called {name}: give the calculation another name")
            compiled = calc.compile_formula(str(given.get("formula") or ""), known)
            try:
                types = src.connection.sql(f"{_with(src.ctes)}select {compiled.sql} as v from {quote(src.table)} limit 0").types
            except duckdb.Error as error:
                raise UserError(_plain_calc_error(str(error))) from error
            kind = _kind(str(types[0]))
            field = Field(name, "number" if compiled.aggregate and kind == "integer" else kind, None, None,
                          str(given.get("formula")), compiled.sql, compiled.aggregate)  # fmt: skip
        except UserError as error:
            errors[name or "(no name)"] = str(error)
            if name and name not in known:
                known[name] = calc.Known("null", None, False, str(error))
            continue
        made.append(field)
        known[name] = calc.Known(field.expr, field.type, field.aggregate)
    rows = [f for f in made if not f.aggregate]
    if rows:  # how many values: whole numbers with few of them are categories
        counts = ", ".join(f"approx_count_distinct({f.expr})" for f in rows)
        try:
            found = src.connection.sql(f"{_with(src.ctes)}select {counts} from {quote(src.table)}").fetchall()[0]
            for f, n in zip(rows, found, strict=True):
                f.distinct = int(n) if n is not None else None
        except duckdb.Error:  # a formula can still fail on some values (a date read from text)
            pass
    return made, errors


def _chart_fields(src: Source, calcs: Any = None) -> tuple[dict[str, Field], dict[str, str]]:
    base = _fields(src)
    extra, errors = _calc_fields(src, base, calcs)
    return {f.name: f for f in [*base, *extra]}, errors


def _used_fields(spec: dict[str, Any]) -> list[str]:
    refs = [spec.get("x"), spec.get("color"), spec.get("size")]
    for key in ("y", "detail"):
        listed = spec.get(key) or []
        refs += listed if isinstance(listed, list) else [listed]
    names = [r if isinstance(r, str) else r.get("field") for r in refs if isinstance(r, (str, dict))]
    names += [f.get("field") for f in spec.get("filters") or [] if isinstance(f, dict)]
    return [str(n) for n in names if n]


def _usable_fields(src: Source, calcs: Any, used: list[str]) -> dict[str, Field]:
    """The fields a chart can use. A calculation that does not work is an error only when it is used."""
    by_name, errors = _chart_fields(src, calcs)
    for name in used:
        if name in errors and name not in by_name:
            raise UserError(f"the calculation {name} does not work: {errors[name]}")
    return by_name


def fields(ws: Workspace, source: Any, calcs: Any = None) -> dict[str, Any]:
    """The chart data's fields (type, dimension or measure, about how many values) and its size,
    then the chart's calculated fields; ``calc_errors`` says what is wrong with broken ones."""
    src = _open(ws, source)
    try:
        by_name, errors = _chart_fields(src, calcs)
        rows = src.connection.sql(f"{_with(src.ctes)}select count(*) from {quote(src.table)}").fetchall()[0][0]
        out = {"table": src.table, "rows": int(rows), "fields": [f.public() for f in by_name.values()]}
        if errors:
            out["calc_errors"] = errors
        if src.extract is not None:
            out["extract"] = _extract_public(src.extract)
        return out
    finally:
        src.close()


# ---------------------------------------------------------------------------------- the query


def _finite(value: Any, what: str) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError) as error:
        raise UserError(f"{what} must be a number") from error
    if not math.isfinite(number):
        raise UserError(f"{what} must be a number")
    return number


def _number_literal(value: Any, what: str = "the value") -> str:
    number = _finite(value, what)
    return str(int(number)) if number.is_integer() and abs(number) < 2**53 else repr(number)


def _date_literal(value: Any) -> str:
    try:
        stamp = pd.Timestamp(value)
    except (TypeError, ValueError) as error:
        raise UserError(f"{value!r} is not a date") from error
    if pd.isna(stamp):
        raise UserError(f"{value!r} is not a date")
    if stamp.tzinfo is not None:
        stamp = stamp.tz_convert(None)
    return f"timestamp '{stamp.isoformat(sep=' ')}'"


def _literal(value: Any, kind: str) -> str:
    if value is None:
        return "null"
    if kind in ("integer", "number"):
        return _number_literal(value)
    if kind == "date":
        return _date_literal(value)
    if kind == "boolean":
        if isinstance(value, str):
            return "true" if value.strip().lower() in ("true", "1", "yes") else "false"
        return "true" if value else "false"
    return text_literal(value)


def nice_step(raw: float) -> float:
    if raw <= 0 or not math.isfinite(raw):
        return 1.0
    power = 10 ** math.floor(math.log10(raw))
    for m in (1, 2, 2.5, 5, 10):
        if m * power >= raw:
            return float(m * power)
    return float(10 * power)


@dataclass
class Ref:
    key: str  # its column in the result: x, y0, color, size, d0...
    field: Field | None  # None: the Rows count
    agg: str | None
    time: str | None = None
    bin: float | None = None

    @property
    def measure(self) -> bool:
        return self.agg is not None or bool(self.field and self.field.aggregate)

    def base(self) -> str:
        return self.field.expr if self.field else "*"

    def dimension_expr(self) -> str:
        expr = self.base()
        if self.time in TIME_PARTS:
            return TIME_PARTS[self.time].format(expr)
        if self.time:
            return f"date_trunc('{self.time}', {expr})"
        if self.bin:
            step = _number_literal(self.bin)
            return f"floor({expr} / {step}) * {step}"
        return expr

    def expr(self) -> str:
        if self.field is not None and self.field.aggregate:
            return self.field.expr
        if not self.agg:
            return self.dimension_expr()
        if self.field is None:
            return "count(*)"
        inner = self.field.expr
        if self.field.type == "boolean" and self.agg in NUMERIC_AGGS:
            inner = f"cast({inner} as integer)"
        return AGGREGATES[self.agg].format(inner)

    def kind(self) -> str:
        """The type of its values."""
        if self.field is not None and self.field.aggregate:
            return self.field.type
        if self.agg in ("count", "count_distinct"):
            return "integer"
        if self.agg in NUMERIC_AGGS:
            return "number"
        if self.time in TIME_PARTS:
            return "integer"
        if self.bin:
            return "number"
        return self.field.type if self.field else "integer"

    def label(self) -> str:
        if self.field is None:
            return "Rows"
        name = self.field.name
        if self.agg:
            return f"{AGG_LABELS[self.agg]} of {name}"
        if self.time:
            return f"{TIME_LABELS[self.time]} of {name}"
        if self.bin:
            return f"{name} (bins of {_number_literal(self.bin)})"
        return name

    def public(self) -> dict[str, Any]:
        return {"key": self.key, "field": self.field.name if self.field else ROWS, "label": self.label(),
                "role": "measure" if self.measure else "dimension", "type": self.kind(), "agg": self.agg,
                "time": self.time, "bin": self.bin}  # fmt: skip


def _ref(given: Any, key: str, by_name: dict[str, Field]) -> Ref | None:
    if not given:
        return None
    if isinstance(given, str):
        given = {"field": given}
    if not isinstance(given, dict):
        raise UserError("a shelf holds a field")
    name = str(given.get("field") or "")
    agg = given.get("agg") or None
    if agg is not None and agg not in AGGREGATES and agg != CALC:
        raise UserError(f"{agg!r} is not a way to sum up a field")
    if name == ROWS:
        return Ref(key, None, "count")
    if name not in by_name:
        raise UserError(f"there is no field {name!r} in this data")
    field = by_name[name]
    if field.aggregate:  # sums rows up already: used as it is, wherever it is put
        return Ref(key, field, None)
    if agg == CALC:  # was summed up before its formula changed: a plain field now
        agg = None
    if agg in NUMERIC_AGGS and not (field.numeric or field.type == "boolean"):
        raise UserError(f"{field.name} is {field.type}: count it instead of {AGG_LABELS[agg].lower()}")
    time = given.get("time") or None
    if time is not None:
        if time not in TIME_UNITS and time not in TIME_PARTS:
            raise UserError(f"{time!r} is not a date unit")
        if field.type != "date":
            time = None
    bin_width: float | None = None
    if given.get("bin") and not agg:
        if not field.numeric:
            raise UserError(f"{field.name} is not a number, so it cannot be put in bins")
        bin_width = AUTO if given["bin"] == "auto" else abs(_finite(given["bin"], "the bin size")) or AUTO
    return Ref(key, field, agg, None if agg else time, bin_width)


def _filter_sql(given: Any, by_name: dict[str, Field], optional: bool = False) -> str | None:
    if not isinstance(given, dict):
        raise UserError("a filter needs a field")
    op = given.get("op") or "in"
    if op not in FILTER_OPS:
        raise UserError(f"{op!r} is not a filter")
    name = str(given.get("field") or "")
    if name not in by_name:
        if optional:
            return None  # a dashboard filter skips charts without its field
        raise UserError(f"there is no field {name!r} in this data")
    field = by_name[name]
    if field.aggregate:
        if optional:
            return None
        raise UserError(f"{name} sums rows up, so it cannot pick rows: filter on the fields it uses")
    ref = Ref("filter", field, None, given.get("time") if field.type == "date" else None, None)
    if ref.time and ref.time not in TIME_UNITS and ref.time not in TIME_PARTS:
        raise UserError(f"{ref.time!r} is not a date unit")
    if given.get("bin") and field.numeric:
        ref.bin = _finite(given["bin"], "the bin size") or None
    expr = ref.dimension_expr()
    kind = ref.kind()
    if op == "null":
        return f"{expr} is null"
    if op == "not_null":
        return f"{expr} is not null"
    if op == "contains":
        text = str(given.get("value") or "")
        return f"contains(lower(cast({expr} as varchar)), lower({text_literal(text)}))" if text else None
    if op == "range":
        parts = []
        for bound, sign in (("min", ">="), ("max", "<=")):
            value = given.get(bound)
            if value is not None and value != "":
                parts.append(f"{expr} {sign} {_literal(value, kind)}")
        return " and ".join(parts) or None
    values = given.get("values")
    if not isinstance(values, list):
        raise UserError("a filter lists its values")
    if not values:
        return "false" if op == "in" else None
    listed = [v for v in values if v is not None][:5000]
    has_null = len(listed) < len(values)
    inside = f"{expr} in ({', '.join(_literal(v, kind) for v in listed)})" if listed else "false"
    if op == "in":
        return f"({inside} or {expr} is null)" if has_null else inside
    if has_null:
        return f"not ({inside}) and {expr} is not null" if listed else f"{expr} is not null"
    return f"(not ({inside}) or {expr} is null)"


@dataclass
class Plan:
    refs: list[Ref]
    where: list[str]
    mark: str
    sort: Any
    limit: int | None


def _plan(spec: dict[str, Any], by_name: dict[str, Field], extra: list[Any]) -> Plan:
    refs: list[Ref] = []
    x = _ref(spec.get("x"), "x", by_name)
    if x:
        refs.append(x)
    ys = spec.get("y") or []
    if not isinstance(ys, list):
        ys = [ys]
    for i, given in enumerate(ys[:8]):
        ref = _ref(given, f"y{i}", by_name)
        if ref:
            refs.append(ref)
    for key in ("color", "size"):
        ref = _ref(spec.get(key), key, by_name)
        if ref:
            refs.append(ref)
    details = spec.get("detail") or []
    for i, given in enumerate((details if isinstance(details, list) else [details])[:8]):
        ref = _ref(given, f"d{i}", by_name)
        if ref:
            refs.append(ref)
    where = [w for f in spec.get("filters") or [] if (w := _filter_sql(f, by_name))]
    where += [w for f in extra or [] if (w := _filter_sql(f, by_name, optional=True))]
    mark = spec.get("mark") if spec.get("mark") in MARKS else "auto"
    limit = spec.get("limit")
    top = int(_finite(limit, "the number of top values")) if limit not in (None, "", 0) else None
    return Plan(refs, where, str(mark), spec.get("sort"), max(1, top) if top else None)


def _order(plan: Plan, dims: list[Ref], measures: list[Ref]) -> str:
    by_key = {r.key: r for r in plan.refs}
    sort = plan.sort if isinstance(plan.sort, dict) else None
    x = by_key.get("x")
    others = [r for r in dims if r.key != "x"]
    tail = [f"{quote(r.key)} asc nulls last" for r in others]
    if sort and sort.get("key") in by_key:
        key = str(sort["key"])
        way = "desc" if sort.get("descending") else "asc"
        ref = by_key[key]
        if ref.measure and x is not None and not x.measure and others:
            # stacked or coloured: order the x values by their total
            first = f"sum({quote(key)}) over (partition by {quote('x')}) {way} nulls last"
            return ", ".join([first, f"{quote('x')} asc nulls last", *tail])
        return ", ".join([f"{quote(key)} {way} nulls last", *[t for t in tail if not t.startswith(quote(key))]])
    if x is not None and not x.measure and measures and x.kind() in ("text", "boolean") and not x.bin:
        first_measure = measures[0].key
        if others:
            return ", ".join([f"sum({quote(first_measure)}) over (partition by {quote('x')}) desc nulls last",
                              f"{quote('x')} asc nulls last", *tail])  # fmt: skip
        return f"{quote(first_measure)} desc nulls last"
    if x is None and measures and dims:
        return ", ".join([f"{quote(measures[0].key)} desc nulls last", *tail])
    if x is not None and not x.measure:
        return ", ".join([f"{quote('x')} asc nulls last", *tail])
    return ", ".join(tail)


def _resolve_bins(src: Source, plan: Plan) -> None:
    for ref in plan.refs:
        if ref.bin != AUTO or ref.field is None:
            continue
        where = f" where {' and '.join(plan.where)}" if plan.where else ""
        query = f"{_with(src.ctes)}select min({ref.field.expr}), max({ref.field.expr}) from {quote(src.table)}{where}"
        low, high = src.connection.sql(query).fetchall()[0]
        if low is None or high is None:
            ref.bin = 1.0
            continue
        step = nice_step((float(high) - float(low)) / AUTO_BINS)
        if ref.field.type == "integer":
            step = max(1.0, math.ceil(step))
        ref.bin = step


@dataclass
class Compiled:
    body: str  # the SELECT without its ORDER BY
    order: str
    plan: Plan
    raw: bool  # no measure: rows as they are

    @property
    def text(self) -> str:
        return f"{self.body}\norder by {self.order}" if self.order else self.body


def compile_query(
    src: Source, spec: dict[str, Any], by_name: dict[str, Field], extra: list[Any] | None = None
) -> Compiled:
    """The SELECT for a spec."""
    plan = _plan(spec, by_name, extra or [])
    _resolve_bins(src, plan)
    if not plan.refs:
        plan.refs = [Ref("y0", None, "count")]
    dims = [r for r in plan.refs if not r.measure]
    measures = [r for r in plan.refs if r.measure]
    select = ", ".join(f"{r.expr()} as {quote(r.key)}" for r in plan.refs)
    where = list(plan.where)
    x = next((r for r in dims if r.key == "x"), None)
    if plan.limit and x is not None and measures:
        inner_where = f" where {' and '.join(plan.where)}" if plan.where else ""
        top = (f"select {x.dimension_expr()} from {quote(src.table)}{inner_where} group by 1 "
               f"order by {measures[0].expr()} desc nulls last limit {plan.limit}")  # fmt: skip
        where.append(f"{x.dimension_expr()} in ({top})")
    body = f"{_with(src.ctes)}select {select}\nfrom {quote(src.table)}"
    if where:
        body += "\nwhere " + "\n  and ".join(where)
    if measures and dims:
        body += "\ngroup by " + ", ".join(str(i + 1) for i, r in enumerate(plan.refs) if not r.measure)
    return Compiled(body, _order(plan, dims, measures), plan, not measures)


def _run(src: Source, spec: dict[str, Any], extra: list[Any] | None = None) -> dict[str, Any]:
    started = clock.perf_counter()
    by_name = _usable_fields(src, spec.get("calcs"), _used_fields(spec))
    compiled = compile_query(src, spec, by_name, extra)
    plan = compiled.plan
    sampled = False
    total: int | None = None
    duckdb = sql._duckdb()
    try:
        if compiled.raw:
            cap = MAX_TABLE if plan.mark == "table" else MAX_POINTS
            total = int(src.connection.sql(f"select count(*) from ({compiled.body})").fetchall()[0][0])
            if total > cap and plan.mark != "table":
                # a fair sample keeps the shape of a scatter or a long line
                run = f"select * from ({compiled.body}) using sample reservoir({cap} rows) repeatable (42)"
                if compiled.order:
                    run = f"select * from ({run})\norder by {compiled.order}"
                sampled = True
            else:
                run = f"{compiled.text}\nlimit {cap}"
            frame = src.connection.sql(run).df()
            truncated = total > len(frame)
        else:
            frame = src.connection.sql(f"{compiled.text}\nlimit {MAX_ROWS + 1}").df()
            truncated = len(frame) > MAX_ROWS
            frame = frame.iloc[:MAX_ROWS]
    except duckdb.Error as error:
        raise UserError(f"the chart could not be drawn: {sql._tidy_message(str(error))}") from error
    frame.columns = [str(c) for c in frame.columns]
    return {
        "columns": [r.public() for r in plan.refs],
        "rows": frame_rows(frame, len(frame)),
        "raw": compiled.raw,
        "sampled": sampled,
        "truncated": truncated,
        "total": total,
        "sql": compiled.text,
        "table": src.table,
        "elapsed_ms": round((clock.perf_counter() - started) * 1000),
        **({"extract": _extract_public(src.extract)} if src.extract is not None else {}),
    }


def query(ws: Workspace, spec: Any, filters: list[Any] | None = None) -> dict[str, Any]:
    """Run a chart: its data, grouped and summed up as its shelves say. ``filters``: the dashboard's
    own, which skip charts whose data has no such field."""
    if not isinstance(spec, dict):
        raise UserError("that is not a chart")
    src = _open(ws, spec.get("source"))
    try:
        return _run(src, spec, filters)
    finally:
        src.close()


def query_many(ws: Workspace, items: Any) -> list[dict[str, Any]]:
    """Several charts at once (a dashboard); one chart's error does not stop the others."""
    out: list[dict[str, Any]] = []
    for item in items if isinstance(items, list) else []:
        try:
            item = item if isinstance(item, dict) else {}
            out.append({"result": query(ws, item.get("spec"), item.get("filters"))})
        except UserError as error:
            out.append({"error": str(error)})
    return out


def values(
    ws: Workspace, source: Any, field: str, search: str = "", time: str | None = None, calcs: Any = None
) -> dict[str, Any]:
    """A field's values with how many rows have each (most first), for filters; numbers and dates
    also give their smallest and largest."""
    src = _open(ws, source)
    try:
        by_name = _usable_fields(src, calcs, [field])
        if field not in by_name:
            raise UserError(f"there is no field {field!r} in this data")
        found = by_name[field]
        if found.aggregate:
            raise UserError(f"{field} sums rows up, so it has no values of its own to pick")
        ref = Ref(
            "v", found, None, time if found.type == "date" and (time in TIME_UNITS or time in TIME_PARTS) else None
        )
        expr = ref.dimension_expr()
        table = quote(src.table)
        where = f" where contains(lower(cast({expr} as varchar)), lower({text_literal(search)}))" if search else ""
        listed = src.connection.sql(
            f"{_with(src.ctes)}select {expr} as value, count(*) as n from {table}{where} "
            f"group by 1 order by n desc, value asc nulls last limit {MAX_VALUES}"
        ).df()
        stats = src.connection.sql(
            f"{_with(src.ctes)}select count(distinct {expr}), min({expr}), max({expr}), count(*) - count({expr}) from {table}"
        ).df()
        distinct, low, high, nulls = frame_rows(stats, 1)[0]
        return {
            "field": field,
            "type": ref.kind(),
            "values": frame_rows(listed, len(listed)),
            "distinct": distinct,
            "min": low if found.numeric or found.type == "date" else None,
            "max": high if found.numeric or found.type == "date" else None,
            "nulls": nulls,
        }
    finally:
        src.close()


# ---------------------------------------------------------------------------------- dashboards

FORMAT = "flowlabs-dashboard"
MAX_TILES = 60


def _folder(ws: Workspace) -> Path:
    folder = ws.root / "dashboards"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def _paths(ws: Workspace, dashboard_id: str) -> tuple[Path, Path]:
    if not str(dashboard_id).replace("_", "").isalnum():
        raise UserError("that is not a dashboard id")
    folder = _folder(ws)
    return folder / f"{dashboard_id}.json", folder / f"{dashboard_id}.meta.json"


def empty() -> dict[str, Any]:
    return {"format": FORMAT, "version": 1, "tiles": [], "filters": []}


def _check(dashboard: Any) -> dict[str, Any]:
    if (
        not isinstance(dashboard, dict)
        or dashboard.get("format") != FORMAT
        or not isinstance(dashboard.get("tiles"), list)
    ):
        raise UserError("that is not a FlowLabs dashboard")
    if len(dashboard["tiles"]) > MAX_TILES:
        raise UserError(f"a dashboard holds up to {MAX_TILES} tiles")
    return dashboard


def _used_datasets(dashboard: dict[str, Any]) -> list[str]:
    found: list[str] = []
    for tile in dashboard.get("tiles") or []:
        source = ((tile or {}).get("chart") or {}).get("source") or {}
        dataset_id = source.get("dataset_id") if isinstance(source, dict) else None
        if dataset_id and dataset_id not in found:
            found.append(str(dataset_id))
    return found


def list_dashboards(ws: Workspace) -> list[dict[str, Any]]:
    out = []
    for path in _folder(ws).glob("*.meta.json"):
        try:
            out.append(ws.read_json(path))
        except (OSError, ValueError):
            continue
    return sorted(out, key=lambda m: m.get("updated", ""), reverse=True)


def get(ws: Workspace, dashboard_id: str) -> dict[str, Any]:
    data, meta = _paths(ws, dashboard_id)
    if not data.is_file():
        raise UserError("that dashboard is gone")
    return {
        "meta": ws.read_json(meta) if meta.is_file() else {"id": dashboard_id, "name": dashboard_id},
        "dashboard": ws.read_json(data),
    }


def save(
    ws: Workspace, dashboard: Any, name: str | None = None, dashboard_id: str | None = None,
    project_id: str | None = None,
) -> dict[str, Any]:  # fmt: skip
    """Create a dashboard (no id) or replace its content."""
    _check(dashboard)
    dashboard_id = dashboard_id or new_id("b")
    data, meta_path = _paths(ws, dashboard_id)
    old = ws.read_json(meta_path) if meta_path.is_file() else {}
    label = (name or old.get("name") or "Untitled dashboard").strip()[:120] or "Untitled dashboard"
    ws.write_json(data, dashboard)
    meta = {
        **old,
        "id": dashboard_id,
        "name": label,
        "updated": now(),
        "tiles": len(dashboard["tiles"]),
        "charts": sum(1 for t in dashboard["tiles"] if (t or {}).get("kind") == "chart"),
        "datasets": _used_datasets(dashboard),
    }
    meta.setdefault("created", meta["updated"])
    if project_id:
        meta["project_id"] = project_id
    ws.write_json(meta_path, meta)
    return meta


def rename(ws: Workspace, dashboard_id: str, name: str) -> dict[str, Any]:
    _, meta_path = _paths(ws, dashboard_id)
    if not meta_path.is_file():
        raise UserError("that dashboard is gone")
    meta = ws.read_json(meta_path)
    meta["name"] = name.strip()[:120] or meta["name"]
    meta["updated"] = now()
    ws.write_json(meta_path, meta)
    return dict(meta)


def delete(ws: Workspace, dashboard_id: str) -> None:
    for path in _paths(ws, dashboard_id):
        ws.remove(path)


def duplicate(ws: Workspace, dashboard_id: str) -> dict[str, Any]:
    found = get(ws, dashboard_id)
    return save(ws, found["dashboard"], f"{found['meta'].get('name', 'Dashboard')} (copy)")


def for_project(ws: Workspace, project_id: str) -> dict[str, Any] | None:
    for meta in list_dashboards(ws):
        if meta.get("project_id") == project_id:
            return meta
    return None


def add_chart(ws: Workspace, chart: Any, dashboard_id: str | None = None, name: str | None = None,
              project_id: str | None = None) -> dict[str, Any]:  # fmt: skip
    """Put a chart on a dashboard (a new one without an id), below the tiles already there."""
    if not isinstance(chart, dict):
        raise UserError("that is not a chart")
    if dashboard_id:
        found = get(ws, dashboard_id)
        dashboard, meta = found["dashboard"], found["meta"]
    else:
        dashboard, meta = empty(), {}
    tiles = dashboard["tiles"]
    bottom = max((int(t.get("y", 0)) + int(t.get("h", 0)) for t in tiles), default=0)
    width = 12 if chart.get("mark") == "table" else 6
    x = 0
    row = [t for t in tiles if int(t.get("y", 0)) + int(t.get("h", 0)) == bottom]
    if (
        row
        and width == 6
        and all(int(t.get("x", 0)) + int(t.get("w", 0)) <= 6 and int(t.get("h", 0)) == 4 for t in row)
    ):
        x, bottom = 6, bottom - 4
    tiles.append({"id": new_id("t"), "kind": "chart", "chart": chart, "x": x, "y": bottom, "w": width, "h": 4})
    return save(ws, dashboard, name or meta.get("name"), dashboard_id, project_id)

"""Calculated fields: a small formula language, compiled to DuckDB SQL.

A formula reads like a spreadsheet's or Tableau's::

    [profit] / [sales]
    if([amount] > 100, 'big', 'small')
    sum([profit]) / sum([sales])          an aggregate: a measure that is already summed up
    datediff('day', [ordered_on], [shipped_on])

Fields are written ``[name]`` (``]]`` for a bracket in a name), or bare when the name is a plain
word. Strings are in quotes, ``'...'`` or ``"..."``. Only the functions listed here exist, field
names must be known and every value is quoted, so a formula can only ever be an expression over
the chart's own columns: never a statement, a subquery or a table.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass

from .util import UserError

MAX_LENGTH = 2_000
MAX_DEPTH = 40
DATE_UNITS = ("year", "quarter", "month", "week", "day", "hour", "minute", "second")


@dataclass(frozen=True)
class Known:
    """A field a formula can use: its SQL, its type (if known) and whether it is already summed up."""

    sql: str
    type: str | None = None
    aggregate: bool = False
    broken: str | None = None  # a calculation that does not work: what is wrong with it


@dataclass(frozen=True)
class Compiled:
    sql: str
    aggregate: bool  # sums rows up: a measure, used as it is


@dataclass(frozen=True)
class _Node:
    sql: str
    kind: str | None  # a hint: "number", "text", "boolean", "date", or None
    agg: bool  # contains an aggregate
    row: bool  # uses a field outside any aggregate
    literal_text: str | None = None  # the value of a plain string, for date units


def quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def text_literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


# ------------------------------------------------------------------------------------ tokens

_TOKEN = re.compile(
    r"""\s+
    |(?P<number>(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)
    |(?P<string>'(?:[^']|'')*'|"(?:[^"]|"")*")
    |(?P<field>\[(?:[^\]]|\]\])*\])
    |(?P<name>[A-Za-z_][A-Za-z0-9_]*)
    |(?P<op><=|>=|<>|!=|==|[-+*/%^=<>(),&])
    """,
    re.VERBOSE,
)


def _tokens(text: str) -> list[tuple[str, str, int]]:
    out: list[tuple[str, str, int]] = []
    at = 0
    while at < len(text):
        match = _TOKEN.match(text, at)
        if not match or match.end() == at:
            raise UserError(f"the formula has {text[at]!r} where it does not fit (at character {at + 1})")
        kind = match.lastgroup
        if kind is not None:
            out.append((kind, match.group(kind), at))
        at = match.end()
    return out


# ------------------------------------------------------------------------------------ functions


def _need(name: str, args: list[_Node], low: int, high: int | None) -> None:
    if len(args) < low or (high is not None and len(args) > high):
        if low == high:
            wanted = f"{low} value{'s' if low != 1 else ''}"
        elif high is None:
            wanted = f"at least {low} value{'s' if low != 1 else ''}"
        else:
            wanted = f"{low} to {high} values"
        raise UserError(f"{name}() takes {wanted}, not {len(args)}")


def _unit(name: str, node: _Node, allowed: tuple[str, ...]) -> str:
    unit = (node.literal_text or "").lower()
    if unit not in allowed:
        raise UserError(f"{name}() starts with a unit in quotes: {', '.join(repr(u) for u in allowed)}")
    return unit


def _text(node: _Node) -> str:
    return node.sql if node.kind == "text" else f"cast({node.sql} as varchar)"


def _number_inside(node: _Node) -> str:
    return f"cast({node.sql} as integer)" if node.kind == "boolean" else node.sql


_ROW: dict[str, tuple[int, int | None, str | None, Callable[[str, list[_Node]], str]]] = {
    # name: (fewest values, most values, result kind, SQL)
    "abs": (1, 1, "number", lambda n, a: f"abs({a[0].sql})"),
    "sign": (1, 1, "number", lambda n, a: f"sign({a[0].sql})"),
    "round": (1, 2, "number", lambda n, a: f"round({a[0].sql}, {a[1].sql if len(a) > 1 else '0'})"),
    "floor": (1, 1, "number", lambda n, a: f"floor({a[0].sql})"),
    "ceil": (1, 1, "number", lambda n, a: f"ceil({a[0].sql})"),
    "ceiling": (1, 1, "number", lambda n, a: f"ceil({a[0].sql})"),
    "sqrt": (1, 1, "number", lambda n, a: f"sqrt({a[0].sql})"),
    "ln": (1, 1, "number", lambda n, a: f"ln({a[0].sql})"),
    "log": (1, 1, "number", lambda n, a: f"log10({a[0].sql})"),
    "log10": (1, 1, "number", lambda n, a: f"log10({a[0].sql})"),
    "exp": (1, 1, "number", lambda n, a: f"exp({a[0].sql})"),
    "power": (2, 2, "number", lambda n, a: f"power({a[0].sql}, {a[1].sql})"),
    "least": (2, None, None, lambda n, a: f"least({', '.join(x.sql for x in a)})"),
    "greatest": (2, None, None, lambda n, a: f"greatest({', '.join(x.sql for x in a)})"),
    "coalesce": (1, None, None, lambda n, a: f"coalesce({', '.join(x.sql for x in a)})"),
    "ifnull": (2, 2, None, lambda n, a: f"coalesce({a[0].sql}, {a[1].sql})"),
    "isnull": (1, 1, "boolean", lambda n, a: f"({a[0].sql} is null)"),
    "if": (2, 3, None, lambda n, a: f"(case when {a[0].sql} then {a[1].sql}"
                                    f"{f' else {a[2].sql}' if len(a) > 2 else ''} end)"),  # fmt: skip
    "lower": (1, 1, "text", lambda n, a: f"lower({_text(a[0])})"),
    "upper": (1, 1, "text", lambda n, a: f"upper({_text(a[0])})"),
    "trim": (1, 1, "text", lambda n, a: f"trim({_text(a[0])})"),
    "length": (1, 1, "number", lambda n, a: f"length({_text(a[0])})"),
    "left": (2, 2, "text", lambda n, a: f"left({_text(a[0])}, {a[1].sql})"),
    "right": (2, 2, "text", lambda n, a: f"right({_text(a[0])}, {a[1].sql})"),
    "replace": (3, 3, "text", lambda n, a: f"replace({_text(a[0])}, {_text(a[1])}, {_text(a[2])})"),
    "contains": (2, 2, "boolean", lambda n, a: f"contains(lower({_text(a[0])}), lower({_text(a[1])}))"),
    "startswith": (2, 2, "boolean", lambda n, a: f"starts_with(lower({_text(a[0])}), lower({_text(a[1])}))"),
    "endswith": (2, 2, "boolean", lambda n, a: f"ends_with(lower({_text(a[0])}), lower({_text(a[1])}))"),
    "concat": (1, None, "text", lambda n, a: f"concat({', '.join(x.sql for x in a)})"),
    "year": (1, 1, "number", lambda n, a: f"year({a[0].sql})"),
    "quarter": (1, 1, "number", lambda n, a: f"quarter({a[0].sql})"),
    "month": (1, 1, "number", lambda n, a: f"month({a[0].sql})"),
    "day": (1, 1, "number", lambda n, a: f"day({a[0].sql})"),
    "weekday": (1, 1, "number", lambda n, a: f"isodow({a[0].sql})"),
    "hour": (1, 1, "number", lambda n, a: f"hour({a[0].sql})"),
    "minute": (1, 1, "number", lambda n, a: f"minute({a[0].sql})"),
    "datetrunc": (2, 2, "date", lambda n, a: f"date_trunc('{_unit(n, a[0], DATE_UNITS)}', {a[1].sql})"),
    "datediff": (3, 3, "number", lambda n, a: f"date_diff('{_unit(n, a[0], DATE_UNITS)}', {a[1].sql}, {a[2].sql})"),
    "dateadd": (3, 3, "date",
                lambda n, a: f"({a[2].sql} + ({a[1].sql}) * interval 1 {_unit(n, a[0], DATE_UNITS)})"),  # fmt: skip
    "today": (0, 0, "date", lambda n, a: "current_date"),
    "now": (0, 0, "date", lambda n, a: "current_timestamp"),
    "number": (1, 1, "number", lambda n, a: f"try_cast({a[0].sql} as double)"),
    "text": (1, 1, "text", lambda n, a: f"cast({a[0].sql} as varchar)"),
    "date": (1, 1, "date", lambda n, a: f"try_cast({a[0].sql} as timestamp)"),
}
_ALIASES = {"iif": "if", "pow": "power", "date_trunc": "datetrunc", "date_diff": "datediff", "date_add": "dateadd",
            "str": "text", "len": "length", "avg": "avg", "mean": "avg", "average": "avg",
            "countd": "count_distinct", "starts_with": "startswith", "ends_with": "endswith"}  # fmt: skip
_AGG = {"sum": "sum({})", "avg": "avg({})", "median": "median({})", "min": "min({})", "max": "max({})",
        "count": "count({})", "count_distinct": "count(distinct {})"}  # fmt: skip
FUNCTIONS = sorted({*_ROW, *_AGG, *_ALIASES})
_UNIT_FIRST = ("datediff", "datetrunc", "dateadd")


# ------------------------------------------------------------------------------------ parser


class _Parser:
    # binding powers: the higher, the tighter
    INFIX = {"or": 1, "and": 2, "=": 4, "==": 4, "!=": 4, "<>": 4, "<": 4, "<=": 4, ">": 4, ">=": 4,
             "+": 5, "-": 5, "&": 5, "*": 6, "/": 6, "%": 6, "^": 8}  # fmt: skip

    def __init__(self, text: str, known: dict[str, Known]):
        self.tokens = _tokens(text)
        self.at = 0
        self.known = known
        self.depth = 0

    def peek(self) -> tuple[str, str, int] | None:
        return self.tokens[self.at] if self.at < len(self.tokens) else None

    def take(self) -> tuple[str, str, int]:
        token = self.peek()
        if token is None:
            raise UserError("the formula stops too soon: something is missing at its end")
        self.at += 1
        return token

    def expect(self, value: str) -> None:
        token = self.peek()
        if token is None or token[1] != value:
            where = f"{token[1]!r}" if token else "the end"
            raise UserError(f"the formula needs {value!r} before {where}")
        self.at += 1

    def word(self, token: tuple[str, str, int] | None) -> str | None:
        if token is None:
            return None
        return token[1].lower() if token[0] == "name" else token[1]

    def expression(self, power: int = 0) -> _Node:
        self.depth += 1
        if self.depth > MAX_DEPTH:
            raise UserError("the formula nests too deep")
        left = self.prefix()
        while True:
            op = self.word(self.peek())
            if op not in self.INFIX or (self.peek() or ("", "", 0))[0] not in ("op", "name"):
                break
            strength = self.INFIX[op]
            if strength <= power:
                break
            self.take()
            right = self.expression(strength - 1 if op == "^" else strength)  # ^ binds to the right
            left = self.combine(op, left, right)
        self.depth -= 1
        return left

    def combine(self, op: str, a: _Node, b: _Node) -> _Node:
        agg, row = a.agg or b.agg, a.row or b.row
        if op in ("and", "or"):
            return _Node(f"({a.sql} {op} {b.sql})", "boolean", agg, row)
        if op in ("=", "==", "!=", "<>", "<", "<=", ">", ">="):
            sql_op = {"==": "=", "!=": "<>"}.get(op, op)
            return _Node(f"({a.sql} {sql_op} {b.sql})", "boolean", agg, row)
        if op == "&":
            return _Node(f"concat({a.sql}, {b.sql})", "text", agg, row)
        if op == "/":
            return _Node(f"({_number_inside(a)} / nullif({_number_inside(b)}, 0))", "number", agg, row)
        if op == "^":
            return _Node(f"power({a.sql}, {b.sql})", "number", agg, row)
        kind = "date" if op in ("+", "-") and "date" in (a.kind, b.kind) else "number"
        return _Node(f"({_number_inside(a)} {op} {_number_inside(b)})", kind, agg, row)

    def prefix(self) -> _Node:
        token = self.take()
        kind, value, at = token
        if kind == "number":
            return _Node(value, "number", False, False)
        if kind == "string":
            text = value[1:-1].replace(value[0] * 2, value[0])
            return _Node(text_literal(text), "text", False, False, literal_text=text)
        if kind == "field":
            return self.field(value[1:-1].replace("]]", "]"))
        if kind == "op" and value == "(":
            inner = self.expression()
            self.expect(")")
            return inner
        if kind == "op" and value == "-":
            inner = self.expression(7)
            return _Node(f"(-{inner.sql})", "number", inner.agg, inner.row)
        if kind == "op" and value == "+":
            return self.expression(7)
        if kind == "name":
            word = value.lower()
            if word == "not":
                inner = self.expression(3)
                return _Node(f"(not {inner.sql})", "boolean", inner.agg, inner.row)
            if word in ("true", "false"):
                return _Node(word, "boolean", False, False)
            if word == "null":
                return _Node("null", None, False, False)
            following = self.peek()
            if following is not None and following[1] == "(":
                return self.call(value)
            return self.field(value)
        raise UserError(f"the formula has {value!r} where a value should be (at character {at + 1})")

    def field(self, name: str) -> _Node:
        found = self.known.get(name)
        if found is None:
            close = [k for k in self.known if k.lower() == name.lower()]
            hint = f" Did you mean [{close[0]}]?" if close else " Put field names in [brackets]."
            raise UserError(f"there is no field {name!r} in this data.{hint}")
        if found.broken is not None:
            raise UserError(f"it uses {name}, which does not work yet")
        if found.aggregate:
            return _Node(f"({found.sql})", "number", True, False)
        return _Node(found.sql, found.type, False, True)

    def call(self, raw_name: str) -> _Node:
        name = _ALIASES.get(raw_name.lower(), raw_name.lower())
        self.expect("(")
        args: list[_Node] = []
        unit = self.peek()
        if name in _UNIT_FIRST and unit and unit[0] == "name" and unit[1].lower() in DATE_UNITS and unit[1] not in self.known:
            # datediff(day, ...) reads like datediff('day', ...)
            self.take()
            args.append(_Node(text_literal(unit[1].lower()), "text", False, False, literal_text=unit[1].lower()))
            if (self.peek() or ("", "", 0))[1] == ",":
                self.take()
        if (self.peek() or ("", "", 0))[1] != ")":
            while True:
                args.append(self.expression())
                if (self.peek() or ("", "", 0))[1] == ",":
                    self.take()
                    continue
                break
        self.expect(")")
        if name in ("min", "max") and len(args) > 1:  # min(a, b) is the smaller of the two, row by row
            name = "least" if name == "min" else "greatest"
        if name in _AGG:
            if name == "count" and not args:
                return _Node("count(*)", "number", True, False)
            _need(raw_name, args, 1, 1)
            inner = args[0]
            if inner.agg:
                raise UserError(f"{raw_name}() cannot hold another sum, average or count")
            value = _number_inside(inner) if name in ("sum", "avg", "median") else inner.sql
            kind = inner.kind if name in ("min", "max") else "number"
            return _Node(_AGG[name].format(value), kind, True, False)
        if name not in _ROW:
            raise UserError(f"there is no function {raw_name}(). Functions: {', '.join(FUNCTIONS)}")
        low, high, kind, make = _ROW[name]
        _need(raw_name, args, low, high)
        result_kind = kind if kind is not None else next((a.kind for a in args[1:] if a.kind), args[0].kind if args else None)
        return _Node(make(raw_name, args), result_kind, any(a.agg for a in args), any(a.row for a in args))


def compile_formula(text: str, known: dict[str, Known]) -> Compiled:
    """The SQL for a formula over the fields in ``known``."""
    text = (text or "").strip()
    if not text:
        raise UserError("write a formula, like [profit] / [sales]")
    if len(text) > MAX_LENGTH:
        raise UserError(f"a formula is at most {MAX_LENGTH} characters")
    parser = _Parser(text, known)
    node = parser.expression()
    leftover = parser.peek()
    if leftover is not None:
        raise UserError(f"the formula has {leftover[1]!r} where it should end (at character {leftover[2] + 1})")
    if node.agg and node.row:
        raise UserError(
            "the formula mixes sums with single rows: put every field inside sum(), avg(), count()... "
            "or none of them"
        )
    return Compiled(node.sql, node.agg)

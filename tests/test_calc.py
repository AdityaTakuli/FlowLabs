"""Calculated fields: the formula language (core/calc.py) and charts that use it (core/bi.py)."""

from __future__ import annotations

import json

import pytest

from flowlabs.core import ai_bi, bi
from flowlabs.core.calc import FUNCTIONS, Known, compile_formula
from flowlabs.core.rpc import Engine
from flowlabs.core.util import UserError

KNOWN = {
    "profit": Known('"profit"', "number"),
    "sales": Known('"sales"', "number"),
    "region": Known('"region"', "text"),
    "won": Known('"won"', "boolean"),
    "Order Date": Known('"Order Date"', "date"),
    "a]b": Known('"a]b"', "number"),
    "margin": Known('(sum("profit") / nullif(sum("sales"), 0))', "number", aggregate=True),
}


def sql(text):
    return compile_formula(text, KNOWN).sql


# ----------------------------------------------------------------------------- the language


@pytest.mark.parametrize(
    "text, expected",
    [
        ("[profit] / [sales]", '("profit" / nullif("sales", 0))'),
        ("profit - sales * 2", '("profit" - ("sales" * 2))'),
        ("(profit - sales) * 2", '(("profit" - "sales") * 2)'),
        ("2 ^ 3 ^ 2", "power(2, power(3, 2))"),
        ("-[profit] + 1", '((-"profit") + 1)'),
        ("[Order Date]", '"Order Date"'),
        ("[a]]b] * 1", '("a]b" * 1)'),
        ("if([sales] > 100, 'big', 'small')", "(case when (\"sales\" > 100) then 'big' else 'small' end)"),
        ("IIF(won, 1, 0)", '(case when "won" then 1 else 0 end)'),
        ("not won and sales >= 10 or region = 'x'", '(((not "won") and ("sales" >= 10)) or ("region" = \'x\'))'),
        ("sales != 1", '("sales" <> 1)'),
        ("region & ' / ' & 'x'", "concat(concat(\"region\", ' / '), 'x')"),
        ("contains(region, 'it''s')", "contains(lower(\"region\"), lower('it''s'))"),
        ('"double ""quoted"""', "'double \"quoted\"'"),
        ("datediff('day', [Order Date], today())", "date_diff('day', \"Order Date\", current_date)"),
        ("dateadd('month', 3, [Order Date])", '("Order Date" + (3) * interval 1 month)'),
        ("datediff(day, [Order Date], now())", "date_diff('day', \"Order Date\", current_timestamp)"),
        ("datetrunc(Month, [Order Date])", "date_trunc('month', \"Order Date\")"),
        ("min(profit, sales)", 'least("profit", "sales")'),
        ("won + 1", '(cast("won" as integer) + 1)'),
        ("round(profit, 2)", 'round("profit", 2)'),
        ("1.5e3 + .5", "(1.5e3 + .5)"),
    ],
)
def test_formulas_become_sql(text, expected):
    assert sql(text) == expected


@pytest.mark.parametrize(
    "text, expected",
    [
        ("sum(profit) / sum(sales)", '(sum("profit") / nullif(sum("sales"), 0))'),
        ("avg(won)", 'avg(cast("won" as integer))'),
        ("countd([region])", 'count(distinct "region")'),
        ("count()", "count(*)"),
        ("[margin] * 100", '(((sum("profit") / nullif(sum("sales"), 0))) * 100)'),
        ("max([Order Date])", 'max("Order Date")'),
    ],
)
def test_sums_make_an_aggregate(text, expected):
    found = compile_formula(text, KNOWN)
    assert found.sql == expected and found.aggregate


@pytest.mark.parametrize(
    "text, message",
    [
        ("", "write a formula"),
        ("profit + sum(sales)", "mixes sums with single rows"),
        ("sum(sum(profit))", "cannot hold another"),
        ("nope + 1", "no field 'nope'.*brackets"),
        ("Profit + 1", "Did you mean \\[profit\\]"),
        ("foo(1)", "no function foo"),
        ("datediff(fortnight, profit, sales)", "no field 'fortnight'"),
        ("datetrunc('fortnight', [Order Date])", "unit in quotes"),
        ("(1 + 2", "needs '\\)'"),
        ("1 +", "stops too soon"),
        ("1 2", "should end"),
        ("round(1, 2, 3)", "takes 1 to 2 values, not 3"),
        ("today(1)", "takes 0 values"),
        ("'open", "does not fit"),
        ("[open", "does not fit"),
        ("x" * 2001, "at most"),
        ("(" * 50 + "1" + ")" * 50, "nests too deep"),
    ],
)
def test_mistakes_say_what_is_wrong(text, message):
    with pytest.raises(UserError, match=message):
        compile_formula(text, KNOWN)


@pytest.mark.parametrize(
    "text",
    [
        "[profit]; drop table t",
        "profit -- comment",
        "profit /* hidden */",
        "1); select 1; --",
        "select profit from t",
        "(select 1)",
        "read_csv('/etc/passwd')",
        "getenv('HOME')",
        "[profit] || 'x'",
        "profit::varchar",
        "profit.x",
        "$1",
        "`profit`",
    ],
)
def test_formulas_cannot_reach_the_sql(text):
    # nothing but fields, values, operators and the listed functions: anything else is refused
    with pytest.raises(UserError):
        compile_formula(text, KNOWN)


def test_strings_are_quoted_whatever_they_hold():
    assert sql("'x''); drop table t; --'") == "'x''); drop table t; --'"


def test_every_function_is_listed():
    for name in ("if", "datediff", "countd", "round", "contains", "today"):
        assert name in FUNCTIONS


# ----------------------------------------------------------------------------- in charts


@pytest.fixture
def engine(tmp_path):
    return Engine(tmp_path / "workspace")


@pytest.fixture
def src(engine):
    churn = engine.call("datasets.import_sample", {"sample_id": "churn"})
    return {"dataset_id": churn["id"]}


CALCS = [
    {"name": "yearly", "formula": "[monthly_charges] * 12"},
    {"name": "churn rate", "formula": "avg([churned])"},
    {"name": "spend", "formula": "if([monthly_charges] > 60, 'high', 'low')"},
    {"name": "churn %", "formula": "[churn rate] * 100"},
    {"name": "years", "formula": "datediff('year', [signup_date], date('2030-01-01'))"},
]


def fields_of(engine, src, calcs):
    found = engine.call("bi.fields", {"source": src, "calcs": calcs})
    return {f["name"]: f for f in found["fields"]}, found.get("calc_errors", {})


def test_calculations_are_fields_with_a_type_and_a_role(engine, src):
    by, errors = fields_of(engine, src, CALCS)
    assert errors == {}
    assert (by["yearly"]["type"], by["yearly"]["role"], by["yearly"]["aggregate"]) == ("number", "measure", False)
    assert (by["spend"]["type"], by["spend"]["role"], by["spend"]["distinct"]) == ("text", "dimension", 2)
    assert (by["churn rate"]["role"], by["churn rate"]["aggregate"]) == ("measure", True)
    assert by["churn %"]["formula"] == "[churn rate] * 100" and by["churn %"]["aggregate"] is True
    assert by["years"]["type"] == "integer"
    assert "formula" not in by["plan_type"]  # the data's own fields are as they were


def test_a_row_calculation_groups_and_sums_like_any_field(engine, src):
    by_spend = engine.call("bi.query", {"spec": {"source": src, "calcs": CALCS, "x": {"field": "spend"},
                                                 "y": [{"field": "yearly", "agg": "avg"}, {"field": "*", "agg": "count"}]}})  # fmt: skip
    rows = {r[0]: r[1:] for r in by_spend["rows"]}
    assert set(rows) == {"high", "low"} and sum(n for _, n in rows.values()) == 2000
    assert rows["high"][0] > rows["low"][0]
    assert [c["label"] for c in by_spend["columns"]] == ["spend", "Average of yearly", "Rows"]


def test_an_aggregate_calculation_is_used_as_it_is(engine, src):
    spec = {"source": src, "calcs": CALCS, "x": {"field": "contract"}, "y": [{"field": "churn %", "agg": "calc"}]}
    result = engine.call("bi.query", {"spec": spec})
    assert result["columns"][1]["label"] == "churn %" and result["columns"][1]["role"] == "measure"
    plain = engine.call("bi.query", {"spec": {**spec, "calcs": [], "y": [{"field": "churned", "agg": "avg"}]}})
    expected = {r[0]: r[1] * 100 for r in plain["rows"]}
    assert {r[0]: r[1] for r in result["rows"]} == pytest.approx(expected)
    # an "agg" sent with it does not sum it up twice, wherever it is put
    again = engine.call("bi.query", {"spec": {**spec, "y": [{"field": "churn %", "agg": "sum"}]}})
    assert again["rows"] == result["rows"]
    alone = engine.call("bi.query", {"spec": {"source": src, "calcs": CALCS, "y": [{"field": "churn rate"}]}})
    assert len(alone["rows"]) == 1 and 0 < alone["rows"][0][0] < 1


def test_a_calculation_can_be_filtered_and_lists_its_values(engine, src):
    spec = {"source": src, "calcs": CALCS, "y": [{"field": "*", "agg": "count"}],
            "filters": [{"field": "spend", "op": "in", "values": ["high"]}]}  # fmt: skip
    high = engine.call("bi.query", {"spec": spec})["rows"][0][0]
    values = engine.call("bi.values", {"source": src, "field": "spend", "calcs": CALCS})
    assert dict(map(tuple, values["values"]))["high"] == high and values["distinct"] == 2
    ranged = engine.call("bi.values", {"source": src, "field": "yearly", "calcs": CALCS})
    assert ranged["min"] > 0 and ranged["max"] > ranged["min"]


def test_a_sum_cannot_pick_rows(engine, src):
    with pytest.raises(UserError, match="cannot pick rows"):
        engine.call("bi.query", {"spec": {"source": src, "calcs": CALCS, "y": [{"field": "*", "agg": "count"}],
                                          "filters": [{"field": "churn rate", "op": "range", "min": 0.1}]}})  # fmt: skip
    with pytest.raises(UserError, match="no values of its own"):
        engine.call("bi.values", {"source": src, "field": "churn rate", "calcs": CALCS})
    # a dashboard's filter on it skips the chart
    found = engine.call("bi.query", {"spec": {"source": src, "calcs": CALCS, "y": [{"field": "*", "agg": "count"}]},
                                     "filters": [{"field": "churn rate", "op": "range", "min": 0.9}]})  # fmt: skip
    assert found["rows"] == [[2000]]


def test_broken_calculations_are_named_and_break_only_charts_that_use_them(engine, src):
    calcs = [*CALCS, {"name": "bad", "formula": "[plan_type] + 1"}, {"name": "uses bad", "formula": "[bad] * 2"},
             {"name": "plan_type", "formula": "1"}, {"name": "", "formula": "1"}, {"name": "typo", "formula": "[nope]"}]  # fmt: skip
    by, errors = fields_of(engine, src, calcs)
    assert "+ does not work on text and a number" in errors["bad"]
    assert "uses bad, which does not work" in errors["uses bad"]
    assert "already a field called plan_type" in errors["plan_type"]
    assert "needs a name" in errors["(no name)"] and "no field 'nope'" in errors["typo"]
    assert "bad" not in by and by["plan_type"].get("formula") is None
    ok = engine.call("bi.query", {"spec": {"source": src, "calcs": calcs, "x": {"field": "spend"},
                                           "y": [{"field": "*", "agg": "count"}]}})  # fmt: skip
    assert len(ok["rows"]) == 2
    with pytest.raises(UserError, match="the calculation bad does not work"):
        engine.call("bi.query", {"spec": {"source": src, "calcs": calcs, "y": [{"field": "bad", "agg": "sum"}]}})


def test_a_calculation_can_only_use_the_ones_before_it(engine, src):
    calcs = [{"name": "b", "formula": "[a] + 1"}, {"name": "a", "formula": "1"}]
    by, errors = fields_of(engine, src, calcs)
    assert "no field 'a'" in errors["b"] and "a" in by


def test_calculations_work_on_a_query_and_text_numbers(engine):
    orders = engine.call("datasets.import_sample", {"sample_id": "orders"})
    src = {"dataset_id": orders["id"]}
    # "1,909.47" is a number written as text: a formula sees the number
    calcs = [{"name": "with tax", "formula": "[amount] * 1.2"}, {"name": "ordered year", "formula": "year([ordered_on])"}]
    by, errors = fields_of(engine, src, calcs)
    assert errors == {} and by["with tax"]["type"] == "number"
    result = engine.call("bi.query", {"spec": {"source": src, "calcs": calcs, "y": [{"field": "with tax", "agg": "sum"},
                                                                                      {"field": "amount", "agg": "sum"}]}})  # fmt: skip
    taxed, plain = result["rows"][0]
    assert taxed == pytest.approx(plain * 1.2)
    query = {"sql": "select 10 as price, 4 as cost from messy_orders limit 3"}
    by, errors = fields_of(engine, query, [{"name": "gain", "formula": "price - cost"}])
    assert errors == {} and by["gain"]["type"] == "integer"


def test_dividing_by_zero_is_empty_not_an_error(engine, src):
    calcs = [{"name": "odd", "formula": "[monthly_charges] / ([support_calls] - [support_calls])"}]
    result = engine.call("bi.query", {"spec": {"source": src, "calcs": calcs, "y": [{"field": "odd", "agg": "sum"}]}})
    assert result["rows"] == [[None]]


def test_calculations_are_not_sql(engine, src):
    calcs = [{"name": "x", "formula": "1); drop table customer_churn; --"}, {"name": "y", "formula": "(select 1)"}]
    by, errors = fields_of(engine, src, calcs)
    assert set(errors) == {"x", "y"}
    assert engine.call("bi.fields", {"source": src})["rows"] == 2000


# ----------------------------------------------------------------------------- the AI panel


def test_the_ai_can_add_a_chart_with_calculations(engine, src):
    ws = engine.ws
    board = bi.empty()
    chart = {"dataset_id": src["dataset_id"], "x": {"field": "contract"},
             "calcs": [{"name": "Churn %", "formula": "avg([churned]) * 100"}, {"name": "broken", "formula": "[nope] + 1"}],
             "y": [{"field": "Churn %", "agg": "sum"}, {"field": "broken", "agg": "sum"}]}  # fmt: skip
    raw = {"type": "dashboard", "change": "add_chart", "item": "", "params_json": json.dumps(chart)}
    found = ai_bi.validate(ws, raw, board)
    chart = found["chart"]
    assert chart["calcs"] == [{"name": "Churn %", "formula": "avg([churned]) * 100"}]
    assert chart["y"] == [{"field": "Churn %", "agg": "calc"}]
    assert found["label"] == "Add chart: Churn % by contract" and "broken" in found["dropped"]
    assert len(engine.call("bi.query", {"spec": chart})["rows"]) == 3


def test_a_chart_the_ai_changes_keeps_its_calculations(engine, src):
    ws = engine.ws
    chart = {"source": {"dataset_id": src["dataset_id"], "label": "Customer churn"}, "calcs": CALCS[:2],
             "x": {"field": "contract"}, "y": [{"field": "churn rate", "agg": "calc"}]}  # fmt: skip
    board = {**bi.empty(), "tiles": [{"id": "t1", "kind": "chart", "chart": chart, "x": 0, "y": 0, "w": 6, "h": 4}]}
    text = ai_bi.describe(ws, board)
    assert "calcs: yearly = [monthly_charges] * 12; churn rate = avg([churned])" in text
    raw = {"type": "dashboard", "change": "update_chart", "item": "t1",
           "params_json": '{"x": {"field": "plan_type"}, "y": [{"field": "churn rate"}, {"field": "yearly", "agg": "avg"}]}'}  # fmt: skip
    found = ai_bi.validate(ws, raw, board)
    assert found["chart"]["calcs"] == CALCS[:2]
    assert found["chart"]["y"] == [{"field": "churn rate", "agg": "calc"}, {"field": "yearly", "agg": "avg"}]

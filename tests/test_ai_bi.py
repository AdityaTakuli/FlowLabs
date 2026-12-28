"""The AI panel on a dashboard: what it is told, and the chart changes it may suggest."""

from __future__ import annotations

import json

import pytest

from flowlabs.core import ai, ai_bi, bi


@pytest.fixture
def churn_id(churn):
    return churn["id"]


@pytest.fixture
def board(churn_id):
    chart = {"source": {"dataset_id": churn_id, "label": "Customer churn"}, "title": "",
             "x": {"field": "plan_type"}, "y": [{"field": "monthly_charges", "agg": "sum"}]}  # fmt: skip
    return {**bi.empty(), "tiles": [{"id": "t1", "kind": "chart", "chart": chart, "x": 0, "y": 0, "w": 6, "h": 4},
                                    {"id": "t2", "kind": "text", "text": "# Notes", "x": 6, "y": 0, "w": 6, "h": 2}]}  # fmt: skip


def action(change, item="", **chart):
    return {"type": "dashboard", "change": change, "item": item, "params_json": json.dumps(chart) if chart else ""}


def test_the_ai_is_told_the_tiles_and_the_fields(ws, board, churn_id):
    text = ai_bi.describe(ws, board)
    assert "t1" in text and "Sum of monthly_charges by plan_type" in text and "t2" in text
    assert churn_id in text and "Customer churn" in text
    assert "plan_type text" in text and "monthly_charges number" in text and "signup_date date" in text


def test_a_new_chart_is_cleaned_and_checked(ws, board, churn_id):
    raw = action("add_chart", dataset_id=churn_id, mark="line", title="Signups",
                 x={"field": "signup_date", "time": "month"}, y=[{"field": "*"}, {"field": "nope", "agg": "sum"}],
                 color="contract", filters=[{"field": "churned", "op": "in", "values": [True]},
                                            {"field": "ghost", "op": "in", "values": [1]}],
                 sort={"key": "x"}, limit=5000, options={"stacked": 1, "evil": True})  # fmt: skip
    found = ai_bi.validate(ws, raw, board)
    assert found["label"] == "Add chart: Signups" and found["item"] == "" and found["dropped"] == ["ghost", "nope"]
    chart = found["chart"]
    assert chart["source"] == {"dataset_id": churn_id, "label": "Customer churn"}
    assert chart["x"] == {"field": "signup_date", "time": "month"} and chart["y"] == [{"field": "*", "agg": "count"}]
    assert chart["color"] == {"field": "contract"} and chart["mark"] == "line"
    assert chart["filters"] == [{"field": "churned", "op": "in", "values": [True]}]
    assert chart["sort"] == {"key": "x", "descending": False} and chart["limit"] is None
    assert chart["options"] == {"stacked": True}
    # and it runs
    assert bi.query(ws, chart)["rows"]


def test_sums_of_text_become_counts(ws, board, churn_id):
    found = ai_bi.validate(ws, action("add_chart", dataset_id=churn_id, x="contract",
                                      y=[{"field": "plan_type", "agg": "sum"}]), board)  # fmt: skip
    assert found["chart"]["y"] == [{"field": "plan_type", "agg": "count_distinct"}]


def test_changing_and_removing_tiles(ws, board):
    changed = ai_bi.validate(ws, action("update_chart", "t1", x="contract", y=[{"field": "monthly_charges", "agg": "avg"}],
                                        mark="bar"), board)  # fmt: skip
    # the dataset is kept from the chart it changes
    assert (
        changed["item"] == "t1"
        and changed["chart"]["source"]["dataset_id"] == board["tiles"][0]["chart"]["source"]["dataset_id"]
    )
    assert changed["label"] == "Change Average of monthly_charges by contract"
    removed = ai_bi.validate(ws, action("remove_tile", "t1"), board)
    assert removed == {"type": "dashboard", "change": "remove_tile", "item": "t1", "chart": None,
                       "label": "Remove Sum of monthly_charges by plan_type", "dropped": []}  # fmt: skip
    note = ai_bi.validate(ws, action("remove_tile", "t2"), board)
    assert note["label"] == "Remove the text note"


@pytest.mark.parametrize(
    "raw",
    [
        {"type": "sql", "sql": "select 1"},
        {"type": "dashboard", "change": "drop_everything"},
        {"type": "dashboard", "change": "remove_tile", "item": "t9"},
        {"type": "dashboard", "change": "update_chart", "item": "t2", "params_json": '{"x": "contract"}'},  # a note
        {"type": "dashboard", "change": "add_chart", "params_json": "not json"},
        {"type": "dashboard", "change": "add_chart", "params_json": '{"dataset_id": "d_missing", "x": "a"}'},
        {"type": "dashboard", "change": "add_chart", "params_json": '{"dataset_id": "../x", "x": "a"}'},
        "nonsense",
    ],
)
def test_bad_suggestions_are_dropped(ws, board, raw):
    assert ai_bi.validate(ws, raw, board) is None


def test_at_most_a_few_changes_at_once(ws, board, churn_id):
    many = [action("add_chart", dataset_id=churn_id, x="contract", y=["*"])] * 20
    assert len(ai_bi.actions(ws, many, board)) == ai_bi.MAX_ACTIONS
    assert ai_bi.actions(ws, many, None) == []


def test_the_chat_on_a_dashboard(ws, board, churn_id, monkeypatch):
    seen = {}

    def fake(provider, key, model, base_url, messages, schema=None, max_tokens=0):
        seen["system"] = messages[0]["content"]
        chart = {"dataset_id": churn_id, "x": "contract", "y": [{"field": "*"}], "mark": "pie"}
        return json.dumps({"message": "Here is a pie.", "actions": [
            {"type": "dashboard", "change": "add_chart", "item": "", "params_json": json.dumps(chart)},
            {"type": "sql", "sql": "select 1", "run": True},  # not on this page
        ]})  # fmt: skip

    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    ai.configure(ws, key="gsk_" + "a" * 40)
    monkeypatch.setattr(ai, "_ask", fake)
    answer = ai.chat(ws, [{"role": "user", "content": "contracts as a pie"}], view="Dashboard Churn",
                     can=["dashboard"], dashboard=board)  # fmt: skip
    assert answer["message"] == "Here is a pie."
    (only,) = answer["actions"]
    assert (
        only["type"] == "dashboard"
        and only["chart"]["mark"] == "pie"
        and only["label"] == "Add chart: Rows by contract"
    )
    assert "params_json" in seen["system"] and "t1" in seen["system"] and "plan_type text" in seen["system"]

    # without a dashboard the ability is not offered, and dashboard actions are dropped
    answer = ai.chat(ws, [{"role": "user", "content": "contracts as a pie"}], can=["dashboard"], dashboard=None)
    assert answer["actions"] == [] and "Nothing on this page can be changed" in seen["system"]


def test_a_chart_on_a_database_query_keeps_its_query(ws, tmp_path):
    import sqlite3

    from flowlabs.core import sql

    path = tmp_path / "shop.sqlite"
    with sqlite3.connect(path) as db:
        db.execute("create table orders(city text, amount real)")
        db.executemany("insert into orders values (?, ?)", [("Pune", 9.5), ("Delhi", 20.0)])
    saved = sql.save_connection(ws, {"kind": "sqlite", "database": str(path), "name": "Shop"})
    source = {"connection_id": saved["id"], "sql": "select * from orders", "label": "Shop"}
    board = {**bi.empty(), "tiles": [{"id": "t1", "kind": "chart", "chart": {"source": source, "x": {"field": "city"}, "y": [{"field": "*", "agg": "count"}]},
                                      "x": 0, "y": 0, "w": 6, "h": 4}]}  # fmt: skip
    text = ai_bi.describe(ws, board)
    assert "a query on the database Shop" in text and "fields of tile t1's query" in text and "amount number*" in text
    changed = ai_bi.validate(ws, action("update_chart", "t1", x="city", y=[{"field": "amount", "agg": "sum"}]), board)
    assert changed["chart"]["source"] == source and changed["chart"]["y"] == [{"field": "amount", "agg": "sum"}]
    assert bi.query(ws, changed["chart"])["rows"] == [["Delhi", 20.0], ["Pune", 9.5]]


def test_number_formats_are_kept_and_checked(ws, board, churn_id):
    raw = action("add_chart", dataset_id=churn_id, x="contract",
                 y=[{"field": "churned", "agg": "avg", "format": {"style": "percent", "decimals": 1.0}},
                    {"field": "monthly_charges", "agg": "sum", "format": {"style": "currency", "currency": "eur"}},
                    {"field": "*", "format": {"style": "number", "decimals": 99}},
                    {"field": "tenure_months", "agg": "max", "format": {"style": "<script>"}}])  # fmt: skip
    ys = ai_bi.validate(ws, raw, board)["chart"]["y"]
    assert ys[0]["format"] == {"style": "percent", "decimals": 1}
    assert ys[1]["format"] == {"style": "currency", "currency": "EUR"}
    assert ys[2] == {"field": "*", "agg": "count", "format": {"style": "number"}}
    assert "format" not in ys[3]
    assert "percent" in ai_bi.ABILITY


def test_reference_lines_are_kept_and_checked(ws, board, churn_id):
    lines = [
        {"kind": "average"},
        {"kind": "value", "value": "1,500", "label": "  Target  "},
        {"kind": "value", "value": float("inf")},
        {"kind": "value", "value": True},
        {"kind": "value"},
        {"kind": "trend"},
        "average",
        {"kind": "median", "label": "x" * 90},
        *({"kind": "max"} for _ in range(10)),
    ]
    raw = action("add_chart", dataset_id=churn_id, x="contract", y=[{"field": "monthly_charges", "agg": "sum"}],
                 options={"stacked": 1, "lines": lines, "evil": "<script>"})  # fmt: skip
    chart = ai_bi.validate(ws, raw, board)["chart"]
    got = chart["options"]["lines"]
    assert got[:3] == [{"kind": "average"}, {"kind": "value", "value": 1500.0, "label": "Target"}, {"kind": "median", "label": "x" * 40}]
    assert len(got) == ai_bi.MAX_LINES and all(line == {"kind": "max"} for line in got[3:])
    assert chart["options"]["stacked"] is True and "evil" not in chart["options"]
    assert "lines" in ai_bi.ABILITY
    # the AI is told the lines a chart has
    board["tiles"][0]["chart"]["options"] = {"lines": [{"kind": "average"}, {"kind": "value", "value": 9, "label": "Goal"}]}
    assert "lines: average, Goal at 9" in ai_bi.describe(ws, board)


def test_no_lines_no_key(ws, board, churn_id):
    raw = action("add_chart", dataset_id=churn_id, x="contract", y=[{"field": "monthly_charges", "agg": "sum"}], options={"lines": "average"})
    assert ai_bi.validate(ws, raw, board)["chart"]["options"] == {}

"""The BI builder's engine: fields, chart queries, filter values and dashboards on disk."""

from __future__ import annotations

import pytest

from flowlabs.core import bi
from flowlabs.core.rpc import Engine
from flowlabs.core.util import UserError


@pytest.fixture
def engine(tmp_path):
    return Engine(tmp_path / "workspace")


@pytest.fixture
def churn(engine):
    return engine.call("datasets.import_sample", {"sample_id": "churn"})


@pytest.fixture
def src(churn):
    return {"dataset_id": churn["id"]}


def run(engine, src, **spec):
    filters = spec.pop("dashboard_filters", None)
    params = {"spec": {"source": src, **spec}}
    if filters is not None:
        params["filters"] = filters
    return engine.call("bi.query", params)


def labels(result):
    return [c["label"] for c in result["columns"]]


# ----------------------------------------------------------------------------- fields


def test_fields_get_a_type_and_a_role(engine, src):
    found = engine.call("bi.fields", {"source": src})
    assert found["table"] == "customer_churn" and found["rows"] == 2000
    by = {f["name"]: f for f in found["fields"]}
    assert by["plan_type"] == {"name": "plan_type", "type": "text", "role": "dimension", "distinct": 4}
    assert (by["monthly_charges"]["type"], by["monthly_charges"]["role"]) == ("number", "measure")
    assert by["signup_date"]["type"] == "date" and by["churned"]["type"] == "boolean"
    # whole numbers with a few values are categories: 9 different support calls
    assert (by["support_calls"]["type"], by["support_calls"]["role"]) == ("integer", "dimension")


def test_dates_and_numbers_written_as_text_are_read_as_such(engine):
    orders = engine.call("datasets.import_sample", {"sample_id": "orders"})
    src = {"dataset_id": orders["id"]}
    by = {f["name"]: f for f in engine.call("bi.fields", {"source": src})["fields"]}
    # "1,909.47" and a mix of ISO and dd/mm/yyyy dates
    assert by["amount"]["type"] == "number" and by["amount"]["from_text"] is True
    assert by["ordered_on"]["type"] == "date" and by["ordered_on"]["from_text"] is True
    assert by["order_ref"]["type"] == "text"
    result = run(engine, src, x={"field": "ordered_on", "time": "month"}, y=[{"field": "amount", "agg": "sum"}])
    assert labels(result) == ["Month of ordered_on", "Sum of amount"]
    assert result["rows"] and all(isinstance(r[1], float) and r[1] > 0 for r in result["rows"] if r[0] is not None)


def test_codes_with_leading_zeros_stay_text(engine, churn):
    sql = "select lpad(cast(range as varchar), 5, '0') as zip, cast(range as varchar) as n from range(50)"
    by = {f["name"]: f for f in engine.call("bi.fields", {"source": {"sql": sql}})["fields"]}
    assert by["zip"]["type"] == "text" and "from_text" not in by["zip"]
    assert by["n"]["type"] == "number" and by["n"]["from_text"] is True


# ----------------------------------------------------------------------------- queries


def test_a_measure_by_a_category_sums_up_largest_first(engine, src):
    result = run(engine, src, x={"field": "plan_type"}, y=[{"field": "monthly_charges", "agg": "sum"}])
    assert labels(result) == ["plan_type", "Sum of monthly_charges"]
    assert [r[0] for r in result["rows"]] == ["plus", "pro", "enterprise", "basic"]
    totals = [r[1] for r in result["rows"]]
    assert totals == sorted(totals, reverse=True) and round(sum(totals)) == 106228
    assert not result["raw"] and not result["truncated"] and not result["sampled"]
    assert 'from "customer_churn"' in result["sql"]


def test_months_split_by_colour_come_in_time_order(engine, src):
    result = run(engine, src, x={"field": "signup_date", "time": "month"}, y=[{"field": "*", "agg": "count"}],
                 color={"field": "contract"})  # fmt: skip
    assert labels(result) == ["Month of signup_date", "Rows", "contract"]
    months = [r[0] for r in result["rows"]]
    assert months == sorted(months) and months[0].startswith("2020-08-01")
    assert sum(r[1] for r in result["rows"]) == 2000


def test_a_number_on_x_makes_bins(engine, src):
    result = run(engine, src, x={"field": "monthly_charges", "bin": "auto"}, y=[{"field": "*", "agg": "count"}])
    assert labels(result) == ["monthly_charges (bins of 10)", "Rows"]
    assert result["rows"][0] == [0.0, 21] and sum(r[1] for r in result["rows"]) == 2000
    sized = run(engine, src, x={"field": "monthly_charges", "bin": 25}, y=[{"field": "*", "agg": "count"}])
    assert [r[0] for r in sized["rows"]][:3] == [0.0, 25.0, 50.0]


def test_two_raw_numbers_are_a_scatter_of_rows(engine, src):
    result = run(engine, src, x={"field": "tenure_months"}, y=[{"field": "monthly_charges"}], color={"field": "churned"},
                 mark="scatter")  # fmt: skip
    assert result["raw"] and result["total"] == 2000 and len(result["rows"]) == 2000 and not result["sampled"]
    assert labels(result) == ["tenure_months", "monthly_charges", "churned"]


def test_big_raw_results_are_sampled_and_tables_are_cut(engine, src, monkeypatch):
    monkeypatch.setattr(bi, "MAX_POINTS", 300)
    monkeypatch.setattr(bi, "MAX_TABLE", 100)
    scatter = run(engine, src, x={"field": "tenure_months"}, y=[{"field": "monthly_charges"}], mark="scatter")
    assert scatter["sampled"] and len(scatter["rows"]) == 300 and scatter["total"] == 2000
    again = run(engine, src, x={"field": "tenure_months"}, y=[{"field": "monthly_charges"}], mark="scatter")
    assert again["rows"] == scatter["rows"]  # the same sample each time
    table = run(engine, src, x={"field": "customer_id"}, y=[{"field": "monthly_charges"}], mark="table")
    assert not table["sampled"] and table["truncated"] and len(table["rows"]) == 100


def test_numbers_without_a_category_are_one_row(engine, src):
    result = run(engine, src, y=[{"field": "monthly_charges", "agg": "avg"}, {"field": "churned", "agg": "avg"}])
    assert labels(result) == ["Average of monthly_charges", "Average of churned"]
    (row,) = result["rows"]
    assert round(row[0], 2) == 54.36 and row[1] == pytest.approx(0.209)


def test_a_heatmap_groups_by_two_categories(engine, src):
    result = run(engine, src, x={"field": "plan_type"}, y=[{"field": "contract"}],
                 color={"field": "churned", "agg": "avg"}, mark="heatmap")  # fmt: skip
    assert labels(result) == ["plan_type", "contract", "Average of churned"] and len(result["rows"]) == 12
    assert all(0 <= r[2] <= 1 for r in result["rows"])


def test_date_parts_and_every_aggregate(engine, src):
    days = run(engine, src, x={"field": "signup_date", "time": "weekday"}, y=[{"field": "*", "agg": "count"}])
    assert [r[0] for r in days["rows"]] == [1, 2, 3, 4, 5, 6, 7] and labels(days)[0] == "Weekday of signup_date"
    for agg in bi.AGGREGATES:
        result = run(engine, src, x={"field": "contract"}, y=[{"field": "tenure_months", "agg": agg}])
        assert len(result["rows"]) == 3, agg
    distinct = run(engine, src, y=[{"field": "plan_type", "agg": "count_distinct"}])
    assert distinct["rows"] == [[4]]


def test_filters_top_n_and_sort(engine, src):
    result = run(engine, src, x={"field": "contract"}, y=[{"field": "*", "agg": "count"}],
                 filters=[{"field": "plan_type", "op": "in", "values": ["plus", None]},
                          {"field": "monthly_charges", "op": "range", "min": 20, "max": 80},
                          {"field": "signup_date", "op": "range", "min": "2025-01-01"}],
                 limit=2, sort={"key": "x", "descending": True})  # fmt: skip
    assert result["rows"] == [["one_year", 44], ["month_to_month", 82]]
    none = run(
        engine, src, y=[{"field": "*", "agg": "count"}], filters=[{"field": "plan_type", "op": "in", "values": []}]
    )
    assert none["rows"] == [[0]]
    every = run(
        engine, src, y=[{"field": "*", "agg": "count"}], filters=[{"field": "plan_type", "op": "not_in", "values": []}]
    )
    assert every["rows"] == [[2000]]
    plus = run(
        engine,
        src,
        y=[{"field": "*", "agg": "count"}],
        filters=[{"field": "plan_type", "op": "contains", "value": "PL"}],
    )
    assert plus["rows"] == [[625]]
    gaps = run(engine, src, y=[{"field": "*", "agg": "count"}], filters=[{"field": "plan_type", "op": "null"}])
    assert gaps["rows"] == [[0]]


def test_dashboard_filters_skip_charts_without_the_field(engine, src):
    result = run(engine, src, x={"field": "signup_date", "time": "weekday"}, y=[{"field": "*", "agg": "count"}],
                 dashboard_filters=[{"field": "nope", "op": "in", "values": [1]},
                                    {"field": "churned", "op": "in", "values": [True]}])  # fmt: skip
    assert sum(r[1] for r in result["rows"]) == 418


def test_query_many_reports_each_chart_on_its_own(engine, src):
    good = {"source": src, "x": {"field": "plan_type"}, "y": [{"field": "*", "agg": "count"}]}
    bad = {"source": src, "y": [{"field": "plan_type", "agg": "sum"}]}
    gone = {"source": {"dataset_id": "d_missing"}, "x": {"field": "plan_type"}}
    out = engine.call("bi.query_many", {"items": [{"spec": good}, {"spec": bad}, {"spec": gone}]})
    assert len(out[0]["result"]["rows"]) == 4
    assert "count it instead of sum" in out[1]["error"] and "dataset" in out[2]["error"]


def test_a_chart_on_a_query(engine, churn):
    sql = "select plan_type, avg(monthly_charges) as charge from customer_churn group by 1;"
    result = run(engine, {"sql": sql}, x="plan_type", y=[{"field": "charge", "agg": "max"}])
    assert len(result["rows"]) == 4 and labels(result) == ["plan_type", "Maximum of charge"]
    with pytest.raises(UserError, match="there is no table churn. Your tables: customer_churn"):
        engine.call("bi.fields", {"source": {"sql": "select * from churn"}})


@pytest.mark.parametrize(
    "spec, message",
    [
        ({"x": {"field": 'x"; drop table t; --'}}, "there is no field"),
        ({"y": [{"field": "plan_type", "agg": "sum"}]}, "count it instead of sum"),
        ({"y": [{"field": "*", "agg": "evil"}]}, "not a way to sum up"),
        ({"x": {"field": "plan_type", "time": "month"}}, None),  # a time unit on text is ignored
        ({"filters": [{"field": "plan_type", "op": "drop"}]}, "filter"),
        ({"filters": [{"field": "monthly_charges", "op": "range", "min": "1; drop"}]}, "number"),
        ({"x": {"field": "monthly_charges", "bin": "1)); drop"}}, None),
    ],
)
def test_specs_cannot_reach_the_sql(engine, src, spec, message):
    if message is None:
        try:
            run(engine, src, **spec)
        except UserError:
            pass
        return
    with pytest.raises(UserError, match=message):
        run(engine, src, **spec)


def test_values_are_escaped_not_run(engine, src):
    result = run(engine, src, y=[{"field": "*", "agg": "count"}],
                 filters=[{"field": "plan_type", "op": "in", "values": ["a'); drop table x; --"]}])  # fmt: skip
    assert result["rows"] == [[0]]
    assert run(engine, src, y=[{"field": "*", "agg": "count"}])["rows"] == [[2000]]


@pytest.mark.parametrize(
    "source, message",
    [
        ({"sql": "delete from customer_churn"}, "one SELECT statement"),
        ({"sql": "select 1; select 2"}, "one SELECT statement"),
        ({"sql": "copy (select 1) to '/tmp/x.csv'"}, "one SELECT statement"),
        ({"dataset_id": "../x"}, "gone"),
        ({"dataset_id": "d_missing"}, "dataset"),
        ("not a source", "choose the data"),
    ],
)
def test_sources_are_checked(engine, churn, source, message):
    with pytest.raises(UserError, match=message):
        engine.call("bi.fields", {"source": source})


def test_filter_values(engine, src):
    plans = engine.call("bi.values", {"source": src, "field": "plan_type"})
    assert plans["values"] == [["basic", 816], ["plus", 625], ["pro", 377], ["enterprise", 182]]
    assert plans["distinct"] == 4 and plans["nulls"] == 0
    found = engine.call("bi.values", {"source": src, "field": "plan_type", "search": "PR"})
    assert found["values"] == [["pro", 377], ["enterprise", 182]]  # case is ignored, anywhere in the value
    months = engine.call("bi.values", {"source": src, "field": "signup_date", "time": "month"})
    assert months["min"].startswith("2020-08-01") and months["max"].startswith("2026-08-01")
    charges = engine.call("bi.values", {"source": src, "field": "monthly_charges"})
    assert charges["min"] < charges["max"]


# ----------------------------------------------------------------------------- dashboards


def test_dashboards_are_saved_listed_renamed_copied_and_deleted(engine, src):
    chart = {"source": src, "x": {"field": "plan_type"}, "y": [{"field": "*", "agg": "count"}]}
    board = {**bi.empty(), "tiles": [{"id": "t1", "kind": "chart", "chart": chart, "x": 0, "y": 0, "w": 6, "h": 4},
                                     {"id": "t2", "kind": "text", "text": "# Hi", "x": 6, "y": 0, "w": 6, "h": 2}]}  # fmt: skip
    meta = engine.call("dashboards.save", {"dashboard": board, "name": "  Churn  "})
    assert (
        meta["name"] == "Churn"
        and meta["tiles"] == 2
        and meta["charts"] == 1
        and meta["datasets"] == [src["dataset_id"]]
    )
    assert engine.call("dashboards.get", {"dashboard_id": meta["id"]})["dashboard"] == board
    assert engine.call("dashboards.rename", {"dashboard_id": meta["id"], "name": "Churn 2026"})["name"] == "Churn 2026"
    copy = engine.call("dashboards.duplicate", {"dashboard_id": meta["id"]})
    assert copy["name"] == "Churn 2026 (copy)" and copy["id"] != meta["id"]
    assert {m["name"] for m in engine.call("dashboards.list")} == {"Churn 2026 (copy)", "Churn 2026"}
    engine.call("dashboards.delete", {"dashboard_id": copy["id"]})
    assert [m["id"] for m in engine.call("dashboards.list")] == [meta["id"]]
    with pytest.raises(UserError, match="gone"):
        engine.call("dashboards.get", {"dashboard_id": copy["id"]})


@pytest.mark.parametrize("bad", [{}, {"format": "other", "tiles": []}, {**bi.empty(), "tiles": "x"},
                                 {**bi.empty(), "tiles": [{}] * (bi.MAX_TILES + 1)}])  # fmt: skip
def test_only_dashboards_are_saved(engine, bad):
    with pytest.raises(UserError):
        engine.call("dashboards.save", {"dashboard": bad})


def test_dashboard_ids_cannot_leave_the_folder(engine):
    for bad in ["../../etc/passwd", "a/b", "x.json"]:
        with pytest.raises(UserError, match="not a dashboard id"):
            engine.call("dashboards.get", {"dashboard_id": bad})


def test_charts_added_from_a_project_fill_rows_of_two(engine, src):
    chart = {"source": src, "x": "plan_type"}
    meta = engine.call("dashboards.add_chart", {"chart": chart, "name": "Plans", "project_id": "p1"})
    for _ in range(2):
        engine.call("dashboards.add_chart", {"chart": chart, "dashboard_id": meta["id"]})
    engine.call("dashboards.add_chart", {"chart": {**chart, "mark": "table"}, "dashboard_id": meta["id"]})
    tiles = engine.call("dashboards.get", {"dashboard_id": meta["id"]})["dashboard"]["tiles"]
    assert [(t["x"], t["y"], t["w"], t["h"]) for t in tiles] == [
        (0, 0, 6, 4),
        (6, 0, 6, 4),
        (0, 4, 6, 4),
        (0, 8, 12, 4),
    ]
    found = engine.call("dashboards.for_project", {"project_id": "p1"})
    assert found["id"] == meta["id"] and found["name"] == "Plans" and found["charts"] == 4
    assert engine.call("dashboards.for_project", {"project_id": "p2"}) is None


# ----------------------------------------------------------------------------- database connections


@pytest.fixture
def shop(engine, tmp_path):
    import sqlite3

    path = tmp_path / "shop.sqlite"
    with sqlite3.connect(path) as db:
        db.execute("create table orders(id integer primary key, city text, amount real, placed text)")
        db.executemany(
            "insert into orders(city, amount, placed) values (?, ?, ?)",
            [("Pune", 9.5, "2026-01-02"), ("Delhi", 20.0, "2026-01-03"), ("Pune", 4.25, "2026-02-04")],
        )
    saved = engine.call(
        "sql.connection_save", {"connection": {"kind": "sqlite", "database": str(path), "allow_changes": True}}
    )
    return {"id": saved["id"], "path": path}


def on_shop(shop, query="select * from orders"):
    return {"connection_id": shop["id"], "sql": query, "label": "shop"}


def test_a_chart_on_a_database_query(engine, shop):
    found = engine.call("bi.fields", {"source": on_shop(shop)})
    by = {f["name"]: f for f in found["fields"]}
    assert found["rows"] == 3 and found["extract"]["rows"] == 3 and found["extract"]["capped"] is False
    assert by["city"]["type"] == "text" and by["amount"]["type"] == "number"
    assert by["placed"]["type"] == "date" and by["placed"]["from_text"] is True  # SQLite keeps dates as text
    result = run(engine, on_shop(shop), x={"field": "city"}, y=[{"field": "amount", "agg": "sum"}])
    assert result["rows"] == [["Delhi", 20.0], ["Pune", 13.75]] and result["extract"]["rows"] == 3
    months = run(engine, on_shop(shop), x={"field": "placed", "time": "month"}, y=[{"field": "*", "agg": "count"}])
    assert [r[1] for r in months["rows"]] == [2, 1]


def test_the_snapshot_stays_until_refreshed(engine, shop):
    import sqlite3

    count = lambda: run(engine, on_shop(shop), y=[{"field": "*", "agg": "count"}])["rows"]  # noqa: E731
    assert count() == [[3]]
    with sqlite3.connect(shop["path"]) as db:
        db.execute("insert into orders(city, amount, placed) values ('Goa', 1, '2026-03-01')")
    assert count() == [[3]]  # the database is not asked again for every chart
    fresh = engine.call("bi.refresh", {"source": on_shop(shop)})
    assert fresh["rows"] == 4 and fresh["capped"] is False and fresh["fetched"]
    assert count() == [[4]]


def test_big_queries_keep_their_first_rows(engine, shop, monkeypatch):
    monkeypatch.setattr(bi, "EXTRACT_ROWS", 2)
    found = engine.call("bi.fields", {"source": on_shop(shop, "select * from orders order by id")})
    assert found["rows"] == 2 and found["extract"]["capped"] is True


@pytest.mark.parametrize(
    "query, message",
    [
        ("delete from orders", "one SELECT statement"),
        ("select 1; delete from orders", "one SELECT statement"),
        ("", "write the query"),
        ("select city, amount as city from orders", "two columns of the same name"),
        ("select * from nowhere", "no such table"),
    ],
)
def test_database_queries_only_read(engine, shop, query, message):
    with pytest.raises(UserError, match=message):
        engine.call("bi.fields", {"source": on_shop(shop, query)})
    import sqlite3

    with sqlite3.connect(shop["path"]) as db:
        assert db.execute("select count(*) from orders").fetchone() == (3,)


def test_a_deleted_connection_says_so(engine, shop):
    engine.call("sql.connection_delete", {"connection_id": shop["id"]})
    with pytest.raises(UserError, match="connection was deleted"):
        engine.call("bi.fields", {"source": on_shop(shop)})
    with pytest.raises(UserError, match="only charts on a database"):
        engine.call("bi.refresh", {"source": {"dataset_id": "d_1"}})


def test_id_columns_are_categories():
    for name in ["id", "ID", "order_id", "Customer ID", "customerId"]:
        assert bi.Field(name, "integer", distinct=5000).role == "dimension", name
    for name in ["paid", "idea", "valid", "amount"]:
        assert bi.Field(name, "integer", distinct=5000).role == "measure", name

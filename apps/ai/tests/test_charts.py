"""Charts in answers: bars for a ranking, a line for a trend over dates."""

from dms_ai.insight_tools import _report_chart
from dms_ai.tools import chart
from dms_ai.words import Words


def test_a_chart_carries_plain_numbers() -> None:
    c = chart("Most owed", "bar", "money", [("Shiv Shakti", "1250.50"), ("Ganga", 300)])
    assert c == {
        "type": "chart",
        "kind": "bar",
        "title": "Most owed",
        "unit": "money",
        "points": [{"label": "Shiv Shakti", "value": 1250.5}, {"label": "Ganga", "value": 300.0}],
    }


def test_a_report_over_months_is_a_line_and_by_route_is_bars() -> None:
    w = Words("en")
    months = [{"key": "month", "kind": "text"}, {"key": "orders", "kind": "number"}, {"key": "value", "kind": "money"}]
    rows = [{"month": "2026-10", "orders": 3, "value": "100.00"}, {"month": "2026-11", "orders": 5, "value": "250.00"}]
    line = _report_chart("Monthly trend", months, rows, w)
    assert line and line["kind"] == "line" and line["unit"] == "money"
    assert [p["value"] for p in line["points"]] == [100.0, 250.0]

    routes = [{"key": "route", "kind": "text"}, {"key": "orders", "kind": "number"}]
    bars = _report_chart("Route-wise", routes, [{"route": "A", "orders": 2}, {"route": "B", "orders": 4}], w)
    assert bars and bars["kind"] == "bar" and bars["unit"] == "count"


def test_no_chart_for_one_row_or_nothing_to_measure() -> None:
    w = Words("en")
    cols = [{"key": "route", "kind": "text"}, {"key": "orders", "kind": "number"}]
    assert _report_chart("x", cols, [{"route": "A", "orders": 2}], w) is None
    assert _report_chart("x", [{"key": "route", "kind": "text"}, {"key": "note", "kind": "text"}], [{"route": "A"}, {"route": "B"}], w) is None

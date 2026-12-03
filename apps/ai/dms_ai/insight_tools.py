"""Tools for the wider picture: today at a glance (the admin dashboard), one
distributor's details, and the reports (route-wise, by distributor, by
product, delivery and short supply, cancelled and rejected, crate movements,
regularity, trends).

As everywhere: read from the API as the user (their permissions and routes
apply), answered here in English or Hindi; several figures in one answer keep
the exact sentence (compose=False).
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from .tools import Ctx, Result, chart, find_distributor, link, stats, table
from .words import Words, rupees

I = re.I


# Today at a glance ------------------------------------------------------------------------------


async def dashboard_today(c: Ctx) -> Result:
    w = c.w
    d = await c.api.get("/dashboard/admin", {"date": c.date()})
    counts = {x["status"]: x["count"] for x in d.get("ordersByStatus", [])}
    placed = sum(n for s, n in counts.items() if s not in ("DRAFT", "CANCELLED", "REJECTED"))
    day = w.day(d["date"])
    by_status = ", ".join(f"{n} {w.status(s).lower()}" for s, n in counts.items() if n and s != "DRAFT")
    say = w(
        f"For delivery on {day}: {placed} orders worth {rupees(d['orderValue'])}"
        + (f" ({by_status})" if by_status else "")
        + f"; {d['notYetOrdered']} distributors have not ordered. {d['pendingCrateVerifications']} crate returns wait for a check"
        + (f", and {d['distributors']['pendingApproval']} application{'s' if d['distributors']['pendingApproval'] != 1 else ''} wait{'' if d['distributors']['pendingApproval'] != 1 else 's'} for approval." if d["distributors"].get("pendingApproval") else "."),
        f"{day} की डिलीवरी: {placed} ऑर्डर, कुल {rupees(d['orderValue'])}"
        + (f" ({by_status})" if by_status else "")
        + f"; {d['notYetOrdered']} वितरकों ने ऑर्डर नहीं किया। {d['pendingCrateVerifications']} क्रेट वापसी जाँच के लिए रुकी हैं"
        + (f", और {d['distributors']['pendingApproval']} आवेदन मंज़ूरी के लिए।" if d["distributors"].get("pendingApproval") else "।"),
    )
    blocks: list[dict[str, Any]] = [
        stats(
            (w("Orders", "ऑर्डर"), str(placed), "info"),
            (w("Value", "मूल्य"), rupees(d["orderValue"]), "success"),
            (w("Not ordered", "ऑर्डर नहीं"), str(d["notYetOrdered"]), "warning" if d["notYetOrdered"] else "neutral"),
            (w("Crate checks", "क्रेट जाँच"), str(d["pendingCrateVerifications"]), "warning" if d["pendingCrateVerifications"] else "neutral"),
        ),
        stats(
            (w("Distributors", "वितरक"), f"{d['distributors']['active']} / {d['distributors']['total']}", "neutral"),
            (w("Shops", "दुकानें"), f"{d['retailers']['active']} / {d['retailers']['total']}", "neutral"),
            (w("Applications", "आवेदन"), str(d["distributors"].get("pendingApproval", 0)), "info"),
        ),
    ]
    demand = d.get("demandByProduct") or []
    if len(demand) > 1:
        blocks.append(chart(w(f"Most ordered for {day}", f"{day} के लिए सबसे ज़्यादा ऑर्डर"), "bar", "count", [(x["name"], x["quantity"]) for x in demand[:10]]))
    elif demand:
        blocks.append(
            table(
                w(f"Most ordered for {day}", f"{day} के लिए सबसे ज़्यादा ऑर्डर"),
                [("product", w("Product", "उत्पाद"), "left"), ("quantity", w("Pieces", "नग"), "right")],
                [{"product": x["name"], "quantity": x["quantity"]} for x in demand[:10]],
            )
        )
    blocks.append(link(w("Open the dashboard", "डैशबोर्ड खोलें"), "/admin"))
    return Result("DASHBOARD", say, blocks, say, [w("Who has not ordered yet?", "किसने अभी तक ऑर्डर नहीं किया?"), w("Demand sheet for tomorrow", "कल की डिमांड शीट")], compose=False)


# One distributor ------------------------------------------------------------------------------------


async def distributor_details(c: Ctx) -> Result:
    w = c.w
    who, near = await find_distributor(c)
    if not who:
        names = ", ".join(d["firmName"] for d in near[:4])
        return Result(
            "DISTRIBUTOR",
            w(f"Which distributor? For example: {names}." if names else "Which distributor? Say the firm or owner's name.", f"कौन सा वितरक? जैसे: {names}।" if names else "कौन सा वितरक? फ़र्म या मालिक का नाम बताएँ।"),
            compose=False,
        )
    d = await c.api.get(f"/distributors/{who['id']}")
    routes = ", ".join(r["name"] + (w(" (main)", " (मुख्य)") if r.get("isPrimary") and len(d.get("routes", [])) > 1 else "") for r in d.get("routes", [])) or w("none yet", "अभी कोई नहीं")
    address = ", ".join(x for x in (d.get("addressLine1"), d.get("addressLine2"), d.get("locality"), d.get("city"), d.get("district"), d.get("state")) if x)
    if d.get("pincode"):
        address += f" {d['pincode']}"
    say = w(
        f"{d['firmName']} ({d.get('code') or 'no code yet'}), owner {d['ownerName']}, mobile {d['mobile']}; route: {routes}; status: {w.status(d['status']).lower()}; {d.get('retailerCount', 0)} shops.",
        f"{d['firmName']} ({d.get('code') or 'अभी कोड नहीं'}), मालिक {d['ownerName']}, मोबाइल {d['mobile']}; रूट: {routes}; स्थिति: {w.status(d['status'])}; {d.get('retailerCount', 0)} दुकानें।",
    )
    rows = [
        (w("Code", "कोड"), d.get("code") or "—"),
        (w("Firm", "फ़र्म"), d["firmName"]),
        (w("Owner", "मालिक"), d["ownerName"]),
        (w("Mobile", "मोबाइल"), d["mobile"]),
        (w("Other mobile", "दूसरा मोबाइल"), d.get("altMobile") or "—"),
        (w("Email", "ईमेल"), d.get("email") or "—"),
        (w("Address", "पता"), address or "—"),
        (w("Route", "रूट"), routes),
        (w("Status", "स्थिति"), w.status(d["status"]) + (f" ({d['statusReason']})" if d.get("statusReason") else "")),
        (w("GSTIN", "GSTIN"), d.get("gstin") or "—"),
        (w("PAN", "PAN"), d.get("panMasked") or "—"),
        (w("Shops", "दुकानें"), str(d.get("retailerCount", 0))),
        (w("Approved on", "मंज़ूरी"), w.day(d["approvedAt"][:10]) if d.get("approvedAt") else "—"),
    ]
    blocks = [
        table(w(d["firmName"], d["firmName"]), [("field", w("Detail", "विवरण"), "left"), ("value", w("Value", "जानकारी"), "left")], [{"field": f, "value": v} for f, v in rows]),
        link(w("Open the distributor", "वितरक खोलें"), f"/admin/distributors/{d['id']}"),
    ]
    return Result(
        "DISTRIBUTOR",
        say,
        blocks,
        say,
        [w(f"{d['firmName']}'s account", f"{d['firmName']} का खाता"), w(f"{d['firmName']}'s orders today", f"{d['firmName']} के आज के ऑर्डर")],
        compose=False,
    )


# Reports -------------------------------------------------------------------------------------------

#: Which report a question asks for (first match wins).
REPORTS: list[tuple[str, re.Pattern[str]]] = [
    ("route-wise", re.compile(r"route[\s-]?wise|by route|रूट\s?वार|route ke hisa+b", I)),
    ("distributor-performance", re.compile(r"performance|regular", I)),
    ("distributor-wise", re.compile(r"distributor[\s-]?wise|by distributor|vitarak[\s-]?wise|वितरक\s?वार", I)),
    ("product-wise", re.compile(r"product[\s-]?wise|by product|उत्पाद\s?वार", I)),
    ("cancelled-orders", re.compile(r"cancel|reject|रद्द|अस्वीकार", I)),
    ("delivery", re.compile(r"deliver|short supply|kam supply|कम सप्लाई", I)),
    ("crate-balances", re.compile(r"crate balances?", I)),
    ("crate-movements", re.compile(r"crate", I)),
    ("cycle-summary", re.compile(r"cycle", I)),
    ("monthly-orders", re.compile(r"month[\s-]?(ly|wise)|trend|mahine", I)),
    ("daily-orders", re.compile(r"daily|day[\s-]?wise|roz", I)),
]

_LABELS: dict[str, dict[str, Any]] = {}


def _labels(lang: str) -> dict[str, Any]:
    """The reports screen's own words (packages/i18n reports.json), so answers match it."""
    if lang not in _LABELS:
        path = Path(__file__).resolve().parents[3] / "packages" / "i18n" / "locales" / lang / "reports.json"
        try:
            _LABELS[lang] = json.loads(path.read_text(encoding="utf-8"))
        except OSError:
            _LABELS[lang] = {}
    return _LABELS[lang]


def _value(kind: str, v: Any, w: Words, codes: dict[str, Any], key: str) -> str:
    if v is None:
        return "—"
    if kind == "money":
        return rupees(v)
    if kind == "percent":
        return f"{v}%"
    if kind == "date" and isinstance(v, str) and len(v) >= 10:
        return w.day(v[:10])
    if kind == "status":
        table_ = codes.get(key) or codes.get("status") or {}
        return table_.get(str(v), str(v))
    return str(v)


def _report_chart(title: str, cols: list[dict[str, Any]], rows: list[dict[str, Any]], w: Words) -> dict[str, Any] | None:
    """A report drawn as a chart: its first column against its first money (else number) column.

    A line when the rows are dates or months, bars otherwise; only for 2 to 31 rows.
    """
    if not cols or not 2 <= len(rows) <= 31:
        return None
    label = cols[0]
    value = next((c for c in cols[1:] if c["kind"] == "money"), None) or next((c for c in cols[1:] if c["kind"] == "number"), None)
    if value is None or label["kind"] in ("money", "number", "percent"):
        return None
    over_time = label["kind"] == "date" or "month" in label["key"].lower() or "date" in label["key"].lower()

    def name(r: dict[str, Any]) -> str:
        if w.lang == "hi" and r.get(f"{label['key']}_hi"):
            return str(r[f"{label['key']}_hi"])
        v = r.get(label["key"])
        return w.day(v[:10]) if label["kind"] == "date" and isinstance(v, str) and len(v) >= 10 else str(v if v is not None else "—")

    points = [(name(r), r.get(value["key"]) or 0) for r in rows]
    return chart(title, "line" if over_time else "bar", "money" if value["kind"] == "money" else "count", points)


async def run_report(c: Ctx) -> Result:
    w = c.w
    code = next((code for code, rx in REPORTS if rx.search(c.text)), "daily-orders")
    period = c.hints.get("period") or {}
    start = period.get("from") or (c.today[:8] + "01")
    end = period.get("to") or c.today
    rep = await c.api.get(f"/reports/{code}", {"dateFrom": start, "dateTo": end})
    labels = _labels(w.lang)
    codes = labels.get("codes", {})
    title = labels.get("titles", {}).get(code, code)
    summary_labels = labels.get("summary", {})
    col_labels = labels.get("columns", {})
    span = f"{w.day(start)} – {w.day(end)}"
    figures = [(summary_labels.get(s["key"], s["key"]), _value(s["kind"], s["value"], w, codes, s["key"])) for s in rep.get("summary", [])]
    say = w(f"{title}, {span}: ", f"{title}, {span}: ") + "; ".join(f"{k} {v}" for k, v in figures) + w(".", "।")
    rows = rep.get("rows", [])
    if not rows:
        say += w(" Nothing to show for these dates.", " इन तारीखों में दिखाने को कुछ नहीं है।")
    cols = rep.get("columns", [])

    def cell(row: dict[str, Any], col: dict[str, Any]) -> str:
        key = col["key"]
        if w.lang == "hi" and row.get(f"{key}_hi"):
            return str(row[f"{key}_hi"])
        return _value(col["kind"], row.get(key), w, codes, key)

    blocks: list[dict[str, Any]] = []
    if figures:
        blocks.append(stats(*[(k, v, "info") for k, v in figures[:4]]))
    plot = _report_chart(f"{title} · {span}", cols, rows, w)
    if plot:
        blocks.append(plot)
    if rows:
        blocks.append(
            table(
                f"{title} · {span}",
                [(col["key"], col_labels.get(col["key"], col["key"]), "right" if col["kind"] in ("money", "number", "percent") else "left") for col in cols],
                [{col["key"]: cell(r, col) for col in cols} for r in rows],
                f"{code}.xlsx",
            )
        )
    blocks.append(link(w("Open reports", "रिपोर्ट खोलें"), "/admin/reports"))
    return Result("REPORT", say, blocks, say, [], compose=False)


INSIGHT_TOOLS = {
    "dashboard_today": dashboard_today,
    "distributor_details": distributor_details,
    "run_report": run_report,
}

INSIGHT_GUIDE = {
    "dashboard_today": "today at a glance: orders, value, who has not ordered, crate checks, applications (dashboard / overview)",
    "distributor_details": "one distributor's details: code, owner, mobile, address, route, status, shops",
    "run_report": "a report over a period: route-wise, distributor-wise, product-wise, delivery and short supply, cancelled, crate movements, regularity, monthly trend",
}

INSIGHT_READING = {
    "dashboard_today": ("Reading today's figures…", "आज के आँकड़े देख रहा हूँ…"),
    "distributor_details": ("Reading the distributor's details…", "वितरक की जानकारी देख रहा हूँ…"),
    "run_report": ("Running the report…", "रिपोर्ट बना रहा हूँ…"),
}


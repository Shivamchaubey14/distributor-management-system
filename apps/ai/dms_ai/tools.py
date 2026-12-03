"""The assistant's tools (ASSISTANT_TOOLS in packages/contracts assistant.ts).

Each reads the API as the user and builds the reply blocks from real data:
figures and tables are computed here, never written by the model. A change
is only described: an `action` block with the exact API call, which runs
when the user presses Confirm (ADR-19 decision 4).

Every tool returns a Result: the blocks, a plain-English `facts` line the
model may word into the opening sentence, the fixed opening sentence in the
user's language (used when the model is off, slow, or strays from the facts),
and follow-up suggestions.
"""

from __future__ import annotations

import difflib
import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable

from .api import Api, ApiError
from .llm import Llm
from .words import (
    Words,
    add_days,
    draft_order_reminder,
    draft_unavailable_notice,
    draft_window_notice,
    ist_clock,
    ist_instant,
    money,
    rupees,
)

PLACED = {"SUBMITTED", "CONFIRMED", "PROCESSING", "DISPATCHED", "DELIVERED", "CLOSED"}
ORDER_STATUSES = ["DRAFT", "SUBMITTED", "CONFIRMED", "PROCESSING", "DISPATCHED", "DELIVERED", "CANCELLED", "REJECTED"]


@dataclass
class Ctx:
    api: Api
    w: Words
    today: str
    text: str
    hints: dict[str, Any]
    #: What the model read from the question: distributor, product, status, topic.
    ask: dict[str, Any]
    llm: Llm | None = None
    #: Ask the model to word free-form drafts (the fixed messages need no model).
    model_drafts: bool = True

    def date(self, default: str | None = None) -> str:
        return self.hints.get("date") or default or self.today

    @property
    def tomorrow(self) -> str:
        return add_days(self.today, 1)


@dataclass
class Result:
    intent: str
    say: str
    blocks: list[dict[str, Any]] = field(default_factory=list)
    facts: str = ""
    suggestions: list[str] = field(default_factory=list)
    #: The model may word the opening sentence (questions with facts; not refusals or actions).
    compose: bool = True


Tool = Callable[[Ctx], Awaitable[Result]]


# Blocks ---------------------------------------------------------------------------------


def stats(*items: tuple[str, str, str]) -> dict[str, Any]:
    return {"type": "stats", "items": [{"label": l, "value": v, "tone": t} for l, v, t in items]}


def chart(title: str, kind: str, unit: str, points: list[tuple[str, Any]]) -> dict[str, Any]:
    """A chart of the answer's figures: "bar" for a ranking, "line" for a trend over dates."""
    return {
        "type": "chart",
        "kind": kind,
        "title": title,
        "unit": unit,
        "points": [{"label": l, "value": float(money(v))} for l, v in points[:60]],
    }


def table(
    title: str,
    columns: list[tuple[str, str, str]],
    rows: list[dict[str, Any]],
    file_name: str | None = None,
) -> dict[str, Any]:
    return {
        "type": "table",
        "title": title,
        "columns": [{"key": k, "label": l, "align": a} for k, l, a in columns],
        "rows": rows,
        "fileName": file_name,
    }


def link(label: str, to: str) -> dict[str, Any]:
    return {"type": "link", "label": label, "to": to}


def action(
    id: str,
    title: str,
    lines: list[tuple[str, str]],
    method: str,
    path: str,
    body: Any,
    confirm: str,
    done: str,
    destructive: bool = False,
    idempotent: bool = False,
) -> dict[str, Any]:
    return {
        "type": "action",
        "id": id,
        "title": title,
        "lines": [{"label": l, "value": v} for l, v in lines],
        "request": {"method": method, "path": path, "body": body, "idempotent": idempotent},
        "confirmLabel": confirm,
        "doneText": done,
        "destructive": destructive,
    }


# Matching names -------------------------------------------------------------------------


def _norm(s: str) -> str:
    return re.sub(r"[^\w\s]", " ", s.lower()).strip()


def best_match(query: str | None, items: list[dict[str, Any]], names: Callable[[dict[str, Any]], list[str]], cutoff: float = 0.6) -> list[dict[str, Any]]:
    """Items whose name or code best fits the query (exact words first, then close spellings)."""
    if not query or len(query.strip()) < 2:
        return []
    q = _norm(query)
    scored: list[tuple[float, dict[str, Any]]] = []
    for item in items:
        best = 0.0
        for name in names(item):
            if not name:
                continue
            n = _norm(name)
            if q == n:
                best = max(best, 1.0)
            elif q in n or n in q:
                best = max(best, 0.9)
            else:
                words = n.split()
                hits = sum(1 for part in q.split() if any(difflib.SequenceMatcher(None, part, w).ratio() >= 0.8 for w in words))
                best = max(best, 0.7 * hits / max(1, len(q.split())), difflib.SequenceMatcher(None, q, n).ratio())
        if best >= cutoff:
            scored.append((best, item))
    if not scored:
        return []
    top = max(s for s, _ in scored)
    return [item for s, item in sorted(scored, key=lambda x: -x[0]) if s >= top - 0.05]


async def distributors(c: Ctx) -> list[dict[str, Any]]:
    return await c.api.get_all("/distributors")


def distributor_names(d: dict[str, Any]) -> list[str]:
    return [d.get("firmName") or "", d.get("ownerName") or "", d.get("code") or ""]


async def find_distributor(c: Ctx) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    """The distributor the question names: (the one, or None with the candidates when unclear)."""
    name = c.ask.get("distributor")
    everyone = await distributors(c)
    if not name:
        # No name read out (or no model to read it): a distributor whose distinctive name is in the question.
        q = f" {_norm(c.text)} "
        found = [
            d
            for d in everyone
            if any(
                len(word) >= 4 and word not in GENERIC and f" {word} " in q
                for n in distributor_names(d)
                for word in _norm(n).split()
            )
        ]
        return (found[0], found) if len(found) == 1 else (None, found)
    found = best_match(name, everyone, distributor_names)
    return (found[0], found) if len(found) == 1 else (None, found)


#: Words in many firm names, which on their own name nobody.
GENERIC = {"milk", "dairy", "agency", "agencies", "traders", "trader", "store", "stores", "enterprises", "sons", "kumar", "distributors", "distributor"}


def product_label(p: dict[str, Any], w: Words) -> str:
    name = p.get("nameHi") if w.lang == "hi" and p.get("nameHi") else p.get("nameEn", "")
    pack = f"{p.get('packSize', '')} {p.get('uomCode', '')}".strip()
    return f"{name} {pack}".strip()


async def find_products(c: Ctx) -> list[dict[str, Any]]:
    products = await c.api.get_all("/products", {"isActive": "true"})
    query = c.ask.get("product")
    if not query:
        return []
    found = best_match(query, products, lambda p: [p.get("nameEn") or "", p.get("nameHi") or "", p.get("sku") or ""], 0.55)
    # A pack size in the question ("500 ml", "1 l") keeps only that pack.
    pack = re.search(r"(\d+(?:\.\d+)?)\s*(ml|l|ltr|litre|kg|g|gm)\b", c.text.lower())
    if pack:
        size, unit = pack.group(1), pack.group(2)
        unit = {"ltr": "l", "litre": "l", "gm": "g"}.get(unit, unit)
        sized = [p for p in found if str(p.get("packSize", "")).rstrip("0").rstrip(".") == size.rstrip("0").rstrip(".") and str(p.get("uomCode", "")).lower() == unit]
        found = sized or found
    return found


# Questions ------------------------------------------------------------------------------


def _order_rows(rows: list[dict[str, Any]], w: Words) -> list[dict[str, Any]]:
    return [
        {
            "order": o.get("orderNumber") or "—",
            "distributor": o["distributor"]["name"],
            "route": o["route"]["name"],
            "status": w.status(o["status"]),
            "amount": rupees(o.get("billedTotal") or o.get("grandTotal")),
        }
        for o in rows
    ]


def _order_columns(w: Words) -> list[tuple[str, str, str]]:
    return [
        ("order", w("Order", "ऑर्डर"), "left"),
        ("distributor", w("Distributor", "वितरक"), "left"),
        ("route", w("Route", "रूट"), "left"),
        ("status", w("Status", "स्थिति"), "left"),
        ("amount", w("Amount", "राशि"), "right"),
    ]


async def orders_summary(c: Ctx) -> Result:
    w = c.w
    day = c.date()
    status = c.ask.get("status") if c.ask.get("status") in ORDER_STATUSES else None
    rows = await c.api.get_all(
        "/orders", {"deliveryDateFrom": day, "deliveryDateTo": day, "status": status}
    )
    who, _ = await find_distributor(c)
    if who:
        rows = [o for o in rows if o["distributor"]["id"] == who["id"]]
    placed = [o for o in rows if o["status"] in PLACED]
    value = sum((money(o.get("billedTotal") or o.get("grandTotal")) for o in placed), money(0))
    counts = Counter(o["status"] for o in rows)
    label = w.day(day)
    whose = f" ({who['firmName']})" if who else ""
    if not rows:
        say = w(
            f"There are no orders for delivery on {label}{whose} yet.",
            f"{label} की डिलीवरी के लिए अभी कोई ऑर्डर नहीं है{whose}।",
        )
        return Result("ORDERS_SUMMARY", say, [], f"No orders for delivery on {label}{whose}.", _order_suggestions(c, day))
    say = w(
        f"There are {len(rows)} orders for delivery on {label}{whose}, worth {rupees(value)}.",
        f"{label} की डिलीवरी के लिए {len(rows)} ऑर्डर हैं{whose}, कुल {rupees(value)}।",
    )
    facts = (
        f"Orders for delivery on {label}{whose}: {len(rows)}; value of placed orders {rupees(value)}; "
        + ", ".join(f"{n} {w.status(s).lower()}" for s, n in counts.most_common())
        + "."
    )
    blocks = [
        stats(
            (w("Orders", "ऑर्डर"), str(len(rows)), "info"),
            (w("Value", "मूल्य"), rupees(value), "success"),
            *[(w.status(s), str(n), "warning" if s == "SUBMITTED" else "neutral") for s, n in counts.most_common(2)],
        ),
        table(w(f"Orders for {label}", f"{label} के ऑर्डर"), _order_columns(w), _order_rows(rows, w), f"orders-{day}.xlsx"),
        link(w("Open orders", "ऑर्डर खोलें"), "/admin/orders"),
    ]
    return Result("ORDERS_SUMMARY", say, blocks, facts, _order_suggestions(c, day))


def _order_suggestions(c: Ctx, day: str) -> list[str]:
    w = c.w
    return [
        w(f"Who hasn't ordered for {w.day(c.tomorrow)}?", "कल के लिए किसने ऑर्डर नहीं किया?"),
        w(f"Demand sheet for {w.day(day)}", f"{w.day(day)} की डिमांड शीट"),
        w(f"Confirm all submitted orders for {w.day(day)}", f"{w.day(day)} के सभी जमा ऑर्डर कन्फर्म करो"),
    ]


async def order_status(c: Ctx) -> Result:
    w = c.w
    number = c.hints.get("orderNumber")
    if not number:
        return Result(
            "ORDER_STATUS",
            w("Which order? Tell me its number, like AM261202-000001.", "कौन सा ऑर्डर? उसका नंबर बताइए, जैसे AM261202-000001।"),
            compose=False,
        )
    rows = await c.api.get_all("/orders", {"q": number}, max_pages=1)
    hit = next((o for o in rows if (o.get("orderNumber") or "").upper() == number), None)
    if not hit:
        return Result(
            "ORDER_STATUS",
            w(f"I couldn't find order {number} among the orders you can see.", f"आपके देखे जा सकने वाले ऑर्डरों में {number} नहीं मिला।"),
            compose=False,
        )
    o = await c.api.get(f"/orders/{hit['id']}")
    label = w.day(o["deliveryDate"])
    say = w(
        f"Order {number} for {o['distributor']['name']} (delivery {label}) is {w.status(o['status']).lower()}, {rupees(o['billedTotal'])}.",
        f"ऑर्डर {number} ({o['distributor']['name']}, डिलीवरी {label}) की स्थिति: {w.status(o['status'])}, {rupees(o['billedTotal'])}।",
    )
    lines = [
        {
            "product": (l.get("nameHi") if w.lang == "hi" and l.get("nameHi") else l["nameEn"]),
            "pack": l["packLabel"],
            "quantity": l["quantity"],
            "sent": l["dispatchedQuantity"] if l.get("dispatchedQuantity") is not None else l["quantity"],
            "amount": rupees(l["lineTotal"]),
        }
        for l in o["lines"]
    ]
    blocks = [
        stats(
            (w("Status", "स्थिति"), w.status(o["status"]), "info"),
            (w("Delivery", "डिलीवरी"), label, "neutral"),
            (w("Amount", "राशि"), rupees(o["billedTotal"]), "success"),
        ),
        table(
            w("Lines", "सामान"),
            [
                ("product", w("Product", "उत्पाद"), "left"),
                ("pack", w("Pack", "पैक"), "left"),
                ("quantity", w("Ordered", "ऑर्डर"), "right"),
                ("sent", w("Sent", "भेजा"), "right"),
                ("amount", w("Amount", "राशि"), "right"),
            ],
            lines,
            f"order-{number}.xlsx",
        ),
        link(w("Open the order", "ऑर्डर खोलें"), f"/admin/orders/{o['id']}"),
    ]
    facts = (
        f"Order {number}: distributor {o['distributor']['name']}, delivery {label}, status {w.status(o['status'])}, "
        f"amount {rupees(o['billedTotal'])}, {len(lines)} lines."
    )
    return Result("ORDER_STATUS", say, blocks, facts, [w(f"Cancel {number}", f"{number} रद्द करो")])


async def demand_sheet(c: Ctx) -> Result:
    w = c.w
    day = c.date(c.tomorrow)
    sheet = await c.api.get("/orders/demand-sheet", {"date": day, "cycle": "AM"})
    products = {p["productId"]: p for p in sheet["products"]}
    totals: dict[int, int] = defaultdict(int)
    for r in sheet["routes"]:
        for line in r["lines"]:
            totals[line["productId"]] += line["quantity"]
    label = w.day(day)
    if not totals:
        say = w(f"Nothing to send for {label} yet: no orders.", f"{label} के लिए अभी कुछ भेजना नहीं है: कोई ऑर्डर नहीं।")
        return Result("DEMAND_SHEET", say, [], f"No demand for {label}.", [])
    rows = []
    crates = 0
    for pid, qty in sorted(totals.items(), key=lambda kv: products.get(kv[0], {}).get("sku", "")):
        p = products.get(pid, {})
        per = p.get("unitsPerCrate")
        n = math.ceil(qty / per) if per else None
        crates += n or 0
        rows.append({"sku": p.get("sku", ""), "product": p.get("name", ""), "quantity": qty, "crates": n if n is not None else "—"})
    route_rows = [
        {"route": r["route"]["name"], "orders": r["orderCount"], "pieces": sum(l["quantity"] for l in r["lines"])}
        for r in sheet["routes"]
    ]
    pieces = sum(totals.values())
    say = w(
        f"For {label}: {pieces} pieces in about {crates} crates, across {len(sheet['distributors'])} orders on {len(route_rows)} routes.",
        f"{label} के लिए: {pieces} नग, लगभग {crates} क्रेट, {len(route_rows)} रूट पर {len(sheet['distributors'])} ऑर्डर।",
    )
    facts = (
        f"Demand for {label}: {pieces} pieces, about {crates} crates, {len(rows)} products, "
        f"{len(sheet['distributors'])} orders, {len(route_rows)} routes."
    )
    blocks = [
        stats(
            (w("Pieces", "नग"), str(pieces), "info"),
            (w("Crates", "क्रेट"), str(crates), "neutral"),
            (w("Orders", "ऑर्डर"), str(len(sheet["distributors"])), "neutral"),
        ),
        table(
            w(f"Demand sheet for {label}", f"{label} की डिमांड शीट"),
            [
                ("sku", "SKU", "left"),
                ("product", w("Product", "उत्पाद"), "left"),
                ("quantity", w("Quantity", "मात्रा"), "right"),
                ("crates", w("Crates", "क्रेट"), "right"),
            ],
            rows,
            f"demand-sheet-{day}.xlsx",
        ),
        table(
            w("By route", "रूट के अनुसार"),
            [("route", w("Route", "रूट"), "left"), ("orders", w("Orders", "ऑर्डर"), "right"), ("pieces", w("Pieces", "नग"), "right")],
            route_rows,
            None,
        ),
        link(w("Open the demand sheet", "डिमांड शीट खोलें"), "/admin/demand-sheet"),
    ]
    return Result("DEMAND_SHEET", say, blocks, facts, [w("Download it in Excel", "इसे Excel में दो")])


async def not_ordered(c: Ctx) -> Result:
    w = c.w
    day = c.date(c.tomorrow)
    board = await c.api.get("/order-windows", {"deliveryDate": day})
    if not board.get("window"):
        return Result("NOT_ORDERED", w("There is no ordering window for that day.", "उस दिन के लिए ऑर्डर का समय नहीं है।"), compose=False)
    everyone = board["distributors"]
    missing = [d for d in everyone if not d["ordered"]]
    label = w.day(board["window"]["deliveryDate"])
    cutoff = w.clock(ist_clock(board["window"]["cutoffAt"]))
    if not missing:
        say = w(f"Everyone has ordered for {label}.", f"{label} के लिए सबने ऑर्डर कर दिया है।")
        return Result("NOT_ORDERED", say, [], f"All {len(everyone)} distributors ordered for {label}.", [])
    say = w(
        f"{len(missing)} of {len(everyone)} distributors haven't ordered for {label} yet. Ordering closes at {cutoff}.",
        f"{len(everyone)} में से {len(missing)} वितरकों ने {label} के लिए अभी ऑर्डर नहीं किया है। ऑर्डर {cutoff} पर बंद होंगे।",
    )
    rows = [
        {
            "code": d.get("code") or "",
            "distributor": d["firmName"],
            "until": w.clock(ist_clock(d["closesAt"])),
            "open": w("Open", "खुला") if d["open"] else w("Closed", "बंद"),
        }
        for d in missing
    ]
    blocks = [
        stats(
            (w("Not ordered", "ऑर्डर नहीं"), str(len(missing)), "warning"),
            (w("Ordered", "ऑर्डर किया"), str(len(everyone) - len(missing)), "success"),
            (w("Closes", "बंद होगा"), cutoff, "neutral"),
        ),
        table(
            w(f"Not ordered for {label}", f"{label} के लिए ऑर्डर नहीं"),
            [
                ("code", w("Code", "कोड"), "left"),
                ("distributor", w("Distributor", "वितरक"), "left"),
                ("until", w("Can order until", "कब तक ऑर्डर"), "left"),
                ("open", w("Window", "समय"), "left"),
            ],
            rows,
            f"not-ordered-{day}.xlsx",
        ),
        link(w("Open order windows", "ऑर्डर समय खोलें"), "/admin/order-windows"),
    ]
    facts = f"For {label}: {len(missing)} of {len(everyone)} distributors have not ordered; ordering closes at {cutoff}."
    first = missing[0]["firmName"]
    return Result(
        "NOT_ORDERED",
        say,
        blocks,
        facts,
        [
            w(f"Keep the window open for {first} until 7 pm", f"{first} के लिए 7 बजे तक ऑर्डर खुला रखो"),
            w("Write an order reminder", "ऑर्डर का रिमाइंडर लिखो"),
        ],
    )


async def distributors_list(c: Ctx) -> Result:
    w = c.w
    rows = await distributors(c)
    status = c.ask.get("status") if c.ask.get("status") in ("ACTIVE", "PENDING_APPROVAL", "SUSPENDED", "INACTIVE") else None
    if status:
        rows = [d for d in rows if d["status"] == status]
    counts = Counter(d["status"] for d in rows)
    say = w(
        f"There are {len(rows)} distributors" + (f" ({w.status(status).lower()})" if status else "") + f"; {counts.get('ACTIVE', 0)} active.",
        f"कुल {len(rows)} वितरक हैं" + (f" ({w.status(status)})" if status else "") + f"; {counts.get('ACTIVE', 0)} सक्रिय।",
    )
    table_rows = [
        {
            "code": d.get("code") or "—",
            "firm": d["firmName"],
            "owner": d.get("ownerName") or "",
            "mobile": d.get("mobile") or "",
            "route": next((r["name"] for r in d.get("routes", []) if r.get("isPrimary")), ""),
            "status": w.status(d["status"]),
        }
        for d in rows
    ]
    blocks = [
        stats(*[(w.status(s), str(n), "success" if s == "ACTIVE" else "neutral") for s, n in counts.most_common(3)]),
        table(
            w("Distributors", "वितरक"),
            [
                ("code", w("Code", "कोड"), "left"),
                ("firm", w("Firm", "फर्म"), "left"),
                ("owner", w("Owner", "मालिक"), "left"),
                ("mobile", w("Mobile", "मोबाइल"), "left"),
                ("route", w("Route", "रूट"), "left"),
                ("status", w("Status", "स्थिति"), "left"),
            ],
            table_rows,
            "distributors.xlsx",
        ),
        link(w("Open distributors", "वितरक खोलें"), "/admin/distributors"),
    ]
    facts = f"{len(rows)} distributors; " + ", ".join(f"{n} {w.status(s).lower()}" for s, n in counts.most_common()) + "."
    # Several different counts: a small model can pin one to the wrong word, so the exact sentence is kept.
    return Result("DISTRIBUTORS_LIST", say, blocks, facts, [w(f"Who hasn't ordered for {w.day(c.tomorrow)}?", "कल के लिए किसने ऑर्डर नहीं किया?")], compose=False)


async def product_price(c: Ctx) -> Result:
    w = c.w
    found = await find_products(c)
    if not found:
        found = (await c.api.get_all("/products", {"isActive": "true"}))[:30]
        title = w("Base prices", "मूल कीमतें")
    else:
        title = w("Prices", "कीमतें")
    rows = [
        {
            "sku": p["sku"],
            "product": product_label(p, w),
            "price": rupees(p["basePrice"]) if p.get("basePrice") else "—",
            "available": w("Yes", "हाँ") if p.get("isAvailable") else w("No", "नहीं"),
        }
        for p in found
    ]
    if len(found) == 1:
        p = found[0]
        say = w(
            f"{product_label(p, w)} costs {rupees(p['basePrice'])} (base price; a route or distributor may have its own).",
            f"{product_label(p, w)} की मूल कीमत {rupees(p['basePrice'])} है (किसी रूट या वितरक की अपनी कीमत हो सकती है)।",
        )
        facts = f"{product_label(p, w)}: base price {rupees(p['basePrice'])}."
    else:
        say = w(f"Here are the base prices of {len(rows)} products.", f"{len(rows)} उत्पादों की मूल कीमतें ये हैं।")
        listed = "; ".join(f"{product_label(p, w)} {rupees(p['basePrice'])}" for p in found[:6] if p.get("basePrice"))
        facts = f"Base prices of {len(rows)} products: {listed}."
    blocks = [
        table(
            title,
            [
                ("sku", "SKU", "left"),
                ("product", w("Product", "उत्पाद"), "left"),
                ("price", w("Base price", "मूल कीमत"), "right"),
                ("available", w("Available", "उपलब्ध"), "left"),
            ],
            rows,
            "prices.xlsx",
        ),
        link(w("Open prices", "कीमतें खोलें"), "/admin/prices"),
    ]
    return Result("PRODUCT_PRICE", say, blocks, facts, [])


async def sales_report(c: Ctx) -> Result:
    w = c.w
    period = c.hints.get("period") or {"from": c.today, "to": c.today}
    start, end = period["from"], period["to"]
    rows = [
        o
        for o in await c.api.get_all("/orders", {"deliveryDateFrom": start, "deliveryDateTo": end})
        if o["status"] in PLACED
    ]
    by_day: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for o in rows:
        by_day[o["deliveryDate"]].append(o)
    total = sum((money(o["billedTotal"]) for o in rows), money(0))
    span = w(f"{w.day(start)} to {w.day(end)}", f"{w.day(start)} से {w.day(end)}")
    if not rows:
        say = w(f"No sales from {span}.", f"{span} तक कोई बिक्री नहीं।")
        return Result("SALES_REPORT", say, [], f"No sales from {span}.", [])
    days = [
        {"date": w.day(d), "orders": len(os), "value": rupees(sum((money(o["billedTotal"]) for o in os), money(0)))}
        for d, os in sorted(by_day.items())
    ]
    best = max(by_day.items(), key=lambda kv: sum((money(o["billedTotal"]) for o in kv[1]), money(0)))
    say = w(
        f"Sales from {span}: {rupees(total)} across {len(rows)} orders.",
        f"{span} की बिक्री: {len(rows)} ऑर्डर में {rupees(total)}।",
    )
    facts = f"Sales from {span}: {rupees(total)}, {len(rows)} orders, over {len(days)} delivery days; best day {w.day(best[0])}."
    blocks = [
        stats(
            (w("Sales", "बिक्री"), rupees(total), "success"),
            (w("Orders", "ऑर्डर"), str(len(rows)), "info"),
            (w("Best day", "सबसे अच्छा दिन"), w.day(best[0]), "neutral"),
        ),
        *(
            [
                chart(
                    w(f"Sales by day, {span}", f"दिन अनुसार बिक्री, {span}"),
                    "line" if len(days) > 7 else "bar",
                    "money",
                    [(w.day(d), sum((money(o["billedTotal"]) for o in os), money(0))) for d, os in sorted(by_day.items())],
                )
            ]
            if len(days) > 1
            else []
        ),
        table(
            w(f"Sales, {span}", f"बिक्री, {span}"),
            [("date", w("Delivery date", "डिलीवरी तारीख"), "left"), ("orders", w("Orders", "ऑर्डर"), "right"), ("value", w("Value", "मूल्य"), "right")],
            days,
            f"sales-{start}-to-{end}.xlsx",
        ),
        link(w("Open reports", "रिपोर्ट खोलें"), "/admin/reports"),
    ]
    return Result("SALES_REPORT", say, blocks, facts, [w("Download it in Excel", "इसे Excel में दो")])


# Changes (proposed; the user confirms) -------------------------------------------------------


async def confirm_orders(c: Ctx) -> Result:
    w = c.w
    day = c.date(c.tomorrow)
    rows = await c.api.get_all("/orders", {"deliveryDateFrom": day, "deliveryDateTo": day, "status": "SUBMITTED"})
    label = w.day(day)
    if not rows:
        return Result("CONFIRM_ORDERS", w(f"There are no submitted orders for {label} to confirm.", f"{label} के लिए कन्फर्म करने को कोई जमा ऑर्डर नहीं है।"), compose=False)
    rows = rows[:500]
    value = sum((money(o["grandTotal"]) for o in rows), money(0))
    say = w(
        f"{len(rows)} submitted orders for {label} can be confirmed. Check them and press Confirm.",
        f"{label} के {len(rows)} जमा ऑर्डर कन्फर्म किए जा सकते हैं। देखकर कन्फर्म दबाएँ।",
    )
    blocks = [
        table(w("Orders to confirm", "कन्फर्म होने वाले ऑर्डर"), _order_columns(w), _order_rows(rows, w), None),
        action(
            f"confirm-{day}",
            w(f"Confirm {len(rows)} orders for {label}", f"{label} के {len(rows)} ऑर्डर कन्फर्म करें"),
            [(w("Orders", "ऑर्डर"), str(len(rows))), (w("Delivery", "डिलीवरी"), label), (w("Value", "मूल्य"), rupees(value))],
            "POST",
            "/orders/transitions/bulk",
            {"action": "CONFIRM", "orderIds": [o["id"] for o in rows]},
            w("Confirm orders", "ऑर्डर कन्फर्म करें"),
            w("Orders confirmed.", "ऑर्डर कन्फर्म हो गए।"),
        ),
    ]
    return Result("CONFIRM_ORDERS", say, blocks, "", [], compose=False)


async def cancel_order(c: Ctx) -> Result:
    w = c.w
    number = c.hints.get("orderNumber")
    if not number:
        return Result("CANCEL_ORDER", w("Which order should I cancel? Tell me its number and the reason.", "कौन सा ऑर्डर रद्द करूँ? उसका नंबर और कारण बताइए।"), compose=False)
    rows = await c.api.get_all("/orders", {"q": number}, max_pages=1)
    hit = next((o for o in rows if (o.get("orderNumber") or "").upper() == number), None)
    if not hit:
        return Result("CANCEL_ORDER", w(f"I couldn't find order {number}.", f"ऑर्डर {number} नहीं मिला।"), compose=False)
    o = await c.api.get(f"/orders/{hit['id']}")
    if "CANCEL" not in o.get("allowedActions", []):
        return Result(
            "CANCEL_ORDER",
            w(f"Order {number} is {w.status(o['status']).lower()} and can't be cancelled now.", f"ऑर्डर {number} {w.status(o['status'])} है, अभी रद्द नहीं हो सकता।"),
            compose=False,
        )
    reason = c.hints.get("reason")
    if not reason:
        return Result(
            "CANCEL_ORDER",
            w(f"Why should order {number} be cancelled? The distributor is told the reason.", f"ऑर्डर {number} क्यों रद्द करना है? कारण वितरक को बताया जाता है।"),
            suggestions=[w(f"Cancel {number} because the distributor asked", f"{number} रद्द करो क्योंकि वितरक ने कहा")],
            compose=False,
        )
    blocks = [
        action(
            f"cancel-{o['id']}",
            w(f"Cancel order {number}", f"ऑर्डर {number} रद्द करें"),
            [
                (w("Distributor", "वितरक"), o["distributor"]["name"]),
                (w("Delivery", "डिलीवरी"), w.day(o["deliveryDate"])),
                (w("Amount", "राशि"), rupees(o["billedTotal"])),
                (w("Reason", "कारण"), reason),
            ],
            "POST",
            f"/orders/{o['id']}/transitions",
            {"action": "CANCEL", "reason": reason},
            w("Cancel order", "ऑर्डर रद्द करें"),
            w("Order cancelled; the distributor is told.", "ऑर्डर रद्द हुआ; वितरक को बता दिया गया।"),
            destructive=True,
        )
    ]
    return Result("CANCEL_ORDER", w(f"Here is the cancellation of {number}. Press the button to cancel it.", f"{number} रद्द करने के लिए बटन दबाएँ।"), blocks, compose=False)


async def keep_window_open(c: Ctx) -> Result:
    w = c.w
    who, candidates = await find_distributor(c)
    if not who:
        if candidates:
            names = ", ".join(d["firmName"] for d in candidates[:5])
            return Result("KEEP_WINDOW_OPEN", w(f"Which one: {names}?", f"कौन सा: {names}?"), compose=False)
        return Result("KEEP_WINDOW_OPEN", w("For which distributor should I keep ordering open?", "किस वितरक के लिए ऑर्डर खुला रखूँ?"), compose=False)
    day = c.date(c.tomorrow)
    time = c.hints.get("time")
    if not time:
        return Result("KEEP_WINDOW_OPEN", w(f"Until what time should {who['firmName']} be able to order?", f"{who['firmName']} कब तक ऑर्डर कर सकें?"), compose=False)
    until = ist_instant(add_days(day, -1), time)
    if datetime.fromisoformat(until.replace("Z", "+00:00")) <= datetime.now(timezone.utc):
        return Result("KEEP_WINDOW_OPEN", w(f"{w.clock(time)} has already passed.", f"{w.clock(time)} बीत चुका है।"), compose=False)
    reason = c.hints.get("reason")
    if not reason:
        return Result(
            "KEEP_WINDOW_OPEN",
            w(f"Why keep it open for {who['firmName']}? The reason is kept on record.", f"{who['firmName']} के लिए क्यों खुला रखना है? कारण दर्ज रहता है।"),
            suggestions=[w(f"Keep the window open for {who['firmName']} until {w.clock(time)} because the vehicle is late", f"{who['firmName']} के लिए {w.clock(time)} तक खुला रखो क्योंकि गाड़ी देर से है")],
            compose=False,
        )
    blocks = [
        action(
            f"window-{who['id']}-{day}",
            w(f"Keep ordering open for {who['firmName']}", f"{who['firmName']} के लिए ऑर्डर खुला रखें"),
            [
                (w("Distributor", "वितरक"), f"{who['firmName']} ({who.get('code') or ''})"),
                (w("Delivery", "डिलीवरी"), w.day(day)),
                (w("Until", "तक"), w.clock(time)),
                (w("Reason", "कारण"), reason),
            ],
            "POST",
            "/order-windows",
            {"distributorId": who["id"], "deliveryDate": day, "cycleCode": "AM", "until": until, "reason": reason},
            w("Keep open", "खुला रखें"),
            w("Done: the distributor can order and is told.", "हो गया: वितरक ऑर्डर कर सकता है और उसे बता दिया गया।"),
        )
    ]
    return Result("KEEP_WINDOW_OPEN", w("Press the button to keep ordering open.", "ऑर्डर खुला रखने के लिए बटन दबाएँ।"), blocks, compose=False)


async def product_availability(c: Ctx) -> Result:
    w = c.w
    found = await find_products(c)
    if not found:
        return Result("PRODUCT_AVAILABILITY", w("Which product? Tell me its name and pack, like Toned Milk 500 ml.", "कौन सा उत्पाद? नाम और पैक बताइए, जैसे टोंड दूध 500 ml।"), compose=False)
    off = bool(c.hints.get("marksUnavailable"))
    reason = c.hints.get("reason")
    blocks = []
    for p in found[:5]:
        body: dict[str, Any] = {"isAvailable": not off}
        if off and reason:
            body["unavailableReasonEn"] = reason
        blocks.append(
            action(
                f"availability-{p['id']}",
                w(f"Mark {product_label(p, w)} {'unavailable' if off else 'available'}", f"{product_label(p, w)} को {'अनुपलब्ध' if off else 'उपलब्ध'} करें"),
                [(w("Product", "उत्पाद"), f"{product_label(p, w)} ({p['sku']})"), (w("Now", "अभी"), w("Available", "उपलब्ध") if p.get("isAvailable") else w("Unavailable", "अनुपलब्ध"))]
                + ([(w("Reason", "कारण"), reason)] if off and reason else []),
                "PATCH",
                f"/products/{p['id']}/status",
                body,
                w("Mark unavailable", "अनुपलब्ध करें") if off else w("Mark available", "उपलब्ध करें"),
                w("Done: distributors see it at once.", "हो गया: वितरकों को तुरंत दिखेगा।"),
                destructive=off,
            )
        )
    say = w(
        f"Press the button to mark {'it' if len(blocks) == 1 else 'them'} {'unavailable' if off else 'available'}.",
        f"{'अनुपलब्ध' if off else 'उपलब्ध'} करने के लिए बटन दबाएँ।",
    )
    return Result("PRODUCT_AVAILABILITY", say, blocks, compose=False)


# Messages the user sends themselves --------------------------------------------------------


async def draft_message(c: Ctx) -> Result:
    w = c.w
    kind = c.hints.get("draftKind")
    lang = c.hints.get("draftLang") or w.lang
    dw = Words(lang)
    if kind == "payment":
        return not_connected(c, "payments")
    if kind in ("order", "window"):
        day = c.date(c.tomorrow)
        board = await c.api.get("/order-windows", {"deliveryDate": day})
        if not board.get("window"):
            return Result("DRAFT_MESSAGE", w("There is no ordering window for that day.", "उस दिन के लिए ऑर्डर का समय नहीं है।"), compose=False)
        delivery = dw.day(board["window"]["deliveryDate"])
        cutoff = dw.clock(ist_clock(board["window"]["cutoffAt"]))
        if kind == "window":
            text = draft_window_notice(lang, delivery, cutoff)
            return Result("DRAFT_MESSAGE", w("Here is the notice. Copy it or share it.", "सूचना तैयार है। कॉपी करें या भेजें।"), [{"type": "draft", "title": w("Ordering closes", "ऑर्डर बंद होने की सूचना"), "text": text, "to": None}], compose=False)
        who, _ = await find_distributor(c)
        if who:
            text = draft_order_reminder(lang, who.get("ownerName") or who["firmName"], delivery, cutoff)
            draft = {"type": "draft", "title": w(f"Order reminder to {who['firmName']}", f"{who['firmName']} को ऑर्डर रिमाइंडर"), "text": text, "to": who.get("mobile")}
            return Result("DRAFT_MESSAGE", w("Here is the reminder. Copy it or send it on WhatsApp.", "रिमाइंडर तैयार है। कॉपी करें या WhatsApp पर भेजें।"), [draft], compose=False)
        # Everyone who has not ordered yet gets the same reminder.
        missing = [d for d in board["distributors"] if not d["ordered"]]
        text = draft_order_reminder(lang, None, delivery, cutoff)
        say = w(
            f"Here is a reminder for the {len(missing)} distributors who haven't ordered yet.",
            f"जिन {len(missing)} वितरकों ने ऑर्डर नहीं किया, उनके लिए रिमाइंडर तैयार है।",
        )
        # Who it is for, under the message, so it can be sent to each of them.
        recipients = table(
            w("Send it to", "इन्हें भेजें"),
            [("code", w("Code", "कोड"), "left"), ("name", w("Distributor", "वितरक"), "left")],
            [{"code": d.get("code") or "", "name": d["firmName"]} for d in missing],
        )
        return Result("DRAFT_MESSAGE", say, [{"type": "draft", "title": w("Order reminder", "ऑर्डर रिमाइंडर"), "text": text, "to": None}, recipients], compose=False)
    if kind == "unavailable":
        found = await find_products(c)
        if not found:
            return Result("DRAFT_MESSAGE", w("Which product is unavailable?", "कौन सा उत्पाद उपलब्ध नहीं है?"), compose=False)
        text = draft_unavailable_notice(lang, product_label(found[0], dw))
        return Result("DRAFT_MESSAGE", w("Here is the notice. Copy it or share it.", "सूचना तैयार है। कॉपी करें या भेजें।"), [{"type": "draft", "title": w("Product unavailable", "उत्पाद अनुपलब्ध"), "text": text, "to": None}], compose=False)
    # Anything else: the model writes it, from what the user said only.
    if c.llm is None or not c.model_drafts:
        return Result(
            "DRAFT_MESSAGE",
            w("I can write payment reminders, order reminders, and notices about ordering times or unavailable products.", "मैं भुगतान रिमाइंडर, ऑर्डर रिमाइंडर, और ऑर्डर समय या अनुपलब्ध उत्पाद की सूचना लिख सकता हूँ।"),
            compose=False,
        )
    language = "Hindi, in Devanagari script" if lang == "hi" else "simple English"
    system = (
        "You write short messages that Shwetdhara Dairy sends to its milk distributors on WhatsApp. "
        f"Write in {language}. Start with 'Namaste' ('नमस्ते' in Hindi) and end with 'Thank you,' and "
        "'Shwetdhara Dairy' ('धन्यवाद,' and 'श्वेतधारा डेयरी' in Hindi) on separate lines. Plain text, no markdown, "
        "under 90 words. Use only the facts in the request: never invent prices, amounts, dates, times or names."
    )
    text = await c.llm.text(system, [{"role": "user", "content": c.text}])
    if not text:
        return Result("DRAFT_MESSAGE", w("I couldn't write that just now. Please try again.", "अभी नहीं लिख पाया। कृपया फिर कोशिश करें।"), compose=False)
    return Result(
        "DRAFT_MESSAGE",
        w("Here is a draft. Check it before you send it.", "ड्राफ्ट तैयार है। भेजने से पहले जाँच लें।"),
        [{"type": "draft", "title": w("Message", "संदेश"), "text": text.strip(), "to": None}],
        compose=False,
    )


# Not connected yet --------------------------------------------------------------------------

AREAS = {
    "stock": ("stock and goods received", "स्टॉक और माल प्राप्ति"),
    "payments": ("payments and accounts", "भुगतान और खाते"),
    "reports": ("product-wise reports", "उत्पाद-वार रिपोर्ट"),
}


def not_connected(c: Ctx, area: str) -> Result:
    en, hi = AREAS[area]
    return Result(
        "NOT_CONNECTED",
        c.w(
            f"I can't answer that yet: {en} are not connected to the new system so far. They are being built next.",
            f"अभी इसका जवाब नहीं दे सकता: {hi} अभी नए सिस्टम से जुड़े नहीं हैं। ये आगे बनाए जा रहे हैं।",
        ),
        compose=False,
    )


def _not_connected(area: str) -> Tool:
    async def run(c: Ctx) -> Result:
        return not_connected(c, area)

    return run


async def help_(c: Ctx) -> Result:
    from .guide import TOPICS  # the guide's own words, so help and the guide always agree

    w = c.w
    topic = next(t for t in TOPICS if t.id == "assistant")
    say = topic.text[1 if w.lang == "hi" else 0]
    return Result(
        "HELP",
        say,
        [],
        "",
        [
            w("How many orders for tomorrow?", "कल के लिए कितने ऑर्डर हैं?"),
            w("Who hasn't ordered for tomorrow?", "कल के लिए किसने ऑर्डर नहीं किया?"),
            w("Demand sheet for tomorrow in Excel", "कल की डिमांड शीट Excel में"),
            w("Outstanding and credit details", "बकाया और क्रेडिट"),
            w("How do I change an order?", "ऑर्डर कैसे बदलें?"),
        ],
        compose=False,
    )


TOOLS: dict[str, Tool] = {
    "orders_summary": orders_summary,
    "order_status": order_status,
    "demand_sheet": demand_sheet,
    "not_ordered": not_ordered,
    "distributors_list": distributors_list,
    "product_price": product_price,
    "sales_report": sales_report,
    "confirm_orders": confirm_orders,
    "cancel_order": cancel_order,
    "keep_window_open": keep_window_open,
    "product_availability": product_availability,
    "draft_message": draft_message,
    "stock_register": _not_connected("stock"),
    "grn_list": _not_connected("stock"),
    "dues": _not_connected("payments"),
    "distributor_account": _not_connected("payments"),
    "record_payment": _not_connected("payments"),
    "top_products": _not_connected("reports"),
    "help": help_,
}

WRITE_TOOLS = {"confirm_orders", "cancel_order", "keep_window_open", "product_availability", "record_payment"}


def api_failure(c: Ctx, err: ApiError) -> Result:
    if err.status == 403:
        say = c.w("Your access doesn't include that, so I can't help with it.", "आपकी एक्सेस में यह शामिल नहीं है, इसलिए मैं इसमें मदद नहीं कर सकता।")
        return Result("NOT_ALLOWED", say, compose=False)
    say = c.w("I couldn't read that from the system just now. Please try again.", "अभी सिस्टम से यह नहीं पढ़ पाया। कृपया फिर कोशिश करें।")
    return Result("ERROR", say, compose=False)

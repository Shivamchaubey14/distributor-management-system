"""The distributor's own assistant (DEC-074, D-15).

A distributor asks about their own orders, account, dispatch slips, crates and
prices, and asks it to place, change or cancel an order or to pay. Everything
is read through the API with the distributor's own token, so they only ever
see their own records; a change comes back as an action the distributor
confirms (the normal order endpoints, with the same cutoff and price checks),
and a payment opens the app's own UPI payment window (a `pay` block): the
assistant never records money.

Quantities are read here, not by the model: "10 crate full cream 500 ml aur
5 crate toned 1 l" is split into lines, each product found in the
distributor's catalogue, crates turned into pieces (D-12).
"""

from __future__ import annotations

import re
from typing import Any

from .tools import Ctx, Result, Tool, _norm, action, best_match, link, rupees, stats, table
from .words import money

I = re.I

# Reading order lines ------------------------------------------------------------------------------

#: A pack size inside a product's name ("500 ml", "1 l", "6 ltr", "200 g"): part of the name, not a quantity.
PACK = re.compile(r"(\d+(?:\.\d+)?)\s*(ml|ltr|litre|liter|lit|l|kg|gm|g)\b", I)
CRATE_WORD = re.compile(r"\b(crates?|carate?s?|karate?s?|caret|kret|peti|petiyan?)\b|क्रेट|कैरेट|पेटी", I)
PIECE_WORD = re.compile(r"\b(pcs?|pieces?|pouch(es)?|packets?|pkts?|nos?|units?|bottles?|cups?)\b|पीस|पैकेट|पाउच", I)
SPLIT = re.compile(r",|;|\n|\+|&|\band\b|\baur\b|\btatha\b|और|तथा", I)
#: Words around an order that name no product.
FILLER = re.compile(
    r"\b(please|pls|plz|order|orders|place|book|lagao|lagado|laga|lagana|karo|kar|do|de|dena|dijiye|kijiye|chahiye|chaiye|"
    r"bhejo|bhej|mujhe|mera|meri|mere|hamara|hamare|humara|ke|ka|ki|liye|lie|for|of|me|mein|main|my|i|want|need|add|"
    r"tomorrow|kal|aaj|today|parso|subah|shaam|sham|morning|evening|am|pm|wala|wali|wale|ek|the|a|an|to|is|in|make|it|"
    r"change|badlo|badal|update|modify|set|kardo|hai|hain|instead|naya|new)\b",
    I,
)
REMOVE = re.compile(r"\b(remove|delete|hata|hatao|hata do|nikal|nikalo|nahi chahiye|mat bhejo|band karo)\b|हटा|निकाल", I)


def _item_names(p: dict[str, Any]) -> list[str]:
    pack = p.get("packLabel") or ""
    return [
        f"{p.get('nameEn', '')} {pack}",
        f"{p.get('nameHi') or ''} {p.get('packLabelHi') or pack}",
        p.get("sku") or "",
    ]


def _same_pack(item: dict[str, Any], size: str, unit: str) -> bool:
    label = (item.get("packLabel") or "").lower().replace(" ", "")
    unit = {"ltr": "l", "litre": "l", "liter": "l", "lit": "l", "gm": "g"}.get(unit.lower(), unit.lower())
    size = size.rstrip("0").rstrip(".") if "." in size else size
    return bool(re.match(rf"^0*{re.escape(size)}(\.0+)?{re.escape(unit)}\b", label))


def find_item(text: str, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Catalogue items a piece of text names; a pack size in it keeps only that pack."""
    pack = PACK.search(text)
    words = _norm(FILLER.sub(" ", PIECE_WORD.sub(" ", CRATE_WORD.sub(" ", PACK.sub(" ", text)))))
    words = re.sub(r"\b\d+\b", " ", words).strip()
    found = best_match(words, items, lambda p: [p.get("nameEn") or "", p.get("nameHi") or "", p.get("sku") or ""], 0.55) if words else []
    if not found and pack:
        found = items
    if pack:
        sized = [p for p in found if _same_pack(p, pack.group(1), pack.group(2))]
        found = sized or ([] if not words else found)
    return found


def read_lines(text: str, items: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[str]]:
    """Order lines in a message: [{item, quantity (pieces), crates, remove}], and what could not be read."""
    lines: list[dict[str, Any]] = []
    unclear: list[str] = []
    for part in SPLIT.split(text):
        part = part.strip()
        if not part:
            continue
        removing = bool(REMOVE.search(part))
        bare = PACK.sub(" ", part)
        qty = re.search(r"\b(\d{1,4})\b", bare)
        if not qty and not removing:
            continue
        found = find_item(REMOVE.sub(" ", part), items)
        if len(found) != 1:
            # Several packs of one product and no size given: the 500 ml before the 1 l, as on the sheet.
            if found and len({(p.get("nameEn") or "").lower() for p in found}) == 1 and not PACK.search(part):
                found = sorted(found, key=lambda p: p.get("sortOrder", 0))[:1]
            else:
                unclear.append(part)
                continue
        item = found[0]
        if removing:
            lines.append({"item": item, "quantity": 0, "crates": None, "remove": True})
            continue
        n = int(qty.group(1))  # type: ignore[union-attr]
        per = item.get("unitsPerCrate")
        # D-12: products sold by the crate are ordered in crates unless pieces are named.
        by_crate = bool(per) and (bool(CRATE_WORD.search(part)) or not PIECE_WORD.search(part))
        lines.append({"item": item, "quantity": n * per if by_crate else n, "crates": n if by_crate else None, "remove": False})
    return lines, unclear


def _name(item: dict[str, Any], c: Ctx) -> str:
    name = item.get("nameHi") if c.w.lang == "hi" and item.get("nameHi") else item.get("nameEn", "")
    pack = item.get("packLabelHi") if c.w.lang == "hi" and item.get("packLabelHi") else item.get("packLabel", "")
    return f"{name} {pack}".strip()


def _qty(quantity: int, per: int | None, c: Ctx) -> str:
    w = c.w
    if per:
        crates, pieces = divmod(quantity, per)
        parts = []
        if crates:
            parts.append(w(f"{crates} crate{'s' if crates != 1 else ''}", f"{crates} क्रेट"))
        if pieces:
            parts.append(w(f"{pieces} pc", f"{pieces} पीस"))
        return " + ".join(parts) or "0"
    return w(f"{quantity} pc", f"{quantity} पीस")


# Shared reads -------------------------------------------------------------------------------------


async def _catalogue(c: Ctx, route_id: int | None = None) -> dict[str, Any]:
    return await c.api.get("/catalogue", {"routeId": route_id})


async def _my_orders(c: Ctx, **params: Any) -> list[dict[str, Any]]:
    rows = await c.api.get_all("/orders", params, max_pages=3)
    # Newest delivery first (then the later cycle).
    return sorted(rows, key=lambda o: (o["deliveryDate"], (o.get("deliveryCycle") or {}).get("code", ""), o["id"]), reverse=True)


def _cycle_wanted(text: str) -> str | None:
    if re.search(r"\b(evening|shaam|sham|pm|raat)\b|शाम", text, I):
        return "PM"
    if re.search(r"\b(morning|subah|subha|am|savere)\b|सुबह", text, I):
        return "AM"
    return None


async def _target_order(c: Ctx, editable: str | None = None) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    """The order a message is about: its number, else its delivery date (and cycle), else the next one.

    `editable` (MODIFY or CANCEL) keeps only orders that still allow it, when no number is given.
    Returns (the order's detail, or None with the candidates when it is unclear).
    """
    number = c.hints.get("orderNumber")
    if number:
        rows = await c.api.get_all("/orders", {"q": number}, max_pages=1)
        hit = next((o for o in rows if (o.get("orderNumber") or "").upper() == number), None)
        return (await c.api.get(f"/orders/{hit['id']}") if hit else None), []
    rows = await _my_orders(c, deliveryDateFrom=c.today)
    rows = [o for o in rows if o["status"] not in ("CANCELLED", "REJECTED")]
    date = c.hints.get("date")
    if date:
        rows = [o for o in rows if o["deliveryDate"] == date]
    cycle = _cycle_wanted(c.text)
    if cycle:
        rows = [o for o in rows if (o.get("deliveryCycle") or {}).get("code", "").upper().startswith(cycle)] or rows
    if editable:
        rows = [o for o in rows if o["status"] in ("DRAFT", "SUBMITTED")]
    rows.sort(key=lambda o: (o["deliveryDate"], (o.get("deliveryCycle") or {}).get("code", "")))
    if len(rows) == 1 or (rows and not date):
        return await c.api.get(f"/orders/{rows[0]['id']}"), rows
    return None, rows


def _order_label(o: dict[str, Any], c: Ctx) -> str:
    w = c.w
    cycle = (o.get("deliveryCycle") or {}).get("name") or (o.get("deliveryCycle") or {}).get("code", "")
    return f"{o.get('orderNumber') or w('draft', 'ड्राफ़्ट')} · {w.day(o['deliveryDate'])} {cycle}".strip()


def _pay_block(c: Ctx, amount: Any, order: dict[str, Any] | None) -> dict[str, Any]:
    w = c.w
    label = (
        w(f"Pay {rupees(amount)} for {order.get('orderNumber')}", f"{order.get('orderNumber')} के लिए {rupees(amount)} भुगतान करें")
        if order
        else w(f"Pay {rupees(amount)}", f"{rupees(amount)} भुगतान करें")
    )
    return {
        "type": "pay",
        "label": label,
        "amount": f"{money(amount):.2f}",
        "orderId": order["id"] if order else None,
        "orderNumber": order.get("orderNumber") if order else None,
    }


def _slip_blocks(o: dict[str, Any], c: Ctx) -> list[dict[str, Any]]:
    w = c.w
    return [
        {
            "type": "document",
            "kind": "DISPATCH_SLIP",
            "label": w(f"Dispatch slip {s['slipNumber']} · {s['vehicleNo']}", f"डिस्पैच स्लिप {s['slipNumber']} · {s['vehicleNo']}"),
            "orderId": o["id"],
            "slipId": s["id"],
        }
        for s in o.get("dispatchSlips") or []
        if s.get("status") == "ISSUED"
    ]


def _not_found(intent: str, c: Ctx) -> Result:
    number = c.hints.get("orderNumber")
    w = c.w
    if number:
        return Result(intent, w(f"I couldn't find order {number} among your orders.", f"आपके ऑर्डरों में {number} नहीं मिला।"), compose=False)
    return Result(intent, w("You have no order for that delivery.", "उस डिलीवरी के लिए आपका कोई ऑर्डर नहीं है।"), compose=False, suggestions=[w("Show my orders", "मेरे ऑर्डर दिखाओ")])


# Questions ----------------------------------------------------------------------------------------


async def my_orders(c: Ctx) -> Result:
    """The distributor's orders: one by number (with its lines, slips and payment), else the latest."""
    w = c.w
    if c.hints.get("orderNumber"):
        o, _ = await _target_order(c)
        if not o:
            return _not_found("MY_ORDERS", c)
        return _one_order(o, c)
    params: dict[str, Any] = {}
    date = c.hints.get("date") if re.search(r"\b(today|aaj|kal|tomorrow|yesterday|parso)\b|आज|कल|\d{1,2}\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)", c.text, I) else None
    if date:
        params.update(deliveryDateFrom=date, deliveryDateTo=date)
    status = c.ask.get("status")
    if status:
        params["status"] = status
    rows = (await _my_orders(c, **params))[:15]
    if date and len(rows) == 1:
        return _one_order(await c.api.get(f"/orders/{rows[0]['id']}"), c)
    if not rows:
        return Result(
            "MY_ORDERS",
            w("You have no orders" + (f" for {w.day(date)}." if date else " yet."), "आपके कोई ऑर्डर नहीं हैं" + (f" ({w.day(date)})।" if date else "।")),
            [link(w("Place an order", "ऑर्डर करें"), "/app/orders/new")],
            suggestions=[w("Order 10 crates Full Cream Milk 500 ML for tomorrow", "कल के लिए 10 क्रेट फुल क्रीम 500 ML ऑर्डर करो")],
            compose=False,
        )
    due = [o for o in rows if o.get("payment") and money(o["payment"]["due"]) > 0 and o["status"] not in ("CANCELLED", "REJECTED", "DRAFT")]
    body = [
        {
            "number": o.get("orderNumber") or w("Draft", "ड्राफ़्ट"),
            "delivery": f"{w.day(o['deliveryDate'])} {(o.get('deliveryCycle') or {}).get('name', '')}".strip(),
            "status": w.status(o["status"]),
            "amount": rupees(o["billedTotal"]),
            "payment": rupees(o["payment"]["due"]) if o.get("payment") and money(o["payment"]["due"]) > 0 else (w("Paid", "भुगतान हो गया") if o.get("payment") else "—"),
        }
        for o in rows
    ]
    total = sum(money(o["billedTotal"]) for o in rows if o["status"] not in ("CANCELLED", "REJECTED"))
    say = w(
        f"Here are your {len(rows)} latest orders" + (f" for {w.day(date)}" if date else "") + f", worth {rupees(total)}."
        + (f" {len(due)} still need payment." if due else ""),
        f"आपके {len(rows)} ऑर्डर" + (f" ({w.day(date)})" if date else "") + f", कुल {rupees(total)}।" + (f" {len(due)} का भुगतान बाकी है।" if due else ""),
    )
    blocks = [
        stats(
            (w("Orders", "ऑर्डर"), str(len(rows)), "info"),
            (w("Value", "मूल्य"), rupees(total), "neutral"),
            (w("To pay", "भुगतान बाकी"), str(len(due)), "warning" if due else "success"),
        ),
        table(
            w("My orders", "मेरे ऑर्डर"),
            [
                ("number", w("Order", "ऑर्डर"), "left"),
                ("delivery", w("Delivery", "डिलीवरी"), "left"),
                ("status", w("Status", "स्थिति"), "left"),
                ("amount", w("Amount", "राशि"), "right"),
                ("payment", w("Payment due", "भुगतान बाकी"), "right"),
            ],
            body,
            "my-orders.xlsx",
        ),
        link(w("Open my orders", "मेरे ऑर्डर खोलें"), "/app/orders"),
    ]
    first = next((o for o in rows if o.get("orderNumber")), None)
    suggestions = [w(f"Show {first['orderNumber']}", f"{first['orderNumber']} दिखाओ")] if first else []
    if due:
        suggestions.append(w(f"Pay for {due[0].get('orderNumber')}", f"{due[0].get('orderNumber')} का भुगतान करो"))
    facts = f"{len(rows)} orders, value {rupees(total)}; {len(due)} with payment due."
    return Result("MY_ORDERS", say, blocks, facts, suggestions)


def _one_order(o: dict[str, Any], c: Ctx) -> Result:
    w = c.w
    number = o.get("orderNumber") or w("your draft", "आपका ड्राफ़्ट")
    lines = [
        {
            "product": f"{(l.get('nameHi') if w.lang == 'hi' and l.get('nameHi') else l['nameEn'])} {l['packLabel']}",
            "quantity": _qty(l["quantity"], l.get("unitsPerCrate"), c),
            "sent": _qty(l["dispatchedQuantity"], l.get("unitsPerCrate"), c) if l.get("dispatchedQuantity") is not None else "—",
            "amount": rupees(l["lineTotal"]),
        }
        for l in o["lines"]
    ]
    due = money((o.get("payment") or {}).get("due")) if o.get("payment") else 0
    say = w(
        f"Order {number} for {w.day(o['deliveryDate'])} is {w.status(o['status']).lower()}, {rupees(o['billedTotal'])}."
        + (f" {rupees(due)} is still to pay." if due > 0 else ""),
        f"ऑर्डर {number} ({w.day(o['deliveryDate'])}): {w.status(o['status'])}, {rupees(o['billedTotal'])}।" + (f" {rupees(due)} का भुगतान बाकी है।" if due > 0 else ""),
    )
    blocks: list[dict[str, Any]] = [
        stats(
            (w("Status", "स्थिति"), w.status(o["status"]), "info"),
            (w("Delivery", "डिलीवरी"), w.day(o["deliveryDate"]), "neutral"),
            (w("Amount", "राशि"), rupees(o["billedTotal"]), "success"),
            *([(w("To pay", "भुगतान बाकी"), rupees(due), "warning")] if due > 0 else []),
        ),
        table(
            w("Products", "सामान"),
            [
                ("product", w("Product", "उत्पाद"), "left"),
                ("quantity", w("Ordered", "ऑर्डर"), "right"),
                ("sent", w("Sent", "भेजा"), "right"),
                ("amount", w("Amount", "राशि"), "right"),
            ],
            lines,
            f"order-{o.get('orderNumber') or o['id']}.xlsx",
        ),
        *_slip_blocks(o, c),
        *([_pay_block(c, due, o)] if due > 0 and o["status"] not in ("DRAFT", "CANCELLED", "REJECTED") else []),
        link(w("Open the order", "ऑर्डर खोलें"), f"/app/orders/{o['id']}"),
    ]
    allowed = o.get("allowedActions") or []
    suggestions = []
    if "MODIFY" in allowed:
        suggestions.append(w(f"Change {number}", f"{number} बदलो"))
    if "CANCEL" in allowed:
        suggestions.append(w(f"Cancel {number} because …", f"{number} रद्द करो क्योंकि …"))
    facts = f"Order {number}: delivery {w.day(o['deliveryDate'])}, status {w.status(o['status'])}, amount {rupees(o['billedTotal'])}, {len(lines)} lines."
    return Result("MY_ORDERS", say, blocks, facts, suggestions)


async def my_slips(c: Ctx) -> Result:
    """The dispatch slips (DEC-071) of an order: its number, else the latest order that has any."""
    w = c.w
    if c.hints.get("orderNumber"):
        o, _ = await _target_order(c)
    else:
        rows = [x for x in await _my_orders(c, status="DISPATCHED,DELIVERED,CLOSED") if x["status"] in ("DISPATCHED", "DELIVERED", "CLOSED")]
        date = c.hints.get("date")
        if date and re.search(r"\b(today|aaj|kal|tomorrow|yesterday)\b|आज|कल", c.text, I):
            rows = [x for x in rows if x["deliveryDate"] == date]
        o = await c.api.get(f"/orders/{rows[0]['id']}") if rows else None
    if not o:
        return Result("MY_SLIPS", w("None of your orders has gone out yet, so there is no dispatch slip.", "आपका कोई ऑर्डर अभी भेजा नहीं गया है, इसलिए कोई डिस्पैच स्लिप नहीं है।"), compose=False)
    docs = _slip_blocks(o, c)
    if not docs:
        return Result("MY_SLIPS", w(f"Order {_order_label(o, c)} has no dispatch slip yet.", f"ऑर्डर {_order_label(o, c)} की अभी कोई डिस्पैच स्लिप नहीं है।"), [link(w("Open the order", "ऑर्डर खोलें"), f"/app/orders/{o['id']}")], compose=False)
    vehicles = ", ".join(s["vehicleNo"] for s in o["dispatchSlips"] if s.get("status") == "ISSUED")
    say = w(
        f"Order {_order_label(o, c)} went on {len(docs)} vehicle{'s' if len(docs) != 1 else ''} ({vehicles}). Download the slip below.",
        f"ऑर्डर {_order_label(o, c)} {len(docs)} गाड़ी ({vehicles}) से भेजा गया। स्लिप नीचे डाउनलोड करें।",
    )
    return Result("MY_SLIPS", say, [*docs, link(w("Open the order", "ऑर्डर खोलें"), f"/app/orders/{o['id']}")], compose=False)


async def my_account(c: Ctx) -> Result:
    w = c.w
    st = await c.api.get("/accounts/me")
    s = st["summary"]
    out = money(s["outstanding"])
    say = (
        w(f"You owe {rupees(out)}.", f"आप पर {rupees(out)} बकाया है।")
        if out > 0
        else w(f"Nothing is due; you are {rupees(-out)} ahead.", f"कुछ बकाया नहीं; आपका {rupees(-out)} अग्रिम है।") if out < 0 else w("Nothing is due. You are fully paid.", "कुछ बकाया नहीं है। पूरा भुगतान हो चुका है।")
    )
    if money(s["credit"]) > 0:
        say += w(f" Short-supply credit: {rupees(s['credit'])}.", f" कम सप्लाई का क्रेडिट: {rupees(s['credit'])}।")
    entries = [
        {
            "date": w.day(e["date"]),
            "what": {"BILL": w("Bill", "बिल"), "CREDIT": w("Credit", "क्रेडिट"), "PAYMENT": w("Payment", "भुगतान")}.get(e["kind"], e["kind"].title())
            + (f" {e['order']['orderNumber']}" if e.get("order") and e["order"].get("orderNumber") else ""),
            "amount": rupees(e["amount"]),
            "balance": rupees(e["balance"]),
        }
        for e in st["entries"][:12]
    ]
    blocks = [
        stats(
            (w("Outstanding", "बकाया"), rupees(max(out, 0)), "danger" if out > 0 else "success"),
            (w("Billed", "बिल"), rupees(s["billed"]), "neutral"),
            (w("Paid", "भुगतान"), rupees(s["paid"]), "success"),
            (w("Credit", "क्रेडिट"), rupees(s["credit"]), "info"),
        ),
        *([_pay_block(c, out, None)] if out > 0 else []),
        table(
            w("Latest entries", "हाल की एंट्री"),
            [("date", w("Date", "तारीख"), "left"), ("what", w("Entry", "एंट्री"), "left"), ("amount", w("Amount", "राशि"), "right"), ("balance", w("Balance", "बैलेंस"), "right")],
            entries,
            "my-account.xlsx",
        ),
        link(w("Open my account", "मेरा खाता खोलें"), "/app/account"),
    ]
    facts = f"Outstanding {rupees(out)}; billed {rupees(s['billed'])}; paid {rupees(s['paid'])}; credit {rupees(s['credit'])}."
    return Result("MY_ACCOUNT", say, blocks, facts, [w("Pay now", "अभी भुगतान करो")] if out > 0 else [])


async def pay_now(c: Ctx) -> Result:
    """Pay for an order (its number, or the one asked about), else the account's balance: the app's payment window."""
    w = c.w
    if c.hints.get("orderNumber"):
        o, _ = await _target_order(c)
        if not o:
            return _not_found("PAY", c)
        due = money((o.get("payment") or {}).get("due"))
        if o["status"] in ("DRAFT", "CANCELLED", "REJECTED") or due <= 0:
            return Result("PAY", w(f"Nothing is due on {o.get('orderNumber')}.", f"{o.get('orderNumber')} पर कुछ बाकी नहीं है।"), compose=False)
        say = w(f"{rupees(due)} is due on {o['orderNumber']}. Press Pay to open the UPI payment window.", f"{o['orderNumber']} पर {rupees(due)} बाकी है। UPI भुगतान के लिए 'भुगतान करें' दबाएँ।")
        return Result("PAY", say, [_pay_block(c, due, o)], compose=False)
    st = await c.api.get("/accounts/me")
    out = money(st["summary"]["outstanding"])
    if out <= 0:
        return Result("PAY", w("Nothing is due on your account.", "आपके खाते पर कुछ बकाया नहीं है।"), compose=False)
    # A single order waiting for payment: pay that order (so it is confirmed at once, DEC-051).
    open_orders = [o for o in await _my_orders(c, status="SUBMITTED") if o.get("payment") and money(o["payment"]["due"]) > 0]
    blocks = [_pay_block(c, out, None)]
    if len(open_orders) == 1:
        blocks.insert(0, _pay_block(c, open_orders[0]["payment"]["due"], open_orders[0]))
    say = w(f"You owe {rupees(out)}. Press Pay to open the UPI payment window.", f"आप पर {rupees(out)} बकाया है। UPI भुगतान के लिए 'भुगतान करें' दबाएँ।")
    return Result("PAY", say, blocks, compose=False)


async def my_crates(c: Ctx) -> Result:
    w = c.w
    me = (await c.api.get_all("/crates/balances", {"partyType": "DISTRIBUTOR"}, max_pages=1) or [None])[0]
    shops = await c.api.get_all("/crates/balances", {"partyType": "RETAILER"}, max_pages=5)
    held = me["total"] if me else 0
    at_shops = sum(r["total"] for r in shops)
    say = w(f"You hold {held} crates, and your shops hold {at_shops}.", f"आपके पास {held} क्रेट हैं, और आपकी दुकानों पर {at_shops}।")
    rows = [{"shop": r["partyName"], "crates": r["total"]} for r in sorted(shops, key=lambda r: -r["total"]) if r["total"]]
    blocks = [
        stats((w("With me", "मेरे पास"), str(held), "info"), (w("With my shops", "दुकानों पर"), str(at_shops), "warning" if at_shops else "neutral")),
        *([table(w("Crates at my shops", "दुकानों पर क्रेट"), [("shop", w("Shop", "दुकान"), "left"), ("crates", w("Crates", "क्रेट"), "right")], rows, "shop-crates.xlsx")] if rows else []),
        link(w("Open crates", "क्रेट खोलें"), "/app/crates"),
    ]
    return Result("MY_CRATES", say, blocks, f"Crates held {held}; at shops {at_shops}.")


async def my_retailers(c: Ctx) -> Result:
    """The distributor's own shops (the API shows a distributor only theirs)."""
    w = c.w
    s = await c.api.get("/retailers/stats")
    rows = await c.api.get_all("/retailers", {}, max_pages=5)
    total, active, inactive, no_place = s["total"], s["active"], s["inactive"], s["missingLocation"]
    if not total:
        say = w("You have no retailers yet. Add your shops on the Retailers screen.", "आपके अभी कोई रिटेलर नहीं हैं। रिटेलर स्क्रीन पर अपनी दुकानें जोड़ें।")
        return Result("MY_RETAILERS", say, [link(w("Open retailers", "रिटेलर खोलें"), "/app/retailers")], "No retailers yet.", compose=False)
    say = w(f"You have {total} retailers: {active} active, {inactive} inactive.", f"आपके {total} रिटेलर हैं: {active} सक्रिय, {inactive} निष्क्रिय।")
    if no_place:
        say += w(f" {no_place} have no location yet.", f" {no_place} का स्थान अभी दर्ज नहीं है।")
    blocks = [
        stats(
            (w("Retailers", "रिटेलर"), str(total), "info"),
            (w("Active", "सक्रिय"), str(active), "success"),
            (w("No location", "स्थान नहीं"), str(no_place), "warning" if no_place else "neutral"),
        ),
        table(
            w("My retailers", "मेरे रिटेलर"),
            [
                ("shop", w("Shop", "दुकान"), "left"),
                ("owner", w("Owner", "मालिक"), "left"),
                ("mobile", w("Mobile", "मोबाइल"), "left"),
                ("route", w("Route", "रूट"), "left"),
                ("status", w("Status", "स्थिति"), "left"),
            ],
            [
                {
                    "shop": r["shopName"],
                    "owner": r.get("ownerName") or "",
                    "mobile": r["mobile"],
                    "route": r["routeName"],
                    "status": w("Active", "सक्रिय") if r["status"] == "ACTIVE" else w("Inactive", "निष्क्रिय"),
                }
                for r in rows
            ],
            "my-retailers.xlsx",
        ),
        link(w("Open retailers", "रिटेलर खोलें"), "/app/retailers"),
    ]
    # Several counts in one sentence: kept exact, as on the staff side.
    return Result("MY_RETAILERS", say, blocks, f"Retailers {total}: {active} active, {inactive} inactive, {no_place} without location.", compose=False)


async def my_products(c: Ctx) -> Result:
    """The distributor's catalogue: prices and what can be ordered, or one product's price."""
    w = c.w
    cat = await _catalogue(c)
    items = cat["items"]
    query = c.ask.get("product") or c.text
    found = find_item(query, items) if re.search(r"\d|\w{4,}", query) else []
    if found and len(found) < len(items) and len(found) <= 6:
        items = found
    rows = [
        {
            "product": _name(p, c),
            "price": rupees(p["price"]),
            "crate": rupees(money(p["price"]) * p["unitsPerCrate"]) if p.get("unitsPerCrate") else "—",
            "retail": rupees(p["retailPrice"]) if p.get("retailPrice") else "—",
            "available": w("Yes", "हाँ") if p["isAvailable"] else w("No", "नहीं"),
        }
        for p in sorted(items, key=lambda p: p.get("sortOrder", 0))
    ]
    off = [p for p in items if not p["isAvailable"]]
    if len(items) == 1:
        p = items[0]
        say = w(
            f"{_name(p, c)} is {rupees(p['price'])} a piece" + (f" ({rupees(money(p['price']) * p['unitsPerCrate'])} a crate of {p['unitsPerCrate']})" if p.get("unitsPerCrate") else "") + ("." if p["isAvailable"] else ", but it is not available now."),
            f"{_name(p, c)}: {rupees(p['price'])} प्रति पीस" + (f" ({p['unitsPerCrate']} की क्रेट {rupees(money(p['price']) * p['unitsPerCrate'])})" if p.get("unitsPerCrate") else "") + ("।" if p["isAvailable"] else ", पर अभी उपलब्ध नहीं है।"),
        )
    else:
        say = w(
            f"{len(items)} products" + (f"; {len(off)} not available now." if off else ", all available."),
            f"{len(items)} उत्पाद" + (f"; {len(off)} अभी उपलब्ध नहीं।" if off else ", सभी उपलब्ध।"),
        )
    blocks = [
        table(
            w("My prices", "मेरे रेट"),
            [("product", w("Product", "उत्पाद"), "left"), ("price", w("Price / pc", "रेट / पीस"), "right"), ("crate", w("Per crate", "प्रति क्रेट"), "right"), ("retail", w("Retail", "खुदरा"), "right"), ("available", w("Available", "उपलब्ध"), "left")],
            rows,
            "my-prices.xlsx",
        ),
        link(w("Place an order", "ऑर्डर करें"), "/app/orders/new"),
    ]
    return Result("MY_PRODUCTS", say, blocks, compose=False)


# Changes ------------------------------------------------------------------------------------------


EXAMPLE_ORDER = ("Order 10 crates Full Cream Milk 500 ML and 5 crates Toned Milk 1 L for tomorrow morning", "कल सुबह के लिए 10 क्रेट फुल क्रीम 500 ML और 5 क्रेट टोंड 1 L ऑर्डर करो")
REPEAT = re.compile(r"\b(repeat|same as|again|dobara|phir se|wahi|wohi|pichla|pichhla|last order|previous order)\b|दोबारा|पिछला", I)


def _line_rows(lines: list[dict[str, Any]], c: Ctx) -> list[tuple[str, str]]:
    return [(_name(l["item"], c), _qty(l["quantity"], l["item"].get("unitsPerCrate"), c)) for l in lines]


def _estimate(lines: list[dict[str, Any]]) -> Any:
    return sum(money(l["item"]["price"]) * l["quantity"] for l in lines)


def _unclear_note(unclear: list[str], c: Ctx) -> str:
    if not unclear:
        return ""
    return c.w(f" I couldn't tell which product you meant in: {'; '.join(unclear)}.", f" इनमें उत्पाद समझ नहीं आया: {'; '.join(unclear)}।")


def _unavailable(lines: list[dict[str, Any]], c: Ctx) -> tuple[list[dict[str, Any]], str]:
    off = [l for l in lines if not l["item"].get("isAvailable", True) and not l.get("remove")]
    if not off:
        return lines, ""
    names = ", ".join(_name(l["item"], c) for l in off)
    return [l for l in lines if l not in off], c.w(f" Not available now, left out: {names}.", f" अभी उपलब्ध नहीं, छोड़ दिया: {names}।")


async def place_order(c: Ctx) -> Result:
    w = c.w
    slots = await c.api.get("/orders/slots")
    if slots.get("awaitingAcceptance"):
        first = slots["awaitingAcceptance"][0]
        return Result(
            "PLACE_ORDER",
            w(f"First accept your last delivery ({first.get('orderNumber')}); then I can place the new order.", f"पहले अपनी पिछली डिलीवरी ({first.get('orderNumber')}) स्वीकार करें; फिर नया ऑर्डर लगा दूँगा।"),
            [link(w("Open the delivery", "डिलीवरी खोलें"), f"/app/orders/{first['orderId']}")],
            compose=False,
        )
    route = next((r for r in slots["routes"] if r.get("isPrimary")), (slots["routes"] or [None])[0])
    if not route:
        return Result("PLACE_ORDER", w("You have no route yet, so orders can't be placed. Please call the dairy.", "आपका अभी कोई रूट नहीं है, इसलिए ऑर्डर नहीं हो सकता। डेयरी से संपर्क करें।"), compose=False)
    wanted = _cycle_wanted(c.text)
    date = c.hints.get("date")
    options = [
        (cy, d)
        for cy in slots["cycles"]
        if not wanted or cy["code"].upper().startswith(wanted)
        for d in cy["dates"]
        if not date or d["deliveryDate"] == date
    ]
    options.sort(key=lambda x: (x[1]["deliveryDate"], x[0]["code"]))
    if not options:
        return Result(
            "PLACE_ORDER",
            w("Ordering is closed for that delivery. ", "उस डिलीवरी के लिए ऑर्डर बंद है। ") + w("Ask me for the next one, or call the dairy.", "अगली डिलीवरी के लिए कहें, या डेयरी से संपर्क करें।"),
            suggestions=[w("When does ordering close?", "ऑर्डर कब तक कर सकते हैं?")],
            compose=False,
        )
    cycle, slot = options[0]
    taken = next((x for x in slot["existingOrders"] if x["routeId"] == route["id"]), None)
    if taken:
        return Result(
            "PLACE_ORDER",
            w(
                f"You already have an order for {w.day(slot['deliveryDate'])} {cycle['nameEn']}. Tell me what to change in it, e.g. \"make Full Cream 500 ML 12 crates\".",
                f"{w.day(slot['deliveryDate'])} {cycle.get('nameHi') or cycle['nameEn']} का ऑर्डर पहले से है। बताइए उसमें क्या बदलना है, जैसे \"फुल क्रीम 500 ML 12 क्रेट करो\"।",
            ),
            [link(w("Open the order", "ऑर्डर खोलें"), f"/app/orders/{taken['orderId']}")],
            compose=False,
        )
    cat = await _catalogue(c, route["id"])
    items = cat["items"]
    note = ""
    if REPEAT.search(c.text):
        last = next((o for o in await _my_orders(c) if o["status"] not in ("DRAFT", "CANCELLED", "REJECTED")), None)
        if not last:
            return Result("PLACE_ORDER", w("You have no earlier order to repeat.", "दोहराने के लिए कोई पिछला ऑर्डर नहीं है।"), compose=False)
        cart = await c.api.get(f"/orders/{last['id']}/repeat-cart")
        by_id = {p["productId"]: p for p in items}
        lines = [{"item": by_id[l["productId"]], "quantity": l["quantity"], "crates": None, "remove": False} for l in cart["lines"] if l["productId"] in by_id]
        if cart.get("skippedProductIds"):
            note = w(f" {len(cart['skippedProductIds'])} product(s) from that order are not available and were left out.", f" उस ऑर्डर के {len(cart['skippedProductIds'])} उत्पाद उपलब्ध नहीं, छोड़ दिए।")
        unclear: list[str] = []
    else:
        lines, unclear = read_lines(c.text, items)
    lines, off = _unavailable([l for l in lines if not l["remove"]], c)
    note += off
    if not lines:
        return Result(
            "PLACE_ORDER",
            w("Tell me what to order, with quantities, for example: ", "क्या ऑर्डर करना है, मात्रा के साथ बताइए, जैसे: ") + w(*EXAMPLE_ORDER) + _unclear_note(unclear, c) + note,
            [link(w("Open the order page", "ऑर्डर पेज खोलें"), "/app/orders/new")],
            suggestions=[w(*EXAMPLE_ORDER), w("Repeat my last order", "पिछला ऑर्डर दोबारा लगाओ")],
            compose=False,
        )
    merged: dict[int, dict[str, Any]] = {}
    for l in lines:
        pid = l["item"]["productId"]
        if pid in merged:
            merged[pid]["quantity"] += l["quantity"]
        else:
            merged[pid] = dict(l)
    lines = list(merged.values())
    cycle_name = cycle.get("nameHi") if w.lang == "hi" and cycle.get("nameHi") else cycle["nameEn"]
    when = f"{w.day(slot['deliveryDate'])} · {cycle_name}"
    blocks = [
        action(
            f"order-{slot['deliveryDate']}-{cycle['code']}",
            w(f"Place order for {when}", f"{when} का ऑर्डर लगाएँ"),
            [*_line_rows(lines, c), (w("About", "लगभग"), rupees(_estimate(lines))), (w("Order closes", "ऑर्डर बंद"), _when(slot["cutoffAt"], c))],
            "POST",
            "/orders",
            {
                "deliveryCycle": cycle["code"],
                "deliveryDate": slot["deliveryDate"],
                "routeId": route["id"],
                "priceListVersion": cat["priceListVersion"],
                "lines": [{"productId": l["item"]["productId"], "quantity": l["quantity"]} for l in lines],
                "asDraft": False,
            },
            w("Place order", "ऑर्डर लगाएँ"),
            w("Order placed. You can pay for it now from My orders.", "ऑर्डर लग गया। अब 'मेरे ऑर्डर' से भुगतान कर सकते हैं।"),
            idempotent=True,
        )
    ]
    say = w(f"Here is your order for {when}. Check it and press Place order.", f"{when} का आपका ऑर्डर तैयार है। जाँचकर 'ऑर्डर लगाएँ' दबाएँ।") + _unclear_note(unclear, c) + note
    return Result("PLACE_ORDER", say, blocks, compose=False)


def _when(timestamp: str, c: Ctx) -> str:
    """A timestamp as its day and clock in India."""
    from datetime import datetime, timedelta, timezone

    t = datetime.fromisoformat(timestamp.replace("Z", "+00:00")).astimezone(timezone(timedelta(hours=5, minutes=30)))
    return f"{c.w.day(t.date().isoformat())} {c.w.clock(f'{t.hour:02d}:{t.minute:02d}')}"


async def change_order(c: Ctx) -> Result:
    w = c.w
    o, rows = await _target_order(c, editable="MODIFY")
    if not o:
        if rows:
            return Result("CHANGE_ORDER", w("Which order? Tell me its number or its delivery day.", "कौन सा ऑर्डर? उसका नंबर या डिलीवरी का दिन बताइए।"), suggestions=[w("Show my orders", "मेरे ऑर्डर दिखाओ")], compose=False)
        return _not_found("CHANGE_ORDER", c)
    label = _order_label(o, c)
    if "MODIFY" not in (o.get("allowedActions") or []):
        return Result(
            "CHANGE_ORDER",
            w(f"Order {label} is {w.status(o['status']).lower()} and can't be changed now (ordering has closed). Please call the dairy.", f"ऑर्डर {label} {w.status(o['status'])} है, अब नहीं बदल सकता (ऑर्डर बंद हो चुका)। डेयरी से संपर्क करें।"),
            compose=False,
        )
    cat = await _catalogue(c, (o.get("route") or {}).get("id"))
    items = cat["items"]
    wanted, unclear = read_lines(c.text, items)
    if not wanted:
        return Result(
            "CHANGE_ORDER",
            w(f"What should change in {label}? For example: \"make Full Cream 500 ML 12 crates\" or \"remove Toned 1 L\".", f"{label} में क्या बदलना है? जैसे: \"फुल क्रीम 500 ML 12 क्रेट करो\" या \"टोंड 1 L हटाओ\"।") + _unclear_note(unclear, c),
            [link(w("Open the order", "ऑर्डर खोलें"), f"/app/orders/{o['id']}")],
            compose=False,
        )
    wanted, off = _unavailable(wanted, c)
    qty = {l["productId"]: l["quantity"] for l in o["lines"]}
    before = dict(qty)
    for l in wanted:
        pid = l["item"]["productId"]
        if l["remove"]:
            qty.pop(pid, None)
        else:
            qty[pid] = l["quantity"]
    if not qty:
        return Result("CHANGE_ORDER", w(f"That would leave {label} empty. To drop it, ask me to cancel it.", f"इससे {label} खाली हो जाएगा। हटाना है तो रद्द करने को कहें।"), compose=False)
    by_id = {p["productId"]: p for p in items}
    names = {l["productId"]: f"{(l.get('nameHi') if w.lang == 'hi' and l.get('nameHi') else l['nameEn'])} {l['packLabel']}" for l in o["lines"]}
    per = {l["productId"]: l.get("unitsPerCrate") for l in o["lines"]}
    changes: list[tuple[str, str]] = []
    for pid in sorted(set(before) | set(qty), key=lambda p: (by_id.get(p) or {}).get("sortOrder", 0)):
        old, new = before.get(pid), qty.get(pid)
        if old == new:
            continue
        name = _name(by_id[pid], c) if pid in by_id else names.get(pid, str(pid))
        units = (by_id.get(pid) or {}).get("unitsPerCrate") or per.get(pid)
        changes.append((name, f"{_qty(old, units, c) if old else '—'} → {_qty(new, units, c) if new else w('removed', 'हटाया')}"))
    if not changes:
        return Result("CHANGE_ORDER", w(f"{label} already has those quantities.", f"{label} में पहले से यही मात्रा है।") + off, compose=False)
    blocks = [
        action(
            f"change-{o['id']}-{o['version']}",
            w(f"Change order {label}", f"ऑर्डर {label} बदलें"),
            changes,
            "PUT",
            f"/orders/{o['id']}",
            {"version": o["version"], "priceListVersion": cat["priceListVersion"], "lines": [{"productId": pid, "quantity": q} for pid, q in qty.items()]},
            w("Save changes", "बदलाव सहेजें"),
            w("Order changed.", "ऑर्डर बदल गया।"),
        )
    ]
    say = w(f"Here are the changes to {label}. Press Save changes to make them.", f"{label} के बदलाव तैयार हैं। 'बदलाव सहेजें' दबाएँ।") + _unclear_note(unclear, c) + off
    return Result("CHANGE_ORDER", say, blocks, compose=False)


async def cancel_my_order(c: Ctx) -> Result:
    w = c.w
    o, rows = await _target_order(c, editable="CANCEL")
    if not o:
        if rows:
            return Result("CANCEL_MY_ORDER", w("Which order? Tell me its number or its delivery day.", "कौन सा ऑर्डर? उसका नंबर या डिलीवरी का दिन बताइए।"), compose=False)
        return _not_found("CANCEL_MY_ORDER", c)
    label = _order_label(o, c)
    if "CANCEL" not in (o.get("allowedActions") or []):
        return Result(
            "CANCEL_MY_ORDER",
            w(f"Order {label} is {w.status(o['status']).lower()} and can't be cancelled now. Please call the dairy.", f"ऑर्डर {label} {w.status(o['status'])} है, अब रद्द नहीं हो सकता। डेयरी से संपर्क करें।"),
            compose=False,
        )
    reason = c.hints.get("reason")
    if not reason:
        return Result(
            "CANCEL_MY_ORDER",
            w(f"Why do you want to cancel {label}? Tell me the reason with it.", f"{label} क्यों रद्द करना है? कारण के साथ बताइए।"),
            suggestions=[w(f"Cancel {o.get('orderNumber') or ''} because the shop is closed".replace("  ", " "), f"{o.get('orderNumber') or ''} रद्द करो क्योंकि दुकान बंद है")],
            compose=False,
        )
    blocks = [
        action(
            f"cancel-mine-{o['id']}",
            w(f"Cancel order {label}", f"ऑर्डर {label} रद्द करें"),
            [(w("Amount", "राशि"), rupees(o["billedTotal"])), (w("Reason", "कारण"), reason)],
            "POST",
            f"/orders/{o['id']}/cancel",
            {"reason": reason},
            w("Cancel order", "ऑर्डर रद्द करें"),
            w("Order cancelled.", "ऑर्डर रद्द हो गया।"),
            destructive=True,
        )
    ]
    return Result("CANCEL_MY_ORDER", w(f"Press Cancel order to cancel {label}.", f"{label} रद्द करने के लिए 'ऑर्डर रद्द करें' दबाएँ।"), blocks, compose=False)


async def my_help(c: Ctx) -> Result:
    w = c.w
    say = w(
        "I can show your orders, account, prices, crates, retailers and dispatch slips; place, change or cancel an order before the cutoff; and open the payment window. Every change waits for your button press.",
        "मैं आपके ऑर्डर, खाता, रेट, क्रेट, रिटेलर और डिस्पैच स्लिप दिखा सकता हूँ; कटऑफ से पहले ऑर्डर लगा, बदल या रद्द कर सकता हूँ; और भुगतान खोल सकता हूँ। हर बदलाव आपके बटन दबाने पर ही होता है।",
    )
    return Result(
        "HELP",
        say,
        [],
        "",
        [w(*EXAMPLE_ORDER), w("Repeat my last order", "पिछला ऑर्डर दोबारा लगाओ"), w("How much do I owe?", "मेरा बकाया कितना है?"), w("Show my orders", "मेरे ऑर्डर दिखाओ"), w("Dispatch slip of my last order", "पिछले ऑर्डर की डिस्पैच स्लिप")],
        compose=False,
    )


MY_TOOLS: dict[str, Tool] = {
    "my_orders": my_orders,
    "my_slips": my_slips,
    "my_account": my_account,
    "pay_now": pay_now,
    "my_crates": my_crates,
    "my_retailers": my_retailers,
    "my_products": my_products,
    "place_order": place_order,
    "change_order": change_order,
    "cancel_my_order": cancel_my_order,
    "my_help": my_help,
}

MY_WRITES = {"place_order", "change_order", "cancel_my_order"}

#: For the model, when the rules can't tell.
MY_GUIDE = {
    "my_orders": "the distributor's own orders: list, status, one order by number",
    "my_slips": "dispatch slip / challan / vehicle of an order, to download",
    "my_account": "how much the distributor owes, balance, statement, credit",
    "pay_now": "the distributor wants to pay / make a payment",
    "my_crates": "how many crates the distributor or their shops hold",
    "my_retailers": "the distributor's own retailers / shops: how many, list, active, contact numbers",
    "my_products": "prices / rates of products, what is available",
    "place_order": "place a new order with products and quantities, or repeat the last order",
    "change_order": "change quantities in an order already placed",
    "cancel_my_order": "cancel an order",
    "app_guide": "how the app works: how to do something, what a rule means",
    "my_help": "greetings, or what the assistant can do",
}

# Which tool, by rules ------------------------------------------------------------------------------

_CANCEL = re.compile(r"\bcancel\b|radd|रद्द|\bnahi chahiye order\b", I)
_CHANGE = re.compile(r"\b(change|badal\w*|update|modify|edit|kam kar\w*|badha\w*|increase|decrease|reduce|ghata\w*|hata\w*|remove)\b|बदल|घटा|बढ़ा|हटा", I)
_PAY = re.compile(r"\b(pay|payment kar\w*|payment de\w*|bhugtan kar\w*|bhugtaan kar\w*|paise (de|bhej)\w*|paisa jama|upi)\b|भुगतान कर|पेमेंट कर", I)
_SLIP = re.compile(r"\b(slips?|challan|chalan|vehicle|gaadi|gadi|truck|dispatch)\b|स्लिप|चालान|गाड़ी", I)
_ACCOUNT = re.compile(r"\b(owe|dues?|outstanding|balance|baa?ki|bakaya|baqaya|khata|khaata|hisa+b|statement|ledger|credit|udhaa?r)\b|बकाया|खाता|हिसाब|क्रेडिट", I)
_CRATES = re.compile(r"\b(c|k)a?ra{1,2}te?s?\b|क्रेट|कैरेट|peti|पेटी", I)
_RETAILERS = re.compile(r"\b(retailers?|shops?|dukaa?n\w*|outlets?|customers?)\b|दुकान|रिटेलर", I)
_PRICE = re.compile(r"\b(price|prices|rate|rates|daa?m|bhav|kee?mat|mrp|catalogu?e|products?|available|milta|milega)\b|रेट|कीमत|भाव|उत्पाद|उपलब्ध", I)
_ORDER = re.compile(r"\b(orders?|ordered|status|delivery)\b|ऑर्डर|आर्डर|डिलीवरी", I)
_PLACE = re.compile(r"\b(lagao|laga do|lagado|lagana|place|book|bhejo|bhej do|chahiye|chaiye|want|need|de do|dedo|order kar\w*|order de\w*)\b|लगाओ|लगा दो|चाहिए|भेजो", I)
_QUESTION = re.compile(r"^(how many|how much|which|what|when|show|list|kitne|kitna|kitni|kaun|kya|kab|mera|meri|mere|my)\b|\?\s*$|कितन|कौन|क्या|कब", I)
_HOW = re.compile(r"\bhow (do|can|to|should|does)\b|kaise|कैसे|what happens|kya hota hai", I)


def route_mine(text: str, hints: dict[str, Any], items_hint: bool = False) -> str | None:
    """The distributor's tool for a message, or None when the rules can't tell."""
    q = " ".join(text.split())
    asking = bool(_QUESTION.search(q))
    if _HOW.search(q):
        return "app_guide"
    if _CANCEL.search(q) and not re.search(r"cancel+ed|cancel hue|रद्द हुए", q, I):
        return "cancel_my_order"
    has_qty = bool(re.search(r"\b\d{1,4}\s*(crates?|pcs?|pieces?|peti|packets?)\b|\d{1,4}\s*(क्रेट|पीस)", q, I))
    if _CHANGE.search(q) and (hints.get("orderNumber") or has_qty or re.search(r"order|ऑर्डर", q, I)):
        return "change_order"
    if _PAY.search(q) and not re.search(r"\b(paid|payment (aaya|mila|hua))\b", q, I):
        return "pay_now"
    if _SLIP.search(q):
        return "my_slips"
    if REPEAT.search(q) and re.search(r"order|ऑर्डर", q, I):
        return "place_order"
    if has_qty or (_PLACE.search(q) and not asking and re.search(r"\d", PACK.sub(" ", q))):
        return "place_order"
    if _ACCOUNT.search(q):
        return "my_account"
    if _CRATES.search(q):
        return "my_crates"
    # "How many retailers do I have": the shops themselves (crates at shops are asked with "crates").
    if _RETAILERS.search(q):
        return "my_retailers"
    if _PRICE.search(q) and not hints.get("orderNumber"):
        return "my_products"
    if _ORDER.search(q) or hints.get("orderNumber"):
        return "my_orders"
    if re.search(r"\b(help|madad|what can you)\b|मदद|^(hi|hello|namaste|hey)\b|नमस्ते", q, I):
        return "my_help"
    return None

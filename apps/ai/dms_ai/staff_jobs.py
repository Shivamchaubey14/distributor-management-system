"""Staff jobs and documents through the assistant (DEC-074, D-15: "complete CRUD for the admin").

Each job is the screen's own endpoint, proposed as an action card that runs only
when the user presses its button, with their own session: the API's
permissions, checks and audit apply exactly as on the screen, and a tool is only
offered to users whose permissions allow it (ASSISTANT_TOOLS).

- order_step: reject, start processing, mark dispatched or delivered (one order)
- set_price: a new base price for a product from a date (as on the Prices page)
- distributor_status: activate, suspend or deactivate a distributor (with a reason)
- staff_user_status: activate or deactivate a staff user
- holiday: add or remove a non-delivery day
- order_slips / grn_document: the dispatch slips of an order, or a GRN, as PDF
"""

from __future__ import annotations

import re
from typing import Any

from .tools import Ctx, Result, Tool, _norm, action, best_match, find_distributor, find_products, link, product_label, rupees
from .words import add_days, ist_instant, money

I = re.I

# Order steps ---------------------------------------------------------------------------------------

STEPS: list[tuple[str, re.Pattern[str]]] = [
    ("REJECT", re.compile(r"\breject\w*|asvikar|अस्वीकार", I)),
    ("DELIVER", re.compile(r"\b(mark\w*\s+(it\s+|as\s+)?delivered|delivered (mark|kar)\w*|deliver (kar|karo|kar do|ho gaya))\b|डिलीवर कर", I)),
    ("DISPATCH", re.compile(r"\b(mark\w*\s+(it\s+|as\s+)?dispatched|dispatch(ed)? (kar|karo|kar do)|send (it )?out)\b|डिस्पैच कर", I)),
    ("START_PROCESSING", re.compile(r"\b(start processing|processing (start|shuru)|start packing|packing shuru|pack (karo|kar do))\b", I)),
]


def step_of(text: str) -> str | None:
    return next((code for code, rx in STEPS if rx.search(text)), None)


async def order_step(c: Ctx) -> Result:
    w = c.w
    step = step_of(c.text)
    number = c.hints.get("orderNumber")
    if not step or not number:
        return Result(
            "ORDER_STEP",
            w("Which order, and what should happen to it? For example: \"mark AM261202-000001 delivered\".", "कौन सा ऑर्डर, और क्या करना है? जैसे: \"AM261202-000001 डिलीवर करो\"।"),
            compose=False,
        )
    rows = await c.api.get_all("/orders", {"q": number}, max_pages=1)
    hit = next((o for o in rows if (o.get("orderNumber") or "").upper() == number), None)
    if not hit:
        return Result("ORDER_STEP", w(f"I couldn't find order {number}.", f"ऑर्डर {number} नहीं मिला।"), compose=False)
    o = await c.api.get(f"/orders/{hit['id']}")
    names = {
        "REJECT": (w("Reject", "अस्वीकार करें"), w("rejected", "अस्वीकार")),
        "START_PROCESSING": (w("Start processing", "प्रोसेसिंग शुरू करें"), w("in processing", "प्रोसेसिंग में")),
        "DISPATCH": (w("Mark dispatched", "डिस्पैच करें"), w("dispatched", "डिस्पैच")),
        "DELIVER": (w("Mark delivered", "डिलीवर करें"), w("delivered", "डिलीवर")),
    }
    verb, done = names[step]
    if step not in (o.get("allowedActions") or []):
        return Result(
            "ORDER_STEP",
            w(f"Order {number} is {w.status(o['status']).lower()}; \"{verb}\" isn't possible for it now, or your access doesn't include it.", f"ऑर्डर {number} {w.status(o['status'])} है; अभी \"{verb}\" नहीं हो सकता, या आपकी एक्सेस में नहीं है।"),
            [link(w("Open the order", "ऑर्डर खोलें"), f"/admin/orders/{o['id']}")],
            compose=False,
        )
    reason = c.hints.get("reason")
    if step == "REJECT" and not reason:
        return Result(
            "ORDER_STEP",
            w(f"Why should {number} be rejected? The distributor is told the reason.", f"{number} क्यों अस्वीकार करना है? कारण वितरक को बताया जाता है।"),
            suggestions=[w(f"Reject {number} because the route is closed", f"{number} अस्वीकार करो क्योंकि रूट बंद है")],
            compose=False,
        )
    lines = [
        (w("Distributor", "वितरक"), o["distributor"]["name"]),
        (w("Delivery", "डिलीवरी"), w.day(o["deliveryDate"])),
        (w("Amount", "राशि"), rupees(o["billedTotal"])),
    ]
    if step == "DELIVER":
        # As the quick "Mark delivered": everything sent arrived. A short delivery is entered on the order screen.
        lines.append((w("Received", "प्राप्त"), w("everything sent (a shortfall is entered on the order screen)", "जो भेजा सब (कमी ऑर्डर स्क्रीन पर दर्ज करें)")))
    if reason:
        lines.append((w("Reason", "कारण"), reason))
    body: dict[str, Any] = {"action": step}
    if reason:
        body["reason"] = reason
    blocks = [
        action(
            f"step-{o['id']}-{step}",
            w(f"{verb}: {number}", f"{verb}: {number}"),
            lines,
            "POST",
            f"/orders/{o['id']}/transitions",
            body,
            verb,
            w(f"Order {number} is now {done}.", f"ऑर्डर {number} अब {done} है।"),
            destructive=step == "REJECT",
        ),
        link(w("Open the order", "ऑर्डर खोलें"), f"/admin/orders/{o['id']}"),
    ]
    return Result("ORDER_STEP", w(f"Press \"{verb}\" to go ahead with {number}.", f"{number} के लिए \"{verb}\" दबाएँ।"), blocks, compose=False)


# Prices --------------------------------------------------------------------------------------------

_PRICE_WORDS = re.compile(
    r"\b(set|change|update|make|new|price|prices|rate|rates|daam|bhav|of|to|from|for|ka|ki|ke|kar|karo|kardo|do|rs|inr|rupees?|rupaye|"
    r"tomorrow|today|kal|aaj|parso|se|onwards|base|naya|nayi|badlo|badal|per|piece|pc)\b|₹|/-",
    I,
)


async def set_price(c: Ctx) -> Result:
    w = c.w
    amount = c.hints.get("amount")
    if amount is None:
        m = re.search(r"(?:to|=|₹|rs\.?|kar(?:o|do)?)\s*₹?\s*(\d+(?:\.\d{1,2})?)", c.text, I)
        amount = m.group(1) if m else None
    if not c.ask.get("product"):
        rest = re.sub(r"(?:to|=|₹|rs\.?)\s*₹?\s*\d+(?:\.\d{1,2})?", " ", c.text, flags=I)
        c.ask["product"] = " ".join(_PRICE_WORDS.sub(" ", rest).split()) or None
    found = await find_products(c)
    if amount is None or not found:
        return Result(
            "SET_PRICE",
            w("Which product, and the new price? For example: \"set the price of Full Cream Milk 500 ML to 34 from tomorrow\".", "कौन सा उत्पाद, और नया रेट? जैसे: \"कल से फुल क्रीम 500 ML का रेट 34 करो\"।"),
            compose=False,
        )
    if len(found) > 1:
        names = ", ".join(product_label(p, w) for p in found[:6])
        return Result("SET_PRICE", w(f"Which one: {names}? Name the pack too.", f"कौन सा: {names}? पैक भी बताइए।"), compose=False)
    p = found[0]
    date = c.hints.get("date") or c.today
    if date < c.today:
        return Result("SET_PRICE", w("A price can't start in the past.", "रेट पिछली तारीख से नहीं बदल सकता।"), compose=False)
    rows = await c.api.get_all("/prices", {"productId": p["id"], "scope": "BASE", "at": ist_instant(date, "00:00")}, max_pages=1)
    current = rows[0] if rows else None
    if not current:
        return Result("SET_PRICE", w(f"{product_label(p, w)} has no base price yet; add the first one on the Prices page.", f"{product_label(p, w)} का अभी कोई बेस रेट नहीं है; पहला रेट Prices पेज पर जोड़ें।"), [link(w("Open prices", "रेट खोलें"), "/admin/prices")], compose=False)
    new = money(amount)
    body = {
        "productId": p["id"],
        "scope": "BASE",
        "scopeRefId": None,
        "price": f"{new:.2f}",
        "mrp": current.get("mrp"),
        "retailPrice": current.get("retailPrice"),
        "purchasePrice": current.get("purchasePrice"),
        "taxRate": current["taxRate"],
        "effectiveFrom": ist_instant(date, "00:00"),
    }
    blocks = [
        action(
            f"price-{p['id']}-{date}-{new}",
            w(f"New price: {product_label(p, w)}", f"नया रेट: {product_label(p, w)}"),
            [
                (w("Distributor price", "वितरक रेट"), f"{rupees(current['price'])} → {rupees(new)}"),
                (w("From", "से"), w.day(date)),
                (w("Applies to", "किस पर"), w("the base price (route and distributor prices stay)", "बेस रेट (रूट और वितरक रेट वैसे ही)")),
            ],
            "POST",
            "/prices",
            body,
            w("Save price", "रेट सहेजें"),
            w("Price saved.", "रेट सहेजा गया।"),
        ),
        link(w("Open prices", "रेट खोलें"), "/admin/prices"),
    ]
    return Result("SET_PRICE", w(f"Here is the new price of {product_label(p, w)}. Press Save price.", f"{product_label(p, w)} का नया रेट तैयार है। 'रेट सहेजें' दबाएँ।"), blocks, compose=False)


# Distributors and staff users ----------------------------------------------------------------------

_SUSPEND = re.compile(r"\bsuspend\w*|निलंबित", I)
_DEACTIVATE = re.compile(r"\b(deactivate\w*|disable\w*|band kar\w*|block\w*)\b|निष्क्रिय", I)
_ACTIVATE = re.compile(r"\b(activate\w*|reactivate\w*|enable\w*|chalu kar\w*|unblock\w*|unlock\w*)\b|सक्रिय कर", I)


def wanted_status(text: str) -> str | None:
    if _SUSPEND.search(text):
        return "SUSPENDED"
    if re.search(r"\b(re)?activate|enable|unblock|unlock|chalu", text, I) and not re.search(r"\bdeactivate", text, I):
        return "ACTIVE"
    if _DEACTIVATE.search(text):
        return "INACTIVE"
    return None


async def distributor_status(c: Ctx) -> Result:
    w = c.w
    status = wanted_status(c.text)
    who, many = await find_distributor(c)
    if not status or not who:
        names = ", ".join(d["firmName"] for d in many[:5])
        return Result(
            "DISTRIBUTOR_STATUS",
            (w(f"Which one: {names}?", f"कौन सा: {names}?") if many else w("Which distributor, and activate, suspend or deactivate? For example: \"suspend Govind Traders because of unpaid dues\".", "कौन सा वितरक, और सक्रिय, निलंबित या निष्क्रिय? जैसे: \"गोविंद ट्रेडर्स को निलंबित करो क्योंकि बकाया नहीं दिया\"।")),
            compose=False,
        )
    if who["status"] == status:
        return Result("DISTRIBUTOR_STATUS", w(f"{who['firmName']} is already {w.status(status).lower()}.", f"{who['firmName']} पहले से {w.status(status)} है।"), compose=False)
    reason = c.hints.get("reason")
    if status != "ACTIVE" and not reason:
        return Result("DISTRIBUTOR_STATUS", w(f"Why? A reason is needed to {('suspend' if status == 'SUSPENDED' else 'deactivate')} {who['firmName']}.", f"कारण बताइए: {who['firmName']} को {w.status(status)} करने के लिए कारण ज़रूरी है।"), compose=False)
    verb = {"ACTIVE": w("Activate", "सक्रिय करें"), "SUSPENDED": w("Suspend", "निलंबित करें"), "INACTIVE": w("Deactivate", "निष्क्रिय करें")}[status]
    body: dict[str, Any] = {"status": status}
    if reason:
        body["reason"] = reason
    blocks = [
        action(
            f"dist-status-{who['id']}-{status}",
            f"{verb}: {who['firmName']}",
            [(w("Now", "अभी"), w.status(who["status"])), (w("Becomes", "हो जाएगा"), w.status(status)), *([(w("Reason", "कारण"), reason)] if reason else [])],
            "PATCH",
            f"/distributors/{who['id']}/status",
            body,
            verb,
            w(f"{who['firmName']} is now {w.status(status).lower()}.", f"{who['firmName']} अब {w.status(status)} है।"),
            destructive=status != "ACTIVE",
        ),
        link(w("Open the distributor", "वितरक खोलें"), f"/admin/distributors/{who['id']}"),
    ]
    return Result("DISTRIBUTOR_STATUS", w(f"Press \"{verb}\" to go ahead.", f"आगे बढ़ने के लिए \"{verb}\" दबाएँ।"), blocks, compose=False)


async def staff_user_status(c: Ctx) -> Result:
    w = c.w
    status = wanted_status(c.text)
    status = "INACTIVE" if status == "SUSPENDED" else status
    users = await c.api.get_all("/users", max_pages=3)
    q = f" {_norm(c.text)} "
    found = [u for u in users if any(len(part) >= 3 and f" {part} " in q for part in _norm(u["fullName"]).split())]
    if not found and c.ask.get("distributor"):
        found = best_match(c.ask["distributor"], users, lambda u: [u["fullName"], u.get("email") or ""])
    if not status or len(found) != 1:
        names = ", ".join(u["fullName"] for u in found[:5])
        return Result(
            "USER_STATUS",
            w(f"Which user: {names}?", f"कौन सा यूज़र: {names}?") if found else w("Which staff user, and activate or deactivate? For example: \"deactivate the user Ramesh Yadav\".", "कौन सा यूज़र, और सक्रिय या निष्क्रिय? जैसे: \"यूज़र रमेश यादव को निष्क्रिय करो\"।"),
            compose=False,
        )
    u = found[0]
    if u["status"] == status:
        return Result("USER_STATUS", w(f"{u['fullName']} is already {w.status(status).lower()}.", f"{u['fullName']} पहले से {w.status(status)} है।"), compose=False)
    verb = w("Activate", "सक्रिय करें") if status == "ACTIVE" else w("Deactivate", "निष्क्रिय करें")
    blocks = [
        action(
            f"user-status-{u['id']}-{status}",
            f"{verb}: {u['fullName']}",
            [(w("Roles", "भूमिका"), ", ".join(r["name"] for r in u.get("roles", []))), (w("Becomes", "हो जाएगा"), w.status(status))],
            "PATCH",
            f"/users/{u['id']}/status",
            {"status": status},
            verb,
            w(f"{u['fullName']} is now {w.status(status).lower()}.", f"{u['fullName']} अब {w.status(status)} है।"),
            destructive=status != "ACTIVE",
        ),
        link(w("Open users", "यूज़र खोलें"), "/admin/users"),
    ]
    return Result("USER_STATUS", w(f"Press \"{verb}\" to go ahead.", f"आगे बढ़ने के लिए \"{verb}\" दबाएँ।"), blocks, compose=False)


# Non-delivery days ---------------------------------------------------------------------------------

_REMOVE = re.compile(r"\b(remove|delete|cancel|hata\w*|undo)\b|हटा", I)


async def holiday(c: Ctx) -> Result:
    w = c.w
    date = c.hints.get("date")
    if not date:
        return Result("HOLIDAY", w("Which day? For example: \"add a holiday on 26 January for Republic Day\".", "कौन सा दिन? जैसे: \"26 जनवरी को गणतंत्र दिवस की छुट्टी जोड़ो\"।"), compose=False)
    days = await c.api.get("/masters/non-delivery-dates")
    on_day = [d for d in days if d["date"] == date]
    if _REMOVE.search(c.text):
        if not on_day:
            return Result("HOLIDAY", w(f"{w.day(date)} is not a non-delivery day.", f"{w.day(date)} छुट्टी का दिन नहीं है।"), compose=False)
        d = on_day[0]
        blocks = [
            action(
                f"holiday-del-{d['id']}",
                w(f"Remove the non-delivery day {w.day(date)}", f"{w.day(date)} की छुट्टी हटाएँ"),
                [(w("Reason it had", "कारण था"), d.get("reasonEn") or "")],
                "DELETE",
                f"/masters/non-delivery-dates/{d['id']}",
                None,
                w("Remove", "हटाएँ"),
                w(f"{w.day(date)} is a delivery day again.", f"{w.day(date)} फिर से डिलीवरी का दिन है।"),
                destructive=True,
            )
        ]
        return Result("HOLIDAY", w("Press Remove to make it a delivery day again.", "फिर से डिलीवरी का दिन करने के लिए 'हटाएँ' दबाएँ।"), blocks, compose=False)
    if date < c.today:
        return Result("HOLIDAY", w("That day has passed.", "वह दिन बीत चुका है।"), compose=False)
    if any(d.get("routeId") is None and d.get("deliveryCycleId") is None for d in on_day):
        return Result("HOLIDAY", w(f"{w.day(date)} is already a non-delivery day.", f"{w.day(date)} पहले से छुट्टी है।"), compose=False)
    reason = c.hints.get("reason") or _after_for(c.text)
    if not reason:
        return Result("HOLIDAY", w(f"What is the reason for {w.day(date)}? Distributors see it.", f"{w.day(date)} की छुट्टी का कारण क्या है? वितरकों को दिखता है।"), compose=False)
    blocks = [
        action(
            f"holiday-{date}",
            w(f"No delivery on {w.day(date)}", f"{w.day(date)} को डिलीवरी नहीं"),
            [(w("Reason", "कारण"), reason), (w("Applies to", "किस पर"), w("all routes and cycles", "सभी रूट और साइकिल"))],
            "POST",
            "/masters/non-delivery-dates",
            {"date": date, "deliveryCycleId": None, "routeId": None, "reasonEn": reason, "reasonHi": None},
            w("Add non-delivery day", "छुट्टी जोड़ें"),
            w(f"{w.day(date)} is now a non-delivery day; ordering for it is closed.", f"{w.day(date)} अब छुट्टी है; उसके ऑर्डर बंद हैं।"),
        ),
        link(w("Open non-delivery days", "छुट्टियाँ खोलें"), "/admin/masters/holidays"),
    ]
    return Result("HOLIDAY", w("Press the button to add it.", "जोड़ने के लिए बटन दबाएँ।"), blocks, compose=False)


def _after_for(text: str) -> str | None:
    m = re.search(r"\b(?:for|ke liye|reason|kyunki|because)\s+(.{3,80})$", text, I)
    if not m:
        return None
    reason = re.sub(r"\b(on|ko)\s+\d.*$", "", m.group(1), flags=I).strip(" .")
    return reason or None


# Documents -----------------------------------------------------------------------------------------


async def order_slips(c: Ctx) -> Result:
    """DEC-071 slips of one order, by its number, as PDF."""
    w = c.w
    number = c.hints.get("orderNumber")
    if not number:
        return Result("ORDER_SLIPS", w("Which order's dispatch slips? Tell me its number.", "किस ऑर्डर की डिस्पैच स्लिप? उसका नंबर बताइए।"), compose=False)
    rows = await c.api.get_all("/orders", {"q": number}, max_pages=1)
    hit = next((o for o in rows if (o.get("orderNumber") or "").upper() == number), None)
    if not hit:
        return Result("ORDER_SLIPS", w(f"I couldn't find order {number}.", f"ऑर्डर {number} नहीं मिला।"), compose=False)
    o = await c.api.get(f"/orders/{hit['id']}")
    slips = [s for s in o.get("dispatchSlips") or [] if s.get("status") == "ISSUED"]
    if not slips:
        return Result("ORDER_SLIPS", w(f"Order {number} has no dispatch slip yet.", f"ऑर्डर {number} की अभी कोई डिस्पैच स्लिप नहीं है।"), [link(w("Open dispatch", "डिस्पैच खोलें"), "/admin/dispatch")], compose=False)
    blocks = [
        {"type": "document", "kind": "DISPATCH_SLIP", "label": f"{s['slipNumber']} · {s['vehicleNo']}", "orderId": o["id"], "slipId": s["id"], "grnId": None}
        for s in slips
    ]
    return Result("ORDER_SLIPS", w(f"Order {number} ({o['distributor']['name']}) went on {len(slips)} vehicle(s). Download a slip below.", f"ऑर्डर {number} ({o['distributor']['name']}) {len(slips)} गाड़ी से गया। स्लिप नीचे डाउनलोड करें।"), blocks, compose=False)


async def grn_document(c: Ctx) -> Result:
    """A goods received note as PDF: its number (GRN/…), else the latest of the day or period."""
    w = c.w
    m = re.search(r"\bGRN[\s/-]*[\w/-]*\d+\b", c.text, I)
    period = c.hints.get("period") or {"from": add_days(c.today, -6), "to": c.today}
    if c.hints.get("date"):
        period = {"from": c.hints["date"], "to": c.hints["date"]}
    rows = await c.api.get("/grns", {"from": period["from"], "to": period["to"]}) or []
    if m:
        wanted = re.sub(r"[\s-]", "", m.group(0)).upper()
        rows = [g for g in await c.api.get("/grns", {"from": add_days(c.today, -365), "to": c.today}) or [] if re.sub(r"[\s-]", "", g["grnNumber"]).upper().endswith(wanted.removeprefix("GRN").lstrip("/")) or re.sub(r"[\s-]", "", g["grnNumber"]).upper() == wanted]
    rows = [g for g in rows if g["status"] != "CANCELLED"][:5]
    if not rows:
        return Result("GRN_DOCUMENT", w("No goods received note found for that.", "इसके लिए कोई माल प्राप्ति (GRN) नहीं मिली।"), [link(w("Open goods received", "माल प्राप्ति खोलें"), "/admin/grn")], compose=False)
    blocks = [
        {"type": "document", "kind": "GRN", "label": f"{g['grnNumber']} · {w.day(g['stockDate'])} · {g.get('vehicleNo') or ''}".strip(" ·"), "orderId": None, "slipId": None, "grnId": g["id"]}
        for g in rows
    ]
    return Result("GRN_DOCUMENT", w(f"{len(rows)} goods received note(s). Download one below.", f"{len(rows)} माल प्राप्ति। नीचे डाउनलोड करें।"), blocks, compose=False)


STAFF_JOBS: dict[str, Tool] = {
    "order_step": order_step,
    "set_price": set_price,
    "distributor_status": distributor_status,
    "staff_user_status": staff_user_status,
    "holiday": holiday,
    "order_slips": order_slips,
    "grn_document": grn_document,
}

STAFF_JOB_WRITES = {"order_step", "set_price", "distributor_status", "staff_user_status", "holiday"}

STAFF_JOB_GUIDE = {
    "order_step": "reject one order, start processing it, or mark it dispatched or delivered (a change)",
    "set_price": "set or change a product's price from a date (a change)",
    "distributor_status": "activate, suspend or deactivate a distributor (a change)",
    "staff_user_status": "activate or deactivate a staff user (a change)",
    "holiday": "add or remove a non-delivery day / holiday (a change)",
    "order_slips": "download the dispatch slip(s) of an order",
    "grn_document": "download a goods received note (GRN) as PDF",
}

#: Precise wording for each job: matched before the subjects, and only as an instruction.
STAFF_JOB_RULES: list[tuple[str, re.Pattern[str]]] = [
    ("order_slips", re.compile(r"\b(dispatch slips?|slips?|challan)\b.*\b[a-z]{2}\d{6}-\d{3,6}\b|\b[a-z]{2}\d{6}-\d{3,6}\b.*\b(slips?|challan)\b|स्लिप", I)),
    ("grn_document", re.compile(r"\bgrn\b.{0,30}\b(pdf|download|print|copy|document)\b|\b(pdf|download|print)\b.{0,30}\bgrn\b", I)),
    ("order_step", re.compile(r"\b[a-z]{2}\d{6}-\d{3,6}\b", I)),
    ("set_price", re.compile(r"\b(set|change|update|make|badlo|badal|kar\w*)\b.{0,60}\b(price|rate|daam|bhav)\b|\b(price|rate|daam|bhav)\b.{0,60}\b(to|=|kar\w*|se)\b\s*₹?\s*\d", I)),
    ("holiday", re.compile(r"\b(add|declare|mark|make|set|remove|delete|cancel|jod\w*|hata\w*)\b.{0,40}\b(holiday|chh?utt?i|non[\s-]?delivery)|\b(holiday|chh?utt?i|non[\s-]?delivery)\b.{0,40}\b(add|declare|jod\w*|hata\w*|remove|delete|kar\w*)\b|छुट्टी (जोड़|हटा|कर)", I)),
    ("staff_user_status", re.compile(r"\b(activate|deactivate|reactivate|disable|enable|lock|unlock|block|unblock)\b.{0,40}\b(user|staff|login|account)\b|\b(user|staff)\b.{0,40}\b(activate|deactivate|disable|enable|band|chalu)\b", I)),
    ("distributor_status", re.compile(r"^(please\s+)?(activate|deactivate|reactivate|suspend|unsuspend|disable|enable|block|unblock)\b|\b(suspend|deactivate|reactivate|activate)\b\s+(the\s+)?(distributor|vitarak|firm)|\b(ko|को)\s+(suspend|निलंबित|निष्क्रिय|सक्रिय|deactivate|activate|band|chalu)\b", I)),
]


def route_staff_job(text: str) -> str | None:
    """A staff job asked for in so many words (not a question about it), or None."""
    q = " ".join(text.split())
    for tool, rx in STAFF_JOB_RULES:
        if not rx.search(q):
            continue
        if tool == "order_step" and not step_of(q):
            continue
        if tool in ("set_price", "holiday", "staff_user_status", "distributor_status") and re.match(r"^(what|which|how|when|who|is|are|kya|kab|kaun|kitn)\b", q, I):
            continue
        return tool
    return None

"""Tools for the dairy's set-up and administration: delivery cycles, non-delivery
days, routes, products and categories, the other masters (crate types,
documents, units), ordering windows, applications waiting for approval, staff
users and roles, the change history and announcements.

Same rules as tools.py: everything is read from the API as the user (so the
user's own permissions apply) and the answer is built here, in English or
Hindi. Several counts in one answer: the exact sentence is kept (compose=False)
so a small model cannot pin a number to the wrong word.
"""

from __future__ import annotations

import re
from typing import Any

from .tools import Ctx, Result, link, stats, table
from .words import Words, ist_clock, rupees

WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
WEEKDAYS_HI = ["रवि", "सोम", "मंगल", "बुध", "गुरु", "शुक्र", "शनि"]


def _name(row: dict[str, Any], w: Words) -> str:
    return (row.get("nameHi") if w.lang == "hi" and row.get("nameHi") else row.get("nameEn")) or row.get("code") or ""


def _days(days: list[int], w: Words) -> str:
    if not days or len(days) == 7:
        return w("every day", "हर दिन")
    names = WEEKDAYS_HI if w.lang == "hi" else WEEKDAYS_EN
    return ", ".join(names[d] for d in sorted(days))


def _cutoff_day(offset: int, w: Words) -> str:
    if offset == -1:
        return w("the day before delivery", "डिलीवरी से एक दिन पहले")
    if offset == 0:
        return w("on the delivery day", "डिलीवरी के दिन")
    return w(f"{-offset} days before delivery", f"डिलीवरी से {-offset} दिन पहले")


def _active(on: bool, w: Words) -> str:
    return w("Active", "सक्रिय") if on else w("Inactive", "निष्क्रिय")


def _yes(on: bool, w: Words) -> str:
    return w("Yes", "हाँ") if on else w("No", "नहीं")


# Delivery cycles ----------------------------------------------------------------------------


async def delivery_cycles(c: Ctx) -> Result:
    w = c.w
    cycles = await c.api.get("/masters/delivery-cycles")
    live = [cy for cy in cycles if cy.get("isActive", True)]
    if not cycles:
        return Result("DELIVERY_CYCLES", w("No delivery cycles are set up yet.", "अभी कोई डिलीवरी चक्र नहीं बनाया गया है।"), compose=False)
    parts = []
    for cy in live:
        window = f" ({w('delivered', 'डिलीवरी')} {cy['deliveryWindowLabel']})" if cy.get("deliveryWindowLabel") else ""
        parts.append(
            w(
                f"{_name(cy, w)} ({cy['code']}){window}, {_days(cy.get('activeWeekdays', []), w)}; ordering closes at {w.clock(cy['cutoffTime'])} {_cutoff_day(int(cy.get('cutoffDayOffset', -1)), w)}",
                f"{_name(cy, w)} ({cy['code']}){window}, {_days(cy.get('activeWeekdays', []), w)}; ऑर्डर {_cutoff_day(int(cy.get('cutoffDayOffset', -1)), w)} {w.clock(cy['cutoffTime'])} तक",
            )
        )
    n = len(live)
    say = w(
        f"There {'is' if n == 1 else 'are'} {n} delivery cycle{'' if n == 1 else 's'}: " + "; ".join(parts) + ".",
        f"{n} डिलीवरी चक्र है: " + "; ".join(parts) + "।",
    )
    rows = [
        {
            "code": cy["code"],
            "name": _name(cy, w),
            "window": cy.get("deliveryWindowLabel") or "",
            "days": _days(cy.get("activeWeekdays", []), w),
            "cutoff": f"{w.clock(cy['cutoffTime'])}, {_cutoff_day(int(cy.get('cutoffDayOffset', -1)), w)}",
            "status": _active(cy.get("isActive", True), w),
        }
        for cy in cycles
    ]
    blocks = [
        table(
            w("Delivery cycles", "डिलीवरी चक्र"),
            [
                ("code", w("Code", "कोड"), "left"),
                ("name", w("Cycle", "चक्र"), "left"),
                ("window", w("Delivery time", "डिलीवरी समय"), "left"),
                ("days", w("Delivers on", "डिलीवरी के दिन"), "left"),
                ("cutoff", w("Ordering closes", "ऑर्डर बंद"), "left"),
                ("status", w("Status", "स्थिति"), "left"),
            ],
            rows,
            "delivery-cycles.xlsx",
        ),
        link(w("Open delivery cycles", "डिलीवरी चक्र खोलें"), "/admin/masters/delivery-cycles"),
    ]
    return Result("DELIVERY_CYCLES", say, blocks, say, [w("What are the non-delivery days?", "छुट्टी (नॉन-डिलीवरी) के दिन कौन से हैं?")], compose=False)


# Non-delivery days (holidays) ---------------------------------------------------------------


async def non_delivery_days(c: Ctx) -> Result:
    w = c.w
    days = await c.api.get("/masters/non-delivery-dates")
    routes = {r["id"]: r for r in await _safe(c, "/masters/routes")}
    cycles = {cy["id"]: cy for cy in await _safe(c, "/masters/delivery-cycles")}
    days = sorted(days, key=lambda d: d["date"])
    ahead = [d for d in days if d["date"] >= c.today]
    past = len(days) - len(ahead)

    def where(d: dict[str, Any]) -> str:
        route = _name(routes[d["routeId"]], w) if d.get("routeId") in routes else None
        cycle = _name(cycles[d["deliveryCycleId"]], w) if d.get("deliveryCycleId") in cycles else None
        scope = [x for x in (route, cycle) if x]
        return " · ".join(scope) if scope else w("all routes", "सभी रूट")

    def reason(d: dict[str, Any]) -> str:
        return (d.get("reasonHi") if w.lang == "hi" and d.get("reasonHi") else d.get("reasonEn")) or ""

    if not ahead:
        say = w("No non-delivery days are coming up.", "आगे कोई नॉन-डिलीवरी (छुट्टी) का दिन नहीं है।")
        if past:
            say += w(f" {past} earlier ones are on record.", f" पहले के {past} दिन दर्ज हैं।")
    else:
        listed = "; ".join(f"{w.day(d['date'])} ({reason(d)}, {where(d)})" for d in ahead[:4])
        more = w(f" and {len(ahead) - 4} more", f" और {len(ahead) - 4} और") if len(ahead) > 4 else ""
        say = w(
            f"There {'is' if len(ahead) == 1 else 'are'} {len(ahead)} non-delivery day{'' if len(ahead) == 1 else 's'} coming up: {listed}{more}. No orders can be placed for these days.",
            f"आगे {len(ahead)} नॉन-डिलीवरी (छुट्टी) के दिन हैं: {listed}{more}। इन दिनों के लिए ऑर्डर नहीं हो सकता।",
        )
    rows = [{"date": w.day(d["date"]), "reason": reason(d), "where": where(d), "when": w("Coming up", "आने वाला") if d["date"] >= c.today else w("Past", "बीता")} for d in days]
    blocks: list[dict[str, Any]] = []
    if rows:
        blocks.append(
            table(
                w("Non-delivery days", "नॉन-डिलीवरी के दिन"),
                [
                    ("date", w("Date", "तारीख"), "left"),
                    ("reason", w("Reason", "कारण"), "left"),
                    ("where", w("Applies to", "किस पर लागू"), "left"),
                    ("when", w("", ""), "left"),
                ],
                rows,
                "non-delivery-days.xlsx",
            )
        )
    blocks.append(link(w("Open holidays", "छुट्टियाँ खोलें"), "/admin/masters/holidays"))
    return Result("NON_DELIVERY_DAYS", say, blocks, say, [w("What are the delivery cycles?", "डिलीवरी चक्र क्या हैं?")], compose=False)


async def _safe(c: Ctx, path: str) -> list[dict[str, Any]]:
    """A list the user's role may not read: empty instead of failing the answer."""
    try:
        rows = await c.api.get(path)
        return rows if isinstance(rows, list) else []
    except Exception:
        return []


# Routes ---------------------------------------------------------------------------------------


async def routes(c: Ctx) -> Result:
    w = c.w
    rows = await c.api.get("/masters/routes")
    live = [r for r in rows if r.get("isActive", True)]
    names = ", ".join(f"{_name(r, w)} ({r.get('distributorCount', 0)})" for r in live)
    say = w(
        f"There {'is' if len(live) == 1 else 'are'} {len(live)} active route{'' if len(live) == 1 else 's'}, with their distributors: {names}.",
        f"{len(live)} सक्रिय रूट हैं (वितरकों की संख्या के साथ): {names}।",
    )
    blocks = [
        table(
            w("Routes", "रूट"),
            [
                ("code", w("Code", "कोड"), "left"),
                ("name", w("Route", "रूट"), "left"),
                ("depot", w("Depot", "डिपो"), "left"),
                ("city", w("City", "शहर"), "left"),
                ("distributors", w("Distributors", "वितरक"), "right"),
                ("status", w("Status", "स्थिति"), "left"),
            ],
            [
                {"code": r["code"], "name": _name(r, w), "depot": r.get("depotName") or "", "city": r.get("city") or "", "distributors": r.get("distributorCount", 0), "status": _active(r.get("isActive", True), w)}
                for r in rows
            ],
            "routes.xlsx",
        ),
        link(w("Open routes", "रूट खोलें"), "/admin/masters/routes"),
    ]
    return Result("ROUTES", say, blocks, say, [], compose=False)


# Products and categories ----------------------------------------------------------------------

UNAVAILABLE = re.compile(r"unavailable|not available|available (nahi|nahin|nhi)|(uplabdh|upalabdh) (nahi|nahin)|out of stock|band|nahi mil|उपलब्ध नहीं|स्टॉक में नहीं|khatam", re.I)


async def products_list(c: Ctx) -> Result:
    w = c.w
    rows = [p for p in await c.api.get_all("/products", {"isActive": "true"}, max_pages=5) if p.get("isActive", True)]
    cats = await _safe(c, "/categories")
    q = c.text.lower()
    # A category named in the question ("which paneer products", "dahi ke products") narrows the list.
    named = [cat for cat in cats if cat["nameEn"].lower() in q or (cat.get("nameHi") and cat["nameHi"] in c.text) or cat["code"].lower() in q.split()]
    if named:
        ids = {cat["id"] for cat in named}
        rows = [p for p in rows if p["categoryId"] in ids]
    only_off = bool(UNAVAILABLE.search(c.text))
    off = [p for p in rows if not p.get("isAvailable", True)]
    shown = off if only_off else rows
    what = ", ".join(_name(cat, w) for cat in named)
    if only_off:
        say = (
            w(f"{len(off)} product{'' if len(off) == 1 else 's'} {'is' if len(off) == 1 else 'are'} marked unavailable: " + ", ".join(f"{p['nameEn']} {p['packSize']} {p['uomCode']}" for p in off[:6]) + ".", f"{len(off)} उत्पाद अभी उपलब्ध नहीं हैं: " + ", ".join(f"{p.get('nameHi') or p['nameEn']} {p['packSize']} {p['uomCode']}" for p in off[:6]) + "।")
            if off
            else w("Every product is available right now.", "अभी सभी उत्पाद उपलब्ध हैं।")
        )
    else:
        say = w(
            f"There {'is' if len(rows) == 1 else 'are'} {len(rows)} {what + ' ' if what else ''}product{'' if len(rows) == 1 else 's'} on sale; {len(rows) - len(off)} available and {len(off)} marked unavailable.",
            f"{what + ' के ' if what else ''}{len(rows)} उत्पाद बिक्री में हैं; {len(rows) - len(off)} उपलब्ध और {len(off)} अभी उपलब्ध नहीं।",
        )
    blocks: list[dict[str, Any]] = [
        stats(
            (w("Products", "उत्पाद"), str(len(rows)), "info"),
            (w("Available", "उपलब्ध"), str(len(rows) - len(off)), "success"),
            (w("Unavailable", "उपलब्ध नहीं"), str(len(off)), "warning" if off else "neutral"),
        )
    ]
    if shown:
        blocks.append(
            table(
                w("Products", "उत्पाद"),
                [
                    ("sku", w("SKU", "SKU"), "left"),
                    ("name", w("Product", "उत्पाद"), "left"),
                    ("pack", w("Pack", "पैक"), "left"),
                    ("category", w("Category", "श्रेणी"), "left"),
                    ("price", w("Base price", "मूल कीमत"), "right"),
                    ("available", w("Available", "उपलब्ध"), "left"),
                ],
                [
                    {
                        "sku": p["sku"],
                        "name": (p.get("nameHi") if w.lang == "hi" and p.get("nameHi") else p["nameEn"]),
                        "pack": f"{p['packSize']} {p['uomCode']} · {p.get('packType') or ''}".strip(" ·"),
                        "category": p.get("categoryName") or "",
                        "price": rupees(p["basePrice"]) if p.get("basePrice") else "",
                        "available": _yes(p.get("isAvailable", True), w) + (f" ({p['unavailableReasonEn']})" if not p.get("isAvailable", True) and p.get("unavailableReasonEn") else ""),
                    }
                    for p in shown
                ],
                "products.xlsx",
            )
        )
    blocks.append(link(w("Open products", "उत्पाद खोलें"), "/admin/products"))
    return Result("PRODUCTS", say, blocks, say, [w("Which products are unavailable?", "कौन से उत्पाद उपलब्ध नहीं हैं?")], compose=False)


async def categories(c: Ctx) -> Result:
    w = c.w
    cats = await c.api.get("/categories")
    live = [x for x in cats if x.get("isActive", True)]
    total = sum(x.get("productCount", 0) for x in live)
    say = w(
        f"There are {len(live)} product categories with {total} products: " + ", ".join(f"{_name(x, w)} ({x.get('productCount', 0)})" for x in live) + ".",
        f"{len(live)} श्रेणियाँ हैं, कुल {total} उत्पाद: " + ", ".join(f"{_name(x, w)} ({x.get('productCount', 0)})" for x in live) + "।",
    )
    blocks = [
        table(
            w("Categories", "श्रेणियाँ"),
            [("code", w("Code", "कोड"), "left"), ("name", w("Category", "श्रेणी"), "left"), ("products", w("Products", "उत्पाद"), "right"), ("status", w("Status", "स्थिति"), "left")],
            [{"code": x["code"], "name": _name(x, w), "products": x.get("productCount", 0), "status": _active(x.get("isActive", True), w)} for x in cats],
            "categories.xlsx",
        ),
        link(w("Open categories", "श्रेणियाँ खोलें"), "/admin/categories"),
    ]
    return Result("CATEGORIES", say, blocks, say, [], compose=False)


# Crate types, document types and units ---------------------------------------------------------

CRATE_TYPE = re.compile(r"crate types?|types? of crates?|kitne tarah ke crate|क्रेट के प्रकार|deposit", re.I)
DOCUMENT = re.compile(r"documents?|kagaz|kaagaz|दस्तावेज़|दस्तावेज|पेपर|papers?", re.I)
UNIT = re.compile(r"\bunits?\b|\buom\b|units of measure|इकाई|ikai", re.I)


async def masters_info(c: Ctx) -> Result:
    w = c.w
    if CRATE_TYPE.search(c.text) or ("crate" in c.text.lower() and "type" in c.text.lower()):
        rows = await c.api.get("/masters/crate-types")
        live = [x for x in rows if x.get("isActive", True)]
        say = w(
            f"There {'is' if len(live) == 1 else 'are'} {len(live)} crate type{'' if len(live) == 1 else 's'}: " + "; ".join(f"{_name(x, w)}, holds {x.get('capacityUnits') or '—'} units, deposit {rupees(x['depositValue']) if x.get('depositValue') else '—'}" for x in live) + ".",
            f"{len(live)} तरह के क्रेट हैं: " + "; ".join(f"{_name(x, w)}, {x.get('capacityUnits') or '—'} पैक, जमा राशि {rupees(x['depositValue']) if x.get('depositValue') else '—'}" for x in live) + "।",
        )
        blocks = [
            table(
                w("Crate types", "क्रेट के प्रकार"),
                [("code", w("Code", "कोड"), "left"), ("name", w("Crate", "क्रेट"), "left"), ("capacity", w("Holds", "क्षमता"), "right"), ("deposit", w("Deposit", "जमा राशि"), "right"), ("status", w("Status", "स्थिति"), "left")],
                [{"code": x["code"], "name": _name(x, w), "capacity": x.get("capacityUnits") or "", "deposit": rupees(x["depositValue"]) if x.get("depositValue") else "", "status": _active(x.get("isActive", True), w)} for x in rows],
            ),
            link(w("Open crate types", "क्रेट के प्रकार खोलें"), "/admin/masters/crate-types"),
        ]
        return Result("CRATE_TYPES", say, blocks, say, [], compose=False)
    if DOCUMENT.search(c.text):
        rows = await c.api.get("/masters/document-types")
        live = [x for x in rows if x.get("isActive", True)]
        must = [x for x in live if x.get("isMandatory")]
        say = w(
            f"A distributor uploads {len(live)} kinds of document; {len(must)} are required: " + ", ".join(_name(x, w) for x in must) + ".",
            f"वितरक {len(live)} तरह के दस्तावेज़ अपलोड करते हैं; {len(must)} ज़रूरी हैं: " + ", ".join(_name(x, w) for x in must) + "।",
        )
        blocks = [
            table(
                w("Document types", "दस्तावेज़ के प्रकार"),
                [("name", w("Document", "दस्तावेज़"), "left"), ("required", w("Required", "ज़रूरी"), "left"), ("expiry", w("Has an expiry date", "समाप्ति तारीख"), "left"), ("status", w("Status", "स्थिति"), "left")],
                [{"name": _name(x, w), "required": _yes(bool(x.get("isMandatory")), w), "expiry": _yes(bool(x.get("hasExpiry")), w), "status": _active(x.get("isActive", True), w)} for x in rows],
            ),
            link(w("Open document types", "दस्तावेज़ के प्रकार खोलें"), "/admin/masters/document-types"),
        ]
        return Result("DOCUMENT_TYPES", say, blocks, say, [], compose=False)
    if UNIT.search(c.text):
        rows = await c.api.get("/masters/uom")
        say = w(
            f"Products are measured in {len(rows)} units: " + ", ".join(f"{_name(x, w)} ({x['code']})" for x in rows) + ".",
            f"उत्पाद {len(rows)} इकाइयों में मापे जाते हैं: " + ", ".join(f"{_name(x, w)} ({x['code']})" for x in rows) + "।",
        )
        return Result("UNITS", say, [link(w("Open units", "इकाइयाँ खोलें"), "/admin/masters/uom")], say, [], compose=False)
    # Not clear which list: a summary of all the set-up lists, each with how many.
    counts = []
    for path, en, hi in (
        ("/masters/routes", "routes", "रूट"),
        ("/masters/delivery-cycles", "delivery cycles", "डिलीवरी चक्र"),
        ("/masters/non-delivery-dates", "non-delivery days", "छुट्टी के दिन"),
        ("/categories", "categories", "श्रेणियाँ"),
        ("/masters/crate-types", "crate types", "क्रेट के प्रकार"),
        ("/masters/document-types", "document types", "दस्तावेज़ के प्रकार"),
        ("/masters/uom", "units", "इकाइयाँ"),
    ):
        rows = await _safe(c, path)
        counts.append((w(en, hi), len(rows)))
    say = w("The dairy's set-up lists: ", "डेयरी की सेटअप सूचियाँ: ") + ", ".join(f"{n} {name}" for name, n in counts) + w(". Ask about any of them for the details.", "। किसी के भी बारे में पूछें, पूरी जानकारी मिलेगी।")
    return Result("MASTERS", say, [link(w("Open masters", "मास्टर खोलें"), "/admin/masters/routes")], say, [w("What are the delivery cycles?", "डिलीवरी चक्र क्या हैं?"), w("What are the non-delivery days?", "छुट्टी के दिन कौन से हैं?")], compose=False)


# Ordering windows ------------------------------------------------------------------------------


async def order_windows(c: Ctx) -> Result:
    w = c.w
    data = await c.api.get("/order-windows", {"deliveryDate": c.hints.get("date")})
    win = data.get("window")
    if not win:
        return Result("ORDER_WINDOWS", w("No ordering window is set up (no active delivery cycle).", "कोई ऑर्डर विंडो नहीं है (कोई सक्रिय डिलीवरी चक्र नहीं)।"), compose=False)
    dists = data.get("distributors", [])
    ordered = sum(1 for d in dists if d.get("ordered"))
    kept = [d for d in dists if d.get("extension")]
    state = {
        "OPEN": w("open", "खुली है"),
        "NOT_YET_OPEN": w("not open yet", "अभी खुली नहीं"),
    }.get(win.get("state", ""), w("closed", "बंद है"))
    say = w(
        f"Ordering for {w.day(win['deliveryDate'])} is {state}: it opens {w.clock(ist_clock(win['opensAt']))} and closes at {w.clock(ist_clock(win['cutoffAt']))}. {ordered} of {len(dists)} distributors have ordered.",
        f"{w.day(win['deliveryDate'])} के लिए ऑर्डर विंडो {state}: {w.clock(ist_clock(win['opensAt']))} से {w.clock(ist_clock(win['cutoffAt']))} तक। {len(dists)} में से {ordered} वितरकों ने ऑर्डर किया है।",
    )
    if kept:
        say += w(
            f" Kept open longer for {len(kept)}: " + ", ".join(f"{d['firmName']} until {w.clock(ist_clock(d['closesAt']))}" for d in kept) + ".",
            f" {len(kept)} के लिए देर तक खुली: " + ", ".join(f"{d['firmName']} {w.clock(ist_clock(d['closesAt']))} तक" for d in kept) + "।",
        )
    blocks = [
        stats(
            (w("Ordered", "ऑर्डर किया"), str(ordered), "success"),
            (w("Not yet", "अभी नहीं"), str(len(dists) - ordered), "warning" if len(dists) - ordered else "neutral"),
            (w("Kept open", "देर तक खुली"), str(len(kept)), "info"),
        ),
        table(
            w(f"Ordering window for {w.day(win['deliveryDate'])}", f"{w.day(win['deliveryDate'])} की ऑर्डर विंडो"),
            [
                ("code", w("Code", "कोड"), "left"),
                ("name", w("Distributor", "वितरक"), "left"),
                ("ordered", w("Ordered", "ऑर्डर किया"), "left"),
                ("until", w("Can order until", "कब तक ऑर्डर"), "left"),
                ("why", w("Kept open because", "देर तक खुली क्योंकि"), "left"),
            ],
            [
                {
                    "code": d.get("code") or "",
                    "name": d["firmName"],
                    "ordered": w.status(d["orderStatus"]) if d.get("ordered") else w("No", "नहीं"),
                    "until": w.clock(ist_clock(d["closesAt"])),
                    "why": (d.get("extension") or {}).get("reason") or "",
                }
                for d in dists
            ],
            "order-window.xlsx",
        ),
        link(w("Open order windows", "ऑर्डर विंडो खोलें"), "/admin/order-windows"),
    ]
    return Result("ORDER_WINDOWS", say, blocks, say, [w("Who has not ordered yet?", "किसने अभी तक ऑर्डर नहीं किया?")], compose=False)


# Applications waiting for approval ---------------------------------------------------------------


async def pending_registrations(c: Ctx) -> Result:
    w = c.w
    rows = await c.api.get_all("/distributors", {"status": "PENDING_APPROVAL"}, max_pages=3)
    if not rows:
        return Result("REGISTRATIONS", w("No applications are waiting for approval.", "कोई आवेदन मंज़ूरी के लिए नहीं रुका है।"), [link(w("Open registrations", "पंजीकरण खोलें"), "/admin/registrations")], compose=False)
    say = w(
        f"{len(rows)} application{'' if len(rows) == 1 else 's'} {'is' if len(rows) == 1 else 'are'} waiting for approval: " + ", ".join(f"{d['firmName']} ({d.get('city') or '—'})" for d in rows[:5]) + ".",
        f"{len(rows)} आवेदन मंज़ूरी के लिए रुके हैं: " + ", ".join(f"{d['firmName']} ({d.get('city') or '—'})" for d in rows[:5]) + "।",
    )
    blocks = [
        table(
            w("Waiting for approval", "मंज़ूरी के लिए"),
            [("firm", w("Firm", "फ़र्म"), "left"), ("owner", w("Owner", "मालिक"), "left"), ("mobile", w("Mobile", "मोबाइल"), "left"), ("city", w("City", "शहर"), "left"), ("applied", w("Applied", "आवेदन"), "left")],
            [{"firm": d["firmName"], "owner": d.get("ownerName") or "", "mobile": d.get("mobile") or "", "city": d.get("city") or "", "applied": w.day(d["createdAt"][:10]) if d.get("createdAt") else ""} for d in rows],
        ),
        link(w("Open registrations", "पंजीकरण खोलें"), "/admin/registrations"),
    ]
    return Result("REGISTRATIONS", say, blocks, say, [], compose=False)


# Staff users and roles -----------------------------------------------------------------------------


async def staff_users(c: Ctx) -> Result:
    w = c.w
    users = await c.api.get_all("/users", max_pages=3)
    roles = await _safe(c, "/roles")
    active = [u for u in users if u.get("status") == "ACTIVE"]
    by_role: dict[str, int] = {}
    for u in active:
        for r in u.get("roles", []):
            by_role[r["name"]] = by_role.get(r["name"], 0) + 1
    say = w(
        f"There are {len(users)} staff users, {len(active)} active: " + ", ".join(f"{n} {name}" for name, n in by_role.items()) + ".",
        f"{len(users)} स्टाफ़ यूज़र हैं, {len(active)} सक्रिय: " + ", ".join(f"{n} {name}" for name, n in by_role.items()) + "।",
    )
    blocks: list[dict[str, Any]] = [
        table(
            w("Staff users", "स्टाफ़ यूज़र"),
            [("name", w("Name", "नाम"), "left"), ("email", w("Email", "ईमेल"), "left"), ("roles", w("Role", "भूमिका"), "left"), ("status", w("Status", "स्थिति"), "left"), ("last", w("Last sign-in", "आख़िरी लॉग-इन"), "left")],
            [
                {
                    "name": u["fullName"],
                    "email": u.get("email") or "",
                    "roles": ", ".join(r["name"] for r in u.get("roles", [])),
                    "status": _active(u.get("status") == "ACTIVE", w),
                    "last": w.day(u["lastLoginAt"][:10]) if u.get("lastLoginAt") else "—",
                }
                for u in users
            ],
            "staff-users.xlsx",
        )
    ]
    if roles:
        blocks.append(
            table(
                w("Roles", "भूमिकाएँ"),
                [("role", w("Role", "भूमिका"), "left"), ("about", w("What it is for", "किसलिए"), "left"), ("permissions", w("Permissions", "अनुमतियाँ"), "right")],
                [{"role": _name(r, w), "about": r.get("description") or "", "permissions": len(r.get("permissions", []))} for r in roles],
            )
        )
    blocks.append(link(w("Open users", "यूज़र खोलें"), "/admin/users"))
    return Result("STAFF_USERS", say, blocks, say, [], compose=False)


# The change history (audit log) ------------------------------------------------------------------


async def recent_changes(c: Ctx) -> Result:
    w = c.w
    page = await c.api._get("/audit-logs", {"page": 1, "pageSize": 15})
    rows = page.get("data", [])
    total = (page.get("meta") or {}).get("total", len(rows))
    if not rows:
        return Result("AUDIT", w("Nothing has been recorded yet.", "अभी कुछ दर्ज नहीं है।"), compose=False)
    say = w(
        f"The last {len(rows)} of {total} recorded actions; the latest: {rows[0]['action']} by {rows[0].get('actorName') or 'the system'} at {w.clock(ist_clock(rows[0]['createdAt']))} on {w.day(_ist_day(rows[0]['createdAt']))}.",
        f"दर्ज {total} कामों में से आख़िरी {len(rows)}; सबसे नया: {rows[0]['action']}, {rows[0].get('actorName') or 'सिस्टम'} द्वारा, {w.day(_ist_day(rows[0]['createdAt']))} {w.clock(ist_clock(rows[0]['createdAt']))}।",
    )
    blocks = [
        table(
            w("Recent actions", "हाल के काम"),
            [("when", w("When", "कब"), "left"), ("who", w("Who", "किसने"), "left"), ("action", w("Action", "काम"), "left"), ("what", w("On", "किस पर"), "left")],
            [
                {
                    "when": f"{w.day(_ist_day(r['createdAt']))} {w.clock(ist_clock(r['createdAt']))}",
                    "who": r.get("actorName") or w("System", "सिस्टम"),
                    "action": r["action"],
                    "what": f"{r.get('entityType') or ''} {r.get('entityId') or ''}".strip(),
                }
                for r in rows
            ],
        ),
        link(w("Open the audit log", "ऑडिट लॉग खोलें"), "/admin/audit"),
    ]
    return Result("AUDIT", say, blocks, say, [], compose=False)


def _ist_day(timestamp: str) -> str:
    from datetime import datetime, timedelta, timezone

    t = datetime.fromisoformat(timestamp.replace("Z", "+00:00")).astimezone(timezone(timedelta(hours=5, minutes=30)))
    return t.date().isoformat()


# Announcements ----------------------------------------------------------------------------------------


async def announcements(c: Ctx) -> Result:
    w = c.w
    page = await c.api._get("/announcements", {"page": 1, "pageSize": 10})
    rows = page.get("data", [])
    if not rows:
        return Result(
            "ANNOUNCEMENTS",
            w("No announcements have been sent yet.", "अभी तक कोई सूचना नहीं भेजी गई है।"),
            [link(w("Open announcements", "सूचनाएँ खोलें"), "/admin/notifications")],
            "",
            [w("Write a notice that tomorrow's delivery will be late", "सूचना लिखें कि कल की डिलीवरी देर से होगी")],
            compose=False,
        )
    say = w(
        f"{len(rows)} recent announcement{'' if len(rows) == 1 else 's'}; the latest: “{rows[0].get('titleEn')}”.",
        f"हाल की {len(rows)} सूचनाएँ; सबसे नई: “{rows[0].get('titleHi') or rows[0].get('titleEn')}”।",
    )
    blocks = [
        table(
            w("Announcements", "सूचनाएँ"),
            [("when", w("Sent", "भेजी"), "left"), ("title", w("Title", "शीर्षक"), "left"), ("to", w("To", "किसे"), "left")],
            [
                {
                    "when": w.day(_ist_day(r.get("sentAt") or r.get("createdAt"))) if (r.get("sentAt") or r.get("createdAt")) else "",
                    "title": (r.get("titleHi") if w.lang == "hi" and r.get("titleHi") else r.get("titleEn")) or "",
                    "to": str(r.get("audience") or r.get("audienceType") or ""),
                }
                for r in rows
            ],
        ),
        link(w("Open announcements", "सूचनाएँ खोलें"), "/admin/notifications"),
    ]
    return Result("ANNOUNCEMENTS", say, blocks, say, [], compose=False)


INFO_TOOLS = {
    "delivery_cycles": delivery_cycles,
    "non_delivery_days": non_delivery_days,
    "routes": routes,
    "products_list": products_list,
    "categories": categories,
    "masters_info": masters_info,
    "order_windows": order_windows,
    "pending_registrations": pending_registrations,
    "staff_users": staff_users,
    "recent_changes": recent_changes,
    "announcements": announcements,
}

#: What each tool is for, as the model is told.
INFO_GUIDE = {
    "delivery_cycles": "delivery cycles / delivery schedule: morning or evening, delivery time, days, ordering cutoff",
    "non_delivery_days": "non-delivery days, holidays, days with no delivery (chhutti)",
    "routes": "routes and depots, and how many distributors on each",
    "products_list": "the product list / catalogue: which products, how many, which are unavailable",
    "categories": "product categories (milk, curd, paneer…) and how many products in each",
    "masters_info": "other set-up lists: crate types and deposits, document types distributors upload, units",
    "order_windows": "the ordering window now: when it opens and closes, who it was kept open for",
    "pending_registrations": "new distributor applications / registrations waiting for approval",
    "staff_users": "staff users, their roles and permissions",
    "recent_changes": "recent changes / activity / audit log: who did what",
    "announcements": "announcements or notices sent to distributors",
}

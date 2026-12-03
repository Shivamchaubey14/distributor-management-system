"""Tools for accounts, stock, goods received, products sold, crates, retailers,
payments and the app guide. Same rules as tools.py: everything is read from the
API as the user and built here; a change is only proposed, as an action.
"""

from __future__ import annotations

from typing import Any

from .api import ApiError
from .guide import find_topic
from .tools import Ctx, Result, action, chart, find_distributor, link, stats, table
from .words import Words, add_days, money, rupees

# Outstanding and credit ------------------------------------------------------------------


async def dues(c: Ctx) -> Result:
    w = c.w
    who, _ = await find_distributor(c)
    if who:
        return await distributor_account(c)
    overview = await c.api.get("/accounts/overview")
    rows = await c.api.get_all("/accounts")
    owing = [a for a in rows if money(a["outstanding"]) > 0]
    ahead = [a for a in rows if money(a["outstanding"]) < 0]
    say = w(
        f"{w.count(len(owing), 'distributor owes', 'distributors owe', '')} {rupees(overview['outstanding'])} in all. "
        f"Short-supply credits come to {rupees(overview['credit'])}"
        + (f", and {len(ahead)} {'has' if len(ahead) == 1 else 'have'} paid ahead." if ahead else "."),
        f"{len(owing)} वितरकों पर कुल {rupees(overview['outstanding'])} बकाया है। कम सप्लाई का क्रेडिट "
        f"{rupees(overview['credit'])} है" + (f", और {len(ahead)} ने अग्रिम भुगतान किया है।" if ahead else "।"),
    )
    facts = (
        f"Outstanding in all {rupees(overview['outstanding'])} from {len(owing)} distributors; billed "
        f"{rupees(overview['billed'])}; paid {rupees(overview['paid'])}; short-supply credit {rupees(overview['credit'])}; "
        f"{len(ahead)} distributors have paid ahead."
        + (f" Most owed: {owing[0]['distributor']['name']} {rupees(owing[0]['outstanding'])}." if owing else "")
    )
    table_rows = [
        {
            "distributor": a["distributor"]["name"],
            "route": (a.get("route") or {}).get("name", ""),
            "billed": rupees(a["billed"]),
            "credit": rupees(a["credit"]),
            "paid": rupees(a["paid"]),
            "outstanding": rupees(a["outstanding"]) if money(a["outstanding"]) >= 0 else w(f"{rupees(-money(a['outstanding']))} ahead", f"{rupees(-money(a['outstanding']))} अग्रिम"),
            "last": w.day(a["lastPaymentDate"]) if a.get("lastPaymentDate") else "—",
        }
        for a in rows
        if money(a["outstanding"]) != 0 or money(a["credit"]) > 0
    ]
    blocks = [
        stats(
            (w("Outstanding", "बकाया"), rupees(overview["outstanding"]), "danger" if money(overview["outstanding"]) > 0 else "success"),
            (w("Owing", "बकाया वाले"), str(len(owing)), "warning"),
            (w("Credit (short supply)", "क्रेडिट (कम सप्लाई)"), rupees(overview["credit"]), "info"),
            (w("Paid", "भुगतान"), rupees(overview["paid"]), "success"),
        ),
        *(
            [
                chart(
                    w("Most owed", "सबसे ज़्यादा बकाया"),
                    "bar",
                    "money",
                    [(a["distributor"]["name"], a["outstanding"]) for a in sorted(owing, key=lambda a: money(a["outstanding"]), reverse=True)[:10]],
                )
            ]
            if len(owing) > 1
            else []
        ),
        table(
            w("Outstanding and credit", "बकाया और क्रेडिट"),
            [
                ("distributor", w("Distributor", "वितरक"), "left"),
                ("route", w("Route", "रूट"), "left"),
                ("billed", w("Billed", "बिल"), "right"),
                ("credit", w("Credit", "क्रेडिट"), "right"),
                ("paid", w("Paid", "भुगतान"), "right"),
                ("outstanding", w("Outstanding", "बकाया"), "right"),
                ("last", w("Last payment", "पिछला भुगतान"), "left"),
            ],
            table_rows,
            "outstanding.xlsx",
        ),
        link(w("Open accounts", "खाते खोलें"), "/admin/accounts"),
    ]
    first = owing[0]["distributor"]["name"] if owing else None
    suggestions = (
        [
            w(f"Show {first}'s account", f"{first} का खाता दिखाओ"),
            w(f"Write a payment reminder to {first}", f"{first} को भुगतान रिमाइंडर लिखो"),
        ]
        if first
        else []
    )
    return Result("DUES", say, blocks, facts, suggestions)


async def distributor_account(c: Ctx) -> Result:
    w = c.w
    who, candidates = await find_distributor(c)
    if not who:
        if candidates:
            names = ", ".join(d["firmName"] for d in candidates[:5])
            return Result("DISTRIBUTOR_ACCOUNT", w(f"Which one: {names}?", f"कौन सा: {names}?"), compose=False)
        return await dues(c) if c.ask.get("distributor") is None else Result(
            "DISTRIBUTOR_ACCOUNT", w("I couldn't find that distributor.", "वह वितरक नहीं मिला।"), compose=False
        )
    st = await c.api.get(f"/accounts/{who['id']}")
    s = st["summary"]
    out = money(s["outstanding"])
    name = s["distributor"]["name"]
    if out > 0:
        say = w(f"{name} owes {rupees(out)}.", f"{name} पर {rupees(out)} बकाया है।")
    elif out < 0:
        say = w(f"{name} has paid {rupees(-out)} ahead.", f"{name} ने {rupees(-out)} अग्रिम भुगतान किया है।")
    else:
        say = w(f"{name}'s account is settled.", f"{name} का खाता बराबर है।")
    kind = {"BILL": ("Bill", "बिल"), "CREDIT": ("Credit", "क्रेडिट"), "PAYMENT": ("Payment", "भुगतान")}
    entries = [
        {
            "date": w.day(e["date"]),
            "kind": w(*kind[e["kind"]]),
            "detail": (e.get("order") or {}).get("orderNumber") or e.get("reference") or e.get("mode") or "",
            "amount": rupees(e["amount"]),
            "balance": rupees(e["balance"]),
        }
        for e in st["entries"][:20]
    ]
    facts = (
        f"{name}: billed {rupees(s['billed'])}, credit {rupees(s['credit'])}, paid {rupees(s['paid'])}, "
        f"outstanding {rupees(s['outstanding'])}; last payment {w.day(s['lastPaymentDate']) if s.get('lastPaymentDate') else 'none'}."
    )
    blocks = [
        stats(
            (w("Outstanding", "बकाया"), rupees(s["outstanding"]), "danger" if out > 0 else "success"),
            (w("Billed", "बिल"), rupees(s["billed"]), "neutral"),
            (w("Credit", "क्रेडिट"), rupees(s["credit"]), "info"),
            (w("Paid", "भुगतान"), rupees(s["paid"]), "success"),
        ),
        table(
            w(f"Account of {name} (latest {len(entries)})", f"{name} का खाता (नवीनतम {len(entries)})"),
            [
                ("date", w("Date", "तारीख"), "left"),
                ("kind", w("Entry", "प्रविष्टि"), "left"),
                ("detail", w("Order / reference", "ऑर्डर / संदर्भ"), "left"),
                ("amount", w("Amount", "राशि"), "right"),
                ("balance", w("Balance", "शेष"), "right"),
            ],
            entries,
            f"account-{s['distributor']['code']}.xlsx",
        ),
        link(w("Open the account", "खाता खोलें"), f"/admin/accounts/{who['id']}"),
    ]
    suggestions = [w(f"Record a payment of {rupees(out)} from {name}", f"{name} से {rupees(out)} का भुगतान दर्ज करो")] if out > 0 else []
    return Result("DISTRIBUTOR_ACCOUNT", say, blocks, facts, suggestions)


async def record_payment(c: Ctx) -> Result:
    w = c.w
    who, candidates = await find_distributor(c)
    if not who:
        names = ", ".join(d["firmName"] for d in candidates[:5])
        return Result(
            "RECORD_PAYMENT",
            w(f"Which one: {names}?", f"कौन सा: {names}?") if candidates else w("Whose payment should I record?", "किसका भुगतान दर्ज करूँ?"),
            compose=False,
        )
    amount = c.hints.get("amount")
    if not amount:
        return Result("RECORD_PAYMENT", w(f"How much did {who['firmName']} pay?", f"{who['firmName']} ने कितना भुगतान किया?"), compose=False)
    mode = c.hints.get("paymentMode") or "CASH"
    day = c.hints.get("date") or c.today
    if day > c.today:
        day = c.today
    modes = {"CASH": ("Cash", "नकद"), "UPI": ("UPI", "UPI"), "CHEQUE": ("Cheque", "चेक"), "BANK_TRANSFER": ("Bank transfer", "बैंक ट्रांसफर")}
    body: dict[str, Any] = {"amount": f"{money(amount):.2f}", "date": day, "mode": mode}
    blocks = [
        action(
            f"payment-{who['id']}-{day}-{body['amount']}",
            w(f"Record {rupees(amount)} from {who['firmName']}", f"{who['firmName']} से {rupees(amount)} दर्ज करें"),
            [
                (w("Distributor", "वितरक"), f"{who['firmName']} ({who.get('code') or ''})"),
                (w("Amount", "राशि"), rupees(amount)),
                (w("Date", "तारीख"), w.day(day)),
                (w("Mode", "तरीका"), w(*modes.get(mode, (mode, mode)))),
            ],
            "POST",
            f"/accounts/{who['id']}/payments",
            body,
            w("Record payment", "भुगतान दर्ज करें"),
            w("Payment recorded and the distributor told. It is credit on the account, which pays an order when the distributor uses it.", "भुगतान दर्ज हुआ और वितरक को बताया गया। यह खाते में क्रेडिट है, जो वितरक के इस्तेमाल करने पर किसी ऑर्डर में लगता है।"),
            idempotent=True,
        )
    ]
    return Result("RECORD_PAYMENT", w("Check the payment and press the button to record it.", "भुगतान जाँचकर दर्ज करने के लिए बटन दबाएँ।"), blocks, compose=False)


# Stock and goods received ------------------------------------------------------------------


async def stock_register(c: Ctx) -> Result:
    w = c.w
    day = c.hints.get("date") or c.today
    reg = await c.api.get("/stock", {"date": day})
    rows = [r for r in reg["rows"] if any(r[k] for k in ("opening", "received", "sold", "returned", "adjusted", "closing"))]
    label = w.day(day)
    total = {k: sum(r[k] for r in reg["rows"]) for k in ("opening", "received", "sold", "returned", "adjusted", "closing")}
    if not rows:
        return Result("STOCK_REGISTER", w(f"No stock movement is recorded up to {label}.", f"{label} तक कोई स्टॉक गतिविधि दर्ज नहीं है।"), compose=False)
    negative = [r for r in rows if r["closing"] < 0]
    say = w(
        f"Stock on {label}: {total['received']} pieces received, {total['sold']} sent out, closing {total['closing']} pieces.",
        f"{label} का स्टॉक: {total['received']} नग आए, {total['sold']} नग भेजे, अंत में {total['closing']} नग।",
    )
    if not reg["grns"] and total["received"] == 0:
        say += " " + w(
            "No goods received are recorded yet, so the closing stock only shows what went out.",
            "अभी कोई माल प्राप्ति दर्ज नहीं है, इसलिए अंतिम स्टॉक केवल भेजा गया माल दिखाता है।",
        )
    facts = (
        f"Stock register for {label}: opening {total['opening']}, received {total['received']}, sent out {total['sold']}, "
        f"returned {total['returned']}, adjusted {total['adjusted']}, closing {total['closing']} pieces; "
        f"{len(reg['grns'])} goods received notes that day; {len(negative)} products below zero."
    )
    name = lambda r: (r["nameHi"] if w.lang == "hi" and r.get("nameHi") else r["nameEn"]) + f" {r['pack']}"  # noqa: E731
    blocks = [
        stats(
            (w("Received", "आया"), str(total["received"]), "success"),
            (w("Sent out", "भेजा"), str(total["sold"]), "info"),
            (w("Closing", "अंतिम"), str(total["closing"]), "danger" if total["closing"] < 0 else "neutral"),
            (w("GRNs that day", "उस दिन GRN"), str(len(reg["grns"])), "neutral"),
        ),
        table(
            w(f"Stock register, {label}", f"स्टॉक रजिस्टर, {label}"),
            [
                ("sku", "SKU", "left"),
                ("product", w("Product", "उत्पाद"), "left"),
                ("opening", w("Opening", "शुरुआती"), "right"),
                ("received", w("Received", "आया"), "right"),
                ("sold", w("Sent out", "भेजा"), "right"),
                ("returned", w("Returned", "लौटाया"), "right"),
                ("adjusted", w("Adjusted", "सुधार"), "right"),
                ("closing", w("Closing", "अंतिम"), "right"),
            ],
            [{"sku": r["sku"], "product": name(r), **{k: r[k] for k in ("opening", "received", "sold", "returned", "adjusted", "closing")}} for r in rows],
            f"stock-{day}.xlsx",
        ),
        link(w("Open the stock register", "स्टॉक रजिस्टर खोलें"), "/admin/stock"),
    ]
    no_receipts = not reg["grns"] and total["received"] == 0
    return Result("STOCK_REGISTER", say, blocks, facts, [w("Goods received this week", "इस हफ्ते की माल प्राप्ति")], compose=not no_receipts)


async def grn_list(c: Ctx) -> Result:
    w = c.w
    period = c.hints.get("period") or {"from": add_days(c.today, -6), "to": c.today}
    rows = await c.api.get("/grns", {"from": period["from"], "to": period["to"]})
    span = w(f"{w.day(period['from'])} to {w.day(period['to'])}", f"{w.day(period['from'])} से {w.day(period['to'])}")
    if not rows:
        return Result(
            "GRN_LIST",
            w(f"No goods received are recorded from {span}.", f"{span} तक कोई माल प्राप्ति दर्ज नहीं है।"),
            [link(w("Record goods received", "माल प्राप्ति दर्ज करें"), "/admin/grn")],
            compose=False,
        )
    posted = [g for g in rows if g["status"] == "POSTED"]
    crates = sum(g["totals"]["netCrates"] for g in posted)
    say = w(f"{len(rows)} goods received notes from {span}; {len(posted)} posted, {crates} crates.", f"{span} तक {len(rows)} माल प्राप्ति; {len(posted)} दर्ज, {crates} क्रेट।")
    blocks = [
        table(
            w(f"Goods received, {span}", f"माल प्राप्ति, {span}"),
            [
                ("grn", "GRN", "left"),
                ("date", w("Stock date", "स्टॉक तारीख"), "left"),
                ("vehicle", w("Vehicle", "गाड़ी"), "left"),
                ("status", w("Status", "स्थिति"), "left"),
                ("crates", w("Crates", "क्रेट"), "right"),
            ],
            [{"grn": g["grnNumber"], "date": w.day(g["stockDate"]), "vehicle": g["vehicleNo"], "status": g["status"], "crates": g["totals"]["netCrates"]} for g in rows],
            "grns.xlsx",
        ),
        link(w("Open goods received", "माल प्राप्ति खोलें"), "/admin/grn"),
    ]
    return Result("GRN_LIST", say, blocks, f"{len(rows)} GRNs from {span}, {len(posted)} posted, {crates} crates.", [])


# Products sold ---------------------------------------------------------------------------


async def top_products(c: Ctx) -> Result:
    w = c.w
    period = c.hints.get("period") or {"from": c.today, "to": c.today}
    rep = await c.api.get("/reports/product-wise", {"dateFrom": period["from"], "dateTo": period["to"]})
    rows = rep["rows"][:10]
    span = w(f"{w.day(period['from'])} to {w.day(period['to'])}", f"{w.day(period['from'])} से {w.day(period['to'])}")
    if not rows:
        return Result("TOP_PRODUCTS", w(f"No sales from {span}.", f"{span} तक कोई बिक्री नहीं।"), compose=False)
    name = lambda r: f"{r['product_hi'] if w.lang == 'hi' and r.get('product_hi') else r['product']} ({r['sku']})"  # noqa: E731
    top = rows[0]
    say = w(
        f"The best seller from {span} is {name(top)}: {top['units']} pieces, {rupees(top['value'])} ({top['share']}% of sales).",
        f"{span} में सबसे ज़्यादा बिकने वाला {name(top)} है: {top['units']} नग, {rupees(top['value'])} (बिक्री का {top['share']}%)।",
    )
    # Only the headline: a list of similar names invites the model to mix them up.
    facts = (
        f"Best seller from {span}: {name(top)} with {top['units']} pieces worth {rupees(top['value'])}, "
        f"{top['share']}% of sales; {len(rep['rows'])} products sold."
    )
    blocks = [
        chart(w(f"Top products by value, {span}", f"मूल्य अनुसार टॉप उत्पाद, {span}"), "bar", "money", [(name(r), r["value"]) for r in rows]),
        table(
            w(f"Top products, {span}", f"सबसे ज़्यादा बिकने वाले, {span}"),
            [
                ("rank", "#", "right"),
                ("product", w("Product", "उत्पाद"), "left"),
                ("units", w("Pieces", "नग"), "right"),
                ("value", w("Value", "मूल्य"), "right"),
                ("share", w("Share", "हिस्सा"), "right"),
            ],
            [{"rank": i + 1, "product": name(r), "units": r["units"], "value": rupees(r["value"]), "share": f"{r['share']}%"} for i, r in enumerate(rows)],
            f"top-products-{period['from']}-to-{period['to']}.xlsx",
        ),
        link(w("Open reports", "रिपोर्ट खोलें"), "/admin/reports"),
    ]
    return Result("TOP_PRODUCTS", say, blocks, facts, [w("Sales this month", "इस महीने की बिक्री")])


# Crates and retailers -----------------------------------------------------------------------


async def crates(c: Ctx) -> Result:
    w = c.w
    who, _ = await find_distributor(c)
    party = "RETAILER" if who else "DISTRIBUTOR"
    rows = await c.api.get_all("/crates/balances", {"partyType": party, "distributorId": who["id"] if who else None})
    rows = [r for r in rows if r["total"]]
    total = sum(r["total"] for r in rows)
    whose = who["firmName"] if who else None
    if not rows:
        return Result("CRATES", w("No crates are out right now.", "अभी कोई क्रेट बाहर नहीं है।"), compose=False)
    say = (
        w(f"{whose}{'’' if whose.endswith('s') else '’s'} shops hold {total} crates.", f"{whose} की दुकानों के पास {total} क्रेट हैं।")
        if who
        else w(f"Distributors hold {total} crates in all; {rows[0]['partyName']} holds the most ({rows[0]['total']}).", f"वितरकों के पास कुल {total} क्रेट हैं; सबसे ज़्यादा {rows[0]['partyName']} के पास ({rows[0]['total']})।")
    )
    facts = f"Crates held: {total} in all across {len(rows)} " + ("shops" if who else "distributors") + f"; most with {rows[0]['partyName']} ({rows[0]['total']})."
    blocks = [
        table(
            w("Crates held", "रखे गए क्रेट"),
            [
                ("code", w("Code", "कोड"), "left"),
                ("name", w("Name", "नाम"), "left"),
                ("types", w("By type", "प्रकार अनुसार"), "left"),
                ("total", w("Crates", "क्रेट"), "right"),
            ],
            [{"code": r.get("partyCode") or "", "name": r["partyName"], "types": ", ".join(f"{b['crateTypeName']} {b['balance']}" for b in r["balances"] if b["balance"]), "total": r["total"]} for r in rows],
            "crate-balances.xlsx",
        ),
        link(w("Open crates", "क्रेट खोलें"), "/admin/crates"),
    ]
    # Several different counts: a small model can pin one to the wrong word, so the exact sentence is kept.
    return Result("CRATES", say, blocks, facts, [], compose=False)


async def retailers(c: Ctx) -> Result:
    w = c.w
    s = await c.api.get("/retailers/stats")
    who, _ = await find_distributor(c)
    rows = await c.api.get_all("/retailers", {"distributorId": who["id"] if who else None}, max_pages=3)
    say = w(
        f"There are {s['total']} retailers: {s['active']} active, {s['inactive']} inactive; {s['missingLocation']} have no location yet.",
        f"कुल {s['total']} रिटेलर हैं: {s['active']} सक्रिय, {s['inactive']} निष्क्रिय; {s['missingLocation']} का स्थान अभी दर्ज नहीं है।",
    )
    if who:
        say = w(f"{who['firmName']} has {len(rows)} retailers.", f"{who['firmName']} के {len(rows)} रिटेलर हैं।")
    facts = f"Retailers: {s['total']} in all, {s['active']} active, {s['inactive']} inactive, {s['missingLocation']} without location."
    blocks = [
        stats(
            (w("Retailers", "रिटेलर"), str(s["total"]), "info"),
            (w("Active", "सक्रिय"), str(s["active"]), "success"),
            (w("No location", "स्थान नहीं"), str(s["missingLocation"]), "warning"),
        ),
        table(
            w("Retailers", "रिटेलर"),
            [
                ("code", w("Code", "कोड"), "left"),
                ("shop", w("Shop", "दुकान"), "left"),
                ("owner", w("Owner", "मालिक"), "left"),
                ("mobile", w("Mobile", "मोबाइल"), "left"),
                ("distributor", w("Distributor", "वितरक"), "left"),
                ("route", w("Route", "रूट"), "left"),
            ],
            [{"code": r["code"], "shop": r["shopName"], "owner": r.get("ownerName") or "", "mobile": r["mobile"], "distributor": r.get("distributorName") or "", "route": r["routeName"]} for r in rows],
            "retailers.xlsx",
        ),
        link(w("Open retailers", "रिटेलर खोलें"), "/admin/retailers"),
    ]
    # Several different counts: a small model can pin one to the wrong word, so the exact sentence is kept.
    return Result("RETAILERS", say, blocks, facts if not who else f"{who['firmName']} has {len(rows)} retailers.", [], compose=False)


# How the system works ------------------------------------------------------------------------


async def cutoffs_text(c: Ctx, w: Words) -> str:
    """The live cutoffs, in words: "Morning (AM): 3:30 pm the day before delivery"."""
    try:
        cycles = await c.api.get("/masters/delivery-cycles")
    except ApiError:
        return w("the time shown on the order screen", "ऑर्डर स्क्रीन पर दिखाया समय")
    parts = []
    for cy in cycles if isinstance(cycles, list) else []:
        if not cy.get("isActive", True):
            continue
        off = int(cy.get("cutoffDayOffset", -1))
        day = w("the day before delivery", "डिलीवरी से एक दिन पहले") if off == -1 else w("on the delivery day", "डिलीवरी के दिन") if off == 0 else w(f"{-off} days before delivery", f"डिलीवरी से {-off} दिन पहले")
        parts.append(f"{cy.get('nameHi') if w.lang == 'hi' and cy.get('nameHi') else cy.get('nameEn')} ({cy.get('code')}): {w.clock(cy['cutoffTime'])} {day}")
    return "; ".join(parts) or w("the time shown on the order screen", "ऑर्डर स्क्रीन पर दिखाया समय")


async def app_guide(c: Ctx) -> Result:
    w = c.w
    topic = find_topic(c.text, c.ask.get("topic"))
    if topic is None:
        topic = find_topic("what can you do")
    assert topic is not None
    text = topic.text[1 if w.lang == "hi" else 0]
    if "{cutoffs}" in text:
        text = text.replace("{cutoffs}", await cutoffs_text(c, w))
    blocks: list[dict[str, Any]] = []
    if topic.link:
        blocks.append(link(w("Open the screen", "स्क्रीन खोलें"), topic.link))
    # The guide's own words are the answer (they are the documented rules); nothing to compose.
    return Result("APP_GUIDE", text, blocks, "", [], compose=False)


GREETING = ("hello", "hi", "hey", "namaste", "namaskar", "good morning", "good afternoon", "good evening", "नमस्ते", "नमस्कार")


async def small_talk(c: Ctx) -> Result:
    """Thanks, praise or a greeting: a short friendly reply, never another report."""
    w = c.w
    q = c.text.strip().lower()
    if any(q.startswith(g) for g in GREETING):
        say = w("Namaste! What would you like to know? Ask about orders, stock, crates, accounts or how something works.", "नमस्ते! क्या जानना चाहेंगे? ऑर्डर, स्टॉक, क्रेट, खाते या कोई काम कैसे होता है, पूछिए।")
    elif any(x in q for x in ("ok", "theek", "thik", "ठीक", "हाँ", "हां", "hmm")):
        say = w("Okay. Ask whenever you need something.", "ठीक है। जब भी ज़रूरत हो, पूछिए।")
    else:
        say = w("Glad it helped! Ask me anything else whenever you like.", "खुशी हुई कि काम आया! कुछ और पूछना हो तो बेझिझक पूछिए।")
    return Result(
        "SMALL_TALK",
        say,
        [],
        "",
        [
            w("How many orders for tomorrow?", "कल के लिए कितने ऑर्डर हैं?"),
            w("Who hasn't ordered for tomorrow?", "कल के लिए किसने ऑर्डर नहीं किया?"),
            w("Outstanding and credit details", "बकाया और क्रेडिट"),
        ],
        compose=False,
    )


MORE_TOOLS = {
    "small_talk": small_talk,
    "dues": dues,
    "distributor_account": distributor_account,
    "record_payment": record_payment,
    "stock_register": stock_register,
    "grn_list": grn_list,
    "top_products": top_products,
    "crates": crates,
    "retailers": retailers,
    "app_guide": app_guide,
}

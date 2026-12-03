"""The AI service with a fake model and a fake API: no Ollama or database needed."""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from dms_ai.config import Settings
from dms_ai.graph import faithful, numbers_in
from dms_ai.main import create_app
from dms_ai.words import rupees

TOKEN = "t" * 40
TODAY = "2026-12-01"
TOMORROW = "2026-12-02"

ORDERS = [
    {
        "id": 1,
        "orderNumber": "AM261202-000001",
        "status": "SUBMITTED",
        "deliveryDate": TOMORROW,
        "distributor": {"id": 1, "code": "SD10001", "name": "Govind Kumar Traders"},
        "route": {"id": 1, "code": "AYD-01", "name": "Ayodhya - 01"},
        "grandTotal": "1000.00",
        "billedTotal": "1000.00",
    },
    {
        "id": 2,
        "orderNumber": "AM261202-000002",
        "status": "CONFIRMED",
        "deliveryDate": TOMORROW,
        "distributor": {"id": 2, "code": "SD10002", "name": "Shiv Shakti Dairy"},
        "route": {"id": 2, "code": "LKO-01", "name": "Lucknow - 01"},
        "grandTotal": "500.50",
        "billedTotal": "500.50",
    },
]
DISTRIBUTORS = [
    {"id": 1, "code": "SD10001", "firmName": "Govind Kumar Traders", "ownerName": "Govind Kumar", "mobile": "+919876543210", "status": "ACTIVE", "routes": []},
    {"id": 2, "code": "SD10002", "firmName": "Shiv Shakti Dairy", "ownerName": "Shiv", "mobile": "+919876543211", "status": "ACTIVE", "routes": []},
]
BOARD = {
    "window": {"deliveryDate": TOMORROW, "cutoffAt": "2026-12-01T10:00:00.000Z", "state": "OPEN"},
    "distributors": [
        {"id": 1, "code": "SD10001", "firmName": "Govind Kumar Traders", "ordered": True, "open": True, "closesAt": "2026-12-01T10:00:00.000Z"},
        {"id": 2, "code": "SD10002", "firmName": "Shiv Shakti Dairy", "ordered": False, "open": True, "closesAt": "2026-12-01T10:00:00.000Z"},
    ],
}


class FakeApi:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, str], str]] = []

    def handler(self, req: httpx.Request) -> httpx.Response:
        params = dict(req.url.params)
        self.calls.append((req.url.path, params, req.headers.get("authorization", "")))
        path = req.url.path.removeprefix("/api/v1")
        if path == "/orders":
            rows = [o for o in ORDERS if not params.get("status") or o["status"] == params["status"]]
            rows = [o for o in rows if not params.get("deliveryDateFrom") or params["deliveryDateFrom"] <= o["deliveryDate"] <= params["deliveryDateTo"]]
            return httpx.Response(200, json={"data": rows, "meta": {"page": 1, "pageSize": 100, "total": len(rows)}})
        if path == "/distributors":
            return httpx.Response(200, json={"data": DISTRIBUTORS, "meta": {"page": 1, "pageSize": 100, "total": 2}})
        if path == "/order-windows":
            return httpx.Response(200, json={"data": BOARD})
        return httpx.Response(404, json={"error": {"code": "NOT_FOUND", "message": "no"}})


class FakeLlm:
    name = "fake"

    def __init__(self, route: dict[str, Any] | None = None, words: str | None = None):
        self.route, self.words = route, words
        self.seen: list[list[dict[str, str]]] = []

    async def json(self, system: str, messages: list[dict[str, str]], schema: dict[str, Any]) -> dict[str, Any] | None:
        self.seen.append(messages)
        return self.route

    async def text(self, system: str, messages: list[dict[str, str]]) -> str | None:
        return self.words

    async def stream(self, system: str, messages: list[dict[str, str]]):
        for piece in (self.words or "").split(" "):
            yield piece + " "


def client(llm: Any, api: FakeApi, compose_english: bool = True) -> TestClient:
    settings = Settings("http://api.test/api/v1", "http://ollama.test", "qwen3:1.7b", TOKEN, 10, False, compose_english)
    return TestClient(create_app(settings, llm, httpx.MockTransport(api.handler)))


ALL_TOOLS = ["orders_summary", "demand_sheet", "not_ordered", "confirm_orders", "keep_window_open", "distributors_list", "draft_message", "order_status"]


def ask(c: TestClient, text: str, hints: dict[str, Any] | None = None, tools: list[str] | None = None, cid: str | None = None, lang: str = "en", token: str = TOKEN) -> httpx.Response:
    body = {
        "text": text,
        "conversationId": cid,
        "today": TODAY,
        "lang": lang,
        "user": {"id": 7, "name": "Ops", "type": "STAFF", "permissions": [], "tools": ALL_TOOLS if tools is None else tools},
        "hints": {"rulesTool": None, "date": None, **(hints or {})},
    }
    return c.post("/v1/messages", json=body, headers={"Authorization": f"Bearer {token}", "X-User-Token": "user-jwt"})


def blocks_of(reply: dict[str, Any], kind: str) -> list[dict[str, Any]]:
    return [b for b in reply["blocks"] if b["type"] == kind]


def test_only_the_api_may_call() -> None:
    with client(FakeLlm(), FakeApi()) as c:
        assert ask(c, "hi", token="x" * 40).status_code == 401


def test_answers_from_the_rules_when_the_model_is_down() -> None:
    api = FakeApi()
    with client(FakeLlm(None, None), api) as c:
        r = ask(c, "How many orders for tomorrow?", {"rulesTool": "orders_summary", "date": TOMORROW}).json()
    assert r["intent"] == "ORDERS_SUMMARY"
    assert r["blocks"][0]["text"] == f"There are 2 orders for delivery on 2 Dec 2026, worth {rupees('1500.50')}."
    assert blocks_of(r, "table")[0]["fileName"] == f"orders-{TOMORROW}.xlsx"
    assert r["engine"].startswith("built-in rules")
    # The API is read as the user.
    assert all(auth == "Bearer user-jwt" for _, _, auth in api.calls)


def test_the_model_routes_and_words_the_answer() -> None:
    llm = FakeLlm({"tool": "not_ordered", "distributor": None, "product": None, "status": None}, "One distributor, Shiv Shakti Dairy, still has to order for 2 Dec 2026.")
    with client(llm, FakeApi()) as c:
        r = ask(c, "kisne abhi tak order nahi kiya").json()
    assert r["intent"] == "NOT_ORDERED"
    assert r["engine"] == "qwen3:1.7b (local)"
    assert r["blocks"][0]["text"].startswith("One distributor")
    assert blocks_of(r, "table")[0]["rows"][0]["distributor"] == "Shiv Shakti Dairy"


def test_a_made_up_number_falls_back_to_the_plain_answer() -> None:
    llm = FakeLlm({"tool": "orders_summary", "distributor": None, "product": None, "status": None}, "You have 17 orders worth ₹9,999.")
    with client(llm, FakeApi()) as c:
        r = ask(c, "orders tomorrow", {"date": TOMORROW}).json()
    assert r["blocks"][0]["text"].startswith("There are 2 orders")
    assert any("strayed" in t["detail"] for t in r["trace"])


def test_never_more_than_the_user_may() -> None:
    api = FakeApi()
    llm = FakeLlm({"tool": "confirm_orders", "distributor": None, "product": None, "status": None})
    with client(llm, api) as c:
        r = ask(c, "confirm all orders", {"rulesTool": "confirm_orders"}, tools=["orders_summary"]).json()
    assert r["intent"] == "NOT_ALLOWED"
    assert api.calls == []


def test_a_change_is_only_proposed() -> None:
    with client(FakeLlm(None), FakeApi()) as c:
        r = ask(c, "Confirm all submitted orders for tomorrow", {"rulesTool": "confirm_orders", "date": TOMORROW}).json()
    act = blocks_of(r, "action")[0]
    assert act["request"] == {"method": "POST", "path": "/orders/transitions/bulk", "body": {"action": "CONFIRM", "orderIds": [1]}, "idempotent": False}


def test_keeps_the_window_open_for_the_named_distributor() -> None:
    llm = FakeLlm({"tool": "keep_window_open", "distributor": "shiv shakti", "product": None, "status": None})
    with client(llm, FakeApi()) as c:
        r = ask(
            c,
            "keep ordering open for shiv shakti till 11:59 pm because the van broke down",
            {"rulesTool": "keep_window_open", "date": "2099-01-02", "time": "23:59", "reason": "the van broke down"},
        ).json()
    body = blocks_of(r, "action")[0]["request"]["body"]
    assert body == {"distributorId": 2, "deliveryDate": "2099-01-02", "cycleCode": "AM", "until": "2099-01-01T18:29:00.000Z", "reason": "the van broke down"}


def test_asks_for_a_missing_reason() -> None:
    with client(FakeLlm({"tool": "keep_window_open", "distributor": "Govind", "product": None, "status": None}), FakeApi()) as c:
        r = ask(c, "keep it open for Govind till 11 pm", {"rulesTool": "keep_window_open", "date": "2099-01-02", "time": "23:00"}).json()
    assert blocks_of(r, "action") == []
    assert "Why keep it open" in r["blocks"][0]["text"]


def test_a_follow_up_continues_the_question() -> None:
    llm = FakeLlm(None)
    with client(llm, FakeApi()) as c:
        first = ask(c, "Who hasn't ordered?", {"rulesTool": "not_ordered"}).json()
        second = ask(c, "and for the day after?", {"date": "2026-12-03"}, cid=first["conversationId"]).json()
    assert second["intent"] == "NOT_ORDERED"
    assert any("conversation" in t["detail"] for t in second["trace"])


def test_excel_downloads_the_table_and_hindi_uses_the_fixed_wording() -> None:
    llm = FakeLlm({"tool": "orders_summary", "distributor": None, "product": None, "status": None}, "2 orders.")
    with client(llm, FakeApi()) as c:
        r = ask(c, "kal ke order excel mein", {"rulesTool": "orders_summary", "date": TOMORROW, "wantsExcel": True}, lang="hi").json()
    assert blocks_of(r, "table")[0]["download"] is True
    assert r["blocks"][0]["text"].startswith("2 दिसंबर 2026 की डिलीवरी के लिए 2 ऑर्डर हैं")


def test_order_reminder_uses_the_approved_wording() -> None:
    with client(FakeLlm({"tool": "draft_message", "distributor": "Shiv Shakti", "product": None, "status": None}), FakeApi()) as c:
        r = ask(c, "write an order reminder to Shiv Shakti", {"rulesTool": "draft_message", "draftKind": "order", "draftLang": "en"}).json()
    draft = blocks_of(r, "draft")[0]
    assert draft["to"] == "+919876543211"
    assert draft["text"].startswith("Namaste Shiv ji,\n\nWe have not received your order for the 2 Dec 2026 delivery yet.")
    assert "3:30 pm" in draft["text"]


def test_numbers_in() -> None:
    assert numbers_in("₹1,500.50 for 2 orders.") == {"1500.50", "2"}
    assert json.dumps(sorted(numbers_in("none"))) == "[]"


@pytest.mark.parametrize("value,text", [("1234567.5", "₹12,34,567.50"), ("999", "₹999.00"), ("-50", "-₹50.00")])
def test_rupees(value: str, text: str) -> None:
    assert rupees(value) == text


def test_faithful() -> None:
    assert faithful("There are 2 orders worth ₹1,500.50.", "2 orders, ₹1,500.50")
    assert not faithful("There are 3 orders.", "2 orders")
    assert not faithful("The rate of paneer is not provided in the facts given.", "Paneer ₹78.20")


def events_of(res: httpx.Response) -> list[dict[str, Any]]:
    return [json.loads(line[6:]) for line in res.text.splitlines() if line.startswith("data: ")]


def test_the_answer_streams_step_by_step() -> None:
    llm = FakeLlm({"tool": "orders_summary", "distributor": None, "product": None, "status": None}, "You have 2 orders for 2 Dec 2026.")
    with client(llm, FakeApi()) as c:
        body = {
            "text": "orders tomorrow",
            "today": TODAY,
            "lang": "en",
            "user": {"id": 7, "name": "Ops", "type": "STAFF", "tools": ALL_TOOLS},
            "hints": {"date": TOMORROW},
        }
        res = c.post("/v1/messages/stream", json=body, headers={"Authorization": f"Bearer {TOKEN}", "X-User-Token": "u"})
    assert res.headers["content-type"].startswith("text/event-stream")
    events = events_of(res)
    kinds = [e["type"] for e in events]
    assert kinds[0] == "status" and kinds[-1] == "reply"
    statuses = [e["text"] for e in events if e["type"] == "status"]
    assert statuses == ["Understanding your question…", "Reading the orders…", "Writing the answer…"]
    written = "".join(e["text"] for e in events if e["type"] == "delta").strip()
    assert written == "You have 2 orders for 2 Dec 2026."
    assert events[-1]["reply"]["blocks"][0]["text"] == written


def test_a_stray_streamed_answer_is_replaced() -> None:
    llm = FakeLlm({"tool": "orders_summary", "distributor": None, "product": None, "status": None}, "You have 40 orders.")
    with client(llm, FakeApi()) as c:
        body = {"text": "orders tomorrow", "today": TODAY, "user": {"id": 7, "name": "Ops", "type": "STAFF", "tools": ALL_TOOLS}, "hints": {"date": TOMORROW}}
        events = events_of(c.post("/v1/messages/stream", json=body, headers={"Authorization": f"Bearer {TOKEN}", "X-User-Token": "u"}))
    kinds = [e["type"] for e in events]
    after = "".join(e["text"] for e in events[kinds.index("replace") + 1 :] if e["type"] == "delta")
    assert after.startswith("There are 2 orders")
    assert events[-1]["reply"]["blocks"][0]["text"] == after.strip()


ACCOUNTS = [
    {"distributor": {"id": 1, "code": "SD10001", "name": "Govind Kumar Traders"}, "route": {"id": 1, "code": "AYD-01", "name": "Ayodhya - 01"}, "billed": "5000.00", "credit": "100.00", "paid": "3000.00", "outstanding": "1900.00", "lastPaymentDate": "2026-11-30"},
    {"distributor": {"id": 2, "code": "SD10002", "name": "Shiv Shakti Dairy"}, "route": None, "billed": "1000.00", "credit": "0.00", "paid": "1200.00", "outstanding": "-200.00", "lastPaymentDate": None},
]
OVERVIEW = {"billed": "6000.00", "credit": "100.00", "paid": "4200.00", "outstanding": "1700.00", "owingCount": 1, "generatedAt": "2026-12-01T00:00:00.000Z"}
STOCK = {"date": TODAY, "grns": [], "rows": [{"productId": 1, "sku": "FCM-500", "nameEn": "Full Cream Milk", "nameHi": None, "pack": "500 ML", "categoryCode": "MILK", "unitsPerCrate": 28, "opening": -40, "received": 0, "sold": 60, "returned": 0, "adjusted": 0, "closing": -100}]}
CYCLES = [{"id": 1, "code": "AM", "nameEn": "Morning", "nameHi": "सुबह", "cutoffTime": "15:30", "cutoffDayOffset": -1, "isActive": True}]


class MoreApi(FakeApi):
    def handler(self, req: httpx.Request) -> httpx.Response:
        path = req.url.path.removeprefix("/api/v1")
        data = {"/accounts/overview": OVERVIEW, "/stock": STOCK, "/masters/delivery-cycles": CYCLES}.get(path)
        if path == "/accounts":
            self.calls.append((req.url.path, dict(req.url.params), ""))
            return httpx.Response(200, json={"data": ACCOUNTS, "meta": {"page": 1, "pageSize": 100, "total": 2}})
        if data is not None:
            self.calls.append((req.url.path, dict(req.url.params), ""))
            return httpx.Response(200, json={"data": data})
        return super().handler(req)


MORE = [*ALL_TOOLS, "dues", "distributor_account", "stock_register", "record_payment", "app_guide"]


def test_outstanding_and_credit_without_the_model() -> None:
    with client(FakeLlm(None), MoreApi()) as c:
        r = ask(c, "what is outstanding and credit details", {"rulesTool": "dues"}, tools=MORE).json()
    assert r["intent"] == "DUES"
    assert r["blocks"][0]["text"] == f"1 distributor owes {rupees('1700')} in all. Short-supply credits come to {rupees('100')}, and 1 has paid ahead."
    rows = blocks_of(r, "table")[0]["rows"]
    assert rows[1]["outstanding"] == f"{rupees('200')} ahead"


def test_stock_says_when_no_goods_received_are_recorded() -> None:
    with client(FakeLlm(None), MoreApi()) as c:
        r = ask(c, "what is my stock summary", {"rulesTool": "stock_register"}, tools=MORE).json()
    assert r["intent"] == "STOCK_REGISTER"
    assert "No goods received are recorded yet" in r["blocks"][0]["text"]
    assert blocks_of(r, "table")[0]["rows"][0]["closing"] == -100


def test_how_to_questions_use_the_guide_with_live_cutoffs() -> None:
    llm = FakeLlm({"tool": "app_guide", "distributor": None, "product": None, "status": None, "topic": "change_order"})
    with client(llm, MoreApi()) as c:
        r = ask(c, "how do I change an order?", tools=MORE).json()
    assert r["intent"] == "APP_GUIDE"
    assert "Morning (AM): 3:30 pm the day before delivery" in r["blocks"][0]["text"]
    # Without the model, the words of the question find the topic.
    with client(FakeLlm(None), MoreApi()) as c:
        r2 = ask(c, "order kaise karte hain", tools=MORE, lang="hi").json()
    assert r2["intent"] == "APP_GUIDE"
    assert "सुबह (AM): 3:30 बजे डिलीवरी से एक दिन पहले" in r2["blocks"][0]["text"]


def test_a_named_distributor_is_found_without_the_model() -> None:
    with client(FakeLlm(None), MoreApi()) as c:
        r = ask(c, "record payment of 500 from Govind", {"rulesTool": "record_payment", "amount": 500, "paymentMode": "UPI"}, tools=MORE).json()
    act = blocks_of(r, "action")[0]
    assert act["request"]["path"] == "/accounts/1/payments"
    assert act["request"]["body"] == {"amount": "500.00", "date": TODAY, "mode": "UPI"}
    assert act["request"]["idempotent"] is True


def test_top_products_names_each_pack() -> None:
    rep = {"rows": [
        {"sku": "FCM-500", "product": "Full Cream Milk", "product_hi": None, "category": "Milk", "units": 123, "value": "8934.63", "share": 7.3},
        {"sku": "FCM-1L", "product": "Full Cream Milk", "product_hi": None, "category": "Milk", "units": 175, "value": "6335.00", "share": 5.2},
    ]}

    class ReportApi(FakeApi):
        def handler(self, req: httpx.Request) -> httpx.Response:
            if req.url.path.endswith("/reports/product-wise"):
                return httpx.Response(200, json={"data": rep})
            return super().handler(req)

    with client(FakeLlm(None), ReportApi()) as c:
        r = ask(c, "top selling products this month", {"rulesTool": "top_products", "period": {"from": "2026-12-01", "to": "2026-12-01"}}, tools=[*ALL_TOOLS, "top_products"]).json()
    assert r["blocks"][0]["text"].startswith("The best seller from 1 Dec 2026 to 1 Dec 2026 is Full Cream Milk (FCM-500): 123 pieces")
    assert [x["product"] for x in blocks_of(r, "table")[0]["rows"]] == ["Full Cream Milk (FCM-500)", "Full Cream Milk (FCM-1L)"]


def test_what_is_a_feature_goes_to_the_guide() -> None:
    with client(FakeLlm(None), MoreApi()) as c:
        r = ask(c, "what is the order windows", {"rulesTool": "orders_summary"}, tools=MORE).json()
        figures = ask(c, "how many orders for tomorrow?", {"rulesTool": "orders_summary", "date": TOMORROW}, tools=MORE).json()
    assert r["intent"] == "APP_GUIDE"
    assert "Order windows" in r["blocks"][0]["text"]
    assert figures["intent"] == "ORDERS_SUMMARY"


def test_crates_question_wins_over_the_word_distributors() -> None:
    balances = [{"partyType": "DISTRIBUTOR", "partyId": 7, "partyCode": "SD10007", "partyName": "Hazratganj Milk Centre", "balances": [{"crateTypeId": 1, "crateTypeName": "Milk crate", "balance": 211}], "total": 211, "lastMovementAt": None}]

    class CrateApi(FakeApi):
        def handler(self, req: httpx.Request) -> httpx.Response:
            if req.url.path.endswith("/crates/balances"):
                return httpx.Response(200, json={"data": balances, "meta": {"page": 1, "pageSize": 100, "total": 1}})
            return super().handler(req)

    with client(FakeLlm(None), CrateApi()) as c:
        r = ask(c, "how many carates distributors hold", {"rulesTool": "distributors_list"}, tools=[*ALL_TOOLS, "crates"]).json()
    assert r["intent"] == "CRATES"
    assert r["blocks"][0]["text"].startswith("Distributors hold 211 crates in all")


def test_crates_are_not_a_price_question() -> None:
    class CrateApi(FakeApi):
        def handler(self, req: httpx.Request) -> httpx.Response:
            if req.url.path.endswith("/crates/balances"):
                return httpx.Response(200, json={"data": [], "meta": {"page": 1, "pageSize": 100, "total": 0}})
            return super().handler(req)

    with client(FakeLlm(None), CrateApi()) as c:
        r = ask(c, "how many crates do Govind's shops have", {"rulesTool": "product_price"}, tools=[*ALL_TOOLS, "crates", "product_price"]).json()
    assert r["intent"] == "CRATES"


def test_thanks_is_not_another_report() -> None:
    with client(FakeLlm(None), FakeApi()) as c:
        first = ask(c, "30 november ki demand sheet", {"rulesTool": "orders_summary", "date": "2026-11-30"}).json()
        r = ask(c, "bahut achhe", cid=first["conversationId"]).json()
        hi = ask(c, "धन्यवाद", cid=first["conversationId"]).json()
    assert r["intent"] == "SMALL_TALK"
    assert r["blocks"] == [{"type": "text", "text": "Glad it helped! Ask me anything else whenever you like."}]
    # Hindi script is answered in Hindi even when the app is in English.
    assert hi["blocks"][0]["text"].startswith("खुशी हुई")


def test_a_follow_up_keeps_the_date() -> None:
    api = FakeApi()
    with client(FakeLlm(None), api) as c:
        first = ask(c, "orders on 30 november", {"rulesTool": "orders_summary", "date": "2026-11-30"}).json()
        ask(c, "and for Govind?", cid=first["conversationId"]).json()
    asked = [p for path, p, _ in api.calls if path.endswith("/orders")]
    assert asked[-1]["deliveryDateFrom"] == "2026-11-30"


def test_excel_follow_up_gives_the_last_answer_as_a_file() -> None:
    with client(FakeLlm({"tool": "draft_message", "distributor": None, "product": None, "status": None}), FakeApi()) as c:
        first = ask(c, "orders on 2 december", {"rulesTool": "orders_summary", "date": TOMORROW}).json()
        ask(c, "bahut achhe", cid=first["conversationId"])
        r = ask(c, "excel mein do", {"wantsExcel": True}, cid=first["conversationId"]).json()
    assert r["intent"] == "ORDERS_SUMMARY"
    assert blocks_of(r, "table")[0]["download"] is True
    assert blocks_of(r, "table")[0]["fileName"] == f"orders-{TOMORROW}.xlsx"


# The dairy's set-up and administration (info_tools.py) -------------------------------------

INFO = [*ALL_TOOLS, "app_guide", "delivery_cycles", "non_delivery_days", "routes", "products_list", "categories", "masters_info", "order_windows", "pending_registrations", "staff_users"]

CYCLES = [{"id": 1, "code": "AM", "nameEn": "Morning", "nameHi": "सुबह", "isActive": True, "cutoffTime": "15:30", "cutoffDayOffset": -1, "activeWeekdays": [0, 1, 2, 3, 4, 5, 6], "deliveryWindowLabel": "04:00–07:00", "sortOrder": 1}]
ROUTES = [{"id": 1, "code": "AYD-01", "nameEn": "Ayodhya - 01", "nameHi": "अयोध्या - 01", "isActive": True, "depotName": "Ayodhya depot", "city": "Ayodhya", "distributorCount": 5}]
HOLIDAYS = [
    {"id": 2, "date": "2027-01-26", "deliveryCycleId": None, "routeId": 1, "reasonEn": "Republic Day", "reasonHi": "गणतंत्र दिवस"},
    {"id": 1, "date": "2027-03-22", "deliveryCycleId": None, "routeId": None, "reasonEn": "Holi", "reasonHi": "होली"},
    {"id": 3, "date": "2026-11-01", "deliveryCycleId": 1, "routeId": None, "reasonEn": "Diwali", "reasonHi": "दिवाली"},
]
PRODUCTS = [
    {"id": 1, "sku": "FCM-500", "categoryId": 1, "categoryName": "Milk", "nameEn": "Full Cream Milk", "nameHi": "फुल क्रीम दूध", "packSize": "500", "uomCode": "ML", "packType": "Pouch", "isActive": True, "isAvailable": True, "basePrice": "33.00"},
    {"id": 2, "sku": "PNR-200", "categoryId": 3, "categoryName": "Paneer", "nameEn": "Paneer", "nameHi": "पनीर", "packSize": "200", "uomCode": "G", "packType": "Pack", "isActive": True, "isAvailable": False, "unavailableReasonEn": "Plant maintenance", "basePrice": "90.00"},
]
CATS = [{"id": 1, "code": "MILK", "nameEn": "Milk", "nameHi": "दूध", "isActive": True, "productCount": 1}, {"id": 3, "code": "PANEER", "nameEn": "Paneer", "nameHi": "पनीर", "isActive": True, "productCount": 1}]


class InfoApi(FakeApi):
    def handler(self, req: httpx.Request) -> httpx.Response:
        path = req.url.path.removeprefix("/api/v1")
        data = {"/masters/delivery-cycles": CYCLES, "/masters/routes": ROUTES, "/masters/non-delivery-dates": HOLIDAYS, "/categories": CATS}.get(path)
        if data is not None:
            return httpx.Response(200, json={"data": data})
        if path == "/products":
            return httpx.Response(200, json={"data": PRODUCTS, "meta": {"page": 1, "pageSize": 100, "total": 2}})
        return super().handler(req)


def test_non_delivery_days_are_not_who_has_not_ordered() -> None:
    # The keyword rules (and the model) took "non delivery" for "not ordered".
    with client(FakeLlm({"tool": "not_ordered", "distributor": None, "product": None, "status": None, "topic": None}), InfoApi()) as c:
        r = ask(c, "what are the non delivery days?", {"rulesTool": "not_ordered"}, tools=INFO).json()
        hi = ask(c, "kal chhutti hai kya", None, tools=INFO, lang="hi").json()
    assert r["intent"] == "NON_DELIVERY_DAYS"
    text = r["blocks"][0]["text"]
    assert "2 non-delivery days coming up" in text and "Republic Day" in text and "Ayodhya - 01" in text and "all routes" in text
    assert "Diwali" not in text  # past
    assert len(blocks_of(r, "table")[0]["rows"]) == 3
    assert hi["intent"] == "NON_DELIVERY_DAYS" and "गणतंत्र दिवस" in hi["blocks"][0]["text"]


def test_delivery_cycles_without_the_model() -> None:
    llm = FakeLlm(None)
    with client(llm, InfoApi()) as c:
        r = ask(c, "what are the delivery cycles", None, tools=INFO).json()
    assert r["intent"] == "DELIVERY_CYCLES"
    assert "Morning (AM)" in r["blocks"][0]["text"] and "3:30 pm the day before delivery" in r["blocks"][0]["text"]
    assert llm.seen == []  # named clearly: the rules decide, the slow model is not asked


def test_products_categories_and_routes() -> None:
    with client(FakeLlm(None), InfoApi()) as c:
        off = ask(c, "which products are unavailable", None, tools=INFO).json()
        cats = ask(c, "how many categories are there", None, tools=INFO).json()
        routes = ask(c, "list the routes", None, tools=INFO).json()
    assert off["intent"] == "PRODUCTS" and "1 product is marked unavailable: Paneer 200 G" in off["blocks"][0]["text"]
    assert cats["intent"] == "CATEGORIES" and "Milk (1)" in cats["blocks"][0]["text"]
    assert routes["intent"] == "ROUTES" and "Ayodhya - 01 (5)" in routes["blocks"][0]["text"]


def test_what_a_feature_means_still_goes_to_the_guide_and_access_applies() -> None:
    with client(FakeLlm(None), InfoApi()) as c:
        guide = ask(c, "what is the order window", {"rulesTool": "orders_summary"}, tools=INFO).json()
        denied = ask(c, "what are the non delivery days?", None, tools=ALL_TOOLS).json()
    assert guide["intent"] == "APP_GUIDE"
    assert denied["intent"] == "NOT_ALLOWED"


def test_how_to_and_who_can_go_to_the_guide() -> None:
    with client(FakeLlm(None), InfoApi()) as c:
        how = ask(c, "how do I add a holiday", None, tools=INFO).json()
        who = ask(c, "who can change routes", None, tools=INFO).json()
        timing = ask(c, "delivery kis time hoti hai", None, tools=INFO).json()
    assert how["intent"] == "APP_GUIDE" and "Add non-delivery day" in how["blocks"][0]["text"]
    assert who["intent"] == "APP_GUIDE" and "Super Admin" in who["blocks"][0]["text"]
    assert timing["intent"] == "DELIVERY_CYCLES"


def test_who_can_goes_to_the_guide_even_when_the_rules_name_a_tool() -> None:
    llm = FakeLlm({"tool": "routes", "distributor": None, "product": None, "status": None, "topic": None})
    with client(llm, InfoApi()) as c:
        who = ask(c, "who can change routes", {"rulesTool": None}, tools=INFO).json()
        paneer = ask(c, "paneer products kaun se hain", None, tools=INFO).json()
    assert who["intent"] == "APP_GUIDE" and llm.seen == []
    assert paneer["intent"] == "PRODUCTS" and "There is 1 Paneer product on sale" in paneer["blocks"][0]["text"]


def test_more_ways_of_asking() -> None:
    with client(FakeLlm(None), InfoApi()) as c:
        applied = ask(c, "koi naya distributor apply kiya hai?", None, tools=INFO).json()
    assert applied["intent"] == "REGISTRATIONS"
    from dms_ai.router import route

    assert route("crate deposit kitna hai", None).tool == "masters_info"


def test_a_reminder_for_those_who_have_not_ordered_says_who() -> None:
    with client(FakeLlm(None), FakeApi()) as c:
        r = ask(c, "jin distributor ne order nahi lagaya hai unke liye soochna likhen", {"rulesTool": "draft_message", "draftKind": "order", "date": TOMORROW}, lang="hi").json()
    assert r["intent"] == "DRAFT_MESSAGE"
    assert blocks_of(r, "draft")[0]["text"].startswith("नमस्ते")
    sent_to = blocks_of(r, "table")[0]
    assert sent_to["title"] == "इन्हें भेजें" and len(sent_to["rows"]) >= 1


# The wider picture (insight_tools.py) ------------------------------------------------------------

DASH = {
    "date": TODAY,
    "distributors": {"total": 13, "active": 11, "pendingApproval": 1},
    "retailers": {"total": 154, "active": 143},
    "ordersByStatus": [{"status": "CONFIRMED", "count": 6}, {"status": "CANCELLED", "count": 1}],
    "orderValue": "52086.82",
    "notYetOrdered": 5,
    "pendingCrateVerifications": 218,
    "demandByProduct": [{"productId": 26, "name": "PP Curd 200 G", "quantity": 215}],
}
GOVIND = {**DISTRIBUTORS[0], "altMobile": None, "email": "a@example.in", "gstin": None, "panMasked": "ABXXX1001X", "addressLine1": "412, Naka Hindola", "addressLine2": None, "locality": None, "city": "Ayodhya", "district": "Ayodhya", "state": "Uttar Pradesh", "pincode": "224001", "statusReason": None, "routes": [{"id": 1, "code": "AYD-01", "name": "Ayodhya - 01", "isPrimary": True}], "retailerCount": 14, "approvedAt": "2025-06-03T05:30:00.000Z"}
ROUTE_WISE = {
    "code": "route-wise",
    "summary": [{"key": "routes", "kind": "number", "value": 1}, {"key": "orders", "kind": "number", "value": 71}, {"key": "value", "kind": "money", "value": "766379.61"}],
    "columns": [{"key": "route", "kind": "text"}, {"key": "orders", "kind": "number"}, {"key": "value", "kind": "money"}],
    "rows": [{"route": "Ayodhya - 01", "route_hi": "अयोध्या - 01", "orders": 71, "value": "766379.61"}],
}


class InsightApi(FakeApi):
    def handler(self, req: httpx.Request) -> httpx.Response:
        path = req.url.path.removeprefix("/api/v1")
        if path == "/dashboard/admin":
            return httpx.Response(200, json={"data": DASH})
        if path == "/distributors/1":
            return httpx.Response(200, json={"data": GOVIND})
        if path == "/reports/route-wise":
            self.report_params = dict(req.url.params)
            return httpx.Response(200, json={"data": ROUTE_WISE})
        return super().handler(req)


INSIGHT = [*ALL_TOOLS, "dashboard_today", "distributor_details", "run_report"]


def test_today_at_a_glance() -> None:
    with client(FakeLlm(None), InsightApi()) as c:
        r = ask(c, "aaj ka haal batao", None, tools=INSIGHT).json()
    assert r["intent"] == "DASHBOARD"
    text = r["blocks"][0]["text"]
    assert "6 orders worth ₹52,086.82" in text and "5 distributors have not ordered" in text and "218 crate returns" in text
    assert "1 application waits for approval" in text


def test_one_distributors_details() -> None:
    with client(FakeLlm(None), InsightApi()) as c:
        r = ask(c, "Govind ka mobile number kya hai", None, tools=INSIGHT).json()
        which = ask(c, "what is the mobile number", None, tools=INSIGHT).json()
    assert r["intent"] == "DISTRIBUTOR"
    assert "+919876543210" in r["blocks"][0]["text"] and "Ayodhya - 01" in r["blocks"][0]["text"]
    assert which["blocks"][0]["text"].startswith("Which distributor?")


def test_a_report_for_a_period_in_hindi_with_the_screens_words() -> None:
    api = InsightApi()
    with client(FakeLlm(None), api) as c:
        r = ask(c, "route wise sales this month", {"period": {"from": "2026-12-01", "to": "2026-12-01"}}, tools=INSIGHT, lang="hi").json()
    assert r["intent"] == "REPORT"
    assert api.report_params == {"dateFrom": "2026-12-01", "dateTo": "2026-12-01"}
    table_ = blocks_of(r, "table")[0]
    assert table_["rows"][0]["route"] == "अयोध्या - 01"
    assert "₹7,66,379.61" in r["blocks"][0]["text"]


def test_what_can_you_do_needs_no_model() -> None:
    llm = FakeLlm({"tool": "app_guide", "distributor": None, "product": None, "status": None, "topic": "assistant"})
    with client(llm, FakeApi()) as c:
        r = ask(c, "what can you do", {"rulesTool": "help"}).json()
    assert r["intent"] == "HELP" and llm.seen == []
    assert "non-delivery days" in r["blocks"][0]["text"]


def test_conversations_in_redis_survive_a_restart_and_stay_private() -> None:
    import asyncio
    import uuid

    from dms_ai.main import RedisConversations

    url = "redis://127.0.0.1:6380/0"

    async def go() -> None:
        first = RedisConversations(url)
        try:
            await first._r.ping()
        except Exception:
            pytest.skip("Redis is not running")
        cid = f"test_{uuid.uuid4().hex[:8]}"
        await first.add(cid, 7, {"text": "kal ke orders", "tool": "orders_summary"})
        await first.aclose()
        # Another copy of the service (or the same one after a restart) sees it.
        second = RedisConversations(url)
        assert [t["tool"] for t in await second.get(cid, 7)] == ["orders_summary"]
        # Someone else's conversation is not theirs.
        assert await second.get(cid, 8) == []
        await second._r.delete(second._key(cid))
        await second.aclose()

    asyncio.run(go())


def test_answers_are_instant_when_the_model_does_not_word_them() -> None:
    """AI_COMPOSE_ENGLISH off: a question the rules know gets the fixed wording, with no model call."""

    class Untouched(FakeLlm):
        async def stream(self, system: str, messages: list[dict[str, str]]):
            raise AssertionError("the model was asked to word the answer")
            yield ""

    llm = Untouched({"tool": "orders_summary", "distributor": None, "product": None, "status": None}, "You have 40 orders.")
    with client(llm, FakeApi(), compose_english=False) as c:
        r = ask(c, "orders tomorrow", {"rulesTool": "orders_summary", "date": TOMORROW}).json()
    assert r["intent"] == "ORDERS_SUMMARY"
    assert "40 orders" not in r["blocks"][0]["text"]
    assert llm.seen == []

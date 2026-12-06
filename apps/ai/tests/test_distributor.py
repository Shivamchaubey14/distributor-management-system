"""The distributor's own assistant (DEC-074): their orders, account and slips; place, change, cancel; pay."""

from __future__ import annotations

from typing import Any

import httpx
from fastapi.testclient import TestClient

from dms_ai.my_tools import read_lines, route_mine
from test_service import TOKEN, TODAY, TOMORROW, FakeLlm, blocks_of, client

ITEMS = [
    {"productId": 11, "sku": "FCM500", "nameEn": "Full Cream Milk", "nameHi": "फुल क्रीम दूध", "packLabel": "500 ML", "packLabelHi": None, "price": "33.00", "retailPrice": "35.00", "unitsPerCrate": 28, "isAvailable": True, "sortOrder": 1, "categoryId": 1},
    {"productId": 12, "sku": "FCM1L", "nameEn": "Full Cream Milk", "nameHi": "फुल क्रीम दूध", "packLabel": "1 L", "packLabelHi": None, "price": "65.00", "retailPrice": "68.00", "unitsPerCrate": 14, "isAvailable": True, "sortOrder": 2, "categoryId": 1},
    {"productId": 13, "sku": "TM1L", "nameEn": "Toned Milk", "nameHi": "टोंड दूध", "packLabel": "1 L", "packLabelHi": None, "price": "54.00", "retailPrice": None, "unitsPerCrate": 14, "isAvailable": True, "sortOrder": 3, "categoryId": 1},
    {"productId": 14, "sku": "PAN200", "nameEn": "Paneer", "nameHi": "पनीर", "packLabel": "200 G", "packLabelHi": None, "price": "90.00", "retailPrice": None, "unitsPerCrate": None, "isAvailable": False, "sortOrder": 9, "categoryId": 2},
]
MINE = {
    "id": 5,
    "orderNumber": "AM261202-000005",
    "status": "SUBMITTED",
    "deliveryDate": TOMORROW,
    "deliveryCycle": {"id": 1, "code": "AM", "name": "Morning"},
    "route": {"id": 3, "code": "AYD-01", "name": "Ayodhya - 01"},
    "distributor": {"id": 9, "code": "SD10009", "name": "Ram Dairy"},
    "billedTotal": "924.00",
    "payment": {"status": "PENDING", "due": "924.00", "paid": "0.00", "paidOn": None},
}
DETAIL = {
    **MINE,
    "version": 4,
    "priceListVersion": 7,
    "allowedActions": ["MODIFY", "CANCEL"],
    "lines": [{"id": 1, "productId": 11, "sku": "FCM500", "nameEn": "Full Cream Milk", "nameHi": None, "packLabel": "500 ML", "quantity": 28, "unitsPerCrate": 28, "lineTotal": "924.00", "dispatchedQuantity": None}],
    "dispatchSlips": [],
}
SLOTS = {
    "now": "2026-12-01T05:00:00.000Z",
    "awaitingAcceptance": [],
    "routes": [{"id": 3, "code": "AYD-01", "name": "Ayodhya - 01", "isPrimary": True}],
    "cycles": [
        {"code": "AM", "nameEn": "Morning", "nameHi": "सुबह", "dates": [{"deliveryDate": TOMORROW, "cutoffAt": "2026-12-01T08:30:00.000Z", "existingOrders": []}]},
        {"code": "PM", "nameEn": "Evening", "nameHi": "शाम", "dates": [{"deliveryDate": TOMORROW, "cutoffAt": "2026-12-02T02:30:00.000Z", "existingOrders": []}]},
    ],
}


class MyApi:
    def __init__(self, orders: list[dict[str, Any]] | None = None, slots: dict[str, Any] | None = None) -> None:
        self.orders = [MINE] if orders is None else orders
        self.slots = slots or SLOTS
        self.paths: list[str] = []
        self.methods: list[str] = []

    def handler(self, req: httpx.Request) -> httpx.Response:
        path = req.url.path.removeprefix("/api/v1")
        self.paths.append(path)
        self.methods.append(req.method)
        params = dict(req.url.params)
        if path == "/orders":
            rows = [o for o in self.orders if not params.get("q") or o["orderNumber"] == params["q"]]
            return httpx.Response(200, json={"data": rows, "meta": {"total": len(rows)}})
        if path == "/orders/5":
            return httpx.Response(200, json={"data": DETAIL})
        if path == "/orders/slots":
            return httpx.Response(200, json={"data": self.slots})
        if path == "/catalogue":
            return httpx.Response(200, json={"data": {"priceListVersion": 8, "routeId": 3, "items": ITEMS}})
        if path == "/retailers/stats":
            return httpx.Response(200, json={"data": {"total": 2, "active": 1, "inactive": 1, "missingLocation": 1}})
        if path == "/retailers":
            shops = [
                {"shopName": "Gupta General Store", "ownerName": "Ramesh Gupta", "mobile": "9876500001", "routeName": "Ayodhya - 01", "status": "ACTIVE"},
                {"shopName": "Shiv Kirana", "ownerName": None, "mobile": "9876500002", "routeName": "Ayodhya - 01", "status": "INACTIVE"},
            ]
            return httpx.Response(200, json={"data": shops, "meta": {"total": 2}})
        if path == "/accounts/me":
            return httpx.Response(200, json={"data": {"summary": {"billed": "5000.00", "credit": "0.00", "paid": "3000.00", "outstanding": "2000.00"}, "entries": []}})
        return httpx.Response(404, json={"error": {"code": "NOT_FOUND", "message": "no"}})


MY_TOOLS = ["my_orders", "my_slips", "my_account", "pay_now", "my_crates", "my_retailers", "my_products", "place_order", "change_order", "cancel_my_order", "app_guide"]


def ask(c: TestClient, text: str, hints: dict[str, Any] | None = None) -> dict[str, Any]:
    body = {
        "text": text,
        "conversationId": None,
        "today": TODAY,
        "lang": "en",
        "user": {"id": 21, "name": "Ram", "type": "DISTRIBUTOR", "permissions": [], "tools": MY_TOOLS},
        "hints": {"rulesTool": None, "date": None, **(hints or {})},
    }
    r = c.post("/v1/messages", json=body, headers={"Authorization": f"Bearer {TOKEN}", "X-User-Token": "dist-jwt"})
    assert r.status_code == 200, r.text
    return r.json()


def mine(api: MyApi) -> TestClient:
    from dms_ai.config import Settings
    from dms_ai.main import create_app

    settings = Settings("http://api.test/api/v1", "http://ollama.test", "qwen3:1.7b", TOKEN, 10, False, False)
    return TestClient(create_app(settings, FakeLlm(None, None), httpx.MockTransport(api.handler)))


def test_reads_order_lines_in_crates_and_pieces() -> None:
    lines, unclear = read_lines("10 crate full cream 500 ml aur 5 crate toned milk 1 l, 3 pcs full cream 1 l", ITEMS)
    assert [(l["item"]["productId"], l["quantity"]) for l in lines] == [(11, 280), (13, 70), (12, 3)]
    assert unclear == []
    # No size named: the first pack on the sheet; a product we don't sell is reported.
    lines, unclear = read_lines("4 full cream and 2 crates of ghee", ITEMS)
    assert [(l["item"]["productId"], l["quantity"]) for l in lines] == [(11, 112)]
    assert unclear == ["2 crates of ghee"]


def test_routes_a_distributors_messages() -> None:
    assert route_mine("kal ke liye 10 crate full cream 500 ml", {}) == "place_order"
    assert route_mine("repeat my last order", {}) == "place_order"
    assert route_mine("mera bakaya kitna hai", {}) == "my_account"
    assert route_mine("I want to pay", {}) == "pay_now"
    assert route_mine("cancel my order for tomorrow because the shop is closed", {}) == "cancel_my_order"
    assert route_mine("change my order: full cream 500 ml 12 crates", {}) == "change_order"
    assert route_mine("dispatch slip of my last order", {}) == "my_slips"
    assert route_mine("rate of paneer", {}) == "my_products"
    assert route_mine("show my orders", {}) == "my_orders"
    assert route_mine("how do I change an order?", {}) == "app_guide"
    # Retailers are the shops themselves; crates held at shops stay with crates.
    assert route_mine("How many retailers i have", {}) == "my_retailers"
    assert route_mine("meri kitni dukaan hain", {}) == "my_retailers"
    assert route_mine("मेरे रिटेलर दिखाओ", {}) == "my_retailers"
    assert route_mine("how many crates are with my shops", {}) == "my_crates"


def test_counts_the_distributors_own_retailers() -> None:
    api = MyApi()
    with mine(api) as c:
        r = ask(c, "How many retailers i have")
    assert r["intent"] == "MY_RETAILERS"
    text = blocks_of(r, "text")[0]["text"]
    assert "2 retailers: 1 active, 1 inactive" in text
    assert "1 have no location" in text
    assert "crate" not in text.lower()
    rows = blocks_of(r, "table")[0]["rows"]
    assert [x["shop"] for x in rows] == ["Gupta General Store", "Shiv Kirana"]


def test_places_an_order_only_when_confirmed() -> None:
    api = MyApi(orders=[])
    with mine(api) as c:
        r = ask(c, "Order 10 crates full cream 500 ml and 5 crates toned 1 L for tomorrow morning", {"date": TOMORROW})
    act = blocks_of(r, "action")[0]
    assert act["request"]["method"] == "POST" and act["request"]["path"] == "/orders"
    assert act["request"]["body"] == {
        "deliveryCycle": "AM",
        "deliveryDate": TOMORROW,
        "routeId": 3,
        "priceListVersion": 8,
        "lines": [{"productId": 11, "quantity": 280}, {"productId": 13, "quantity": 70}],
        "asDraft": False,
    }
    assert act["request"]["idempotent"] is True
    # Nothing was written: only reads.
    assert set(api.methods) == {"GET"} and api.paths == ["/orders/slots", "/catalogue"]


def test_unavailable_products_are_left_out() -> None:
    with mine(MyApi(orders=[])) as c:
        r = ask(c, "10 crates full cream 500 ml and 5 paneer", {"date": TOMORROW})
    assert [l["productId"] for l in blocks_of(r, "action")[0]["request"]["body"]["lines"]] == [11]
    assert "Not available now" in r["blocks"][0]["text"]


def test_changes_an_order_with_its_version() -> None:
    with mine(MyApi()) as c:
        r = ask(c, "change AM261202-000005: full cream 500 ml 2 crates and add 1 crate toned 1 l", {"orderNumber": "AM261202-000005"})
    act = blocks_of(r, "action")[0]
    assert act["request"]["method"] == "PUT" and act["request"]["path"] == "/orders/5"
    assert act["request"]["body"] == {"version": 4, "priceListVersion": 8, "lines": [{"productId": 11, "quantity": 56}, {"productId": 13, "quantity": 14}]}


def test_cancel_needs_a_reason() -> None:
    with mine(MyApi()) as c:
        asked = ask(c, "cancel AM261202-000005", {"orderNumber": "AM261202-000005"})
        done = ask(c, "cancel AM261202-000005 because the shop is closed", {"orderNumber": "AM261202-000005", "reason": "the shop is closed"})
    assert blocks_of(asked, "action") == [] and "Why" in asked["blocks"][0]["text"]
    act = blocks_of(done, "action")[0]
    assert act["request"] == {"method": "POST", "path": "/orders/5/cancel", "body": {"reason": "the shop is closed"}, "idempotent": False}
    assert act["destructive"] is True


def test_pay_opens_the_payment_window() -> None:
    with mine(MyApi()) as c:
        account = ask(c, "I want to pay")
        order = ask(c, "pay for AM261202-000005", {"orderNumber": "AM261202-000005"})
    pays = blocks_of(account, "pay")
    # The one order waiting for payment first, then the whole balance.
    assert [(p["orderId"], p["amount"]) for p in pays] == [(5, "924.00"), (None, "2000.00")]
    assert blocks_of(order, "pay")[0] == {"type": "pay", "label": "Pay ₹924.00 for AM261202-000005", "amount": "924.00", "orderId": 5, "orderNumber": "AM261202-000005"}


def test_a_new_delivery_waits_for_the_last_to_be_accepted() -> None:
    slots = {**SLOTS, "awaitingAcceptance": [{"orderId": 4, "orderNumber": "AM261201-000004", "deliveryDate": TODAY, "cycleCode": "AM", "vehicles": []}]}
    with mine(MyApi(slots=slots)) as c:
        r = ask(c, "10 crates full cream 500 ml for tomorrow", {"date": TOMORROW})
    assert blocks_of(r, "action") == []
    assert "accept your last delivery" in r["blocks"][0]["text"]


def test_staff_tools_are_not_the_distributors() -> None:
    with mine(MyApi()) as c:
        r = ask(c, "confirm all orders for tomorrow", {"rulesTool": "confirm_orders"})
    assert blocks_of(r, "action") == []

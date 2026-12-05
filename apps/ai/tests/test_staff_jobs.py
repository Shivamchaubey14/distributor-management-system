"""Staff jobs and documents through the assistant (DEC-074): each only proposed, as the screen's own call."""

from __future__ import annotations

from typing import Any

import httpx
from fastapi.testclient import TestClient

from dms_ai.staff_jobs import route_staff_job
from test_service import TOKEN, TODAY, TOMORROW, FakeLlm, blocks_of

ORDER = {
    "id": 1,
    "orderNumber": "AM261202-000001",
    "status": "CONFIRMED",
    "deliveryDate": TOMORROW,
    "distributor": {"id": 1, "code": "SD10001", "name": "Govind Kumar Traders"},
    "billedTotal": "1000.00",
}
DETAIL = {
    **ORDER,
    "allowedActions": ["REJECT", "START_PROCESSING", "CANCEL"],
    "dispatchSlips": [{"id": 7, "slipNumber": "DS/26-27/0001", "vehicleNo": "UP42AB1234", "status": "ISSUED"}],
}
PRODUCTS = [
    {"id": 11, "sku": "FCM500", "nameEn": "Full Cream Milk", "nameHi": None, "packSize": "500", "uomCode": "ML"},
    {"id": 12, "sku": "FCM1L", "nameEn": "Full Cream Milk", "nameHi": None, "packSize": "1", "uomCode": "L"},
]
PRICE = {"id": 3, "productId": 11, "price": "33.00", "mrp": "35.00", "retailPrice": "34.00", "purchasePrice": "30.00", "taxRate": "0.00"}
DISTRIBUTORS = [{"id": 1, "code": "SD10001", "firmName": "Govind Kumar Traders", "ownerName": "Govind Kumar", "status": "ACTIVE", "routes": []}]
USERS = [{"id": 4, "fullName": "Ramesh Yadav", "status": "ACTIVE", "roles": [{"id": 2, "code": "OPS_STAFF", "name": "Operations"}]}]
GRNS = [{"id": 9, "grnNumber": "GRN/26-27/0004", "stockDate": TODAY, "vehicleNo": "UP42CD5678", "status": "POSTED", "totals": {"netCrates": 40}}]


class StaffApi:
    def __init__(self) -> None:
        self.methods: list[str] = []

    def handler(self, req: httpx.Request) -> httpx.Response:
        self.methods.append(req.method)
        path = req.url.path.removeprefix("/api/v1")
        data: Any = {
            "/orders": [ORDER],
            "/orders/1": DETAIL,
            "/products": PRODUCTS,
            "/prices": [PRICE],
            "/distributors": DISTRIBUTORS,
            "/users": USERS,
            "/masters/non-delivery-dates": [{"id": 2, "date": "2027-01-26", "deliveryCycleId": None, "routeId": None, "reasonEn": "Republic Day", "reasonHi": None}],
            "/grns": GRNS,
        }.get(path)
        if data is None:
            return httpx.Response(404, json={"error": {"code": "NOT_FOUND", "message": "no"}})
        meta = {"meta": {"total": len(data)}} if isinstance(data, list) else {}
        return httpx.Response(200, json={"data": data, **meta})


TOOLS = ["order_step", "set_price", "distributor_status", "staff_user_status", "holiday", "order_slips", "grn_document", "orders_summary"]


def app(api: StaffApi) -> TestClient:
    from dms_ai.config import Settings
    from dms_ai.main import create_app

    settings = Settings("http://api.test/api/v1", "http://ollama.test", "qwen3:1.7b", TOKEN, 10, False, False)
    return TestClient(create_app(settings, FakeLlm(None, None), httpx.MockTransport(api.handler)))


def ask(c: TestClient, text: str, hints: dict[str, Any] | None = None, tools: list[str] | None = None) -> dict[str, Any]:
    body = {
        "text": text,
        "conversationId": None,
        "today": TODAY,
        "lang": "en",
        "user": {"id": 2, "name": "Admin", "type": "STAFF", "permissions": [], "tools": TOOLS if tools is None else tools},
        "hints": {"rulesTool": None, "date": None, **(hints or {})},
    }
    r = c.post("/v1/messages", json=body, headers={"Authorization": f"Bearer {TOKEN}", "X-User-Token": "admin-jwt"})
    assert r.status_code == 200, r.text
    return r.json()


def test_jobs_are_named_in_so_many_words() -> None:
    assert route_staff_job("reject AM261202-000001 because the route is closed") == "order_step"
    assert route_staff_job("status of AM261202-000001") is None
    assert route_staff_job("set the price of full cream milk 500 ml to 34 from tomorrow") == "set_price"
    assert route_staff_job("what is the price of paneer") is None
    assert route_staff_job("suspend Govind Kumar Traders because of unpaid dues") == "distributor_status"
    assert route_staff_job("how many active distributors") is None
    assert route_staff_job("deactivate the user Ramesh Yadav") == "staff_user_status"
    assert route_staff_job("add a holiday on 26 January for Republic Day") == "holiday"
    assert route_staff_job("dispatch slip of AM261202-000001") == "order_slips"
    assert route_staff_job("download GRN pdf for today") == "grn_document"


def test_an_order_step_needs_a_reason_to_reject_and_is_only_proposed() -> None:
    api = StaffApi()
    with app(api) as c:
        asked = ask(c, "reject AM261202-000001", {"orderNumber": "AM261202-000001"})
        r = ask(c, "reject AM261202-000001 because the route is closed", {"orderNumber": "AM261202-000001", "reason": "the route is closed"})
        late = ask(c, "mark AM261202-000001 delivered", {"orderNumber": "AM261202-000001"})
    assert blocks_of(asked, "action") == []
    act = blocks_of(r, "action")[0]
    assert act["request"] == {"method": "POST", "path": "/orders/1/transitions", "body": {"action": "REJECT", "reason": "the route is closed"}, "idempotent": False}
    # Delivering a confirmed order is not allowed yet: no card.
    assert blocks_of(late, "action") == []
    assert set(api.methods) == {"GET"}


def test_a_new_price_keeps_the_other_figures() -> None:
    with app(StaffApi()) as c:
        r = ask(c, "set the price of full cream milk 500 ml to 34 from tomorrow", {"date": TOMORROW})
    act = blocks_of(r, "action")[0]
    assert act["request"]["path"] == "/prices"
    assert act["request"]["body"] == {
        "productId": 11,
        "scope": "BASE",
        "scopeRefId": None,
        "price": "34.00",
        "mrp": "35.00",
        "retailPrice": "34.00",
        "purchasePrice": "30.00",
        "taxRate": "0.00",
        "effectiveFrom": "2026-12-01T18:30:00.000Z",
    }


def test_distributor_and_user_status() -> None:
    with app(StaffApi()) as c:
        no_reason = ask(c, "suspend Govind Kumar Traders")
        suspend = ask(c, "suspend Govind Kumar Traders because of unpaid dues", {"reason": "unpaid dues"})
        user = ask(c, "deactivate the user Ramesh Yadav")
    assert blocks_of(no_reason, "action") == []
    assert blocks_of(suspend, "action")[0]["request"] == {"method": "PATCH", "path": "/distributors/1/status", "body": {"status": "SUSPENDED", "reason": "unpaid dues"}, "idempotent": False}
    assert blocks_of(user, "action")[0]["request"] == {"method": "PATCH", "path": "/users/4/status", "body": {"status": "INACTIVE"}, "idempotent": False}


def test_holidays_are_added_and_removed() -> None:
    with app(StaffApi()) as c:
        add = ask(c, "add a holiday on 15 August for Independence Day", {"date": "2027-08-15"})
        remove = ask(c, "remove the holiday on 26 January", {"date": "2027-01-26"})
    assert blocks_of(add, "action")[0]["request"]["body"] == {"date": "2027-08-15", "deliveryCycleId": None, "routeId": None, "reasonEn": "Independence Day", "reasonHi": None}
    assert blocks_of(remove, "action")[0]["request"] == {"method": "DELETE", "path": "/masters/non-delivery-dates/2", "body": None, "idempotent": False}


def test_documents_come_as_download_buttons() -> None:
    with app(StaffApi()) as c:
        slips = ask(c, "dispatch slip of AM261202-000001", {"orderNumber": "AM261202-000001"})
        grn = ask(c, "download GRN pdf for today", {"date": TODAY})
    assert blocks_of(slips, "document") == [{"type": "document", "kind": "DISPATCH_SLIP", "label": "DS/26-27/0001 · UP42AB1234", "orderId": 1, "slipId": 7, "grnId": None}]
    assert blocks_of(grn, "document")[0]["grnId"] == 9


def test_a_job_outside_the_users_access_is_refused() -> None:
    with app(StaffApi()) as c:
        r = ask(c, "set the price of full cream milk 500 ml to 34 from tomorrow", {"date": TOMORROW}, tools=["orders_summary"])
    assert r["intent"] == "NOT_ALLOWED"

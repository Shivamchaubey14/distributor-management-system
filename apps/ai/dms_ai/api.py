"""The Express API, called as the signed-in user (ADR-19 decision 3).

The user's own access token goes on every call, so the assistant sees exactly
what the user may see: the API's permissions and route scopes apply as they do
on the screens. Nothing here changes data; changes are proposed as actions.
"""

from __future__ import annotations

from typing import Any

import httpx


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(f"{status} {code}: {message}")
        self.status = status
        self.code = code


class Api:
    def __init__(
        self,
        base_url: str,
        user_token: str,
        request_id: str = "",
        lang: str = "en",
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        headers = {
            "Authorization": f"Bearer {user_token}",
            "X-Requested-With": "dms",
            "Accept-Language": lang,
        }
        if request_id:
            headers["X-Request-Id"] = request_id
        self._client = httpx.AsyncClient(base_url=base_url, headers=headers, timeout=30, transport=transport)
        #: What was read, for the reply's trace.
        self.calls: list[str] = []

    async def _get(self, path: str, params: dict[str, Any] | None) -> dict[str, Any]:
        clean = {k: v for k, v in (params or {}).items() if v is not None}
        self.calls.append(path)
        try:
            res = await self._client.get(path, params=clean)
        except httpx.HTTPError as err:
            raise ApiError(503, "SERVICE_UNAVAILABLE", str(err)) from err
        try:
            body = res.json()
        except ValueError:
            body = {}
        if res.status_code >= 400:
            error = body.get("error", {}) if isinstance(body, dict) else {}
            raise ApiError(res.status_code, error.get("code", "ERROR"), error.get("message", ""))
        return body

    async def get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        return (await self._get(path, params)).get("data")

    async def get_all(self, path: str, params: dict[str, Any] | None = None, max_pages: int = 10) -> list[Any]:
        """Every row of a paged list (up to max_pages of 100)."""
        rows: list[Any] = []
        page = 1
        while page <= max_pages:
            body = await self._get(path, {**(params or {}), "page": page, "pageSize": 100})
            rows.extend(body.get("data") or [])
            meta = body.get("meta") or {}
            if page * 100 >= int(meta.get("total", 0)):
                break
            page += 1
        return rows

    async def aclose(self) -> None:
        await self._client.aclose()

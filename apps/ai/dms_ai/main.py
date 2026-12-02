"""The AI service (ADR-19): a small HTTP service only the Express API calls.

POST /v1/messages   the API's request (question, hints, user, the user's token)
                    -> the reply in the contract's shape (packages/contracts
                    assistant.ts assistantReplySchema).
GET  /health        whether Ollama answers and has the model.

Run: uvicorn dms_ai.main:create_app --factory --host 127.0.0.1 --port 8100
"""

from __future__ import annotations

import hmac
import logging
import time
import uuid
from contextlib import asynccontextmanager
from typing import Any

import json

from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .api import Api
from .config import Settings, load_settings
from .graph import Assistant
from .llm import Llm, OllamaLlm
from .words import Words

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("dms_ai")


class UserIn(BaseModel):
    id: int
    name: str
    type: str
    permissions: list[str] = []
    tools: list[str] = []


class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    conversationId: str | None = None
    today: str
    lang: str = "en"
    user: UserIn
    hints: dict[str, Any] = {}


class Conversations:
    """The last few turns of each conversation, kept for an hour, so follow-ups ("and tomorrow?") work.

    In this process only: for tests and a single development service."""

    def __init__(self, ttl_s: int = 3600, keep: int = 6):
        self.ttl_s, self.keep = ttl_s, keep
        self._data: dict[str, tuple[float, int, list[dict[str, str]]]] = {}

    async def get(self, cid: str, user_id: int) -> list[dict[str, str]]:
        hit = self._data.get(cid)
        # A conversation belongs to the user who started it.
        if not hit or hit[1] != user_id or time.time() - hit[0] > self.ttl_s:
            return []
        return hit[2]

    async def add(self, cid: str, user_id: int, turn: dict[str, str]) -> None:
        turns = [*(await self.get(cid, user_id)), turn][-self.keep :]
        self._data[cid] = (time.time(), user_id, turns)
        if len(self._data) > 5000:
            oldest = sorted(self._data.items(), key=lambda kv: kv[1][0])[:1000]
            for k, _ in oldest:
                self._data.pop(k, None)

    async def aclose(self) -> None:
        return None


class RedisConversations(Conversations):
    """The same, kept in Redis (REDIS_URL): survives a restart, shared by every copy of the service.

    One key per conversation (dms:ai:conv:<id>), expiring an hour after the last turn. If Redis
    cannot be reached, follow-ups are simply not remembered; the answer itself never fails."""

    def __init__(self, url: str, ttl_s: int = 3600, keep: int = 6):
        super().__init__(ttl_s, keep)
        import redis.asyncio as aioredis

        self._r = aioredis.from_url(url, decode_responses=True, socket_timeout=2, socket_connect_timeout=2)

    @staticmethod
    def _key(cid: str) -> str:
        return f"dms:ai:conv:{cid}"

    async def get(self, cid: str, user_id: int) -> list[dict[str, str]]:
        try:
            raw = await self._r.get(self._key(cid))
        except Exception as err:  # noqa: BLE001 - Redis down: no memory, but still an answer
            log.warning("conversation memory unavailable: %s", err)
            return []
        if not raw:
            return []
        data = json.loads(raw)
        return data["turns"] if data.get("user") == user_id else []

    async def add(self, cid: str, user_id: int, turn: dict[str, str]) -> None:
        turns = [*(await self.get(cid, user_id)), turn][-self.keep :]
        try:
            await self._r.set(self._key(cid), json.dumps({"user": user_id, "turns": turns}), ex=self.ttl_s)
        except Exception as err:  # noqa: BLE001
            log.warning("conversation memory unavailable: %s", err)

    async def aclose(self) -> None:
        await self._r.aclose()


def create_app(settings: Settings | None = None, llm: Llm | None = None, transport: Any = None) -> FastAPI:
    cfg = settings or load_settings()
    state: dict[str, Any] = {}

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        state["llm"] = llm or OllamaLlm(
            cfg.ollama_url, cfg.model, cfg.llm_timeout_s, keep_alive=cfg.keep_alive
        )
        yield
        close = getattr(state["llm"], "aclose", None)
        if close:
            await close()
        await conversations.aclose()

    app = FastAPI(title="Shwetdhara AI service", lifespan=lifespan, docs_url=None, redoc_url=None)
    conversations: Conversations = RedisConversations(cfg.redis_url) if cfg.redis_url else Conversations()

    def check(authorization: str | None) -> None:
        expected = f"Bearer {cfg.service_token}"
        if not authorization or not hmac.compare_digest(authorization.encode(), expected.encode()):
            raise HTTPException(status_code=401, detail="Only the API may call this service")

    @app.get("/health")
    async def health() -> dict[str, Any]:
        model = state.get("llm")
        ready = bool(model) and await getattr(model, "ready", _false)()
        return {"status": "ok", "model": cfg.model, "modelReady": ready}

    async def prepare(body: MessageIn, authorization: str | None, x_user_token: str | None, x_request_id: str | None):
        check(authorization)
        if not x_user_token:
            raise HTTPException(status_code=400, detail="X-User-Token is required")
        # Written in Hindi script: answered in Hindi, whatever the app is set to.
        lang = "hi" if body.lang == "hi" or any("ऀ" <= ch <= "ॿ" for ch in body.text) else "en"
        cid = body.conversationId or f"conv_{uuid.uuid4().hex[:12]}"

        def api_factory() -> Api:
            return Api(cfg.api_url, x_user_token, x_request_id or "", lang, transport)

        assistant = Assistant(state["llm"], api_factory, cfg.compose_hindi, cfg.compose_english)
        start = {
            "text": body.text,
            "lang": lang,
            "today": body.today,
            "hints": body.hints,
            "user": body.user.model_dump(),
            "history": await conversations.get(cid, body.user.id),
        }
        return assistant, start, lang, cid

    async def finish(body: MessageIn, out: dict[str, Any], lang: str, cid: str, started: float) -> dict[str, Any]:
        result = out["result"]
        await conversations.add(cid, body.user.id, {"text": body.text, "tool": out["tool"], "date": (out.get("hints") or {}).get("date") or "", "distributor": (out.get("ask") or {}).get("distributor") or ""})
        blocks = [{"type": "text", "text": out["opening"]}, *result.blocks]
        # Asked for Excel: the first table with a file name downloads at once (as in the demo).
        if body.hints.get("wantsExcel"):
            for b in blocks:
                if b["type"] == "table" and b.get("fileName"):
                    b["download"] = True
                    break
        w = Words(lang)
        took = time.perf_counter() - started
        trace = [*out["trace"], {"step": w("Time", "समय"), "detail": f"{took:.1f} s"}]
        log.info("answered %s (%s) in %.1fs", result.intent, out["understood_by"], took)
        return {
            "conversationId": cid,
            "messageId": f"msg_{uuid.uuid4().hex[:12]}",
            "intent": result.intent,
            "blocks": blocks,
            "trace": trace,
            "suggestions": result.suggestions[:4],
            "engine": f"{cfg.model} (local)"
            if out.get("model_used")
            else w("built-in rules (model not reachable)", "बिल्ट-इन नियम (मॉडल उपलब्ध नहीं)")
            if out.get("model_tried")
            else w("built-in rules and fixed wording", "बिल्ट-इन नियम और तय शब्द"),
        }

    @app.post("/v1/messages")
    async def messages(
        body: MessageIn,
        authorization: str | None = Header(default=None),
        x_user_token: str | None = Header(default=None),
        x_request_id: str | None = Header(default=None),
    ) -> dict[str, Any]:
        assistant, start, lang, cid = await prepare(body, authorization, x_user_token, x_request_id)
        started = time.perf_counter()
        out = await assistant.graph.ainvoke(start)
        return await finish(body, out, lang, cid, started)

    @app.post("/v1/messages/stream")
    async def messages_stream(
        body: MessageIn,
        authorization: str | None = Header(default=None),
        x_user_token: str | None = Header(default=None),
        x_request_id: str | None = Header(default=None),
    ) -> StreamingResponse:
        """The same answer as Server-Sent Events: steps, the text as it is written, then the reply."""
        assistant, start, lang, cid = await prepare(body, authorization, x_user_token, x_request_id)

        async def events():
            started = time.perf_counter()
            out: dict[str, Any] = {}
            try:
                async for mode, chunk in assistant.graph.astream({**start, "streaming": True}, stream_mode=["custom", "values"]):
                    if mode == "custom":
                        yield sse(chunk)
                    else:
                        out = chunk
                yield sse({"type": "reply", "reply": await finish(body, out, lang, cid, started)})
            except Exception:  # noqa: BLE001 - the client must hear that the answer stopped
                log.exception("streamed answer failed")
                w = Words(lang)
                yield sse({"type": "error", "code": "SERVICE_UNAVAILABLE", "message": w("The answer stopped part way. Please ask again.", "जवाब बीच में रुक गया। कृपया फिर पूछें।")})

        return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    return app


def sse(data: dict[str, Any]) -> str:
    return "data: " + json.dumps(data, ensure_ascii=False) + "\n\n"


async def _false() -> bool:
    return False

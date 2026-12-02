"""The local model, through Ollama's chat API (ADR-19: Qwen3 on the dairy's server).

Two uses only: reading a question into a tool and its details (JSON constrained
by a schema), and wording a short answer from facts the tools found. Every
failure returns None, so the caller falls back to the built-in rules or the
fixed wording: the assistant keeps answering when the model is slow or down.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any, AsyncIterator, Protocol

import httpx

log = logging.getLogger("dms_ai.llm")

_THINK = re.compile(r"<think>.*?</think>", re.S)


class Llm(Protocol):
    name: str

    async def json(self, system: str, messages: list[dict[str, str]], schema: dict[str, Any]) -> dict[str, Any] | None: ...

    async def text(self, system: str, messages: list[dict[str, str]]) -> str | None: ...

    def stream(self, system: str, messages: list[dict[str, str]]) -> AsyncIterator[str]: ...


class OllamaLlm:
    def __init__(
        self,
        url: str,
        model: str,
        timeout_s: float,
        transport: httpx.AsyncBaseTransport | None = None,
        keep_alive: str = "30m",
    ):
        self.name = model
        self._keep_alive = keep_alive
        self._client = httpx.AsyncClient(base_url=url, timeout=timeout_s, transport=transport)

    async def _chat(
        self,
        system: str,
        messages: list[dict[str, str]],
        fmt: dict[str, Any] | None,
        temperature: float,
    ) -> str | None:
        body: dict[str, Any] = {
            "model": self.name,
            "stream": False,
            # Qwen3 thinks aloud by default: slow on a CPU and not needed here.
            "think": False,
            "keep_alive": self._keep_alive,
            "messages": [{"role": "system", "content": system}, *messages],
            "options": {"temperature": temperature, "num_ctx": 4096},
        }
        if fmt is not None:
            body["format"] = fmt
        try:
            res = await self._client.post("/api/chat", json=body)
            res.raise_for_status()
            content = res.json().get("message", {}).get("content")
        except (httpx.HTTPError, ValueError) as err:
            log.warning("model call failed: %s", err)
            return None
        if not isinstance(content, str):
            return None
        return _THINK.sub("", content).strip()

    async def json(self, system: str, messages: list[dict[str, str]], schema: dict[str, Any]) -> dict[str, Any] | None:
        content = await self._chat(system, messages, schema, 0.0)
        if not content:
            return None
        try:
            value = json.loads(content)
        except ValueError:
            log.warning("model returned invalid JSON")
            return None
        return value if isinstance(value, dict) else None

    async def text(self, system: str, messages: list[dict[str, str]]) -> str | None:
        content = await self._chat(system, messages, None, 0.3)
        return content or None

    async def stream(self, system: str, messages: list[dict[str, str]]) -> AsyncIterator[str]:
        """The answer piece by piece as the model writes it; nothing on failure."""
        body: dict[str, Any] = {
            "model": self.name,
            "stream": True,
            "think": False,
            "keep_alive": self._keep_alive,
            "messages": [{"role": "system", "content": system}, *messages],
            "options": {"temperature": 0.3, "num_ctx": 4096},
        }
        try:
            async with self._client.stream("POST", "/api/chat", json=body) as res:
                res.raise_for_status()
                async for line in res.aiter_lines():
                    if not line.strip():
                        continue
                    try:
                        chunk = json.loads(line)
                    except ValueError:
                        continue
                    piece = chunk.get("message", {}).get("content") or ""
                    if piece:
                        yield piece
                    if chunk.get("done"):
                        break
        except httpx.HTTPError as err:
            log.warning("model stream failed: %s", err)

    async def ready(self) -> bool:
        """Ollama answers and has the model pulled."""
        try:
            res = await self._client.get("/api/tags", timeout=5)
            res.raise_for_status()
            names = {m.get("name") for m in res.json().get("models", [])}
        except (httpx.HTTPError, ValueError):
            return False
        return self.name in names or f"{self.name}:latest" in names

    async def aclose(self) -> None:
        await self._client.aclose()

"""Settings, from the environment or apps/ai/.env (never committed)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _load_dotenv(path: Path) -> None:
    """A minimal .env reader: KEY=value lines; the real environment wins."""
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def _flag(name: str, default: bool) -> bool:
    return os.environ.get(name, str(default)).strip().lower() in ("1", "true", "yes", "on")


@dataclass(frozen=True)
class Settings:
    #: The Express API the tools call, as the signed-in user.
    api_url: str
    #: Ollama on this server (ADR-19: the model never leaves the dairy's server).
    ollama_url: str
    model: str
    #: Shared with the API (AI_SERVICE_TOKEN there): only the API may call this service.
    service_token: str
    llm_timeout_s: float
    #: Let the model word Hindi answers. Small models write weak Hindi, so off by
    #: default: Hindi answers then use the fixed bilingual wording.
    compose_hindi: bool
    #: Let the model word English answers. Off: the fixed wording, at once (a CPU model
    #: adds seconds to every answer); the model then only reads questions the rules cannot.
    compose_english: bool = False
    #: Where conversations are kept (the API's Redis), so follow-ups survive a restart and
    #: work with more than one service; without it they are kept in this process only.
    redis_url: str | None = None
    #: How long Ollama keeps the model in memory after a question. Long on the
    #: server (answers stay quick); short on a small laptop, where the memory is
    #: needed by everything else (Docker's Redis was paged out under qwen3:4b).
    keep_alive: str = "30m"


def load_settings() -> Settings:
    _load_dotenv(Path(__file__).resolve().parent.parent / ".env")
    token = os.environ.get("AI_SERVICE_TOKEN", "")
    if len(token) < 32:
        raise RuntimeError(
            "AI_SERVICE_TOKEN must be set (at least 32 characters), the same value as in apps/api/.env"
        )
    return Settings(
        api_url=os.environ.get("DMS_API_URL", "http://127.0.0.1:4000/api/v1").rstrip("/"),
        ollama_url=os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/"),
        model=os.environ.get("AI_MODEL", "qwen3:1.7b"),
        service_token=token,
        llm_timeout_s=float(os.environ.get("AI_LLM_TIMEOUT", "90")),
        compose_hindi=_flag("AI_COMPOSE_HINDI", False),
        compose_english=_flag("AI_COMPOSE_ENGLISH", False),
        redis_url=os.environ.get("REDIS_URL") or None,
        keep_alive=os.environ.get("AI_KEEP_ALIVE", "30m"),
    )

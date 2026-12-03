"""Every question in the question bank reaches the tool that must answer it.

The bank (question_bank.json) lists the kinds of questions staff ask, in
English, Hindi and Hinglish. Each is read by the assistant's understanding
step with the shared rules' hints the API would send (question_hints.json,
made by `pnpm --filter @dms/api assistant:hints`) and no model: the rules
alone must route them, so answers come in a second and do not depend on the
small model guessing right.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import pytest

from dms_ai import graph
from dms_ai.graph import Assistant

HERE = Path(__file__).parent
BANK = json.loads((HERE / "question_bank.json").read_text(encoding="utf-8"))
HINTS: dict[str, dict[str, Any]] = json.loads((HERE / "question_hints.json").read_text(encoding="utf-8"))

CASES = [(m["module"], *q) for m in BANK["modules"] for q in m["questions"]]


def understand(text: str, monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    monkeypatch.setattr(graph, "get_stream_writer", lambda: (lambda _e: None))  # no stream in a unit test
    a = Assistant(None, lambda: None)
    lang = "hi" if any("ऀ" <= ch <= "ॿ" for ch in text) else "en"
    state = {"text": text, "lang": lang, "today": "2026-12-01", "hints": HINTS[text], "history": [], "user": {}}
    return asyncio.run(a.understand(state))  # type: ignore[arg-type]


def test_the_hints_are_up_to_date() -> None:
    missing = [q for _, q, *_ in CASES if q not in HINTS]
    assert not missing, f"run `pnpm --filter @dms/api assistant:hints`; missing: {missing[:3]}"


@pytest.mark.parametrize(("module", "question", "tool", "status"), [(m, q, t, s[0] if s else None) for m, q, t, *s in CASES], ids=[q[:50] for _, q, *_ in CASES])
def test_routes(module: str, question: str, tool: str, status: str | None, monkeypatch: pytest.MonkeyPatch) -> None:
    out = understand(question, monkeypatch)
    assert out["tool"] == tool, f"[{module}] {question!r} went to {out['tool']}"
    if status:
        assert out["ask"].get("status") == status, f"{question!r}: status {out['ask'].get('status')}"

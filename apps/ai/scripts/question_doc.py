"""Write docs/ASSISTANT_QUESTIONS.md from the question bank (tests/question_bank.json).

    .venv/Scripts/python scripts/question_doc.py

The bank is the single source: the routing test runs the same questions, so
the document never lists a question the assistant does not answer as stated.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE.parent))

from dms_ai.graph import TOOL_GUIDE  # noqa: E402
from dms_ai.router import SUBJECTS  # noqa: E402

PERMISSION = {
    t["name"]: t["permission"]
    for t in json.loads(
        # The tool list with permissions, read from the contracts source (no TypeScript needed).
        "["
        + ",".join(
            json.dumps({"name": line.split("'")[1], "permission": line.split("permission: '")[1].split("'")[0]})
            for line in (ROOT / "packages/contracts/src/assistant.ts").read_text(encoding="utf-8").splitlines()
            if line.strip().startswith("{ name: '") and "permission: '" in line
        )
        + "]"
    )
}

EXTRA = {
    "small_talk": "thanks, praise or a greeting: a short friendly reply",
    "help": "what the assistant can do",
}


def main() -> None:
    bank = json.loads((HERE.parent / "tests/question_bank.json").read_text(encoding="utf-8"))
    total = sum(len(m["questions"]) for m in bank["modules"])
    out = [
        "# What staff can ask the assistant",
        "",
        "Every kind of question the AI assistant answers, by module, in English, Hindi and Hinglish (Hindi in Latin",
        "letters), with the tool that answers it. This file is generated from",
        "`apps/ai/tests/question_bank.json` by `apps/ai/scripts/question_doc.py`; the routing test",
        f"(`apps/ai/tests/test_question_bank.py`) checks that all {total} questions reach their tool through the rules",
        "alone, without the model, so they are answered in about a second.",
        "",
        "Add a question to the bank whenever one is answered wrongly, fix the routing until the test passes, and",
        "run `pnpm --filter @dms/api assistant:hints` (the shared rules' reading of each question) and this script.",
        "",
        "## How a question is routed",
        "",
        "1. **Thanks, greetings, \"ok\"**: a short reply.",
        "2. **A change** (confirm, cancel, keep ordering open, mark unavailable, record a payment), **an order number**",
        "   or **a message to write**: the shared rules (`packages/domain`), which recognise these precisely. A question",
        "   that only *asks* about such things (\"kitne orders confirm hue?\", \"is the window open?\") is not a change.",
        "3. **How to do something, who may, what a feature means** (\"how do I…\", \"who can…\", \"what is the cutoff?\"):",
        "   the guide, written from the documented workflows.",
        "4. **Otherwise, what the question is about** (`apps/ai/dms_ai/router.py`): every subject named is found, and",
        "   the first in this order wins, so the specific thing asked about beats the context it is asked in",
        "   (\"how many **products** … while ordering\" is about products, not orders):",
        "",
    ]
    out += [f"   {i}. `{tool}`" for i, (tool, _) in enumerate(SUBJECTS, 1)]
    out += [
        "",
        "5. **Nothing recognised**: the model reads the question (slower), then the conversation so far.",
        "",
        "Every tool reads the API as the person asking, so their own permissions and routes apply; the permission",
        "each tool needs is listed below. Changes are only proposed: nothing happens until the person presses Confirm.",
        "",
        "## Tools",
        "",
        "| Tool | Answers | Needs |",
        "| --- | --- | --- |",
    ]
    for tool, why in {**TOOL_GUIDE, **EXTRA}.items():
        out.append(f"| `{tool}` | {why} | {('`' + PERMISSION[tool] + '`') if tool in PERMISSION else 'anyone'} |")
    out += ["", "## Questions by module", ""]
    for m in bank["modules"]:
        out += [f"### {m['module']}", "", "| Question | Answered by |", "| --- | --- |"]
        for q, tool, *status in m["questions"]:
            extra = f" ({status[0].lower()})" if status else ""
            out.append(f"| {q.replace('|', '/')} | `{tool}`{extra} |")
        out.append("")
    (ROOT / "docs/ASSISTANT_QUESTIONS.md").write_text("\n".join(out), encoding="utf-8")
    print(f"docs/ASSISTANT_QUESTIONS.md: {total} questions in {len(bank['modules'])} modules")


if __name__ == "__main__":
    main()

"""The assistant's reasoning, as a LangGraph graph (ADR-19 decision 2):

    understand -> run -> compose

understand  The model reads the question into a tool and its details (JSON
            constrained by a schema). The shared rules' guess (from the API's
            hints) guides it, and stands in when the model is unsure or down.
run         The user's permission for the tool is checked, then the tool reads
            the API as the user and builds the blocks.
compose     The model words the opening sentence from the tool's facts. Every
            number it writes must be in the facts; otherwise, and for Hindi on
            a small model, the fixed wording is used.
"""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Any, TypedDict

from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph

from .api import Api, ApiError
from .llm import Llm
from .guide import TOPIC_IDS, find_topic
from .info_tools import INFO_GUIDE, INFO_TOOLS
from .insight_tools import INSIGHT_GUIDE, INSIGHT_READING, INSIGHT_TOOLS
from .more_tools import MORE_TOOLS
from .my_tools import MY_GUIDE, MY_TOOLS, MY_WRITES, route_mine
from .staff_jobs import STAFF_JOB_GUIDE, STAFF_JOB_WRITES, STAFF_JOBS, route_staff_job
from .router import route
from .tools import TOOLS as BASE_TOOLS
from .tools import WRITE_TOOLS, Ctx, Result, api_failure
from .words import Words

log = logging.getLogger("dms_ai.graph")

#: What each tool is for, as the model is told.
TOOL_GUIDE = {
    "orders_summary": "how many orders / list or value of orders for a day, optionally one distributor's",
    "order_status": "the status or details of one order, named by its number (like AM261202-000001)",
    "demand_sheet": "the demand / loading / dispatch sheet: how much of each product to send",
    "not_ordered": "which distributors have not ordered yet",
    "distributors_list": "the list or count of distributors",
    "product_price": "the price or rate of a product",
    "sales_report": "sales or revenue over a period (week, month, last N days)",
    "top_products": "best-selling products",
    "stock_register": "stock in hand",
    "grn_list": "goods received (GRN, trucks)",
    "dues": "outstanding, dues, who owes money, credit and balances of all distributors",
    "distributor_account": "one distributor's account or statement",
    "confirm_orders": "confirm submitted orders (a change)",
    "cancel_order": "cancel one order (a change)",
    "keep_window_open": "keep ordering open / extend the window for a distributor (a change)",
    "product_availability": "mark a product available or unavailable / out of stock (a change)",
    "record_payment": "record a payment received (a change)",
    "draft_message": "write or draft a message, reminder or notice for distributors",
    "crates": "crates held by distributors or a distributor's shops",
    "retailers": "retailers / shops: how many, list, a distributor's shops",
    **INFO_GUIDE,
    **INSIGHT_GUIDE,
    **STAFF_JOB_GUIDE,
    "app_guide": "how the system works: how to do something, what a status or rule means, who can do what",
    "help": "greetings, or what the assistant can do",
}

EXAMPLES = [
    ("what is my stock summary", "stock_register", None, None),
    ("outstanding and credit details", "dues", None, None),
    ("how many crates does Govind have", "crates", "Govind", None),
    ("how do I change an order after placing it?", "app_guide", None, None),
    ("How many orders for tomorrow?", "orders_summary", None, None),
    ("kal ke order kitne hain", "orders_summary", None, None),
    ("Govind ke aaj ke order dikhao", "orders_summary", "Govind", None),
    ("What is the status of AM261202-000004?", "order_status", None, None),
    ("loading sheet for tomorrow", "demand_sheet", None, None),
    ("kisne abhi tak order nahi kiya", "not_ordered", None, None),
    ("keep ordering open for Shiv Shakti till 7 pm because the van broke down", "keep_window_open", "Shiv Shakti", None),
    ("toned milk 500 ml is out of stock today", "product_availability", None, "toned milk 500 ml"),
    ("what's the rate of paneer?", "product_price", None, "paneer"),
    ("write a notice that tomorrow's delivery will be one hour late", "draft_message", None, None),
    ("what are the non delivery days?", "non_delivery_days", None, None),
    ("delivery kis time hoti hai", "delivery_cycles", None, None),
    ("which products are unavailable", "products_list", None, None),
    ("koi naya distributor apply kiya hai?", "pending_registrations", None, None),
]

TOOLS = {**BASE_TOOLS, **MORE_TOOLS, **INFO_TOOLS, **INSIGHT_TOOLS, **MY_TOOLS, **STAFF_JOBS}

STATUSES = ["SUBMITTED", "CONFIRMED", "PROCESSING", "DISPATCHED", "DELIVERED", "CANCELLED", "REJECTED", "ACTIVE", "PENDING_APPROVAL", "SUSPENDED", "INACTIVE"]

SCHEMA = {
    "type": "object",
    "properties": {
        "tool": {"type": "string", "enum": [*TOOL_GUIDE.keys(), "unknown"]},
        "distributor": {"type": ["string", "null"]},
        "product": {"type": ["string", "null"]},
        "status": {"type": ["string", "null"], "enum": [*STATUSES, None]},
        "topic": {"type": ["string", "null"], "enum": [*TOPIC_IDS, None]},
    },
    "required": ["tool", "distributor", "product", "status", "topic"],
}


def _system_prompt() -> str:
    tools = "\n".join(f"- {name}: {why}" for name, why in TOOL_GUIDE.items())
    examples = "\n".join(
        f'"{q}" -> {{"tool": "{t}", "distributor": {_j(d)}, "product": {_j(p)}, "status": null, "topic": {_j("change_order" if t == "app_guide" else None)}}}' for q, t, d, p in EXAMPLES
    )
    return (
        "You route messages for the assistant of Shwetdhara Dairy's distributor management system. "
        "Staff write in English, Hindi or Hinglish. Pick the ONE tool that answers the latest message.\n"
        f"Tools:\n{tools}\n"
        '- unknown: nothing above fits.\n'
        "Also copy out the distributor's name and the product's name exactly as written (null when none), "
        "and an order or distributor status if one is asked for. For app_guide, also pick the topic "
        f"({', '.join(TOPIC_IDS)}); otherwise topic is null.\n"
        "A short follow-up (\"and tomorrow?\", \"in Excel\") continues the previous question's tool.\n"
        f"Examples:\n{examples}\n"
        "Answer with JSON only."
    )


def _j(v: str | None) -> str:
    return "null" if v is None else f'"{v}"'


class State(TypedDict, total=False):
    text: str
    lang: str
    today: str
    hints: dict[str, Any]
    user: dict[str, Any]
    history: list[dict[str, str]]
    tool: str
    ask: dict[str, Any]
    understood_by: str
    result: Result
    opening: str
    trace: list[dict[str, str]]
    model_used: bool
    #: Answering over the stream: fixed wording is typed out at reading pace.
    streaming: bool
    #: The model was asked (if it was asked and never answered, it is not reachable).
    model_tried: bool


NUMBER = re.compile(r"\d[\d,]*(?:\.\d+)?")


def numbers_in(text: str) -> set[str]:
    return {n.replace(",", "").rstrip(".") for n in NUMBER.findall(text)}


#: The model talking about its instructions instead of answering.
META = re.compile(r"\b(facts?|provided|information given|as an ai|i don't have|i do not have)\b", re.I)


def faithful(text: str, source: str) -> bool:
    """A worded answer is kept only if every number in it is in the source and it answers rather than talks about itself."""
    return len(text) < 400 and numbers_in(text) <= numbers_in(source) and not META.search(text)


class Assistant:
    def __init__(self, llm: Llm | None, api_factory: Any, compose_hindi: bool = False, compose_english: bool = True):
        self.llm = llm
        self.api_factory = api_factory
        self.compose_hindi = compose_hindi
        #: Off, every answer uses the fixed wording at once: no model call after the tool.
        self.compose_english = compose_english
        g = StateGraph(State)
        g.add_node("understand", self.understand)
        g.add_node("run", self.run)
        g.add_node("compose", self.compose)
        g.add_edge(START, "understand")
        g.add_edge("understand", "run")
        g.add_edge("run", "compose")
        g.add_edge("compose", END)
        self.graph = g.compile()

    # --- understand -------------------------------------------------------------------
    async def understand(self, s: State) -> State:
        w = Words(s["lang"])
        get_stream_writer()({"type": "status", "text": w("Understanding your question…", "आपका सवाल समझ रहा हूँ…")})
        hints = s["hints"]
        if s["user"].get("type") == "DISTRIBUTOR":
            return await self.understand_mine(s, w)
        rules_tool = hints.get("rulesTool")
        # "Bahut achhe", "thank you", "ok": a reply to the last answer, not a new question.
        if len(s["text"]) <= 60 and SMALL_TALK.match(s["text"].strip()):
            trace = [{"step": w("Understood", "समझा"), "detail": w("thanks or a greeting", "धन्यवाद या अभिवादन")}]
            return {"tool": "small_talk", "ask": {}, "hints": hints, "understood_by": "rules", "trace": trace, "model_used": False, "model_tried": False}
        # What the question is about decides (router.py): every subject it names is found, and the
        # one it asks about wins ("how many products … while ordering" is about products). Changes,
        # order numbers and messages stay with the shared rules; "how do I…" goes to the guide.
        routed = route(s["text"], rules_tool)
        if routed:
            rules_tool = routed.tool
        # DEC-074: a staff job named in so many words (an order's step, a price, a status, a holiday, a document).
        job = route_staff_job(s["text"])
        if job:
            rules_tool = job
        previous = next((h["tool"] for h in reversed(s.get("history", [])) if h.get("tool") and h["tool"] != "small_talk"), None)
        # "Excel mein do", "in Excel please": the last answer again, as a file (same date).
        if hints.get("wantsExcel") and not rules_tool and previous and len(s["text"]) <= 40:
            rules_tool = previous
            last = next(h for h in reversed(s.get("history", [])) if h.get("tool") == previous)
            if not hints.get("date") and last.get("date"):
                hints = {**hints, "date": last["date"]}
        answer = None
        # When the shared rules recognise the question, they decide: on a CPU the model needs
        # 20 seconds or more to read it. The model reads what the rules cannot.
        # "What can you do?" named plainly is clear too; only the shared rules' broad "help" guess is not.
        clear = bool(rules_tool) and (rules_tool != "help" or bool(routed and routed.tool == "help"))
        if self.llm is not None and not clear:
            messages: list[dict[str, str]] = []
            for h in s.get("history", [])[-3:]:
                messages.append({"role": "user", "content": h["text"]})
                messages.append({"role": "assistant", "content": f'{{"tool": "{h.get("tool", "unknown")}"}}'})
            hint = f"\n(Keyword rules suggest: {rules_tool})" if rules_tool else ""
            messages.append({"role": "user", "content": s["text"] + hint})
            answer = await self.llm.json(_system_prompt(), messages, SCHEMA)
        tool = answer.get("tool") if answer else None
        by = "model"
        if tool not in TOOLS:
            tool = None
        # The rules' write patterns are precise; a change is never guessed into a question or the reverse.
        # DEC-074: the model never guesses a change the words didn't name.
        if tool in STAFF_JOB_WRITES and tool != rules_tool:
            tool = None
        if (rules_tool in WRITE_TOOLS or rules_tool in STAFF_JOB_WRITES) and tool != rules_tool:
            tool, by = rules_tool, "rules"
        if tool in (None, "help") and rules_tool and rules_tool != "help":
            tool, by = rules_tool, "rules"
        extra = extra_rules(s["text"])
        if tool in (None, "help") and not rules_tool and extra:
            tool, by = extra, "rules"
        if tool is None and previous and not rules_tool:
            tool, by = previous, "conversation"
            # A follow-up keeps what the last question was about unless it names something new.
            last = next(h for h in reversed(s.get("history", [])) if h.get("tool") == previous)
            if not hints.get("date") and last.get("date"):
                hints = {**hints, "date": last["date"]}
        if tool is None:
            # Nothing else fits: a question about how the system works, else what I can do.
            tool, by = (rules_tool or ("app_guide" if find_topic(s["text"]) else "help")), "rules"
        ask = {
            "distributor": (answer or {}).get("distributor") or None,
            "product": (answer or {}).get("product") or None,
            "status": (answer or {}).get("status") or (routed.status if routed and routed.tool == tool else None),
            "topic": (answer or {}).get("topic") or None,
        }
        if not ask["product"] and tool in ("product_price", "product_availability", "draft_message"):
            ask["product"] = _after(s["text"], ("rate of", "price of", "mark", "of"))
        trace = [{"step": w("Understood", "समझा"), "detail": f"{tool} ({w('by the model', 'मॉडल से') if by == 'model' else w('by the rules', 'नियमों से') if by == 'rules' else w('from the conversation', 'बातचीत से')})"}]
        return {"tool": tool, "ask": ask, "hints": hints, "understood_by": by, "trace": trace, "model_used": answer is not None, "model_tried": self.llm is not None and not clear}

    async def understand_mine(self, s: State, w: Words) -> State:
        """DEC-074: a distributor's question, about their own orders, account, slips and crates."""
        text = s["text"]
        if len(text) <= 60 and SMALL_TALK.match(text.strip()):
            trace = [{"step": w("Understood", "समझा"), "detail": w("thanks or a greeting", "धन्यवाद या अभिवादन")}]
            return {"tool": "small_talk", "ask": {}, "understood_by": "rules", "trace": trace, "model_used": False, "model_tried": False}
        tool = route_mine(text, s["hints"])
        by = "rules"
        previous = next((h["tool"] for h in reversed(s.get("history", [])) if h.get("tool") in MY_GUIDE), None)
        answer = None
        if tool is None and self.llm is not None:
            guide = "\n".join(f"- {n}: {why}" for n, why in MY_GUIDE.items())
            system = (
                "You route messages for the assistant of Shwetdhara Dairy's distributor app. A distributor writes in "
                "English, Hindi or Hinglish about their own orders, account and deliveries. Pick the ONE tool that "
                f"answers the latest message.\nTools:\n{guide}\n- unknown: nothing above fits.\n"
                "Also copy out a product's name exactly as written (null when none). Answer with JSON only."
            )
            schema = {
                "type": "object",
                "properties": {"tool": {"type": "string", "enum": [*MY_GUIDE.keys(), "unknown"]}, "product": {"type": ["string", "null"]}},
                "required": ["tool", "product"],
            }
            messages: list[dict[str, str]] = []
            for h in s.get("history", [])[-3:]:
                messages.append({"role": "user", "content": h["text"]})
                messages.append({"role": "assistant", "content": f'{{"tool": "{h.get("tool", "unknown")}"}}'})
            messages.append({"role": "user", "content": text})
            answer = await self.llm.json(system, messages, schema)
            picked = (answer or {}).get("tool")
            # A change is never guessed by the model: the distributor names it plainly.
            if picked in MY_GUIDE and picked not in MY_WRITES:
                tool, by = picked, "model"
        if tool is None and previous and previous not in MY_WRITES:
            tool, by = previous, "conversation"
        if tool is None:
            tool = "app_guide" if find_topic(text) else "my_help"
        ask = {"distributor": None, "product": (answer or {}).get("product") or None, "status": None, "topic": None}
        detail = {"model": w("by the model", "मॉडल से"), "rules": w("by the rules", "नियमों से")}.get(by, w("from the conversation", "बातचीत से"))
        trace = [{"step": w("Understood", "समझा"), "detail": f"{tool} ({detail})"}]
        return {"tool": tool, "ask": ask, "understood_by": by, "trace": trace, "model_used": answer is not None, "model_tried": answer is not None}

    # --- run --------------------------------------------------------------------------
    async def run(self, s: State) -> State:
        w = Words(s["lang"])
        trace = list(s["trace"])
        tool = s["tool"]
        if tool not in ("help", "small_talk", "my_help") and tool not in s["user"].get("tools", []):
            trace.append({"step": w("Stopped", "रुका"), "detail": w("not in your access", "आपकी एक्सेस में नहीं")})
            say = w(
                "Your access doesn't include that, so I can't help with it. Ask an administrator if you need it.",
                "आपकी एक्सेस में यह शामिल नहीं है, इसलिए मैं इसमें मदद नहीं कर सकता। ज़रूरत हो तो एडमिनिस्ट्रेटर से पूछें।",
            )
            return {"result": Result("NOT_ALLOWED", say, compose=False), "trace": trace}
        en, hi = READING.get(tool, ("Looking that up…", "जानकारी देख रहा हूँ…"))
        if en:
            get_stream_writer()({"type": "status", "text": w(en, hi)})
        api: Api = self.api_factory()
        ctx = Ctx(api=api, w=w, today=s["today"], text=s["text"], hints=s["hints"], ask=s["ask"], llm=self.llm)
        try:
            result = await TOOLS[tool](ctx)
        except ApiError as err:
            log.warning("tool %s: API said %s", tool, err)
            result = api_failure(ctx, err)
        finally:
            await api.aclose()
        trace.append({"step": w("Tool", "टूल"), "detail": tool})
        if api.calls:
            trace.append({"step": w("Read", "पढ़ा"), "detail": ", ".join(dict.fromkeys(api.calls))})
        return {"result": result, "trace": trace}

    # --- compose ----------------------------------------------------------------------
    def _may_word(self, lang: str) -> bool:
        return self.compose_hindi if lang == "hi" else self.compose_english

    async def compose(self, s: State) -> State:
        r = s["result"]
        w = Words(s["lang"])
        emit = get_stream_writer()
        trace = list(s["trace"])
        opening = r.say
        worded = False
        if r.compose and r.facts and self.llm is not None and self._may_word(s["lang"]):
            language = "Hindi (Devanagari script)" if s["lang"] == "hi" else "English"
            system = (
                "You are the friendly assistant in Shwetdhara Dairy's distributor management app. "
                f"Answer the user's question in {language} in one or two short sentences (under 40 words), "
                "using ONLY the facts given. Never add a number that is not in the facts. No markdown, no lists: "
                "the figures and table are shown under your sentence. If the question is in Hinglish (Hindi in Latin letters), "
                "still answer in plain English. Spell every word correctly, even if the "
                "question has typos (crates, not carates)."
            )
            messages = [{"role": "user", "content": f"Question: {s['text']}\nFacts: {r.facts}"}]
            emit({"type": "status", "text": w("Writing the answer…", "जवाब लिख रहा हूँ…")})
            # The words go out as the model writes them; the whole is checked at the end.
            pieces: list[str] = []
            async for piece in self.llm.stream(system, messages):
                pieces.append(piece)
                emit({"type": "delta", "text": piece})
            text = "".join(pieces).strip()
            if text and faithful(text, r.facts + " " + r.say):
                opening, worded = text, True
            else:
                if text:
                    trace.append({"step": w("Checked", "जाँचा"), "detail": w("the model's wording strayed from the facts; kept the plain answer", "मॉडल का जवाब तथ्यों से हटा; सीधा जवाब रखा")})
                if pieces:
                    emit({"type": "replace", "text": ""})
                await type_out(emit, opening, s.get("streaming", False))
        else:
            await type_out(emit, opening, s.get("streaming", False))
        # The trace is in the user's language: Hindi shows the fixed Hindi sentence.
        found = r.say if s["lang"] == "hi" else (r.facts or r.say)
        trace.append({"step": w("Found", "मिला"), "detail": found[:200]})
        tried = s.get("model_tried", False) or (r.compose and bool(r.facts) and self.llm is not None and self._may_word(s["lang"]))
        return {"opening": opening, "trace": trace, "model_used": s.get("model_used", False) or worded, "model_tried": tried}


#: Thanks, praise, greetings and "ok" on their own (a few words, nothing asked).
SMALL_TALK = re.compile(
    r"^(?:(?:thanks?|thank\s*(?:you|u)|thx|ty|dhanya?wa?a?d|shukriya|bahut|bahot|bohot|very|so|too|much|"
    r"achh?a|achh?e|acha|ache|badhiya|badiya|zabardast|shandar|wah|waah|great|good|nice|cool|awesome|"
    r"excellent|perfect|super|amazing|wonderful|brilliant|well\s*done|job|work|ok|okay|okk?|k|hmm+|"
    r"theek|thik|hai|h|ji|sir|ma'?am|hello|hi|hey|namaste|namaskar|good\s*(?:morning|afternoon|evening)|"
    r"धन्यवाद|शुक्रिया|बहुत|अच्छा|अच्छे|बढ़िया|शानदार|वाह|ठीक|है|जी|नमस्ते|नमस्कार|हाँ|हां|"
    r"[!.,\s🙏👍👌😊🙂❤️]+)[\s!.,🙏👍👌😊🙂❤️]*)+$",
    re.I,
)

EXTRA_RULES: list[tuple[str, re.Pattern[str]]] = [
    # Common spellings and typos: crate, carate, crat, krate, kret; क्रेट, कैरेट (never "create" or "cart").
    ("crates", re.compile(r"\b(c|k)a?ra{1,2}te?s?\b|क्रेट|कैरेट|\bkret\b", re.I)),
    ("retailers", re.compile(r"\bretailers?\b|\bshops?\b|दुकान|रिटेलर|dukan", re.I)),
    ("app_guide", re.compile(r"\bhow (do|can|to|does)\b|\bwhat (is|are|does)\b|\bwhy\b|\bexplain\b|kaise|kyun|कैसे|क्यों|क्या होता|मतलब", re.I)),
]



def extra_rules(text: str) -> str | None:
    """Keyword rules for the tools the shared rules do not know yet (used when the model cannot say)."""
    return next((tool for tool, rx in EXTRA_RULES if rx.search(text)), None)


#: What the assistant is doing while a tool runs (shown live).
READING = {
    "orders_summary": ("Reading the orders…", "ऑर्डर देख रहा हूँ…"),
    "order_status": ("Finding the order…", "ऑर्डर ढूँढ रहा हूँ…"),
    "demand_sheet": ("Adding up the demand…", "डिमांड जोड़ रहा हूँ…"),
    "not_ordered": ("Checking who has ordered…", "देख रहा हूँ किसने ऑर्डर किया…"),
    "distributors_list": ("Reading the distributors…", "वितरक देख रहा हूँ…"),
    "product_price": ("Looking up prices…", "कीमतें देख रहा हूँ…"),
    "sales_report": ("Adding up sales…", "बिक्री जोड़ रहा हूँ…"),
    "top_products": ("Ranking the products…", "उत्पादों की रैंकिंग कर रहा हूँ…"),
    "stock_register": ("Reading the stock…", "स्टॉक देख रहा हूँ…"),
    "grn_list": ("Reading goods received…", "माल प्राप्ति देख रहा हूँ…"),
    "dues": ("Reading the accounts…", "खाते देख रहा हूँ…"),
    "distributor_account": ("Reading the account…", "खाता देख रहा हूँ…"),
    "crates": ("Counting crates…", "क्रेट गिन रहा हूँ…"),
    "retailers": ("Reading the retailers…", "रिटेलर देख रहा हूँ…"),
    "app_guide": ("Looking in the guide…", "गाइड में देख रहा हूँ…"),
    "confirm_orders": ("Preparing the change…", "बदलाव तैयार कर रहा हूँ…"),
    "cancel_order": ("Preparing the change…", "बदलाव तैयार कर रहा हूँ…"),
    "keep_window_open": ("Preparing the change…", "बदलाव तैयार कर रहा हूँ…"),
    "product_availability": ("Preparing the change…", "बदलाव तैयार कर रहा हूँ…"),
    "record_payment": ("Preparing the change…", "बदलाव तैयार कर रहा हूँ…"),
    "draft_message": ("Writing the message…", "संदेश लिख रहा हूँ…"),
    "small_talk": ("", ""),
    "delivery_cycles": ("Reading the delivery cycles…", "डिलीवरी चक्र देख रहा हूँ…"),
    "non_delivery_days": ("Reading the non-delivery days…", "छुट्टी के दिन देख रहा हूँ…"),
    "routes": ("Reading the routes…", "रूट देख रहा हूँ…"),
    "products_list": ("Reading the products…", "उत्पाद देख रहा हूँ…"),
    "categories": ("Reading the categories…", "श्रेणियाँ देख रहा हूँ…"),
    "masters_info": ("Reading the set-up lists…", "सेटअप सूचियाँ देख रहा हूँ…"),
    "order_windows": ("Reading the ordering window…", "ऑर्डर विंडो देख रहा हूँ…"),
    "pending_registrations": ("Reading the applications…", "आवेदन देख रहा हूँ…"),
    "staff_users": ("Reading the staff users…", "स्टाफ़ यूज़र देख रहा हूँ…"),
    "recent_changes": ("Reading the audit log…", "ऑडिट लॉग देख रहा हूँ…"),
    "announcements": ("Reading the announcements…", "सूचनाएँ देख रहा हूँ…"),
    **INSIGHT_READING,
}


async def type_out(emit: Any, text: str, streaming: bool) -> None:
    """Fixed wording goes out a few words at a time, so every answer is seen being written."""
    words = re.findall(r"\S+\s*", text)
    for i in range(0, len(words), 2):
        emit({"type": "delta", "text": "".join(words[i : i + 2])})
        if streaming:
            await asyncio.sleep(0.03)


def _after(text: str, markers: tuple[str, ...]) -> str | None:
    q = text.lower()
    for m in markers:
        i = q.find(m + " ")
        if i >= 0:
            rest = re.split(r"\b(as|because|kyunki|today|tomorrow|aaj|kal|unavailable|available|out of stock)\b", text[i + len(m) + 1 :], flags=re.I)[0]
            rest = rest.strip(" ?.!,")
            return rest or None
    return None

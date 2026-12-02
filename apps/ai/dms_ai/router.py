"""Which tool answers a question, from what the question is about.

The shared keyword rules (packages/domain, sent by the API as hints) take the
first rule that matches, so "how many products are there to choose while
giving an order" went to orders, and words they do not know (utpaad, vitarak,
khata, dukaan) fell through to the model's guess. Here every subject the
question names is found (English, Hindi and Hinglish), and the one it asks
about wins by a fixed priority: the specific thing ("products", "crates",
"outstanding") over the context it is asked in ("while ordering", "of
distributors"). The kind of question matters too: "how do I…" and "who can…"
go to the guide; "kitne orders confirm hue" is a question about orders, not
a request to confirm them.

The question bank (tests/question_bank.json) is the specification: every
question in it must reach its tool through these rules alone.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from .guide import find_topic

I = re.I


@dataclass
class Routed:
    tool: str
    #: An order or distributor status the question asks about, if any.
    status: str | None = None
    why: str = ""


# The kind of question ----------------------------------------------------------------------------

#: How to do something, or who may: the guide explains.
HOW_TO = re.compile(r"\bhow (do|can|to|should|does)\b|\bwho (can|may|is allowed)\b|kaun (kar )?sakta|kaise|कैसे|कौन कर सकता|kya hota hai|क्या होता है|what happens", I)
#: What something is or means ("what is the cutoff?").
DEFINE = re.compile(r"^(what|what's) (is|does) (a|an|the)?\s*\w+(\s\w+)?\??$|\bmeaning\b|\bexplain\b|matlab|मतलब", I)
#: Asking for figures or a list: never a guide question.
DATA = re.compile(
    r"\b(how many|how much|kitn[eai]|kul|total|list|show|dikha\w*|bata\w*|details?|summary|my|mera|meri|hamar\w*|humar\w*|"
    r"today|aaj|kal|tomorrow|yesterday|this (week|month)|status|which|kaun|kis)\b|कितन|कुल|दिखा|बता|आज|कल|सूची",
    I,
)
#: A question rather than an instruction ("kitne orders confirm hue?" asks; "confirm karo" orders).
QUESTION = re.compile(r"^(how many|how much|which|what|when|show|list|kitne|kitna|kitni|kaun|kya)\b|\bkitn[eai]\b.*\b(hue|huye|hain|hai|the|gaye|ho gaye)\b|कितन|कौन|क्या|\?\s*$", I)
IMPERATIVE = re.compile(r"\b(karo|kar do|kariye|kijiye|please|pls|kar dijiye)\b|^(confirm|cancel|mark|record|keep|extend)\b|करो|कर दो|कीजिए", I)
#: A payment being reported: an amount with a word that it came in ("5000 ka payment mila, darj karo").
PAYMENT_IN = re.compile(r"(₹\s?\d|\b\d{2,}\b).{0,40}(payment|paid|bhugtan|भुगतान).{0,40}(mila|aaya|received|darj|record|jama|दर्ज|मिला)|(payment|भुगतान).{0,20}(₹\s?\d|\b\d{2,}\b).{0,40}(mila|darj|record|jama|दर्ज|मिला)", I)


# What the question is about (highest priority first) ---------------------------------------------

SUBJECTS: list[tuple[str, re.Pattern[str]]] = [
    # Today at a glance.
    ("dashboard_today", re.compile(r"dashboard|overview|today'?s summary|summary (of|for) today|aaj ka (haal|saransh|summary|hisaab|kaam)|aaj kya hua|business kaisa|आज का (सारांश|हाल)|डैशबोर्ड", I)),
    # Reports: a breakdown or a trend over a period.
    ("run_report", re.compile(
        r"route[\s-]?wise|by route|रूट\s?वार|distributor[\s-]?wise|by distributor|vitarak[\s-]?wise|product[\s-]?wise|performance|regular(ly|ity)?\b|"
        r"cancel+ed orders? (this|last|in|for|of)\b|rejected orders? (this|last|in)\b|delivery report|deliveries report|short supply|kam supply|"
        r"crate movements?|crate report|cycle summary|cycle[\s-]?wise|order trend|monthly orders?|month[\s-]?wise|daily orders? report|\breports?\b|रिपोर्ट",
        I,
    )),
    # The ordering window and who has ordered.
    ("order_windows", re.compile(
        r"order(ing)? windows?|window (open|close|kab|khul)|ordering (open|close|band)|kab tak order|order kab tak|kab tak (le|de) sakte|when does ordering close|"
        r"ऑर्डर विंडो|kept open|khula rakh(a|e) (gaya|hai)|"
        r"(distributors?|vitarak|वितरक).{0,30}(ne\s.{0,12}order kiya|have ordered|ordered\b|ne\s.{0,12}ऑर्डर किया)",
        I,
    )),
    ("not_ordered", re.compile(r"(not|n't|yet to|haven|without).{0,25}order|no order|order (nahi|nahin) (kiya|lagaya|diya)|(nahi|nahin) .{0,20}order|ऑर्डर नहीं|abhi tak order", I)),
    # Set-up and administration.
    ("non_delivery_days", re.compile(r"non[\s-]?deliver|no[\s-]delivery|holidays?|chh?utt?i|छुट्टी|अवकाश|delivery (nahi|nahin|band)|डिलीवरी नहीं", I)),
    ("pending_registrations", re.compile(r"registrations?|applications?|applicants?|\bappl(y|ied)\b|pending approvals?|waiting for approval|new distributors?|nay[ae] (vitarak|distributors?)|आवेदन|पंजीकरण", I)),
    ("staff_users", re.compile(r"\bstaff\b|\busers?\b|\broles?\b|permissions?|employees?|कर्मचारी|यूज़र|भूमिका", I)),
    ("recent_changes", re.compile(r"audit|activity|recent changes|changed recently|recently changed|who (changed|did)|kisne (kya )?(badla|kiya)|kya badla|history of changes|बदलाव", I)),
    ("announcements", re.compile(r"announcements?|notices? (sent|bheje)|broadcasts?|सूचनाएँ|सूचना भेजी", I)),
    ("masters_info", re.compile(r"crate types?|types? of crates?|crate deposit|deposit|document types?|which documents|kaun se (documents|kagaz)|documents?.{0,30}(need|chahiye|zaroori)|dastavez|दस्तावेज़|\buom\b|units? of measure|measured in|\bunits?\b.{0,20}(measure|naap)|\bmasters?\b|set[\s-]?up lists?", I)),
    ("categories", re.compile(r"categor(y|ies)|श्रेणी|श्रेणियाँ|shreni", I)),
    ("delivery_cycles", re.compile(r"delivery (cycles?|schedule|timings?|time|ka (time|samay))|\bcycles?\b|डिलीवरी चक्र|डिलीवरी (का समय|कब|किस समय)|delivery kab|kitne baje delivery|delivery (kis|kitne) (time|baje|samay)|kis (time|samay) (par |pe )?delivery", I)),
    # Demand: how much to send.
    ("demand_sheet", re.compile(r"demand|loading|dispatch sheet|डिमांड|मांग|maang|bhejna hai|kitna maal (bhej|jaana)|how much of each|kitna .{0,20} bhejna", I)),
    # Money.
    ("distributor_account", re.compile(r"\bkhat[ae]\b|खाता|statement|hisa+b\b|हिसाब|ledger|\baccount (of|for)\b|\w+('s)? account\b", I)),
    ("crates", re.compile(r"\b(c|k)a?ra{1,2}te?s?\b|क्रेट|कैरेट|\bkret\b", I)),
    ("dues", re.compile(r"\bdues?\b|outstanding|\bowe[sd]?\b|owing|unpaid|pending payment|\bbalance\b|baa?kaya|बकाया|udhaa?r|उधार|\bcredit\b|क्रेडिट|payments? (aaya|aaye|received|mila|came)|kitna payment|collection|वसूली", I)),
    ("top_products", re.compile(r"top\s*\d*\s*(selling|products?|items?)|best[\s-]?sell|most (sold|ordered|popular)|sabse (zyada|jyada|adhik) .{0,15}(bik|sell)|सबसे (ज़्यादा|ज्यादा) (बिक|बिकने)|zyada bik", I)),
    ("sales_report", re.compile(r"\bsales?\b|revenue|turnover|\bbikri\b|बिक्री|kamai|कमाई|\bincome\b", I)),
    # Goods.
    ("stock_register", re.compile(r"\bstock\b|inventory|godown|गोदाम|स्टॉक|closing|maal (kitna|hai)|kitna maal", I)),
    ("grn_list", re.compile(r"\bgrn\b|trucks?|goods received|माल प्राप्ति|maal aaya|गाड़ी", I)),
    ("product_price", re.compile(r"price|\brates?\b|\bcosts?\b|\bmrp\b|कीमत|भाव|रेट|\bdaa?m\b|kee?mat", I)),
    # One distributor's details (a name with what is wanted about it).
    ("distributor_details", re.compile(r"mobile|phone|contact|address|\bpata\b|kis route|which route|route par|jankari|जानकारी|मोबाइल|पता|details of|profile", I)),
    ("retailers", re.compile(r"retailers?|\bshops?\b|dukaa?n\w*|दुकान|रिटेलर", I)),
    ("routes", re.compile(r"\broutes?\b|depots?|रूट|डिपो", I)),
    ("products_list", re.compile(r"\bproducts?\b|\bitems?\b|\butpa+d\b|उत्पाद|प्रोडक्ट|\bsku\b|catalogu?e|\bsaa?man\b|सामान", I)),
    # Broad context: orders, then distributors.
    ("orders_summary", re.compile(r"\borders?\b|\bordered\b|ऑर्डर|आर्डर", I)),
    ("distributors_list", re.compile(r"distributors?|vitarak|वितरक|\bagenc(y|ies)\b|dealers?", I)),
    ("help", re.compile(r"\bhelp\b|what can you|\bmadad\b|मदद|क्या कर सकते", I)),
]

#: When both are named, the first is asked about in the context of the second.
_DISTRIBUTOR_DETAIL_WITH = {"routes", "distributors_list"}

ORDER_STATUS: list[tuple[str, re.Pattern[str]]] = [
    ("CANCELLED", re.compile(r"cancel|रद्द", I)),
    ("REJECTED", re.compile(r"reject|अस्वीकार", I)),
    ("DELIVERED", re.compile(r"deliver(ed|\s?ho|\s?hue|\s?hua)|डिलीवर हु|pahunch", I)),
    ("DISPATCHED", re.compile(r"dispatch(ed)?\b(?! sheet)|bhej (diye|diya)|भेजे गए", I)),
    ("CONFIRMED", re.compile(r"confirm|कन्फर्म|पुष्टि", I)),
    ("PROCESSING", re.compile(r"processing|packing|pack ho", I)),
    ("SUBMITTED", re.compile(r"\bpending\b|still waiting|submitted|baaki order|अभी बाकी", I)),
]

DISTRIBUTOR_STATUS: list[tuple[str, re.Pattern[str]]] = [
    ("SUSPENDED", re.compile(r"suspend|निलंबित", I)),
    ("INACTIVE", re.compile(r"inactive|deactivat|निष्क्रिय", I)),
    ("ACTIVE", re.compile(r"\bactive\b|सक्रिय", I)),
]

ORDER_NUMBER = re.compile(r"\b[a-z]{2}\d{6}-\d{3,6}\b", I)

#: Changes the shared rules recognise precisely; kept unless the question is only asking.
WRITES = {"confirm_orders", "cancel_order", "keep_window_open", "product_availability", "record_payment"}


def _status(text: str, table: list[tuple[str, re.Pattern[str]]]) -> str | None:
    return next((code for code, rx in table if rx.search(text)), None)


def route(text: str, rules_tool: str | None) -> Routed | None:
    """The tool for a question, or None when nothing here is sure (the model then reads it)."""
    q = " ".join(text.strip().split())
    # A payment being reported is a change, whichever order the words come in.
    if PAYMENT_IN.search(q):
        return Routed("record_payment", why="a payment received")
    # A precise change, an order number or a message to write: the shared rules know these.
    if rules_tool in WRITES:
        # "Cancelled orders this month", "kitne orders confirm hue": about orders that already were.
        past = bool(re.search(r"cancel+ed|confirmed|cancel hue|confirm hue|रद्द हुए", q, I)) and not ORDER_NUMBER.search(q)
        if rules_tool in ("confirm_orders", "cancel_order") and ((QUESTION.search(q) and not IMPERATIVE.search(q)) or past):
            if any(rx.search(q) for tool, rx in SUBJECTS if tool == "run_report"):
                return Routed("run_report", why="a report")
            # "kitne orders confirm hue aaj?" asks about orders; it changes nothing.
            return Routed("orders_summary", _status(q, ORDER_STATUS), "a question about orders")
        if rules_tool == "keep_window_open" and QUESTION.search(q) and not IMPERATIVE.search(q):
            return Routed("order_windows", why="a question about the window")
        return Routed(rules_tool, why="a change")
    if rules_tool in ("order_status", "draft_message"):
        return Routed(rules_tool, why="the shared rules")
    # How to do something, who may, or what a feature means: the guide (not for figures).
    if (HOW_TO.search(q) or (DEFINE.search(q) and not DATA.search(q))) and find_topic(q):
        return Routed("app_guide", why="how the system works")
    named = [tool for tool, rx in SUBJECTS if rx.search(q)]
    if not named:
        return None
    tool = named[0]
    # "Distributors on route Ayodhya" is a list of distributors; "Govind kis route par hai" is one distributor.
    if tool == "distributor_details" and re.search(r"distributors?\s+(on|in|of|for)\s+(the\s+)?route", q, I):
        tool = "distributors_list"
    if tool == "routes" and re.search(r"distributors?\s+(on|in|of|for)\s+(the\s+)?route", q, I):
        tool = "distributors_list"
    # Details asked about a distributor need one named; "details" alone with another subject is that subject's.
    if tool == "distributor_details" and any(t not in _DISTRIBUTOR_DETAIL_WITH | {"distributor_details", "orders_summary", "help"} for t in named[1:]):
        tool = next(t for t in named[1:] if t not in _DISTRIBUTOR_DETAIL_WITH | {"distributor_details", "orders_summary", "help"})
    status = None
    if tool == "orders_summary":
        status = _status(q, ORDER_STATUS)
    elif tool == "distributors_list":
        status = _status(q, DISTRIBUTOR_STATUS)
    return Routed(tool, status, "the subject: " + tool)

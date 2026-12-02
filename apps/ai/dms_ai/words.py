"""Words and formats the answers use, in English and Hindi.

Status names and the ready-made messages are the same wording as the shared
rules in packages/domain/src/assistant.ts, so the live assistant says what the
demo said. Keep the two in step.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation

IST = timezone(timedelta(hours=5, minutes=30))

MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
MONTHS_HI = ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"]

STATUS = {
    "DRAFT": ("Draft", "ड्राफ्ट"),
    "SUBMITTED": ("Submitted", "जमा"),
    "CONFIRMED": ("Confirmed", "पुष्ट"),
    "PROCESSING": ("Being packed", "तैयारी में"),
    "DISPATCHED": ("Dispatched", "रवाना"),
    "DELIVERED": ("Delivered", "डिलीवर"),
    "CLOSED": ("Closed", "बंद"),
    "CANCELLED": ("Cancelled", "रद्द"),
    "REJECTED": ("Rejected", "अस्वीकृत"),
    "ACTIVE": ("Active", "सक्रिय"),
    "PENDING_APPROVAL": ("Awaiting approval", "स्वीकृति बाकी"),
    "SUSPENDED": ("Suspended", "निलंबित"),
    "INACTIVE": ("Inactive", "निष्क्रिय"),
}

DAIRY = {"en": "Shwetdhara Dairy", "hi": "श्वेतधारा डेयरी"}


class Words:
    """Picks English or Hindi: w("Orders", "ऑर्डर")."""

    def __init__(self, lang: str):
        self.lang = "hi" if lang == "hi" else "en"

    def __call__(self, en: str, hi: str) -> str:
        return hi if self.lang == "hi" else en

    def status(self, code: str | None) -> str:
        if not code:
            return ""
        pair = STATUS.get(code)
        return pair[1 if self.lang == "hi" else 0] if pair else code

    def day(self, iso: str) -> str:
        d = date.fromisoformat(iso)
        if self.lang == "hi":
            return f"{d.day} {MONTHS_HI[d.month - 1]} {d.year}"
        return f"{d.day} {MONTHS_EN[d.month - 1]} {d.year}"

    def clock(self, hhmm: str) -> str:
        h, m = (int(x) for x in hhmm.split(":"))
        h12 = h % 12 or 12
        return f"{h12}:{m:02d} बजे" if self.lang == "hi" else f"{h12}:{m:02d} {'am' if h < 12 else 'pm'}"

    def count(self, n: int, one: str, many: str, hi: str) -> str:
        return f"{n} {hi}" if self.lang == "hi" else f"{n} {one if n == 1 else many}"


def money(value: str | float | int | Decimal | None) -> Decimal:
    try:
        return Decimal(str(value if value is not None else "0"))
    except InvalidOperation:
        return Decimal(0)


def rupees(value: str | float | int | Decimal | None) -> str:
    """₹1,23,456.00 (Indian grouping)."""
    amount = money(value).quantize(Decimal("0.01"))
    sign = "-" if amount < 0 else ""
    whole, frac = f"{abs(amount):.2f}".split(".")
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        whole = ",".join(groups + [tail])
    return f"{sign}₹{whole}.{frac}"


def add_days(iso: str, n: int) -> str:
    return (date.fromisoformat(iso) + timedelta(days=n)).isoformat()


def ist_instant(iso_date: str, hhmm: str) -> str:
    """The UTC timestamp of a time of day in India."""
    h, m = (int(x) for x in hhmm.split(":"))
    d = date.fromisoformat(iso_date)
    local = datetime(d.year, d.month, d.day, h, m, tzinfo=IST)
    return local.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def ist_clock(timestamp: str) -> str:
    """'2026-12-01T10:00:00.000Z' as '15:30' in India."""
    t = datetime.fromisoformat(timestamp.replace("Z", "+00:00")).astimezone(IST)
    return f"{t.hour:02d}:{t.minute:02d}"


# Ready-made messages (packages/domain/src/assistant.ts draft…) ---------------------------


def draft_order_reminder(lang: str, name: str | None, delivery: str, cutoff: str) -> str:
    if lang == "hi":
        hello = f"नमस्ते{f' {name} जी' if name else ''},"
        return (
            f"{hello}\n\n{delivery} की डिलीवरी के लिए आपका ऑर्डर अभी तक नहीं मिला है। कृपया आज {cutoff} से पहले ऐप में "
            f"ऑर्डर कर दें। उसके बाद ऑर्डर बंद हो जाएँगे।\n\nधन्यवाद,\n{DAIRY['hi']}"
        )
    hello = f"Namaste{f' {name} ji' if name else ''},"
    return (
        f"{hello}\n\nWe have not received your order for the {delivery} delivery yet. Please place it in the app "
        f"before {cutoff} today; ordering closes after that.\n\nThank you,\n{DAIRY['en']}"
    )


def draft_unavailable_notice(lang: str, product: str) -> str:
    if lang == "hi":
        return (
            f"सभी वितरकों के लिए सूचना:\n\n{product} अभी कुछ समय के लिए उपलब्ध नहीं है, इसलिए ऐप में इसका ऑर्डर नहीं "
            f"हो पाएगा। उपलब्ध होते ही हम आपको बताएँगे। असुविधा के लिए खेद है।\n\nधन्यवाद,\n{DAIRY['hi']}"
        )
    return (
        f"Notice to all distributors:\n\n{product} is temporarily unavailable, so it cannot be ordered in the app "
        f"for now. We will let you know as soon as it is back. Sorry for the inconvenience.\n\nThank you,\n{DAIRY['en']}"
    )


def draft_window_notice(lang: str, delivery: str, cutoff: str) -> str:
    if lang == "hi":
        return (
            f"सभी वितरकों के लिए सूचना:\n\n{delivery} की डिलीवरी के ऑर्डर आज {cutoff} तक ही लिए जाएँगे। कृपया समय "
            f"से पहले ऐप में अपना ऑर्डर कर दें।\n\nधन्यवाद,\n{DAIRY['hi']}"
        )
    return (
        f"Notice to all distributors:\n\nOrders for the {delivery} delivery close at {cutoff} today. Please place "
        f"your order in the app before then.\n\nThank you,\n{DAIRY['en']}"
    )


def whatsapp_number(mobile: str | None) -> str | None:
    digits = "".join(ch for ch in (mobile or "") if ch.isdigit())
    if len(digits) == 10:
        return f"91{digits}"
    return digits if len(digits) >= 11 else None

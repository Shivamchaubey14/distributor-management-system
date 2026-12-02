"""How the system works, for "how do I…" and "what is…" questions.

Every topic is taken from the project's own documents, never made up:
docs/WORKFLOWS.md (journeys J1–J6, the order lifecycle and its transition
rules), docs/USER_ROLES.md, the decisions recorded in DEVELOPMENT_STATUS.md
(D-14, DEC-048/049/051/057/060/061) and the app's help questions (mobile
support FAQ). Times are never written here: the ordering cutoff is read from
the live delivery-cycle settings when a topic needs it ({cutoffs}).

Each topic: words that point to it (English, Hindi, Hinglish), a title and the
answer in both languages.
"""

from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class Topic:
    id: str
    keys: tuple[str, ...]
    title: tuple[str, str]
    text: tuple[str, str]
    #: The app screen to open (web admin path), when there is one.
    link: str | None = None


TOPICS: list[Topic] = [
    Topic(
        "place_order",
        ("place", "new order", "how to order", "order kaise", "kaise order", "ऑर्डर कैसे", "order dena", "repeat"),
        ("Placing an order", "ऑर्डर देना"),
        (
            "A distributor taps New Order (or Repeat last order, which fills the cart from the last one), adds "
            "quantities, reviews the cart, chooses the cycle, date and route, and confirms. The confirmation shows the "
            "order number. Ordering for a delivery closes at its cutoff: {cutoffs}. Staff can place an order for a "
            "distributor with a reason (On behalf).",
            "वितरक New Order दबाता है (या Repeat last order, जिससे पिछले ऑर्डर का सामान भर जाता है), मात्रा डालता है, "
            "कार्ट देखता है, साइकिल, तारीख और रूट चुनकर पुष्टि करता है। पुष्टि पर ऑर्डर नंबर दिखता है। किसी डिलीवरी के "
            "ऑर्डर उसके कटऑफ पर बंद होते हैं: {cutoffs}। स्टाफ कारण देकर वितरक की ओर से ऑर्डर दे सकता है।",
        ),
        "/admin/orders",
    ),
    Topic(
        "change_order",
        ("change", "modify", "edit order", "badalna", "बदल", "kab tak", "until when", "edit"),
        ("Changing an order", "ऑर्डर बदलना"),
        (
            "A distributor can change a submitted order until the cutoff of its delivery ({cutoffs}); each change is a "
            "new revision kept in the order's history. After the cutoff the order is confirmed and only staff can "
            "change it, with a reason; the distributor is told. A fully paid order is confirmed at once and can no "
            "longer be changed by the distributor, unless the dairy keeps ordering open for them (for example when "
            "their area needs more): until that new time, and before packing starts, they can change it even after "
            "confirming and paying, and pay only for what they add (what they remove from a paid order is credited).",
            "वितरक जमा ऑर्डर को उसकी डिलीवरी के कटऑफ तक बदल सकता है ({cutoffs}); हर बदलाव ऑर्डर के इतिहास में नए "
            "संशोधन के रूप में रहता है। कटऑफ के बाद ऑर्डर पुष्ट हो जाता है और केवल स्टाफ कारण देकर बदल सकता है; वितरक "
            "को बताया जाता है। पूरा भुगतान हुआ ऑर्डर तुरंत पुष्ट हो जाता है और फिर वितरक उसे नहीं बदल सकता, जब तक डेयरी "
            "उसके लिए ऑर्डर खुला न रखे (जैसे इलाके में माँग ज़्यादा हो): उस नए समय तक, और पैकिंग शुरू होने से पहले, वह "
            "पुष्ट और भुगतान किए ऑर्डर को भी बदल सकता है और केवल जोड़े गए सामान का भुगतान करता है (भुगतान किए ऑर्डर से "
            "घटाया गया क्रेडिट होता है)।",
        ),
    ),
    Topic(
        "cutoff",
        ("cutoff", "cut off", "cut-off", "closing time", "band kab", "कटऑफ", "last time", "deadline", "auto confirm", "window", "order window", "order windows", "kept open", "keep open", "ordering open", "ऑर्डर विंडो", "खुला रख"),
        ("Cutoff and confirmation", "कटऑफ और पुष्टि"),
        (
            "Each delivery cycle has a cutoff: {cutoffs}. At the cutoff every submitted order is confirmed "
            "automatically; Operations can also confirm earlier. The dairy can keep ordering open longer for one "
            "distributor, with a reason, from Order windows; the distributor is told until when.",
            "हर डिलीवरी साइकिल का कटऑफ होता है: {cutoffs}। कटऑफ पर सभी जमा ऑर्डर अपने आप पुष्ट हो जाते हैं; "
            "ऑपरेशन्स पहले भी पुष्टि कर सकता है। डेयरी किसी एक वितरक के लिए कारण देकर Order windows से ऑर्डर देर तक "
            "खुला रख सकती है; वितरक को बताया जाता है कि कब तक।",
        ),
        "/admin/order-windows",
    ),
    Topic(
        "order_flow",
        ("status", "lifecycle", "stages", "flow", "submitted", "confirmed", "processing", "dispatched", "delivered", "rejected", "स्थिति"),
        ("How an order moves", "ऑर्डर के चरण"),
        (
            "Draft (saved, not placed) → Submitted (placed; can change until the cutoff) → Confirmed (at the cutoff "
            "or by Operations) → Being packed (Processing) → Dispatched → Delivered. Operations can reject a "
            "submitted or confirmed order with a reason; an admin can cancel with a reason. Each step is kept in the "
            "order's history and the distributor is told.",
            "ड्राफ्ट (सहेजा, दिया नहीं) → जमा (दिया गया; कटऑफ तक बदल सकते हैं) → पुष्ट (कटऑफ पर या ऑपरेशन्स से) → "
            "तैयारी में → रवाना → डिलीवर। ऑपरेशन्स कारण देकर जमा या पुष्ट ऑर्डर अस्वीकार कर सकता है; एडमिन कारण "
            "देकर रद्द कर सकता है। हर कदम ऑर्डर के इतिहास में रहता है और वितरक को बताया जाता है।",
        ),
    ),
    Topic(
        "accept_delivery",
        ("accept", "acceptance", "receive delivery", "new order blocked", "स्वीकार", "accept karo", "delivery accept"),
        ("Accepting a delivery", "डिलीवरी स्वीकार करना"),
        (
            "When an order is delivered, the distributor accepts the delivery in the app; a new order waits until "
            "earlier deliveries are accepted. A dispatched order can be accepted too, and is then delivered at what "
            "was sent. Staff can accept for a distributor, with a reason, and the distributor is told.",
            "ऑर्डर डिलीवर होने पर वितरक ऐप में डिलीवरी स्वीकार करता है; पिछली डिलीवरी स्वीकार होने तक नया ऑर्डर रुका "
            "रहता है। रवाना ऑर्डर भी स्वीकार किया जा सकता है, तब वह भेजी गई मात्रा पर डिलीवर माना जाता है। स्टाफ कारण "
            "देकर वितरक की ओर से स्वीकार कर सकता है और वितरक को बताया जाता है।",
        ),
    ),
    Topic(
        "payment",
        ("pay", "payment", "upi", "qr", "bhugtan", "भुगतान", "paisa", "paid", "how to pay"),
        ("Paying", "भुगतान"),
        (
            "Open the order or My account and tap Pay now, scan the dairy's UPI QR with any UPI app and write the "
            "order number in the payment note. Staff can also record cash, cheque, UPI or bank payments in Accounts. "
            "A fully paid order is confirmed at once and can no longer be changed or cancelled. Credit on the account "
            "pays an order only when the distributor chooses to use it.",
            "ऑर्डर या My account खोलकर Pay now दबाएँ, किसी भी UPI ऐप से डेयरी का UPI QR स्कैन करें और भुगतान नोट में "
            "ऑर्डर नंबर लिखें। स्टाफ Accounts में नकद, चेक, UPI या बैंक भुगतान भी दर्ज कर सकता है। पूरा भुगतान हुआ "
            "ऑर्डर तुरंत पुष्ट हो जाता है और फिर बदला या रद्द नहीं हो सकता। खाते का क्रेडिट किसी ऑर्डर में तभी लगता है "
            "जब वितरक उसे इस्तेमाल करना चुने।",
        ),
        "/admin/accounts",
    ),
    Topic(
        "short_supply",
        ("short", "less supply", "kam aaya", "कम", "extra", "zyada aaya", "credit", "dispatch change", "sent less", "sent more"),
        ("Short and extra supply", "कम या ज़्यादा सप्लाई"),
        (
            "The dispatcher can send a different quantity from the order, giving a reason that is kept in the order's "
            "history. Pieces sent beyond the order are billed at the order price; pieces not delivered are credited to "
            "the distributor's account. The distributor is told either way.",
            "डिस्पैचर कारण देकर ऑर्डर से अलग मात्रा भेज सकता है, कारण ऑर्डर के इतिहास में रहता है। ऑर्डर से ज़्यादा "
            "भेजे गए नग ऑर्डर की कीमत पर जुड़ते हैं; जो नग डिलीवर नहीं हुए वे वितरक के खाते में क्रेडिट होते हैं। दोनों "
            "में वितरक को बताया जाता है।",
        ),
        "/admin/dispatch",
    ),
    Topic(
        "crate_return",
        ("crate return", "return crate", "crates", "क्रेट", "khali", "empty", "record crates"),
        ("Recording crates", "क्रेट दर्ज करना"),
        (
            "Return Crate → choose the shop → add the crates by type → Submit. Without network it is saved as "
            "Pending sync and goes up by itself when the phone is back online. Crates can be recorded up to 3 days "
            "back; returning more crates than the shop holds shows a warning, and it can still be saved.",
            "Return Crate → दुकान चुनें → प्रकार के अनुसार क्रेट डालें → Submit। नेटवर्क न हो तो यह Pending sync में "
            "सहेजा जाता है और फ़ोन ऑनलाइन होते ही अपने आप चला जाता है। क्रेट 3 दिन पीछे तक दर्ज हो सकते हैं; दुकान के "
            "पास जितने हैं उससे ज़्यादा लौटाने पर चेतावनी आती है, फिर भी सहेज सकते हैं।",
        ),
        "/admin/crates",
    ),
    Topic(
        "registration",
        ("register", "registration", "new distributor", "sign up", "apply", "approval", "पंजीकरण", "join"),
        ("Becoming a distributor", "वितरक बनना"),
        (
            "On the login screen tap Register Here, verify the mobile number with a code, then fill the three steps "
            "(Business → Address and route → Documents) and submit. The application is reviewed and the applicant is "
            "told the decision. Staff can also add a distributor directly from Distributors → New.",
            "लॉगिन स्क्रीन पर Register Here दबाएँ, मोबाइल नंबर कोड से सत्यापित करें, फिर तीन चरण (व्यवसाय → पता और "
            "रूट → दस्तावेज़) भरकर जमा करें। आवेदन की जाँच होती है और आवेदक को निर्णय बताया जाता है। स्टाफ "
            "Distributors → New से सीधे भी वितरक जोड़ सकता है।",
        ),
        "/admin/distributors",
    ),
    Topic(
        "price_change",
        ("price change", "update price", "new rate", "rate change", "upload prices", "कीमत बदल", "rate badal"),
        ("Changing prices", "कीमतें बदलना"),
        (
            "Admin → Prices → upload the Excel sheet with the effective date and time → check the preview of "
            "differences (old, new, % change) → Commit. Distributors see the new prices from the effective time; an "
            "order made against older prices is stopped and shown what changed.",
            "Admin → Prices → प्रभावी तारीख और समय के साथ Excel शीट अपलोड करें → अंतर का पूर्वावलोकन देखें (पुरानी, "
            "नई, % बदलाव) → Commit। वितरकों को प्रभावी समय से नई कीमतें दिखती हैं; पुरानी कीमतों पर बना ऑर्डर रुकता है "
            "और बदलाव दिखाए जाते हैं।",
        ),
        "/admin/prices",
    ),
    Topic(
        "demand_sheet",
        ("demand sheet", "loading sheet", "dispatch sheet", "what is demand", "डिमांड शीट"),
        ("The demand sheet", "डिमांड शीट"),
        (
            "The demand sheet adds up what goes out for a delivery: per product, per distributor and per route, with "
            "crates. Placed orders count (not drafts, cancelled or rejected ones); once the dispatcher sets a "
            "quantity, that is what goes out.",
            "डिमांड शीट किसी डिलीवरी में जाने वाला माल जोड़ती है: उत्पाद, वितरक और रूट के अनुसार, क्रेट के साथ। दिए गए "
            "ऑर्डर गिने जाते हैं (ड्राफ्ट, रद्द या अस्वीकृत नहीं); डिस्पैचर ने मात्रा तय की हो तो वही जाती है।",
        ),
        "/admin/demand-sheet",
    ),
    Topic(
        "masters",
        (
            "holiday", "non-delivery", "non delivery", "chhutti", "छुट्टी", "masters", "master", "delivery cycle",
            "add a route", "new route", "crate type", "document type", "unit", "मास्टर", "डिलीवरी चक्र",
        ),
        ("Set-up lists (masters)", "सेटअप सूचियाँ (मास्टर)"),
        (
            "The dairy's set-up lists are under Masters: Routes, Delivery cycles, Non-delivery days, Units of measure, "
            "Crate types and Document types (Categories and Products are under the catalogue). To stop deliveries on a "
            "date, open Masters → Non-delivery days → Add non-delivery day: pick the date and give the reason in English "
            "and Hindi; it applies to all cycles and routes unless you pick one. Distributors cannot order for that date; "
            "removing it makes deliveries possible again. A delivery cycle holds its cutoff time and delivery days. "
            "Super Admin and Admin can change these lists; other staff can see them. Many rows at once can be loaded "
            "from Excel with Upload masters.",
            "डेयरी की सेटअप सूचियाँ मास्टर में हैं: रूट, डिलीवरी चक्र, बिना डिलीवरी वाले दिन, माप की इकाइयाँ, क्रेट के प्रकार "
            "और दस्तावेज़ के प्रकार (श्रेणियाँ और उत्पाद कैटलॉग में हैं)। किसी तारीख पर डिलीवरी रोकने के लिए मास्टर → बिना "
            "डिलीवरी वाले दिन → जोड़ें खोलें: तारीख चुनें और कारण अंग्रेज़ी व हिंदी में लिखें; जब तक आप कोई चक्र या रूट न चुनें, "
            "यह सभी पर लागू होता है। उस तारीख के लिए वितरक ऑर्डर नहीं कर सकते; हटाने पर डिलीवरी फिर से हो सकती है। डिलीवरी "
            "चक्र में कटऑफ़ समय और डिलीवरी के दिन होते हैं। सुपर एडमिन और एडमिन ये सूचियाँ बदल सकते हैं; बाकी स्टाफ़ देख सकते "
            "हैं। कई पंक्तियाँ एक साथ मास्टर अपलोड से Excel से डाली जा सकती हैं।",
        ),
        "/admin/masters/holidays",
    ),
    Topic(
        "roles",
        ("role", "roles", "permission", "access", "who can", "admin", "dispatcher", "operations", "भूमिका", "अनुमति"),
        ("Who can do what", "कौन क्या कर सकता है"),
        (
            "Super Admin: everything. Admin: everything except roles, settings and audit export. Operations: orders "
            "(confirm, reject, fulfil, on behalf), retailers, crates, accounts and reports. Dispatcher: dispatch "
            "quantities, crates and goods received. Reporting: read-only views and reports. Distributor: their own "
            "orders, retailers, crates and account. Staff can be limited to some routes, and an admin can choose which "
            "pages a staff member sees.",
            "सुपर एडमिन: सब कुछ। एडमिन: रोल, सेटिंग और ऑडिट एक्सपोर्ट छोड़कर सब। ऑपरेशन्स: ऑर्डर (पुष्टि, अस्वीकार, "
            "पूरा करना, ओर से), रिटेलर, क्रेट, खाते और रिपोर्ट। डिस्पैचर: डिस्पैच मात्रा, क्रेट और माल प्राप्ति। "
            "रिपोर्टिंग: केवल देखना और रिपोर्ट। वितरक: अपने ऑर्डर, रिटेलर, क्रेट और खाता। स्टाफ को कुछ रूट तक सीमित किया "
            "जा सकता है, और एडमिन तय कर सकता है कि किसे कौन से पेज दिखें।",
        ),
        "/admin/roles",
    ),
    Topic(
        "assistant",
        ("what can you do", "help", "assistant", "kya kar sakte", "क्या कर सकते", "मदद"),
        ("What I can do", "मैं क्या कर सकता हूँ"),
        (
            "Ask me about today at a glance, orders and their status, the demand sheet, who hasn't ordered, the "
            "ordering window, distributors and their details, new applications, retailers, products, categories and "
            "prices, sales, best sellers and reports (route-wise, by distributor, delivery, cancelled, regularity), "
            "stock, goods received, outstanding and credit, a distributor's account, crates, delivery cycles, "
            "non-delivery days, routes, staff users, recent activity, or how the system works. I can also prepare "
            "changes (confirm or cancel orders, keep ordering open, mark products unavailable, record a payment) and "
            "write messages. A change happens only when you press Confirm.",
            "मुझसे आज का सारांश, ऑर्डर और उनकी स्थिति, डिमांड शीट, किसने ऑर्डर नहीं किया, ऑर्डर विंडो, वितरक और उनकी "
            "जानकारी, नए आवेदन, रिटेलर, उत्पाद, श्रेणियाँ और कीमतें, बिक्री, सबसे ज़्यादा बिकने वाले उत्पाद और रिपोर्ट "
            "(रूट-वार, वितरक-वार, डिलीवरी, रद्द, नियमितता), स्टॉक, माल प्राप्ति, बकाया और क्रेडिट, किसी वितरक का खाता, "
            "क्रेट, डिलीवरी चक्र, छुट्टी के दिन, रूट, स्टाफ़ यूज़र, हाल के बदलाव, या सिस्टम कैसे काम करता है, पूछिए। "
            "मैं बदलाव भी तैयार कर सकता हूँ (ऑर्डर कन्फर्म या रद्द, ऑर्डर खुला रखना, उत्पाद अनुपलब्ध करना, भुगतान दर्ज "
            "करना) और संदेश लिख सकता हूँ। बदलाव तभी होता है जब आप कन्फर्म दबाते हैं।",
        ),
    ),
]

TOPIC_IDS = [t.id for t in TOPICS]


def find_topic(text: str, wanted: str | None = None) -> Topic | None:
    """The topic the model chose, else the one whose words the question uses most."""
    if wanted:
        hit = next((t for t in TOPICS if t.id == wanted), None)
        if hit:
            return hit
    q = " " + re.sub(r"\s+", " ", text.lower()) + " "
    best, score = None, 0
    for t in TOPICS:
        s = sum(len(k) for k in t.keys if k in q)
        if s > score:
            best, score = t, s
    return best if score >= 4 else None

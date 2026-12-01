/**
 * Understanding a request to the AI assistant (DEC-066), shared by every
 * place that answers one: the web demo, the phone demo and, until the local
 * model takes over, anything else. Which job is meant (intent), and the
 * details in it: dates, distributors, products, amounts, times, order
 * numbers, a reason. English, Hindi and Hinglish ("aaj ke order", "kal ki
 * demand"). Pure functions: no data access, so the same rules are tested once.
 */
import { addDays, type BusinessDate } from './business-time';

/** The jobs and questions the assistant knows (as ASSISTANT_TOOLS in the contracts). */
export type AssistantTool =
  | 'orders_summary'
  | 'demand_sheet'
  | 'not_ordered'
  | 'stock_register'
  | 'grn_list'
  | 'dues'
  | 'distributor_account'
  | 'product_price'
  | 'confirm_orders'
  | 'cancel_order'
  | 'product_availability'
  | 'keep_window_open'
  | 'record_payment'
  | 'sales_report'
  | 'top_products'
  | 'order_status'
  | 'distributors_list'
  | 'draft_message';

/** Intent detection: the first rule that matches wins; changes are checked before questions. */
export const ASSISTANT_INTENT_RULES: { tool: AssistantTool | 'help'; test: RegExp }[] = [
  {
    tool: 'draft_message',
    // Hindi words in either script: सूचना / soochna, संदेश / sandesh; the verb before or after.
    test: /(write|draft|compose|prepare|create|make|likh|लिख|बना).{0,40}(message|reminder|notice|sms|whatsapp|text|msg|so+ch(a)?na|su+ch(a)?na|sandesh|मैसेज|संदेश|सूचना|रिमाइंडर)|(message|reminder|notice|msg|so+ch(a)?na|su+ch(a)?na|sandesh|मैसेज|संदेश|सूचना|रिमाइंडर).{0,40}(likh|लिख|bana|बना)/,
  },
  {
    tool: 'record_payment',
    test: /(record|received|receive|got|add|enter|dar?j).{0,40}(payment|paid|₹|rs\b|rupee|भुगतान)|भुगतान.{0,20}(दर्ज|लिया|मिला)/,
  },
  {
    tool: 'keep_window_open',
    // A change needs a word that asks for it ("is the ordering window open?" is a question).
    test: /(keep|extend|leave).{0,30}(open|window)|(window|ordering).{0,20}(open|khula).{0,12}(karo|kar do|rakho|rakh do|till|until|tak)|खुला रख|open rakh|khula rakh/,
  },
  {
    tool: 'product_availability',
    test: /(mark|make|set|turn).{0,40}(unavailable|available|out of stock|in stock)|out of stock|अनुपलब्ध|उपलब्ध कर/,
  },
  { tool: 'cancel_order', test: /cancel.{0,30}order|order.{0,40}cancel|रद्द/ },
  { tool: 'confirm_orders', test: /confirm.{0,40}order|order.{0,30}confirm|कन्फर्म|पुष्टि कर/ },
  // An order number on its own: show that order (cancel and confirm are checked above).
  { tool: 'order_status', test: /\b[a-z]{2}\d{6}-\d{3,6}\b/ },
  { tool: 'demand_sheet', test: /demand|dispatch sheet|loading sheet|डिमांड|मांग|maang/ },
  {
    tool: 'not_ordered',
    test: /(not|n't|yet to|haven|without).{0,25}order|no order|ऑर्डर नहीं|order nahi/,
  },
  {
    tool: 'distributors_list',
    test: /(list|all|show|how many|kitne|कितने|सूची|sabhi|सभी).{0,30}(distributors|वितरक)|distributors? (on|in|of|for) (the )?route|वितरकों की सूची/,
  },
  {
    tool: 'top_products',
    test: /top\s*\d*\s*(selling|products?|items?)|best[- ]?sell|most (sold|ordered|popular)|सबसे (ज़्यादा|ज्यादा) (बिक|बिकने)|zyada bik/,
  },
  { tool: 'stock_register', test: /stock|closing|inventory|स्टॉक|maal kitna/ },
  { tool: 'grn_list', test: /\bgrn\b|truck|goods received|माल प्राप्ति/ },
  {
    tool: 'dues',
    test: /\bdues?\b|outstanding|owe|unpaid|pending payment|balance|account|बकाया|खाता|udhaar|baaki/,
  },
  {
    tool: 'sales_report',
    test: /sales|sale report|revenue|turnover|बिक्री|कमाई|bikri|(this|last|previous|past) (week|month|\d+ days)|weekly|monthly|इस (हफ्ते|सप्ताह|महीने)|पिछले (हफ्ते|सप्ताह|महीने)/,
  },
  // Whole words: "crates" and "separate" are not about prices.
  { tool: 'product_price', test: /price|\brates?\b|\bcosts?\b|\bmrp\b|कीमत|भाव|रेट|\bdaam\b/ },
  { tool: 'orders_summary', test: /order|ऑर्डर/ },
  { tool: 'help', test: /help|what can you|hello|\bhi\b|namaste|नमस्ते|मदद|क्या कर सकते/ },
];

/** Which job or question the text asks for; null when none. */
export function detectAssistantTool(text: string): AssistantTool | 'help' | null {
  const q = text.toLowerCase();
  return ASSISTANT_INTENT_RULES.find((r) => r.test.test(q))?.tool ?? null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** A date the text names, or null. "kal" is read as tomorrow (the next delivery). */
export function assistantDate(text: string, today: BusinessDate): BusinessDate | null {
  const q = text.toLowerCase();
  const year = today.slice(0, 4);
  const numeric = /\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?\b/.exec(q);
  if (numeric) {
    const y = numeric[3] ? (numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3]) : year;
    return `${y}-${pad(Number(numeric[2]))}-${pad(Number(numeric[1]))}` as BusinessDate;
  }
  const named = /\b(\d{1,2})\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/.exec(q);
  if (named)
    return `${year}-${pad(MONTHS.indexOf(named[2]!) + 1)}-${pad(Number(named[1]))}` as BusinessDate;
  if (/day after tomorrow|\bparso\b|परसों/.test(q)) return addDays(today, 2);
  if (/tomorrow|\bkal\b|\bkl\b|कल/.test(q)) return addDays(today, 1);
  if (/yesterday|बीते कल|पिछले दिन/.test(q)) return addDays(today, -1);
  if (/today|\baaj\b|आज/.test(q)) return today;
  return null;
}

/** Whether "orders" means the delivery date ("for tomorrow", "ki delivery") rather than the day placed. */
export const assistantByDelivery = (text: string) =>
  /deliver|for tomorrow|for (the )?\d|डिलीवरी|के लिए|ki delivery/.test(text.toLowerCase());

/** An amount of money in the text (₹5,000, 5000 rupees, payment of 500). */
export function assistantAmount(text: string): number | null {
  const q = text.toLowerCase();
  const m =
    /(?:₹|rs\.?|inr|rupees?)\s*([\d,]+(?:\.\d{1,2})?)/.exec(q) ??
    /([\d,]+(?:\.\d{1,2})?)\s*(?:₹|rs\.?|rupees?|रुपये|रुपए)/.exec(q) ??
    /(?:payment|paid|amount|भुगतान)\D{0,12}([\d,]{3,}(?:\.\d{1,2})?)/.exec(q);
  if (!m) return null;
  const n = Number(m[1]!.replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * A time of day as 24-hour "HH:MM" ("until 6", "till 6:30 pm", "7 बजे").
 * Hours 1–11 without am/pm are read as evening: the window closes at 15:30.
 */
export function assistantTime(text: string): string | null {
  const q = text.toLowerCase().replace(/\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?/g, ' ');
  const m =
    /(?:until|till|upto|up to|to|tak|तक)?\s*\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|बजे)?\b/.exec(q);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (h > 23 || min > 59) return null;
  if (m[3] === 'pm' && h < 12) h += 12;
  else if ((!m[3] || m[3] === 'बजे') && h >= 1 && h <= 11) h += 12;
  return `${pad(h)}:${pad(min)}`;
}

/** An order number such as AM261201-000123. */
export const assistantOrderNumber = (text: string) =>
  /\b[A-Z]{2}\d{6}-\d{3,6}\b/i.exec(text)?.[0]?.toUpperCase() ?? null;

/** The reason after "because", "as", "क्योंकि" …, or null. */
export const assistantReason = (text: string) =>
  /(?:because|as|reason|since|क्योंकि|कारण)\s*[:-]?\s*(.+)$/i.exec(text)?.[1]?.trim() || null;

/** How a payment was made; cash unless the text says otherwise. */
export function assistantPaymentMode(text: string): 'CASH' | 'UPI' | 'CHEQUE' | 'BANK_TRANSFER' {
  const q = text.toLowerCase();
  if (/upi|gpay|phonepe|paytm/.test(q)) return 'UPI';
  if (/cheque|check|चेक/.test(q)) return 'CHEQUE';
  if (/bank|neft|rtgs|imps|transfer/.test(q)) return 'BANK_TRANSFER';
  return 'CASH';
}

/** "Mark … unavailable" (true) rather than available (false). */
export const assistantMarksUnavailable = (text: string) =>
  /unavailable|not available|out of stock|stop|अनुपलब्ध|नहीं मिल|बंद/.test(text.toLowerCase());

/** Words that name many distributors, so they do not pick one on their own. */
const COMMON = new Set([
  'dairy',
  'traders',
  'trader',
  'milk',
  'agency',
  'distributors',
  'distributor',
  'point',
  'centre',
  'center',
  'supplies',
  'fresh',
  'the',
  'and',
  'from',
  'for',
  'until',
  'till',
  'open',
  'keep',
]);

/** The distributor (or anyone with a name and code) the text names best; null when none. */
export function assistantMatchName<T extends { code?: string | null; names: string[] }>(
  text: string,
  items: readonly T[],
): T | null {
  const q = text.toLowerCase();
  let best: { item: T; score: number } | null = null;
  for (const item of items) {
    let score = 0;
    if (item.code && q.includes(item.code.toLowerCase())) score = 100;
    for (const name of item.names) {
      const n = name.toLowerCase();
      if (q.includes(n)) score = Math.max(score, 50 + n.length);
      const words = n.split(/\s+/).filter((w) => w.length > 2 && !COMMON.has(w));
      if (words.length && words.every((w) => q.includes(w)))
        score = Math.max(score, 20 + words.join('').length);
    }
    if (score > (best?.score ?? 0)) best = { item, score };
  }
  return best?.item ?? null;
}

/**
 * Products the text names. With a pack size named ("500 ml") only that pack,
 * otherwise every pack of the best-matching name.
 */
export function assistantMatchProducts<
  T extends { nameEn: string; nameHi: string | null; packSize: string },
>(text: string, products: readonly T[]): T[] {
  const q = text.toLowerCase();
  const hits: { p: T; score: number }[] = [];
  for (const p of products) {
    const en = p.nameEn.toLowerCase();
    const words = en
      .replace(/[()]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1);
    const named =
      q.includes(en) ||
      (p.nameHi && q.includes(p.nameHi)) ||
      (words.length > 1 && words.every((w) => q.includes(w)));
    if (!named) continue;
    const pack = new RegExp(`\\b${p.packSize}\\s*(ml|l|ltr|litre|g|gm|kg|ग्रा|मि)`, 'i').test(q);
    hits.push({ p, score: en.length + (pack ? 100 : 0) });
  }
  if (!hits.length) return [];
  const top = Math.max(...hits.map((h) => h.score));
  return hits.filter((h) => (top >= 100 ? h.score >= 100 : h.score === top)).map((h) => h.p);
}

/** "1 order", "3 orders": an English count with the right noun. */
export const countEn = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------
// Periods, sales, Excel and messages (shared by the web and phone assistants)
// ---------------------------------------------------------------------------

export type AssistantPeriodKey =
  'today' | 'yesterday' | 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth' | 'lastDays' | 'day';

/** A span of delivery dates, both ends included. */
export interface AssistantPeriod {
  key: AssistantPeriodKey;
  from: BusinessDate;
  to: BusinessDate;
  /** For "last N days". */
  days?: number;
}

const weekday = (d: BusinessDate) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday 0

/**
 * The period a report asks for: this or last week (Monday to Sunday), this or
 * last month, the last N days, yesterday, today or a named date. This month
 * when nothing is named.
 */
export function assistantPeriod(text: string, today: BusinessDate): AssistantPeriod {
  const q = text.toLowerCase();
  const days = /(?:last|past|pichhle|पिछले)\s*(\d{1,3})\s*(?:days|din|दिन)/.exec(q);
  if (days) {
    const n = Math.max(1, Math.min(366, Number(days[1])));
    return { key: 'lastDays', from: addDays(today, -(n - 1)), to: today, days: n };
  }
  if (/(last|previous|pichhle|पिछले) (week|hafte|हफ्ते|सप्ताह)/.test(q)) {
    const monday = addDays(today, -weekday(today) - 7);
    return { key: 'lastWeek', from: monday, to: addDays(monday, 6) };
  }
  if (/(this|is|इस) (week|hafte|हफ्ते|सप्ताह)|weekly/.test(q))
    return { key: 'thisWeek', from: addDays(today, -weekday(today)), to: today };
  if (/(last|previous|pichhle|पिछले) (month|mahine|महीने)/.test(q)) {
    const first = `${today.slice(0, 7)}-01`;
    const end = addDays(first, -1);
    return { key: 'lastMonth', from: `${end.slice(0, 7)}-01`, to: end };
  }
  if (/(this|is|इस) (month|mahine|महीने)|monthly/.test(q))
    return { key: 'thisMonth', from: `${today.slice(0, 7)}-01`, to: today };
  const named = assistantDate(q, today);
  if (named === today) return { key: 'today', from: today, to: today };
  if (named === addDays(today, -1)) return { key: 'yesterday', from: named, to: named };
  if (named) return { key: 'day', from: named, to: named };
  return { key: 'thisMonth', from: `${today.slice(0, 7)}-01`, to: today };
}

/** The period in words, in English and Hindi ("this week", "इस सप्ताह"). */
export function assistantPeriodLabel(p: AssistantPeriod, lang: 'en' | 'hi'): string {
  const en: Record<AssistantPeriodKey, string> = {
    today: 'today',
    yesterday: 'yesterday',
    thisWeek: 'this week',
    lastWeek: 'last week',
    thisMonth: 'this month',
    lastMonth: 'last month',
    lastDays: `the last ${p.days} days`,
    day: p.from,
  };
  const hi: Record<AssistantPeriodKey, string> = {
    today: 'आज',
    yesterday: 'कल (बीता)',
    thisWeek: 'इस सप्ताह',
    lastWeek: 'पिछले सप्ताह',
    thisMonth: 'इस महीने',
    lastMonth: 'पिछले महीने',
    lastDays: `पिछले ${p.days} दिन`,
    day: p.from,
  };
  return (lang === 'hi' ? hi : en)[p.key];
}

/** An order as the reports read it (both apps map theirs to this). */
export interface AssistantSaleOrder {
  distributorId: number;
  routeId: number;
  status: string;
  deliveryDate: BusinessDate;
  lines: { productId: number; quantity: number; sent?: number | null; unitPrice: string }[];
}

export interface AssistantSales {
  orders: number;
  distributors: number;
  pieces: number;
  /** Paise. */
  value: number;
  byProduct: { productId: number; pieces: number; value: number }[];
  byDistributor: { distributorId: number; orders: number; value: number }[];
  byRoute: { routeId: number; orders: number; value: number }[];
}

const SOLD = new Set(['SUBMITTED', 'CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED', 'CLOSED']);

/**
 * Sales in a period, by delivery date: placed orders (not drafts, cancelled
 * or rejected), at what was sent when the dispatcher changed it. Highest
 * value first.
 */
export function assistantSales(
  orders: readonly AssistantSaleOrder[],
  period: Pick<AssistantPeriod, 'from' | 'to'>,
): AssistantSales {
  const inside = orders.filter(
    (o) => SOLD.has(o.status) && o.deliveryDate >= period.from && o.deliveryDate <= period.to,
  );
  const products = new Map<number, { pieces: number; value: number }>();
  const people = new Map<number, { orders: number; value: number }>();
  const routes = new Map<number, { orders: number; value: number }>();
  let pieces = 0;
  let value = 0;
  for (const o of inside) {
    let orderValue = 0;
    for (const l of o.lines) {
      const qty = l.sent ?? l.quantity;
      const v = Math.round(qty * Math.round(Number(l.unitPrice) * 100));
      const p = products.get(l.productId) ?? { pieces: 0, value: 0 };
      p.pieces += qty;
      p.value += v;
      products.set(l.productId, p);
      pieces += qty;
      orderValue += v;
    }
    value += orderValue;
    for (const [map, key] of [
      [people, o.distributorId],
      [routes, o.routeId],
    ] as const) {
      const x = map.get(key) ?? { orders: 0, value: 0 };
      x.orders += 1;
      x.value += orderValue;
      map.set(key, x);
    }
  }
  const desc = <T extends { value: number }>(a: T, b: T) => b.value - a.value;
  return {
    orders: inside.length,
    distributors: people.size,
    pieces,
    value,
    byProduct: [...products].map(([productId, x]) => ({ productId, ...x })).sort(desc),
    byDistributor: [...people].map(([distributorId, x]) => ({ distributorId, ...x })).sort(desc),
    byRoute: [...routes].map(([routeId, x]) => ({ routeId, ...x })).sort(desc),
  };
}

/** "Top 10 products": how many to list (5 unless a number is given). */
export const assistantTopN = (text: string) =>
  Math.max(1, Math.min(50, Number(/top\s*(\d{1,2})/.exec(text.toLowerCase())?.[1] ?? 5)));

/** The user wants the answer as an Excel file ("in Excel", "download", "spreadsheet"). */
export const assistantWantsExcel = (text: string) =>
  /excel|xlsx|spreadsheet|download|export|एक्सेल|डाउनलोड/.test(text.toLowerCase());

/** Which message to write. */
export type AssistantDraftKind = 'payment' | 'order' | 'unavailable' | 'window';

export function assistantDraftKind(text: string): AssistantDraftKind | null {
  const q = text.toLowerCase();
  if (/payment|dues?|outstanding|balance|pay\b|bakaya|बकाया|भुगतान|udhaar/.test(q)) return 'payment';
  if (/unavailable|not available|out of stock|अनुपलब्ध|नहीं मिल/.test(q)) return 'unavailable';
  if (/clos|cutoff|cut-off|window|deadline|बंद|समय सीमा/.test(q)) return 'window';
  if (/order|ऑर्डर/.test(q)) return 'order';
  return null;
}

/** The message's language: as asked ("in Hindi"), else the app's language. */
export function assistantDraftLang(text: string, lang: 'en' | 'hi'): 'en' | 'hi' {
  const q = text.toLowerCase();
  if (/in hindi|hindi me|हिंदी|हिन्दी/.test(q)) return 'hi';
  if (/in english|english me|अंग्रेज़ी|अंग्रेजी/.test(q)) return 'en';
  return lang;
}

const DAIRY = { en: 'Shwetdhara Dairy', hi: 'श्वेतधारा डेयरी' };

/** A polite payment reminder, ready to send on WhatsApp or SMS. */
export function draftPaymentReminder(o: {
  lang: 'en' | 'hi';
  name: string;
  amount: string;
  asOf: string;
}): string {
  return o.lang === 'hi'
    ? `नमस्ते ${o.name} जी,\n\n${o.asOf} तक आपके खाते में ${o.amount} बकाया है। कृपया जल्द से जल्द भुगतान कर दें, ताकि आपके ऑर्डर बिना रुकावट चलते रहें। भुगतान ऐप में UPI से या डेयरी पर नकद/चेक से किया जा सकता है।\n\nयदि आप भुगतान कर चुके हैं, तो कृपया इस संदेश को अनदेखा करें।\n\nधन्यवाद,\n${DAIRY.hi}`
    : `Namaste ${o.name} ji,\n\nAs of ${o.asOf}, ${o.amount} is due on your account. Please clear it at the earliest so your orders keep running without a break. You can pay by UPI in the app, or in cash or by cheque at the dairy.\n\nIf you have already paid, please ignore this message.\n\nThank you,\n${DAIRY.en}`;
}

/** A reminder to place the order before the cutoff. */
export function draftOrderReminder(o: {
  lang: 'en' | 'hi';
  name: string | null;
  delivery: string;
  cutoff: string;
}): string {
  const hello =
    o.lang === 'hi'
      ? `नमस्ते${o.name ? ` ${o.name} जी` : ''},`
      : `Namaste${o.name ? ` ${o.name} ji` : ''},`;
  return o.lang === 'hi'
    ? `${hello}\n\n${o.delivery} की डिलीवरी के लिए आपका ऑर्डर अभी तक नहीं मिला है। कृपया आज ${o.cutoff} से पहले ऐप में ऑर्डर कर दें। उसके बाद ऑर्डर बंद हो जाएँगे।\n\nधन्यवाद,\n${DAIRY.hi}`
    : `${hello}\n\nWe have not received your order for the ${o.delivery} delivery yet. Please place it in the app before ${o.cutoff} today; ordering closes after that.\n\nThank you,\n${DAIRY.en}`;
}

/** A notice that a product cannot be ordered for now. */
export function draftUnavailableNotice(o: { lang: 'en' | 'hi'; product: string }): string {
  return o.lang === 'hi'
    ? `सभी वितरकों के लिए सूचना:\n\n${o.product} अभी कुछ समय के लिए उपलब्ध नहीं है, इसलिए ऐप में इसका ऑर्डर नहीं हो पाएगा। उपलब्ध होते ही हम आपको बताएँगे। असुविधा के लिए खेद है।\n\nधन्यवाद,\n${DAIRY.hi}`
    : `Notice to all distributors:\n\n${o.product} is temporarily unavailable, so it cannot be ordered in the app for now. We will let you know as soon as it is back. Sorry for the inconvenience.\n\nThank you,\n${DAIRY.en}`;
}

/** A notice of when ordering closes for a delivery. */
export function draftWindowNotice(o: {
  lang: 'en' | 'hi';
  delivery: string;
  cutoff: string;
}): string {
  return o.lang === 'hi'
    ? `सभी वितरकों के लिए सूचना:\n\n${o.delivery} की डिलीवरी के ऑर्डर आज ${o.cutoff} तक ही लिए जाएँगे। कृपया समय से पहले ऐप में अपना ऑर्डर कर दें।\n\nधन्यवाद,\n${DAIRY.hi}`
    : `Notice to all distributors:\n\nOrders for the ${o.delivery} delivery close at ${o.cutoff} today. Please place your order in the app before then.\n\nThank you,\n${DAIRY.en}`;
}

const STATUS: Record<string, [string, string]> = {
  DRAFT: ['Draft', 'ड्राफ्ट'],
  SUBMITTED: ['Submitted', 'जमा'],
  CONFIRMED: ['Confirmed', 'पुष्ट'],
  PROCESSING: ['Being packed', 'तैयारी में'],
  DISPATCHED: ['Dispatched', 'रवाना'],
  DELIVERED: ['Delivered', 'डिलीवर'],
  CLOSED: ['Closed', 'बंद'],
  CANCELLED: ['Cancelled', 'रद्द'],
  REJECTED: ['Rejected', 'अस्वीकृत'],
  ACTIVE: ['Active', 'सक्रिय'],
  PENDING_APPROVAL: ['Awaiting approval', 'स्वीकृति बाकी'],
  SUSPENDED: ['Suspended', 'निलंबित'],
  INACTIVE: ['Inactive', 'निष्क्रिय'],
};

/** An order or distributor status in words. */
export const assistantStatus = (status: string, lang: 'en' | 'hi') =>
  STATUS[status]?.[lang === 'hi' ? 1 : 0] ?? status;

/** "15:30" as "3:30 pm" (Hindi: "3:30 बजे"). */
export function assistantClock(hhmm: string, lang: 'en' | 'hi') {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  const h12 = h % 12 || 12;
  const mm = String(m).padStart(2, '0');
  return lang === 'hi' ? `${h12}:${mm} बजे` : `${h12}:${mm} ${h < 12 ? 'am' : 'pm'}`;
}

/** A mobile number for a wa.me link: digits, with India's 91 in front of a 10-digit number. */
export function assistantWhatsAppNumber(mobile: string | null | undefined): string | null {
  const digits = (mobile ?? '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits.length >= 11 ? digits : null;
}

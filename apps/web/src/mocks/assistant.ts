/**
 * The demo AI assistant (DEC-066). It plays the part the production service
 * plays (Ollama running Qwen3 4B, orchestrated by LangGraph in a small Python
 * service): it works out what the user wants (intent detection), picks out
 * dates, distributors, products, amounts and times, chooses a tool, checks the
 * user may use it, and answers from the demo data.
 *
 * Reads answer at once. Changes never happen here: they come back as an action
 * card with the normal API call, which the app runs only when the user
 * confirms, with the user's own session (the same checks, audit and
 * notifications as the screen).
 *
 * Understands English, Hindi and Hinglish ("aaj ke order", "kal ki demand").
 */
import { http } from 'msw';
import { streamReply } from './assistant-stream';
import {
  ASSISTANT_TOOLS,
  assistantMessageInputSchema,
  type AssistantBlock,
  type AssistantReply,
  type Permission,
} from '@dms/contracts';
import {
  addDays,
  assistantAmount,
  assistantByDelivery,
  assistantDate,
  assistantMarksUnavailable,
  assistantMatchName,
  assistantMatchProducts,
  assistantOrderNumber,
  assistantPaymentMode,
  assistantReason,
  assistantTime,
  assistantClock,
  assistantDraftKind,
  assistantDraftLang,
  assistantPeriod,
  assistantPeriodLabel,
  assistantSales,
  assistantStatus,
  assistantTopN,
  assistantWantsExcel,
  businessDateOf,
  countEn,
  draftOrderReminder,
  draftPaymentReminder,
  draftUnavailableNotice,
  draftWindowNotice,
  type AssistantPeriod,
  type AssistantSaleOrder,
  detectAssistantTool,
  type AssistantTool,
  fromPaise,
  splitCrates,
  stockRegister,
  sumPaise,
  toPaise,
} from '@dms/domain';
import type { MockUser } from './data';
import { statementOf } from './accounts-handlers';
import { stockMoves } from './grn-handlers';
import { orderTotals, type StoredOrder } from './orders-data';
import { resolveFor } from './pricing';
import { API, invalid, latency, ok, readJson, requirePermission } from './respond';
import { db, permissionsOf, type StoredDistributor } from './store';

const ENGINE = 'Demo: built-in rules · Production: Qwen3 4B on Ollama (LangGraph)';

type Lang = 'en' | 'hi';

interface Ctx {
  user: MockUser;
  lang: Lang;
  text: string;
  /** Lower-cased text, for matching. */
  q: string;
  L: (en: string, hi: string) => string;
  trace: AssistantReply['trace'];
}

interface Answer {
  intent: string;
  blocks: AssistantBlock[];
  suggestions: string[];
}

// ---------------------------------------------------------------------------
// Understanding the request: dates, people, products, amounts, times
// ---------------------------------------------------------------------------

const today = () => businessDateOf(new Date());
/** A date the user named (shared rules in @dms/domain), or null. */
const dateIn = (q: string) => assistantDate(q, today());

function distributorIn(q: string): StoredDistributor | null {
  const people = db()
    .distributors.filter((x) => x.code)
    .map((d) => ({ d, code: d.code, names: [d.firmName, d.ownerName] }));
  return assistantMatchName(q, people)?.d ?? null;
}

interface ProductHit {
  id: number;
  label: string;
  packSize: string;
}

function productLabel(
  p: { nameEn: string; nameHi: string | null; packSize: string; uomId: number },
  lang: Lang,
) {
  const uom = db().uom.find((u) => u.id === p.uomId)?.code ?? '';
  return `${lang === 'hi' && p.nameHi ? p.nameHi : p.nameEn} ${p.packSize} ${uom}`.trim();
}

/** Products the text names; the pack size narrows it when given ("500 ml"). */
function productsIn(q: string, lang: Lang): ProductHit[] {
  return assistantMatchProducts(
    q,
    db().products.filter((x) => x.isActive),
  ).map((p) => ({ id: p.id, label: productLabel(p, lang), packSize: p.packSize }));
}

const amountIn = assistantAmount;
const timeIn = assistantTime;

/** A route's name in the reader's language. */
function routeName(id: number, lang: Lang) {
  const r = db().routes.find((x) => x.id === id);
  return r ? (lang === 'hi' && r.nameHi ? r.nameHi : r.nameEn) : String(id);
}

const orderNumberIn = assistantOrderNumber;

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A bar chart of money (paise) per label, the top ten; none for fewer than two. */
function moneyBars(title: string, points: { label: string; paise: number }[]): AssistantBlock[] {
  if (points.length < 2) return [];
  return [
    {
      type: 'chart',
      kind: 'bar',
      title,
      unit: 'money',
      points: points.slice(0, 10).map((p) => ({ label: p.label, value: p.paise / 100 })),
    },
  ];
}

function niceDate(iso: string, lang: Lang) {
  return new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

const placed = (o: StoredOrder) => !['DRAFT', 'CANCELLED', 'REJECTED'].includes(o.status);

function inScope(user: MockUser, routeId: number) {
  return user.routeIds.length === 0 || user.routeIds.includes(routeId);
}

function cratesText(pieces: number, perCrate: number | null, L: Ctx['L']) {
  const { crates, pieces: loose } = splitCrates(pieces, perCrate);
  return (
    [crates ? L(`${crates} cr`, `${crates} क्रेट`) : '', loose ? L(`${loose} pc`, `${loose} नग`) : '']
      .filter(Boolean)
      .join(' + ') || '0'
  );
}

// ---------------------------------------------------------------------------
// Tools: what the assistant can look up
// ---------------------------------------------------------------------------

function ordersSummary(c: Ctx): Answer {
  const { L } = c;
  const named = dateIn(c.q);
  // "for tomorrow" / "delivery" mean the delivery date; otherwise the day orders were placed.
  const byDelivery = assistantByDelivery(c.q);
  const date = named ?? today();
  const orders = db().orders.filter(
    (o) =>
      placed(o) &&
      inScope(c.user, o.routeId) &&
      (byDelivery
        ? o.deliveryDate === date
        : businessDateOf(new Date(o.submittedAt ?? o.createdAt)) === date),
  );
  const value = sumPaise(orders.map((o) => toPaise(orderTotals(o.lines).grandTotal)));
  const pieces = orders.reduce((n, o) => n + o.lines.reduce((m, l) => m + l.quantity, 0), 0);
  const count = (s: string) => orders.filter((o) => o.status === s).length;
  c.trace.push({
    step: L('Read', 'पढ़ा'),
    detail: L(
      `${countEn(orders.length, 'order')} ${byDelivery ? 'for delivery on' : 'placed on'} ${date}`,
      `${date} ${byDelivery ? 'की डिलीवरी के' : 'को दिए गए'} ${orders.length} ऑर्डर`,
    ),
  });
  const routes = new Map<number, { n: number; v: number }>();
  for (const o of orders) {
    const r = routes.get(o.routeId) ?? { n: 0, v: 0 };
    r.n += 1;
    r.v += toPaise(orderTotals(o.lines).grandTotal);
    routes.set(o.routeId, r);
  }
  const when = niceDate(date, c.lang);
  return {
    intent: 'ORDERS_SUMMARY',
    blocks: [
      {
        type: 'text',
        text: orders.length
          ? L(
              `${countEn(orders.length, 'order')} ${byDelivery ? `for delivery on ${when}` : `${orders.length === 1 ? 'was' : 'were'} placed on ${when}`}, worth ${rupees(value)}.`,
              `${when} ${byDelivery ? 'की डिलीवरी के लिए' : 'को'} ${orders.length} ऑर्डर ${byDelivery ? 'हैं' : 'दिए गए'}, कुल ${rupees(value)}।`,
            )
          : L(
              `No orders ${byDelivery ? `for delivery on ${when}` : `were placed on ${when}`} yet.`,
              `${when} ${byDelivery ? 'की डिलीवरी के लिए' : 'को'} अभी कोई ऑर्डर नहीं है।`,
            ),
      },
      {
        type: 'stats',
        items: [
          { label: L('Orders', 'ऑर्डर'), value: String(orders.length), tone: 'info' },
          { label: L('Order value', 'ऑर्डर मूल्य'), value: rupees(value), tone: 'success' },
          { label: L('Pieces', 'नग'), value: pieces.toLocaleString('en-IN'), tone: 'neutral' },
          {
            label: L('Waiting to confirm', 'पुष्टि बाकी'),
            value: String(count('SUBMITTED')),
            tone: count('SUBMITTED') ? 'warning' : 'neutral',
          },
        ],
      },
      ...(orders.length && assistantWantsExcel(c.q)
        ? [
            {
              type: 'table' as const,
              title: L(`Orders · ${when}`, `ऑर्डर · ${when}`),
              columns: [
                { key: 'number', label: L('Order', 'ऑर्डर'), align: 'left' as const },
                { key: 'firm', label: L('Distributor', 'वितरक'), align: 'left' as const },
                { key: 'route', label: L('Route', 'रूट'), align: 'left' as const },
                { key: 'status', label: L('Status', 'स्थिति'), align: 'left' as const },
                { key: 'value', label: L('Value', 'मूल्य'), align: 'right' as const },
              ],
              rows: orders.map((o) => ({
                number: o.orderNumber ?? '',
                firm: firmOf(o.distributorId),
                route: routeName(o.routeId, c.lang),
                status: assistantStatus(o.status, c.lang),
                value: rupees(toPaise(orderTotals(o.lines).grandTotal)),
              })),
              fileName: `orders-list-${date}.xlsx`,
            },
          ]
        : []),
      ...(routes.size
        ? [
            {
              type: 'table' as const,
              title: L('By route', 'रूट के अनुसार'),
              columns: [
                { key: 'route', label: L('Route', 'रूट'), align: 'left' as const },
                { key: 'orders', label: L('Orders', 'ऑर्डर'), align: 'right' as const },
                { key: 'value', label: L('Value', 'मूल्य'), align: 'right' as const },
              ],
              rows: [...routes.entries()].map(([id, r]) => ({
                route: routeName(id, c.lang),
                orders: r.n,
                value: rupees(r.v),
              })),
              fileName: `orders-${date}.xlsx`,
            },
          ]
        : []),
      { type: 'link', label: L('Open Orders', 'ऑर्डर खोलें'), to: '/admin/orders' },
    ],
    suggestions: [
      L('Give me the demand sheet for tomorrow', 'कल की डिमांड शीट दिखाओ'),
      L('Who has not ordered yet?', 'किसने अभी ऑर्डर नहीं दिया?'),
      ...(count('SUBMITTED')
        ? [L('Confirm all submitted orders for tomorrow', 'कल के सभी ऑर्डर कन्फर्म करो')]
        : []),
    ],
  };
}

function demandSheet(c: Ctx): Answer {
  const { L } = c;
  const date = dateIn(c.q) ?? addDays(today(), 1);
  const orders = db().orders.filter(
    (o) => placed(o) && o.deliveryDate === date && inScope(c.user, o.routeId),
  );
  const qty = new Map<number, number>();
  for (const o of orders)
    for (const l of o.lines)
      qty.set(l.productId, (qty.get(l.productId) ?? 0) + (l.dispatchedQuantity ?? l.quantity));
  const products = db()
    .products.filter((p) => qty.has(p.id))
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const rows = products.map((p) => {
    const total = qty.get(p.id)!;
    const { crates, pieces } = splitCrates(total, p.unitsPerCrate ?? null);
    return {
      product: productLabel(p, c.lang),
      crates: p.unitsPerCrate ? crates : '—',
      loose: p.unitsPerCrate ? pieces : total,
      pieces: total,
    };
  });
  const crates = rows.reduce((n, r) => n + (typeof r.crates === 'number' ? r.crates : 0), 0);
  const distributors = new Set(orders.map((o) => o.distributorId)).size;
  c.trace.push({
    step: L('Read', 'पढ़ा'),
    detail: L(
      `${orders.length} orders, ${rows.length} products for ${date}`,
      `${date} के ${orders.length} ऑर्डर, ${rows.length} उत्पाद`,
    ),
  });
  const when = niceDate(date, c.lang);
  return {
    intent: 'DEMAND_SHEET',
    blocks: rows.length
      ? [
          {
            type: 'text',
            text: L(
              `Demand for delivery on ${when}: ${orders.length} orders from ${distributors} distributors, about ${crates} crates. Quantities are what is being sent (the dispatcher's figure where set).`,
              `${when} की डिलीवरी की मांग: ${distributors} वितरकों के ${orders.length} ऑर्डर, लगभग ${crates} क्रेट। मात्रा वही है जो भेजी जा रही है।`,
            ),
          },
          {
            type: 'stats',
            items: [
              { label: L('Orders', 'ऑर्डर'), value: String(orders.length), tone: 'info' },
              { label: L('Distributors', 'वितरक'), value: String(distributors), tone: 'neutral' },
              { label: L('Products', 'उत्पाद'), value: String(rows.length), tone: 'neutral' },
              { label: L('Crates', 'क्रेट'), value: String(crates), tone: 'success' },
            ],
          },
          {
            type: 'table',
            title: L(`Demand sheet · ${when}`, `डिमांड शीट · ${when}`),
            columns: [
              { key: 'product', label: L('Product', 'उत्पाद'), align: 'left' },
              { key: 'crates', label: L('Crates', 'क्रेट'), align: 'right' },
              { key: 'loose', label: L('Loose pieces', 'खुले नग'), align: 'right' },
              { key: 'pieces', label: L('Total pieces', 'कुल नग'), align: 'right' },
            ],
            rows,
            fileName: `demand-sheet-${date}.xlsx`,
          },
          {
            type: 'link',
            label: L('Open the demand sheet', 'डिमांड शीट खोलें'),
            to: '/admin/demand-sheet',
          },
        ]
      : [
          {
            type: 'text',
            text: L(
              `There are no orders for delivery on ${when} yet.`,
              `${when} की डिलीवरी के लिए अभी कोई ऑर्डर नहीं है।`,
            ),
          },
        ],
    suggestions: [
      L('Who has not ordered yet?', 'किसने अभी ऑर्डर नहीं दिया?'),
      L("What is today's closing stock?", 'आज का अंतिम स्टॉक क्या है?'),
    ],
  };
}

function notOrdered(c: Ctx): Answer {
  const { L } = c;
  const date = dateIn(c.q) ?? addDays(today(), 1);
  const ordered = new Set(
    db()
      .orders.filter((o) => placed(o) && o.deliveryDate === date)
      .map((o) => o.distributorId),
  );
  const missing = db().distributors.filter(
    (d) =>
      d.code &&
      d.status === 'ACTIVE' &&
      !ordered.has(d.id) &&
      (d.primaryRouteId == null || inScope(c.user, d.primaryRouteId)),
  );
  c.trace.push({
    step: L('Read', 'पढ़ा'),
    detail: L(
      `${missing.length} without an order for ${date}`,
      `${date} के लिए ${missing.length} बिना ऑर्डर`,
    ),
  });
  const when = niceDate(date, c.lang);
  return {
    intent: 'NOT_ORDERED',
    blocks: [
      {
        type: 'text',
        text: missing.length
          ? L(
              `${missing.length === 1 ? '1 distributor has' : `${missing.length} distributors have`} not ordered for ${when}.`,
              `${missing.length} वितरकों ने ${when} के लिए ऑर्डर नहीं दिया है।`,
            )
          : L(`Everyone has ordered for ${when}.`, `सभी ने ${when} के लिए ऑर्डर दे दिया है।`),
      },
      ...(missing.length
        ? [
            {
              type: 'table' as const,
              title: L('Not ordered yet', 'अभी ऑर्डर नहीं दिया'),
              columns: [
                { key: 'firm', label: L('Distributor', 'वितरक'), align: 'left' as const },
                { key: 'code', label: L('Code', 'कोड'), align: 'left' as const },
                { key: 'route', label: L('Route', 'रूट'), align: 'left' as const },
              ],
              rows: missing.map((d) => ({
                firm: d.firmName,
                code: d.code ?? '',
                route: d.primaryRouteId ? routeName(d.primaryRouteId, c.lang) : '',
              })),
              fileName: `not-ordered-${date}.xlsx`,
            },
            {
              type: 'link' as const,
              label: L('Open order windows', 'ऑर्डर विंडो खोलें'),
              to: '/admin/order-windows',
            },
          ]
        : []),
    ],
    suggestions: missing[0]
      ? [
          L(
            `Keep ordering open for ${missing[0].firmName} until 6 pm`,
            `${missing[0].firmName} के लिए 6 बजे तक ऑर्डर खुला रखो`,
          ),
        ]
      : [L('Give me the demand sheet for tomorrow', 'कल की डिमांड शीट दिखाओ')],
  };
}

function stock(c: Ctx): Answer {
  const { L } = c;
  const date = dateIn(c.q) ?? today();
  const products = db()
    .products.filter((p) => p.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const rows = stockRegister(
    date,
    products.map((p) => p.id),
    stockMoves(),
  ).filter((r) => r.opening || r.received || r.sold || r.returned || r.adjusted || r.closing);
  const per = (id: number) => products.find((p) => p.id === id)?.unitsPerCrate ?? null;
  const whole = (k: 'received' | 'sold' | 'closing') =>
    rows.reduce((n, r) => n + (per(r.productId) ? Math.trunc(r[k] / per(r.productId)!) : 0), 0);
  const short = rows.filter((r) => r.closing < 0);
  c.trace.push({
    step: L('Read', 'पढ़ा'),
    detail: L(
      `Stock register for ${date}: ${rows.length} products`,
      `${date} का स्टॉक रजिस्टर: ${rows.length} उत्पाद`,
    ),
  });
  const when = niceDate(date, c.lang);
  return {
    intent: 'STOCK',
    blocks: rows.length
      ? [
          {
            type: 'text',
            text: L(
              `Stock on ${when}: ${whole('received')} crates received, ${whole('sold')} sent to distributors, ${whole('closing')} crates closing.${short.length ? ` ${short.length} products are below zero — a GRN may be missing.` : ''}`,
              `${when} का स्टॉक: ${whole('received')} क्रेट प्राप्त, ${whole('sold')} वितरकों को भेजे, ${whole('closing')} क्रेट अंतिम स्टॉक।${short.length ? ` ${short.length} उत्पाद शून्य से नीचे हैं — कोई GRN छूटा हो सकता है।` : ''}`,
            ),
          },
          {
            type: 'stats',
            items: [
              {
                label: L('Received (crates)', 'प्राप्त (क्रेट)'),
                value: String(whole('received')),
                tone: 'success',
              },
              {
                label: L('Sent (crates)', 'भेजे (क्रेट)'),
                value: String(whole('sold')),
                tone: 'warning',
              },
              {
                label: L('Closing (crates)', 'अंतिम (क्रेट)'),
                value: String(whole('closing')),
                tone: short.length ? 'danger' : 'info',
              },
            ],
          },
          {
            type: 'table',
            title: L(`Stock register · ${when}`, `स्टॉक रजिस्टर · ${when}`),
            columns: [
              { key: 'product', label: L('Product', 'उत्पाद'), align: 'left' },
              { key: 'opening', label: L('Opening', 'शुरुआती'), align: 'right' },
              { key: 'received', label: L('Received', 'प्राप्त'), align: 'right' },
              { key: 'sold', label: L('Sold', 'बिका'), align: 'right' },
              { key: 'closing', label: L('Closing', 'अंतिम'), align: 'right' },
            ],
            rows: rows.map((r) => {
              const p = products.find((x) => x.id === r.productId)!;
              return {
                product: productLabel(p, c.lang),
                opening: cratesText(r.opening, per(r.productId), L),
                received: cratesText(r.received, per(r.productId), L),
                sold: cratesText(r.sold, per(r.productId), L),
                closing: cratesText(r.closing, per(r.productId), L),
              };
            }),
            fileName: `stock-${date}.xlsx`,
          },
          {
            type: 'link',
            label: L('Open the stock register', 'स्टॉक रजिस्टर खोलें'),
            to: '/admin/stock',
          },
        ]
      : [
          {
            type: 'text',
            text: L(
              `No stock movement on ${when} yet. Post a GRN when a truck arrives.`,
              `${when} को अभी कोई स्टॉक नहीं आया-गया। ट्रक आने पर GRN पोस्ट करें।`,
            ),
          },
        ],
    suggestions: [
      L('Show the latest GRNs', 'हाल के GRN दिखाओ'),
      L('Give me the demand sheet for tomorrow', 'कल की डिमांड शीट दिखाओ'),
    ],
  };
}

function grns(c: Ctx): Answer {
  const { L } = c;
  const list = [...db().grns].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, 8);
  c.trace.push({
    step: L('Read', 'पढ़ा'),
    detail: L(`${list.length} latest GRNs`, `हाल के ${list.length} GRN`),
  });
  return {
    intent: 'GRN_LIST',
    blocks: list.length
      ? [
          {
            type: 'text',
            text: L(`The latest ${list.length} trucks received:`, `हाल में आए ${list.length} ट्रक:`),
          },
          {
            type: 'table',
            title: L('Latest GRNs', 'हाल के GRN'),
            columns: [
              { key: 'number', label: L('GRN', 'GRN'), align: 'left' },
              { key: 'date', label: L('Stock date', 'स्टॉक दिनांक'), align: 'left' },
              { key: 'vehicle', label: L('Vehicle', 'वाहन'), align: 'left' },
              { key: 'crates', label: L('Net crates', 'कुल क्रेट'), align: 'right' },
              { key: 'status', label: L('Status', 'स्थिति'), align: 'left' },
            ],
            rows: list.map((g) => ({
              number: g.grnNumber,
              date: g.stockDate,
              vehicle: g.vehicleNo,
              crates: g.lines.reduce((n, l) => n + l.crates, 0),
              status: g.status,
            })),
            fileName: 'grns.xlsx',
          },
          { type: 'link', label: L('Open GRNs', 'GRN खोलें'), to: '/admin/grn' },
        ]
      : [{ type: 'text', text: L('No GRNs have been recorded yet.', 'अभी कोई GRN दर्ज नहीं है।') }],
    suggestions: [L("What is today's closing stock?", 'आज का अंतिम स्टॉक क्या है?')],
  };
}

function dues(c: Ctx): Answer {
  const { L } = c;
  const d = distributorIn(c.q);
  if (d) return account(c, d);
  const rows = db()
    .distributors.filter(
      (x) => x.code && (x.primaryRouteId == null || inScope(c.user, x.primaryRouteId)),
    )
    .map((x) => ({ d: x, out: toPaise(statementOf(x).summary.outstanding) }))
    .filter((x) => x.out > 0)
    .sort((a, b) => b.out - a.out);
  const total = sumPaise(rows.map((r) => r.out));
  c.trace.push({
    step: L('Read', 'पढ़ा'),
    detail: L(`${rows.length} accounts with dues`, `बकाया वाले ${rows.length} खाते`),
  });
  return {
    intent: 'DUES',
    blocks: rows.length
      ? [
          {
            type: 'text',
            text: L(
              `${rows.length === 1 ? '1 distributor owes' : `${rows.length} distributors owe`} ${rupees(total)} in all.`,
              `${rows.length} वितरकों पर कुल ${rupees(total)} बकाया है।`,
            ),
          },
          {
            type: 'stats',
            items: [
              { label: L('Total outstanding', 'कुल बकाया'), value: rupees(total), tone: 'danger' },
              {
                label: L('Distributors owing', 'बकाया वाले वितरक'),
                value: String(rows.length),
                tone: 'warning',
              },
            ],
          },
          ...moneyBars(
            L('Most owed', 'सबसे ज़्यादा बकाया'),
            rows.map((r) => ({ label: r.d.firmName, paise: r.out })),
          ),
          {
            type: 'table',
            title: L('Outstanding by distributor', 'वितरक अनुसार बकाया'),
            columns: [
              { key: 'firm', label: L('Distributor', 'वितरक'), align: 'left' },
              { key: 'code', label: L('Code', 'कोड'), align: 'left' },
              { key: 'due', label: L('Outstanding', 'बकाया'), align: 'right' },
            ],
            rows: rows.map((r) => ({
              firm: r.d.firmName,
              code: r.d.code ?? '',
              due: rupees(r.out),
            })),
            fileName: 'outstanding.xlsx',
          },
          { type: 'link', label: L('Open Accounts', 'खाते खोलें'), to: '/admin/accounts' },
        ]
      : [
          {
            type: 'text',
            text: L('Nobody owes anything right now.', 'अभी किसी पर कोई बकाया नहीं है।'),
          },
        ],
    suggestions: rows[0]
      ? [L(`Show the account of ${rows[0].d.firmName}`, `${rows[0].d.firmName} का खाता दिखाओ`)]
      : [],
  };
}

function account(c: Ctx, d: StoredDistributor): Answer {
  const { L } = c;
  const st = statementOf(d);
  const s = st.summary;
  c.trace.push({ step: L('Found', 'मिला'), detail: `${d.firmName} (${d.code})` });
  return {
    intent: 'DISTRIBUTOR_ACCOUNT',
    blocks: [
      {
        type: 'text',
        text:
          toPaise(s.outstanding) > 0
            ? L(
                `${d.firmName} owes ${rupees(toPaise(s.outstanding))}.`,
                `${d.firmName} पर ${rupees(toPaise(s.outstanding))} बकाया है।`,
              )
            : L(
                `${d.firmName} owes nothing (paid ahead ${rupees(-toPaise(s.outstanding))}).`,
                `${d.firmName} पर कोई बकाया नहीं (${rupees(-toPaise(s.outstanding))} अग्रिम)।`,
              ),
      },
      {
        type: 'stats',
        items: [
          { label: L('Billed', 'बिल'), value: rupees(toPaise(s.billed)), tone: 'info' },
          { label: L('Credit', 'क्रेडिट'), value: rupees(toPaise(s.credit)), tone: 'warning' },
          { label: L('Paid', 'भुगतान'), value: rupees(toPaise(s.paid)), tone: 'success' },
          {
            label: L('Outstanding', 'बकाया'),
            value: rupees(Math.max(0, toPaise(s.outstanding))),
            tone: toPaise(s.outstanding) > 0 ? 'danger' : 'success',
          },
        ],
      },
      {
        type: 'table',
        title: L('Latest entries', 'हाल की प्रविष्टियाँ'),
        columns: [
          { key: 'date', label: L('Date', 'दिनांक'), align: 'left' },
          { key: 'kind', label: L('Entry', 'प्रविष्टि'), align: 'left' },
          { key: 'amount', label: L('Amount', 'राशि'), align: 'right' },
          { key: 'balance', label: L('Balance', 'शेष'), align: 'right' },
        ],
        rows: st.entries.slice(0, 8).map((e) => ({
          date: e.date,
          kind: e.order?.orderNumber ? `${e.kind} · ${e.order.orderNumber}` : e.kind,
          amount: rupees(toPaise(e.amount)),
          balance: rupees(toPaise(e.balance)),
        })),
        fileName: `account-${d.code}.xlsx`,
      },
      { type: 'link', label: L('Open the account', 'खाता खोलें'), to: `/admin/accounts/${d.id}` },
    ],
    suggestions: [
      L(
        `Record a payment of ₹5000 from ${d.firmName} in cash`,
        `${d.firmName} से ₹5000 नकद भुगतान दर्ज करो`,
      ),
    ],
  };
}

function price(c: Ctx): Answer {
  const { L } = c;
  const hits = productsIn(c.q, c.lang);
  if (!hits.length)
    return clarify(
      c,
      'PRICE',
      L(
        'Which product? For example: "Price of Full Cream Milk 500 ml".',
        'कौन-सा उत्पाद? जैसे: "फुल क्रीम दूध 500 ml की कीमत"।',
      ),
    );
  const now = Date.now();
  const rows = hits.map((h) => {
    const p = resolveFor(db().prices, h.id, 0, 0, now);
    return {
      product: h.label,
      price: p ? `₹${p.price}` : '—',
      retail: p?.retailPrice ? `₹${p.retailPrice}` : '—',
      mrp: p?.mrp ? `₹${p.mrp}` : '—',
    };
  });
  c.trace.push({ step: L('Found', 'मिला'), detail: hits.map((h) => h.label).join(', ') });
  return {
    intent: 'PRODUCT_PRICE',
    blocks: [
      {
        type: 'text',
        text: L(
          'Base prices per piece, GST inclusive. A route or distributor price, where set, takes priority.',
          'प्रति नग आधार कीमत, GST सहित। रूट या वितरक की अलग कीमत हो तो वही लागू होती है।',
        ),
      },
      {
        type: 'table',
        title: L('Prices', 'कीमतें'),
        columns: [
          { key: 'product', label: L('Product', 'उत्पाद'), align: 'left' },
          { key: 'price', label: L('Distributor price', 'वितरक कीमत'), align: 'right' },
          { key: 'retail', label: L('Retail price', 'खुदरा कीमत'), align: 'right' },
          { key: 'mrp', label: 'MRP', align: 'right' },
        ],
        rows,
        fileName: null,
      },
      { type: 'link', label: L('Open Prices', 'कीमतें खोलें'), to: '/admin/prices' },
    ],
    suggestions: [L(`Mark ${hits[0]!.label} as unavailable`, `${hits[0]!.label} को अनुपलब्ध करो`)],
  };
}

// ---------------------------------------------------------------------------
// Changes: proposed as an action; the app runs it only when the user confirms
// ---------------------------------------------------------------------------

function confirmOrders(c: Ctx): Answer {
  const { L } = c;
  const date = dateIn(c.q) ?? addDays(today(), 1);
  const list = db().orders.filter(
    (o) => o.status === 'SUBMITTED' && o.deliveryDate === date && inScope(c.user, o.routeId),
  );
  const when = niceDate(date, c.lang);
  if (!list.length)
    return {
      intent: 'CONFIRM_ORDERS',
      blocks: [
        {
          type: 'text',
          text: L(
            `There are no submitted orders waiting for ${when}.`,
            `${when} के लिए कोई ऑर्डर पुष्टि के लिए बाकी नहीं है।`,
          ),
        },
      ],
      suggestions: [L('How many orders for tomorrow?', 'कल की डिलीवरी के कितने ऑर्डर हैं?')],
    };
  const value = sumPaise(list.map((o) => toPaise(orderTotals(o.lines).grandTotal)));
  c.trace.push({
    step: L('Prepared', 'तैयार'),
    detail: L(
      `Confirm ${countEn(list.length, 'order')} (waits for you)`,
      `${list.length} ऑर्डर कन्फर्म (आपकी पुष्टि पर)`,
    ),
  });
  return {
    intent: 'CONFIRM_ORDERS',
    blocks: [
      {
        type: 'text',
        text: L(
          `I can confirm ${countEn(list.length, 'submitted order')} for ${when}. Check and confirm:`,
          `मैं ${when} के ${list.length} ऑर्डर कन्फर्म कर सकता हूँ। जाँचकर पुष्टि करें:`,
        ),
      },
      {
        type: 'action',
        id: `act_${crypto.randomUUID().slice(0, 8)}`,
        title: L('Confirm orders', 'ऑर्डर कन्फर्म करें'),
        lines: [
          { label: L('Delivery', 'डिलीवरी'), value: when },
          { label: L('Orders', 'ऑर्डर'), value: String(list.length) },
          { label: L('Value', 'मूल्य'), value: rupees(value) },
          {
            label: L('Order numbers', 'ऑर्डर नंबर'),
            value:
              list
                .slice(0, 6)
                .map((o) => o.orderNumber)
                .join(', ') + (list.length > 6 ? ' …' : ''),
          },
        ],
        request: {
          method: 'POST',
          path: '/orders/transitions/bulk',
          body: { action: 'CONFIRM', orderIds: list.map((o) => o.id) },
          idempotent: false,
        },
        confirmLabel: L(`Confirm ${countEn(list.length, 'order')}`, `${list.length} ऑर्डर कन्फर्म करें`),
        doneText: L(
          `Done: ${countEn(list.length, 'order')} for ${when} ${list.length === 1 ? 'is' : 'are'} confirmed and the distributors are told.`,
          `हो गया: ${when} के ${list.length} ऑर्डर कन्फर्म हुए और वितरकों को सूचना गई।`,
        ),
        destructive: false,
      },
    ],
    suggestions: [L('Give me the demand sheet for tomorrow', 'कल की डिमांड शीट दिखाओ')],
  };
}

function cancelOrder(c: Ctx): Answer {
  const { L } = c;
  const number = orderNumberIn(c.text);
  const o = number
    ? db().orders.find((x) => x.orderNumber === number && inScope(c.user, x.routeId))
    : undefined;
  if (!o)
    return clarify(
      c,
      'CANCEL_ORDER',
      L(
        'Which order? Give its number, for example: "Cancel order AM261201-000123 because the distributor asked".',
        'कौन-सा ऑर्डर? नंबर बताएँ, जैसे: "ऑर्डर AM261201-000123 रद्द करो क्योंकि वितरक ने कहा"।',
      ),
    );
  if (!['SUBMITTED', 'CONFIRMED', 'PROCESSING'].includes(o.status))
    return clarify(
      c,
      'CANCEL_ORDER',
      L(
        `Order ${o.orderNumber} is ${o.status.toLowerCase()} and can no longer be cancelled.`,
        `ऑर्डर ${o.orderNumber} की स्थिति ${o.status} है, अब रद्द नहीं हो सकता।`,
      ),
    );
  const reason = assistantReason(c.text);
  if (!reason)
    return clarify(
      c,
      'CANCEL_ORDER',
      L(
        `Why should order ${o.orderNumber} be cancelled? The distributor sees the reason. Say: "Cancel order ${o.orderNumber} because …".`,
        `ऑर्डर ${o.orderNumber} क्यों रद्द करें? वितरक को कारण दिखेगा। कहें: "ऑर्डर ${o.orderNumber} रद्द करो क्योंकि …"।`,
      ),
    );
  const d = db().distributors.find((x) => x.id === o.distributorId);
  c.trace.push({
    step: L('Prepared', 'तैयार'),
    detail: L(`Cancel ${o.orderNumber} (waits for you)`, `${o.orderNumber} रद्द (आपकी पुष्टि पर)`),
  });
  return {
    intent: 'CANCEL_ORDER',
    blocks: [
      {
        type: 'action',
        id: `act_${crypto.randomUUID().slice(0, 8)}`,
        title: L('Cancel order', 'ऑर्डर रद्द करें'),
        lines: [
          { label: L('Order', 'ऑर्डर'), value: o.orderNumber ?? '' },
          { label: L('Distributor', 'वितरक'), value: d?.firmName ?? '' },
          { label: L('Value', 'मूल्य'), value: rupees(toPaise(orderTotals(o.lines).grandTotal)) },
          { label: L('Reason', 'कारण'), value: reason },
        ],
        request: {
          method: 'POST',
          path: `/orders/${o.id}/transitions`,
          body: { action: 'CANCEL', reason },
          idempotent: false,
        },
        confirmLabel: L('Cancel the order', 'ऑर्डर रद्द करें'),
        doneText: L(
          `Order ${o.orderNumber} is cancelled and the distributor is told.`,
          `ऑर्डर ${o.orderNumber} रद्द हुआ और वितरक को सूचना गई।`,
        ),
        destructive: true,
      },
    ],
    suggestions: [],
  };
}

function productAvailability(c: Ctx): Answer {
  const { L } = c;
  const off = assistantMarksUnavailable(c.q);
  const hits = productsIn(c.q, c.lang);
  if (hits.length !== 1)
    return clarify(
      c,
      'PRODUCT_AVAILABILITY',
      hits.length
        ? L(
            `Which pack? ${hits.map((h) => h.label).join(', ')}.`,
            `कौन-सा पैक? ${hits.map((h) => h.label).join(', ')}।`,
          )
        : L(
            'Which product? For example: "Mark Paneer 200 g unavailable".',
            'कौन-सा उत्पाद? जैसे: "पनीर 200 ग्रा. अनुपलब्ध करो"।',
          ),
    );
  const p = db().products.find((x) => x.id === hits[0]!.id)!;
  c.trace.push({
    step: L('Prepared', 'तैयार'),
    detail: `${hits[0]!.label} → ${off ? 'unavailable' : 'available'}`,
  });
  return {
    intent: 'PRODUCT_AVAILABILITY',
    blocks: [
      {
        type: 'action',
        id: `act_${crypto.randomUUID().slice(0, 8)}`,
        title: off ? L('Mark unavailable', 'अनुपलब्ध करें') : L('Mark available', 'उपलब्ध करें'),
        lines: [
          { label: L('Product', 'उत्पाद'), value: hits[0]!.label },
          {
            label: L('Now', 'अभी'),
            value: p.isAvailable ? L('Available', 'उपलब्ध') : L('Unavailable', 'अनुपलब्ध'),
          },
          {
            label: L('After', 'बाद में'),
            value: off
              ? L('Unavailable: distributors cannot order it', 'अनुपलब्ध: वितरक ऑर्डर नहीं कर पाएँगे')
              : L('Available to order', 'ऑर्डर के लिए उपलब्ध'),
          },
        ],
        request: {
          method: 'PATCH',
          path: `/products/${p.id}/status`,
          body: off
            ? {
                isAvailable: false,
                unavailableReasonEn: 'Temporarily unavailable',
                unavailableReasonHi: 'अस्थायी रूप से उपलब्ध नहीं',
              }
            : { isAvailable: true, unavailableReasonEn: null, unavailableReasonHi: null },
          idempotent: false,
        },
        confirmLabel: off ? L('Mark unavailable', 'अनुपलब्ध करें') : L('Mark available', 'उपलब्ध करें'),
        doneText: L(
          `${hits[0]!.label} is now ${off ? 'unavailable' : 'available'}.`,
          `${hits[0]!.label} अब ${off ? 'अनुपलब्ध' : 'उपलब्ध'} है।`,
        ),
        destructive: off,
      },
    ],
    suggestions: [],
  };
}

function keepWindowOpen(c: Ctx): Answer {
  const { L } = c;
  const d = distributorIn(c.q);
  const time = timeIn(c.q.replace(d?.firmName.toLowerCase() ?? '', ' '));
  if (!d || !time)
    return clarify(
      c,
      'KEEP_WINDOW_OPEN',
      L(
        'For whom, and until when? For example: "Keep ordering open for Shiv Shakti Dairy until 6 pm".',
        'किसके लिए और कब तक? जैसे: "शिव शक्ति डेयरी के लिए 6 बजे तक ऑर्डर खुला रखो"।',
      ),
    );
  const until = new Date(`${today()}T${time}:00+05:30`);
  const deliveryDate = addDays(today(), 1);
  const at = until.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
  c.trace.push({ step: L('Prepared', 'तैयार'), detail: `${d.firmName} → ${time}` });
  return {
    intent: 'KEEP_WINDOW_OPEN',
    blocks: [
      {
        type: 'action',
        id: `act_${crypto.randomUUID().slice(0, 8)}`,
        title: L('Keep ordering open', 'ऑर्डर खुला रखें'),
        lines: [
          { label: L('Distributor', 'वितरक'), value: `${d.firmName} (${d.code})` },
          { label: L('Delivery', 'डिलीवरी'), value: niceDate(deliveryDate, c.lang) },
          { label: L('Open until', 'कब तक'), value: at },
          {
            label: L('Reason', 'कारण'),
            value: L('Asked through the AI assistant', 'AI सहायक से कहा गया'),
          },
        ],
        request: {
          method: 'POST',
          path: '/order-windows',
          body: {
            distributorId: d.id,
            deliveryDate,
            cycleCode: 'AM',
            until: until.toISOString(),
            reason: `Asked through the AI assistant: ${c.text}`.slice(0, 255),
          },
          idempotent: false,
        },
        confirmLabel: L('Keep it open', 'खुला रखें'),
        doneText: L(
          `Ordering stays open for ${d.firmName} until ${at}; they are told.`,
          `${d.firmName} के लिए ${at} तक ऑर्डर खुला है; उन्हें सूचना गई।`,
        ),
        destructive: false,
      },
    ],
    suggestions: [L('Who has not ordered yet?', 'किसने अभी ऑर्डर नहीं दिया?')],
  };
}

function recordPayment(c: Ctx): Answer {
  const { L } = c;
  const d = distributorIn(c.q);
  const amount = amountIn(c.q);
  if (!d || !amount)
    return clarify(
      c,
      'RECORD_PAYMENT',
      L(
        'From whom, and how much? For example: "Record a payment of ₹5000 from Govind Kumar Traders in cash".',
        'किससे और कितना? जैसे: "गोविंद कुमार ट्रेडर्स से ₹5000 नकद भुगतान दर्ज करो"।',
      ),
    );
  const mode = assistantPaymentMode(c.q);
  const value = fromPaise(Math.round(amount * 100));
  c.trace.push({ step: L('Prepared', 'तैयार'), detail: `${d.firmName} ← ₹${value} (${mode})` });
  return {
    intent: 'RECORD_PAYMENT',
    blocks: [
      {
        type: 'action',
        id: `act_${crypto.randomUUID().slice(0, 8)}`,
        title: L('Record payment', 'भुगतान दर्ज करें'),
        lines: [
          { label: L('From', 'किससे'), value: `${d.firmName} (${d.code})` },
          { label: L('Amount', 'राशि'), value: rupees(Math.round(amount * 100)) },
          { label: L('Mode', 'तरीका'), value: mode },
          { label: L('Date', 'दिनांक'), value: niceDate(today(), c.lang) },
          {
            label: L('Goes to', 'कहाँ जाएगा'),
            value: L(
              'Their credit; they choose the order to use it on',
              'उनका क्रेडिट; वे चुनेंगे किस ऑर्डर पर लगाना है',
            ),
          },
        ],
        request: {
          method: 'POST',
          path: `/accounts/${d.id}/payments`,
          body: { amount: value, date: today(), mode, note: 'Recorded through the AI assistant' },
          idempotent: true,
        },
        confirmLabel: L('Record payment', 'भुगतान दर्ज करें'),
        doneText: L(
          `Recorded ${rupees(Math.round(amount * 100))} from ${d.firmName}; they are told.`,
          `${d.firmName} से ${rupees(Math.round(amount * 100))} दर्ज हुआ; उन्हें सूचना गई।`,
        ),
        destructive: false,
      },
    ],
    suggestions: [L(`Show the account of ${d.firmName}`, `${d.firmName} का खाता दिखाओ`)],
  };
}

// ---------------------------------------------------------------------------
// Routing: which tool, and may the user use it
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Reports, one order, distributors and messages
// ---------------------------------------------------------------------------

const firmOf = (id: number) => db().distributors.find((d) => d.id === id)?.firmName ?? `#${id}`;

function saleOrders(c: Ctx): AssistantSaleOrder[] {
  return db()
    .orders.filter((o) => inScope(c.user, o.routeId))
    .map((o) => ({
      distributorId: o.distributorId,
      routeId: o.routeId,
      status: o.status,
      deliveryDate: o.deliveryDate,
      lines: o.lines.map((l) => ({
        productId: l.productId,
        quantity: l.quantity,
        sent: l.dispatchedQuantity ?? null,
        unitPrice: l.unitPrice,
      })),
    }));
}

function productRow(id: number, lang: Lang) {
  const p = db().products.find((x) => x.id === id);
  return { label: p ? productLabel(p, lang) : `#${id}`, perCrate: p?.unitsPerCrate ?? null };
}

function spanText(p: AssistantPeriod, lang: Lang) {
  const a = niceDate(p.from, lang);
  return p.from === p.to ? a : `${a} – ${niceDate(p.to, lang)}`;
}

function salesReport(c: Ctx): Answer {
  const { L } = c;
  const period = assistantPeriod(c.q, today());
  const s = assistantSales(saleOrders(c), period);
  const when = assistantPeriodLabel(period, c.lang);
  const span = spanText(period, c.lang);
  c.trace.push({ step: L('Period', 'अवधि'), detail: `${period.from} → ${period.to}` });
  c.trace.push({ step: L('Read', 'पढ़ा'), detail: countEn(s.orders, 'order') });
  if (!s.orders)
    return {
      intent: 'SALES_REPORT',
      blocks: [
        {
          type: 'text',
          text: L(
            `No sales for delivery ${when} (${span}).`,
            `${when} (${span}) की डिलीवरी में कोई बिक्री नहीं।`,
          ),
        },
      ],
      suggestions: [L('Sales report for last month', 'पिछले महीने की बिक्री रिपोर्ट')],
    };
  const top = s.byProduct[0];
  return {
    intent: 'SALES_REPORT',
    blocks: [
      {
        type: 'text',
        text: L(
          `Sales ${when} (${span}): ${rupees(s.value)} from ${countEn(s.orders, 'order')} by ${countEn(s.distributors, 'distributor')}.${top ? ` ${productRow(top.productId, 'en').label} sold the most.` : ''}`,
          `${when} (${span}) की बिक्री: ${s.distributors} वितरकों के ${s.orders} ऑर्डर से ${rupees(s.value)}।${top ? ` सबसे ज़्यादा ${productRow(top.productId, 'hi').label} बिका।` : ''}`,
        ),
      },
      {
        type: 'stats',
        items: [
          { label: L('Sales value', 'बिक्री मूल्य'), value: rupees(s.value), tone: 'success' },
          { label: L('Orders', 'ऑर्डर'), value: String(s.orders), tone: 'info' },
          { label: L('Pieces', 'नग'), value: s.pieces.toLocaleString('en-IN'), tone: 'neutral' },
          { label: L('Distributors', 'वितरक'), value: String(s.distributors), tone: 'warning' },
        ],
      },
      ...moneyBars(
        L(`Sales by product · ${span}`, `उत्पाद अनुसार बिक्री · ${span}`),
        s.byProduct.map((x) => ({ label: productRow(x.productId, c.lang).label, paise: x.value })),
      ),
      {
        type: 'table',
        title: L(`Sales by product · ${span}`, `उत्पाद अनुसार बिक्री · ${span}`),
        columns: [
          { key: 'product', label: L('Product', 'उत्पाद'), align: 'left' },
          { key: 'pieces', label: L('Pieces', 'नग'), align: 'right' },
          { key: 'crates', label: L('Crates', 'क्रेट'), align: 'right' },
          { key: 'value', label: L('Value', 'मूल्य'), align: 'right' },
        ],
        rows: s.byProduct.map((x) => {
          const p = productRow(x.productId, c.lang);
          return {
            product: p.label,
            pieces: x.pieces,
            crates: cratesText(x.pieces, p.perCrate, L),
            value: rupees(x.value),
          };
        }),
        fileName: `sales-by-product-${period.from}-${period.to}.xlsx`,
      },
      {
        type: 'table',
        title: L(`Sales by distributor · ${span}`, `वितरक अनुसार बिक्री · ${span}`),
        columns: [
          { key: 'firm', label: L('Distributor', 'वितरक'), align: 'left' },
          { key: 'orders', label: L('Orders', 'ऑर्डर'), align: 'right' },
          { key: 'value', label: L('Value', 'मूल्य'), align: 'right' },
        ],
        rows: s.byDistributor.map((x) => ({
          firm: firmOf(x.distributorId),
          orders: x.orders,
          value: rupees(x.value),
        })),
        fileName: `sales-by-distributor-${period.from}-${period.to}.xlsx`,
      },
      { type: 'link', label: L('Open Reports', 'रिपोर्ट खोलें'), to: '/admin/reports' },
    ],
    suggestions: [
      L(`Top 5 products ${when}`, `${when} के टॉप 5 उत्पाद`),
      L('Sales report for last month in Excel', 'पिछले महीने की बिक्री रिपोर्ट Excel में'),
    ],
  };
}

function topProducts(c: Ctx): Answer {
  const { L } = c;
  const n = assistantTopN(c.q);
  const period = assistantPeriod(c.q, today());
  const s = assistantSales(saleOrders(c), period);
  const when = assistantPeriodLabel(period, c.lang);
  const span = spanText(period, c.lang);
  const list = s.byProduct.slice(0, n);
  c.trace.push({ step: L('Period', 'अवधि'), detail: `${period.from} → ${period.to}` });
  c.trace.push({ step: L('Ranked', 'क्रम'), detail: `${list.length} / ${s.byProduct.length}` });
  if (!list.length)
    return {
      intent: 'TOP_PRODUCTS',
      blocks: [
        {
          type: 'text',
          text: L(`Nothing was sold ${when} (${span}).`, `${when} (${span}) कुछ नहीं बिका।`),
        },
      ],
      suggestions: [L('Top 5 products last month', 'पिछले महीने के टॉप 5 उत्पाद')],
    };
  const lead = productRow(list[0]!.productId, c.lang).label;
  return {
    intent: 'TOP_PRODUCTS',
    blocks: [
      {
        type: 'text',
        text: L(
          `Top ${list.length} products ${when} (${span}). ${lead} leads with ${rupees(list[0]!.value)}.`,
          `${when} (${span}) के टॉप ${list.length} उत्पाद। ${lead} ${rupees(list[0]!.value)} के साथ सबसे आगे है।`,
        ),
      },
      ...moneyBars(
        L(
          `Top ${list.length} products by value · ${span}`,
          `मूल्य अनुसार टॉप ${list.length} उत्पाद · ${span}`,
        ),
        list.map((x) => ({ label: productRow(x.productId, c.lang).label, paise: x.value })),
      ),
      {
        type: 'table',
        title: L(`Top ${list.length} products · ${span}`, `टॉप ${list.length} उत्पाद · ${span}`),
        columns: [
          { key: 'rank', label: '#', align: 'right' },
          { key: 'product', label: L('Product', 'उत्पाद'), align: 'left' },
          { key: 'pieces', label: L('Pieces', 'नग'), align: 'right' },
          { key: 'value', label: L('Value', 'मूल्य'), align: 'right' },
          { key: 'share', label: L('Share', 'हिस्सा'), align: 'right' },
        ],
        rows: list.map((x, i) => ({
          rank: i + 1,
          product: productRow(x.productId, c.lang).label,
          pieces: x.pieces,
          value: rupees(x.value),
          share: `${((x.value / s.value) * 100).toFixed(1)}%`,
        })),
        fileName: `top-products-${period.from}-${period.to}.xlsx`,
      },
    ],
    suggestions: [
      L(`Sales report ${when}`, `${when} की बिक्री रिपोर्ट`),
      L('Top 10 products this month', 'इस महीने के टॉप 10 उत्पाद'),
    ],
  };
}

function orderStatus(c: Ctx): Answer {
  const { L } = c;
  const number = orderNumberIn(c.text);
  const o = number
    ? db().orders.find((x) => x.orderNumber === number && inScope(c.user, x.routeId))
    : undefined;
  if (!o)
    return clarify(
      c,
      'ORDER_STATUS',
      L(
        `I couldn't find order ${number ?? ''}. Check the number, for example AM261201-002003.`,
        `ऑर्डर ${number ?? ''} नहीं मिला। नंबर जाँचें, जैसे AM261201-002003।`,
      ),
    );
  const total = toPaise(orderTotals(o.lines).grandTotal);
  c.trace.push({ step: L('Found', 'मिला'), detail: `${o.orderNumber} · ${o.status}` });
  return {
    intent: 'ORDER_STATUS',
    blocks: [
      {
        type: 'text',
        text: L(
          `Order ${o.orderNumber} from ${firmOf(o.distributorId)} is ${assistantStatus(o.status, 'en').toLowerCase()}, for delivery on ${niceDate(o.deliveryDate, 'en')}.`,
          `${firmOf(o.distributorId)} का ऑर्डर ${o.orderNumber}: ${assistantStatus(o.status, 'hi')}, डिलीवरी ${niceDate(o.deliveryDate, 'hi')}।`,
        ),
      },
      {
        type: 'stats',
        items: [
          {
            label: L('Status', 'स्थिति'),
            value: assistantStatus(o.status, c.lang),
            tone: ['CANCELLED', 'REJECTED'].includes(o.status)
              ? 'danger'
              : o.status === 'SUBMITTED'
                ? 'warning'
                : 'success',
          },
          { label: L('Value', 'मूल्य'), value: rupees(total), tone: 'info' },
          { label: L('Items', 'आइटम'), value: String(o.lines.length), tone: 'neutral' },
          { label: L('Route', 'रूट'), value: routeName(o.routeId, c.lang), tone: 'neutral' },
        ],
      },
      {
        type: 'table',
        title: L(`Items · ${o.orderNumber}`, `आइटम · ${o.orderNumber}`),
        columns: [
          { key: 'product', label: L('Product', 'उत्पाद'), align: 'left' },
          { key: 'ordered', label: L('Ordered', 'ऑर्डर'), align: 'right' },
          { key: 'sent', label: L('Sent', 'भेजा'), align: 'right' },
          { key: 'value', label: L('Value', 'मूल्य'), align: 'right' },
        ],
        rows: o.lines.map((l) => ({
          product: productRow(l.productId, c.lang).label,
          ordered: l.quantity,
          sent: l.dispatchedQuantity ?? '—',
          value: rupees(Math.round((l.dispatchedQuantity ?? l.quantity) * toPaise(l.unitPrice))),
        })),
        fileName: `order-${o.orderNumber}.xlsx`,
      },
      ...(o.history.length
        ? [
            {
              type: 'table' as const,
              title: L('History', 'इतिहास'),
              columns: [
                { key: 'at', label: L('When', 'कब'), align: 'left' as const },
                { key: 'status', label: L('Status', 'स्थिति'), align: 'left' as const },
                { key: 'by', label: L('By', 'किसने'), align: 'left' as const },
              ],
              rows: o.history.map((h) => ({
                at: new Date(h.createdAt).toLocaleString(c.lang === 'hi' ? 'hi-IN' : 'en-IN', {
                  day: 'numeric',
                  month: 'short',
                  hour: 'numeric',
                  minute: '2-digit',
                  timeZone: 'Asia/Kolkata',
                }),
                status: assistantStatus(h.toStatus, c.lang),
                by: h.actorName,
              })),
              fileName: null,
            },
          ]
        : []),
      { type: 'link', label: L('Open Orders', 'ऑर्डर खोलें'), to: '/admin/orders' },
    ],
    suggestions:
      o.status === 'SUBMITTED'
        ? [
            L(
              `Cancel order ${o.orderNumber} because the distributor asked`,
              `ऑर्डर ${o.orderNumber} रद्द करो क्योंकि वितरक ने कहा`,
            ),
          ]
        : [],
  };
}

function distributorsList(c: Ctx): Answer {
  const { L } = c;
  const routes = db().routes.filter((r) => {
    const name = r.nameEn.toLowerCase();
    return (
      c.q.includes(name) ||
      c.q.includes(name.split(/[\s-]+/)[0]!) ||
      (r.nameHi && c.q.includes(r.nameHi))
    );
  });
  const routeIds = routes.map((r) => r.id);
  const list = db().distributors.filter(
    (d) =>
      d.code &&
      (d.primaryRouteId == null || inScope(c.user, d.primaryRouteId)) &&
      (!routeIds.length || (d.primaryRouteId != null && routeIds.includes(d.primaryRouteId))),
  );
  const active = list.filter((d) => d.status === 'ACTIVE').length;
  const where = routes.length ? routes.map((r) => routeName(r.id, c.lang)).join(', ') : '';
  c.trace.push({
    step: L('Read', 'पढ़ा'),
    detail: `${list.length}${where ? ` · ${where}` : ''}`,
  });
  return {
    intent: 'DISTRIBUTORS',
    blocks: [
      {
        type: 'text',
        text: L(
          `${countEn(list.length, 'distributor')}${where ? ` on ${where}` : ''}; ${active} active.`,
          `${where ? `${where} पर ` : ''}${list.length} वितरक; ${active} सक्रिय।`,
        ),
      },
      {
        type: 'table',
        title: L(`Distributors${where ? ` · ${where}` : ''}`, `वितरक${where ? ` · ${where}` : ''}`),
        columns: [
          { key: 'code', label: L('Code', 'कोड'), align: 'left' },
          { key: 'firm', label: L('Distributor', 'वितरक'), align: 'left' },
          { key: 'owner', label: L('Owner', 'मालिक'), align: 'left' },
          { key: 'mobile', label: L('Mobile', 'मोबाइल'), align: 'left' },
          { key: 'route', label: L('Route', 'रूट'), align: 'left' },
          { key: 'status', label: L('Status', 'स्थिति'), align: 'left' },
        ],
        rows: list.map((d) => ({
          code: d.code ?? '',
          firm: d.firmName,
          owner: d.ownerName,
          mobile: d.mobile ?? '',
          route: d.primaryRouteId ? routeName(d.primaryRouteId, c.lang) : '',
          status: assistantStatus(d.status, c.lang),
        })),
        fileName: `distributors${routes.length ? `-${routes[0]!.code ?? routes[0]!.id}` : ''}.xlsx`,
      },
      { type: 'link', label: L('Open Distributors', 'वितरक खोलें'), to: '/admin/distributors' },
    ],
    suggestions: [L('Who has not ordered yet?', 'किसने अभी ऑर्डर नहीं दिया?')],
  };
}

function draftMessage(c: Ctx): Answer {
  const { L } = c;
  const kind = assistantDraftKind(c.q);
  const lang = assistantDraftLang(c.q, c.lang);
  const may = (p: Permission) => permissionsOf(c.user).includes(p);
  const cutoff = assistantClock(
    db().deliveryCycles.find((x) => x.code === 'AM')?.cutoffTime ?? '15:30',
    lang,
  );
  const note = {
    type: 'text' as const,
    text: L(
      'Here is a draft. Check it, then copy it or send it on WhatsApp. I do not send anything myself.',
      'यह रहा ड्राफ्ट। जाँच लें, फिर कॉपी करें या WhatsApp पर भेजें। मैं खुद कुछ नहीं भेजता।',
    ),
  };
  c.trace.push({ step: L('Message', 'संदेश'), detail: `${kind ?? '?'} · ${lang}` });
  if (kind === 'payment') {
    if (!may('accounts.view')) return notAllowed(c);
    const asOf = niceDate(today(), lang);
    const named = distributorIn(c.q);
    const owing = (named ? [named] : db().distributors.filter((d) => d.code))
      .filter((d) => d.primaryRouteId == null || inScope(c.user, d.primaryRouteId))
      .map((d) => ({ d, out: toPaise(statementOf(d).summary.outstanding) }))
      .filter((x) => x.out > 0)
      .sort((a, b) => b.out - a.out)
      .slice(0, 8);
    if (!owing.length)
      return {
        intent: 'DRAFT_MESSAGE',
        blocks: [
          {
            type: 'text',
            text: named
              ? L(
                  `${named.firmName} owes nothing, so no reminder is needed.`,
                  `${named.firmName} पर कोई बकाया नहीं, रिमाइंडर की ज़रूरत नहीं।`,
                )
              : L(
                  'Nobody owes anything, so no reminder is needed.',
                  'किसी पर बकाया नहीं, रिमाइंडर की ज़रूरत नहीं।',
                ),
          },
        ],
        suggestions: [],
      };
    return {
      intent: 'DRAFT_MESSAGE',
      blocks: [
        note,
        ...owing.map((x) => ({
          type: 'draft' as const,
          title: L(`Payment reminder · ${x.d.firmName}`, `भुगतान रिमाइंडर · ${x.d.firmName}`),
          text: draftPaymentReminder({ lang, name: x.d.ownerName, amount: rupees(x.out), asOf }),
          to: x.d.mobile ?? null,
        })),
      ],
      suggestions: [
        L('Write the payment reminder in Hindi', 'भुगतान रिमाइंडर हिंदी में लिखो'),
        L('Who owes money?', 'किस पर बकाया है?'),
      ],
    };
  }
  if (kind === 'order' || kind === 'window') {
    if (!may('orders.view')) return notAllowed(c);
    const date = dateIn(c.q) ?? addDays(today(), 1);
    const delivery = niceDate(date, lang);
    if (kind === 'window')
      return {
        intent: 'DRAFT_MESSAGE',
        blocks: [
          note,
          {
            type: 'draft',
            title: L('Ordering closes · notice', 'ऑर्डर बंद होने की सूचना'),
            text: draftWindowNotice({ lang, delivery, cutoff }),
            to: null,
          },
        ],
        suggestions: [L('Who has not ordered yet?', 'किसने अभी ऑर्डर नहीं दिया?')],
      };
    const named = distributorIn(c.q);
    const ordered = new Set(
      db()
        .orders.filter((o) => placed(o) && o.deliveryDate === date)
        .map((o) => o.distributorId),
    );
    const missing = (named ? [named] : db().distributors)
      .filter(
        (d) =>
          d.code &&
          d.status === 'ACTIVE' &&
          !ordered.has(d.id) &&
          (d.primaryRouteId == null || inScope(c.user, d.primaryRouteId)),
      )
      .slice(0, 8);
    if (!missing.length)
      return {
        intent: 'DRAFT_MESSAGE',
        blocks: [
          {
            type: 'text',
            text: L(
              `Everyone${named ? '' : ''} has ordered for ${niceDate(date, 'en')}; no reminder is needed.`,
              `${niceDate(date, 'hi')} के लिए सबने ऑर्डर दे दिया है; रिमाइंडर की ज़रूरत नहीं।`,
            ),
          },
        ],
        suggestions: [],
      };
    return {
      intent: 'DRAFT_MESSAGE',
      blocks: [
        note,
        ...missing.map((d) => ({
          type: 'draft' as const,
          title: L(`Order reminder · ${d.firmName}`, `ऑर्डर रिमाइंडर · ${d.firmName}`),
          text: draftOrderReminder({ lang, name: d.ownerName, delivery, cutoff }),
          to: d.mobile ?? null,
        })),
      ],
      suggestions: [
        L('Write a notice that ordering closes at 3:30 pm', 'ऑर्डर 3:30 बजे बंद होने की सूचना लिखो'),
      ],
    };
  }
  if (kind === 'unavailable') {
    const hits = productsIn(c.q, lang);
    if (!hits.length)
      return clarify(
        c,
        'DRAFT_MESSAGE',
        L(
          'Which product? For example: "Write a notice that Paneer 200 g is unavailable".',
          'कौन-सा उत्पाद? जैसे: "पनीर 200 ग्रा. अनुपलब्ध होने की सूचना लिखो"।',
        ),
      );
    return {
      intent: 'DRAFT_MESSAGE',
      blocks: [
        note,
        {
          type: 'draft',
          title: L('Product unavailable · notice', 'उत्पाद अनुपलब्ध · सूचना'),
          text: draftUnavailableNotice({ lang, product: hits.map((h) => h.label).join(', ') }),
          to: null,
        },
      ],
      suggestions: [],
    };
  }
  return clarify(
    c,
    'DRAFT_MESSAGE',
    L(
      'What should the message be about? I can write a payment reminder, a reminder to order, a notice that a product is unavailable, or when ordering closes.',
      'संदेश किस बारे में हो? मैं भुगतान रिमाइंडर, ऑर्डर करने का रिमाइंडर, उत्पाद अनुपलब्ध होने की सूचना, या ऑर्डर बंद होने का समय लिख सकता हूँ।',
    ),
  );
}

function notAllowed(c: Ctx): Answer {
  return {
    intent: 'NOT_ALLOWED',
    blocks: [
      {
        type: 'text',
        text: c.L(
          "Your access doesn't include the figures this message needs, so I can't write it.",
          'इस संदेश के लिए ज़रूरी जानकारी आपकी एक्सेस में नहीं है, इसलिए मैं इसे नहीं लिख सकता।',
        ),
      },
    ],
    suggestions: [],
  };
}

/** Asked for Excel: the main table downloads at once. */
function withExcel(c: Ctx, a: Answer): Answer {
  if (!assistantWantsExcel(c.q)) return a;
  const i = a.blocks.findIndex((b) => b.type === 'table' && b.fileName);
  if (i < 0)
    return {
      ...a,
      blocks: [
        ...a.blocks,
        {
          type: 'text',
          text: c.L(
            'This answer has no table to put in Excel.',
            'इस जवाब में Excel के लिए कोई तालिका नहीं है।',
          ),
        },
      ],
    };
  c.trace.push({ step: 'Excel', detail: (a.blocks[i] as { fileName: string }).fileName });
  return {
    ...a,
    blocks: [
      {
        type: 'text',
        text: c.L(
          'Your Excel file is ready and downloading. Use Download Excel on any table to get it again.',
          'आपकी Excel फ़ाइल तैयार है और डाउनलोड हो रही है। दोबारा चाहिए तो किसी भी तालिका पर Download Excel दबाएँ।',
        ),
      },
      ...a.blocks.map((b, j) => (j === i && b.type === 'table' ? { ...b, download: true } : b)),
    ],
  };
}

function clarify(c: Ctx, intent: string, text: string): Answer {
  c.trace.push({
    step: c.L('Needs', 'चाहिए'),
    detail: c.L('More detail from you', 'आपसे थोड़ी और जानकारी'),
  });
  return { intent, blocks: [{ type: 'text', text }], suggestions: [] };
}

function help(c: Ctx, intent = 'HELP'): Answer {
  const { L } = c;
  return {
    intent,
    blocks: [
      {
        type: 'text',
        text:
          intent === 'UNKNOWN'
            ? L(
                "Sorry, I didn't understand that. I can answer about orders, sales, demand, stock, GRNs, dues and prices, make Excel files, write messages, and do a few jobs after you confirm:",
                'माफ़ कीजिए, मैं समझ नहीं पाया। मैं ऑर्डर, बिक्री, डिमांड, स्टॉक, GRN, बकाया और कीमतों के बारे में बता सकता हूँ, Excel फ़ाइल बना सकता हूँ, संदेश लिख सकता हूँ, और आपकी पुष्टि पर कुछ काम कर सकता हूँ:',
              )
            : L(
                'I can answer about orders, sales, demand, stock, GRNs, dues and prices, make Excel files, write messages, and do a few jobs after you confirm:',
                'मैं ऑर्डर, बिक्री, डिमांड, स्टॉक, GRN, बकाया और कीमतों के बारे में बता सकता हूँ, Excel फ़ाइल बना सकता हूँ, संदेश लिख सकता हूँ, और आपकी पुष्टि पर कुछ काम कर सकता हूँ:',
              ),
      },
      {
        type: 'table',
        title: L('What you can ask', 'आप क्या पूछ सकते हैं'),
        columns: [
          { key: 'ask', label: L('Ask', 'पूछें'), align: 'left' },
          { key: 'does', label: L('What happens', 'क्या होगा'), align: 'left' },
        ],
        rows: [
          {
            ask: L('How many orders today?', 'आज कितने ऑर्डर आए?'),
            does: L('Count, value, by route', 'संख्या, मूल्य, रूट अनुसार'),
          },
          {
            ask: L('Give me the demand sheet for tomorrow', 'कल की डिमांड शीट दिखाओ'),
            does: L('Crates per product, Excel', 'उत्पाद अनुसार क्रेट, Excel'),
          },
          {
            ask: L('Who has not ordered yet?', 'किसने ऑर्डर नहीं दिया?'),
            does: L('Distributors without an order', 'बिना ऑर्डर वाले वितरक'),
          },
          {
            ask: L("What is today's closing stock?", 'आज का अंतिम स्टॉक?'),
            does: L('Stock register', 'स्टॉक रजिस्टर'),
          },
          {
            ask: L('Who owes money?', 'किस पर बकाया है?'),
            does: L('Outstanding by distributor', 'वितरक अनुसार बकाया'),
          },
          {
            ask: L('Price of Full Cream Milk 500 ml', 'फुल क्रीम दूध 500 ml की कीमत'),
            does: L('Prices', 'कीमतें'),
          },
          {
            ask: L('Sales report for this month', 'इस महीने की बिक्री रिपोर्ट'),
            does: L('By product and distributor, Excel', 'उत्पाद व वितरक अनुसार, Excel'),
          },
          {
            ask: L('Top 5 products this week', 'इस हफ्ते के टॉप 5 उत्पाद'),
            does: L('Best sellers with their share', 'सबसे ज़्यादा बिकने वाले'),
          },
          {
            ask: L('Status of order AM261201-002003', 'ऑर्डर AM261201-002003 की स्थिति'),
            does: L('Items, value and history', 'आइटम, मूल्य और इतिहास'),
          },
          {
            ask: L('List distributors on Ayodhya route', 'अयोध्या रूट के वितरकों की सूची'),
            does: L('Codes, owners, mobiles, Excel', 'कोड, मालिक, मोबाइल, Excel'),
          },
          {
            ask: L("Today's orders in Excel", 'आज के ऑर्डर Excel में'),
            does: L(
              'Any answer with a table, as an Excel file',
              'तालिका वाला कोई भी जवाब, Excel फ़ाइल में',
            ),
          },
          {
            ask: L(
              'Write a payment reminder for Govind Kumar Traders',
              'गोविंद कुमार ट्रेडर्स के लिए भुगतान रिमाइंडर लिखो',
            ),
            does: L(
              'A message to copy or send on WhatsApp',
              'कॉपी करने या WhatsApp पर भेजने लायक संदेश',
            ),
          },
          {
            ask: L('Confirm all submitted orders for tomorrow', 'कल के सभी ऑर्डर कन्फर्म करो'),
            does: L('Asks you to confirm first', 'पहले आपकी पुष्टि'),
          },
          {
            ask: L(
              'Keep ordering open for Shiv Shakti Dairy until 6 pm',
              'शिव शक्ति डेयरी के लिए 6 बजे तक ऑर्डर खुला रखो',
            ),
            does: L('Asks you to confirm first', 'पहले आपकी पुष्टि'),
          },
          {
            ask: L(
              'Record a payment of ₹5000 from Govind Kumar Traders',
              'गोविंद कुमार ट्रेडर्स से ₹5000 भुगतान दर्ज करो',
            ),
            does: L('Asks you to confirm first', 'पहले आपकी पुष्टि'),
          },
        ],
        fileName: null,
      },
    ],
    suggestions: [
      L('How many orders today?', 'आज कितने ऑर्डर आए?'),
      L('Give me the demand sheet for tomorrow', 'कल की डिमांड शीट दिखाओ'),
      L('Who owes money?', 'किस पर बकाया है?'),
    ],
  };
}

/** What answers each job or question (intent detection is shared: @dms/domain). */
const RUN: Record<AssistantTool | 'help', (c: Ctx) => Answer> = {
  record_payment: recordPayment,
  keep_window_open: keepWindowOpen,
  product_availability: productAvailability,
  cancel_order: cancelOrder,
  confirm_orders: confirmOrders,
  demand_sheet: demandSheet,
  not_ordered: notOrdered,
  stock_register: stock,
  grn_list: grns,
  dues,
  distributor_account: dues,
  product_price: price,
  orders_summary: ordersSummary,
  sales_report: salesReport,
  top_products: topProducts,
  order_status: orderStatus,
  distributors_list: distributorsList,
  draft_message: draftMessage,
  help: (c) => help(c),
};

export function answer(
  user: MockUser,
  text: string,
  lang: Lang,
): Omit<AssistantReply, 'conversationId' | 'messageId'> {
  const q = text.toLowerCase();
  const L = (en: string, hi: string) => (lang === 'hi' ? hi : en);
  const c: Ctx = { user, lang, text, q, L, trace: [] };
  // DEC-074: the distributor's assistant (orders, account, slips; place, change, cancel; pay)
  // runs on the dairy's server; the demo data has no model behind it.
  if (user.userType === 'DISTRIBUTOR')
    return {
      intent: 'HELP',
      blocks: [
        {
          type: 'text',
          text: L(
            'In the live system I show your orders, account, prices, crates and dispatch slips, place, change or cancel an order before the cutoff, and open the payment window. This demo has no assistant server, so try it on the live system.',
            'लाइव सिस्टम में मैं आपके ऑर्डर, खाता, रेट, क्रेट और डिस्पैच स्लिप दिखाता हूँ, कटऑफ से पहले ऑर्डर लगाता, बदलता या रद्द करता हूँ, और भुगतान खोलता हूँ। इस डेमो में असिस्टेंट सर्वर नहीं है, इसलिए लाइव सिस्टम पर आज़माएँ।',
          ),
        },
        { type: 'link', label: L('Place an order', 'ऑर्डर करें'), to: '/app/orders/new' },
      ],
      suggestions: [],
      trace: [{ step: L('Understood', 'समझा'), detail: L('distributor (demo)', 'वितरक (डेमो)') }],
      engine: ENGINE,
    };
  const tool = detectAssistantTool(q);
  const rule = tool ? { tool, run: RUN[tool] } : null;
  if (!rule) {
    c.trace.push({
      step: L('Understood', 'समझा'),
      detail: L('Nothing I can do yet', 'अभी यह नहीं कर सकता'),
    });
    return { ...help(c, 'UNKNOWN'), trace: c.trace, engine: ENGINE };
  }
  const meta = ASSISTANT_TOOLS.find((t) => t.name === rule.tool);
  c.trace.push({
    step: L('Understood', 'समझा'),
    detail: meta
      ? `${rule.tool} (${meta.kind === 'write' ? L('a change', 'बदलाव') : L('a question', 'सवाल')})`
      : 'help',
  });
  // The assistant never does more than the user may.
  if (meta && !permissionsOf(user).includes(meta.permission)) {
    c.trace.push({ step: L('Stopped', 'रुका'), detail: meta.permission });
    return {
      intent: 'NOT_ALLOWED',
      blocks: [
        {
          type: 'text',
          text: L(
            "Your access doesn't include that, so I can't help with it. Ask an administrator if you need it.",
            'आपकी एक्सेस में यह शामिल नहीं है, इसलिए मैं इसमें मदद नहीं कर सकता। ज़रूरत हो तो एडमिनिस्ट्रेटर से पूछें।',
          ),
        },
      ],
      suggestions: [],
      trace: c.trace,
      engine: ENGINE,
    };
  }
  if (meta) c.trace.push({ step: L('Tool', 'टूल'), detail: rule.tool });
  return { ...withExcel(c, rule.run(c)), trace: c.trace, engine: ENGINE };
}

export const assistantHandlers = [
  http.post(`${API}/assistant/messages`, async ({ request }) => {
    const user = requirePermission(request, 'assistant.use');
    if (user instanceof Response) return user;
    const parsed = assistantMessageInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    // A little "thinking" time, as the local model would take.
    await latency();
    await latency();
    const lang: Lang = request.headers.get('Accept-Language')?.startsWith('hi') ? 'hi' : 'en';
    const reply = answer(user, parsed.data.text, lang);
    return ok({
      conversationId: parsed.data.conversationId ?? `conv_${crypto.randomUUID().slice(0, 12)}`,
      messageId: `msg_${crypto.randomUUID().slice(0, 12)}`,
      ...reply,
    });
  }),
];

/** The same answers, streamed as the local model's are (the page shows them being written). */
assistantHandlers.push(
  http.post(`${API}/assistant/messages/stream`, async ({ request }) => {
    const user = requirePermission(request, 'assistant.use');
    if (user instanceof Response) return user;
    const parsed = assistantMessageInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const lang: Lang = request.headers.get('Accept-Language')?.startsWith('hi') ? 'hi' : 'en';
    const reply = {
      conversationId: parsed.data.conversationId ?? `conv_${crypto.randomUUID().slice(0, 12)}`,
      messageId: `msg_${crypto.randomUUID().slice(0, 12)}`,
      ...answer(user, parsed.data.text, lang),
    };
    const L = (en: string, hi: string) => (lang === 'hi' ? hi : en);
    return streamReply(reply, [
      L('Understanding your question…', 'आपका सवाल समझ रहा हूँ…'),
      L('Looking that up…', 'जानकारी देख रहा हूँ…'),
    ]);
  }),
);

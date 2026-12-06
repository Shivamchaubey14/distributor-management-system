/**
 * The AI assistant on the phone (DEC-066), as on the web: the same reply
 * blocks (@dms/contracts AssistantReply) and the same understanding of a
 * request (@dms/domain: intent, dates, names, amounts, times), answered from
 * the phone's demo data until the API and the local model (Qwen3 4B on
 * Ollama, LangGraph) take over in Phase 3.
 *
 * Questions are answered at once. Jobs come back as actions: nothing changes
 * until the user confirms, and then the change goes through the same functions
 * the phone's screens use (staffAction, recordPayment, extendWindow …), with
 * their rules and audit. Each tool needs its permission; the assistant never
 * does more than the user may.
 */
import {
  ASSISTANT_TOOLS,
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
  fromPaise,
  splitCrates,
  sumPaise,
  toPaise,
  type AssistantTool,
  type BusinessDate,
} from '@dms/domain';
import { PRODUCTS } from '../catalogue';
import { liveProduct, useCatalogue, type LiveProduct } from '../catalogue-live';
import { orderValue, useOrders } from '../demo-orders';
import { deskDate, extendWindow, ruleNow } from '../order-windows';
import { accountIdsNow, accountTotalsNow, recordPayment, statementNow } from './accounts';
import {
  allDistributors,
  GOVIND,
  liveRoutes,
  routeOf,
  staffAction,
  useDairy,
  type Distributor,
  type StaffOrder,
} from './dairy';
import { stockFor, useGrns } from './grn';

const ENGINE = 'Demo: built-in rules · Production: Qwen3 4B on Ollama (LangGraph)';
type Lang = 'en' | 'hi';
type Action = Extract<AssistantBlock, { type: 'action' }>;

export interface AssistantUser {
  /** Who is asking (written to the history and audit of any change). */
  name: string;
  can: (p: Permission) => boolean;
  inScope: (routeId: number) => boolean;
}

interface Ctx extends AssistantUser {
  lang: Lang;
  text: string;
  q: string;
  L: (en: string, hi: string) => string;
  trace: AssistantReply['trace'];
}

interface Answer {
  intent: string;
  blocks: AssistantBlock[];
  suggestions: string[];
}

/** What a confirmed action does, by action id; filled as replies are made. */
const PENDING = new Map<string, () => string | null>();

/**
 * Run an action the user confirmed. Returns null when done, or an error code
 * (as the screens' functions return them) when it could not be done.
 */
export function runAssistantAction(id: string): string | null {
  const run = PENDING.get(id);
  if (!run) return 'NOT_FOUND';
  const error = run();
  if (!error) PENDING.delete(id);
  return error;
}

// ---------------------------------------------------------------------------
// The phone's demo data, read the same way the screens read it
// ---------------------------------------------------------------------------

const today = () => businessDateOf(new Date());
const placed = (o: StaffOrder) => !['DRAFT', 'CANCELLED', 'REJECTED'].includes(o.status);

function allOrders(): StaffOrder[] {
  return [
    ...useOrders
      .getState()
      .orders.filter((o) => o.status !== 'DRAFT')
      .map((o) => ({ ...o, distributorId: GOVIND, routeId: 1 })),
    ...useDairy.getState().others,
  ];
}

function allProducts(): LiveProduct[] {
  return [...PRODUCTS, ...useCatalogue.getState().added]
    .map((p) => liveProduct(p.id)!)
    .filter((p) => p?.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

const label = (p: LiveProduct, lang: Lang) =>
  `${lang === 'hi' && p.nameHi ? p.nameHi : p.nameEn} ${p.packSize} ${p.uom}`.trim();

const routeName = (id: number | null, lang: Lang) => {
  const r = id ? routeOf(id) : undefined;
  return r ? (lang === 'hi' ? r.nameHi : r.nameEn) : '';
};

function distributorIn(q: string): Distributor | null {
  const people = allDistributors()
    .filter((d) => d.code)
    .map((d) => ({ d, code: d.code, names: [d.firmName, d.ownerName] }));
  return assistantMatchName(q, people)?.d ?? null;
}

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function niceDate(iso: string, lang: Lang) {
  return new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  });
}

function cratesText(pieces: number, perCrate: number | null, L: Ctx['L']) {
  const { crates, pieces: loose } = splitCrates(pieces, perCrate);
  return (
    [crates ? L(`${crates} cr`, `${crates} क्रेट`) : '', loose ? L(`${loose} pc`, `${loose} नग`) : '']
      .filter(Boolean)
      .join(' + ') || '0'
  );
}

const newId = () => `act_${Math.random().toString(36).slice(2, 10)}`;

function action(run: () => string | null, block: Omit<Action, 'type' | 'id'>): Action {
  const id = newId();
  PENDING.set(id, run);
  return { type: 'action', id, ...block };
}

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

function ordersSummary(c: Ctx): Answer {
  const { L } = c;
  const date = assistantDate(c.q, today()) ?? today();
  const byDelivery = assistantByDelivery(c.q);
  const orders = allOrders().filter(
    (o) =>
      placed(o) &&
      c.inScope(o.routeId) &&
      (byDelivery
        ? o.deliveryDate === date
        : businessDateOf(new Date(o.submittedAt ?? o.updatedAt)) === date),
  );
  const value = sumPaise(orders.map((o) => toPaise(orderValue(o))));
  const pieces = orders.reduce((n, o) => n + o.lines.reduce((m, l) => m + l.quantity, 0), 0);
  const waiting = orders.filter((o) => o.status === 'SUBMITTED').length;
  const routes = new Map<number, { n: number; v: number }>();
  for (const o of orders) {
    const r = routes.get(o.routeId) ?? { n: 0, v: 0 };
    r.n += 1;
    r.v += toPaise(orderValue(o));
    routes.set(o.routeId, r);
  }
  c.trace.push({
    step: L('Read', 'पढ़ा'),
    detail: `${orders.length} ${L('orders', 'ऑर्डर')} · ${date}`,
  });
  const when = niceDate(date, c.lang);
  return {
    intent: 'ORDERS_SUMMARY',
    blocks: [
      {
        type: 'text',
        text: orders.length
          ? L(
              `${countEn(orders.length, 'order')} ${byDelivery ? `for delivery on ${when}` : `${orders.length === 1 ? 'was' : 'were'} placed on ${when}`}, worth ${rupees(value)}.`,
              `${when} ${byDelivery ? 'की डिलीवरी के लिए' : 'को'} ${orders.length} ऑर्डर, कुल ${rupees(value)}।`,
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
            value: String(waiting),
            tone: waiting ? 'warning' : 'neutral',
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
                value: rupees(toPaise(orderValue(o))),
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
      ...(waiting
        ? [L('Confirm all submitted orders for tomorrow', 'कल के सभी ऑर्डर कन्फर्म करो')]
        : []),
    ],
  };
}

function demandSheet(c: Ctx): Answer {
  const { L } = c;
  const date = assistantDate(c.q, today()) ?? addDays(today(), 1);
  const orders = allOrders().filter(
    (o) => placed(o) && o.deliveryDate === date && c.inScope(o.routeId),
  );
  const qty = new Map<number, number>();
  for (const o of orders)
    for (const l of o.lines)
      qty.set(l.productId, (qty.get(l.productId) ?? 0) + (l.dispatchedQuantity ?? l.quantity));
  const rows = allProducts()
    .filter((p) => qty.has(p.id))
    .map((p) => {
      const total = qty.get(p.id)!;
      const { crates, pieces } = splitCrates(total, p.unitsPerCrate);
      return {
        product: label(p, c.lang),
        crates: p.unitsPerCrate ? crates : '—',
        loose: p.unitsPerCrate ? pieces : total,
        pieces: total,
      };
    });
  const crates = rows.reduce((n, r) => n + (typeof r.crates === 'number' ? r.crates : 0), 0);
  const distributors = new Set(orders.map((o) => o.distributorId)).size;
  const when = niceDate(date, c.lang);
  c.trace.push({
    step: L('Read', 'पढ़ा'),
    detail: `${orders.length} ${L('orders', 'ऑर्डर')}, ${rows.length} ${L('products', 'उत्पाद')}`,
  });
  return {
    intent: 'DEMAND_SHEET',
    blocks: rows.length
      ? [
          {
            type: 'text',
            text: L(
              `Demand for delivery on ${when}: ${orders.length} orders from ${distributors} distributors, about ${crates} crates.`,
              `${when} की डिलीवरी की मांग: ${distributors} वितरकों के ${orders.length} ऑर्डर, लगभग ${crates} क्रेट।`,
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
              { key: 'loose', label: L('Loose', 'खुले'), align: 'right' },
              { key: 'pieces', label: L('Pieces', 'नग'), align: 'right' },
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
  const date = assistantDate(c.q, today()) ?? addDays(today(), 1);
  const ordered = new Set(
    allOrders()
      .filter((o) => placed(o) && o.deliveryDate === date)
      .map((o) => o.distributorId),
  );
  const missing = allDistributors().filter(
    (d) =>
      d.code &&
      d.status === 'ACTIVE' &&
      !ordered.has(d.id) &&
      (d.routeId == null || c.inScope(d.routeId)),
  );
  const when = niceDate(date, c.lang);
  c.trace.push({ step: L('Read', 'पढ़ा'), detail: `${missing.length} · ${date}` });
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
                route: routeName(d.routeId, c.lang),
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
  const date = assistantDate(c.q, today()) ?? today();
  const rows = stockFor(date).filter(
    (r) => r.opening || r.received || r.sold || r.returned || r.adjusted || r.closing,
  );
  const per = (id: number) => liveProduct(id)?.unitsPerCrate ?? null;
  const whole = (k: 'received' | 'sold' | 'closing') =>
    rows.reduce((n, r) => n + (per(r.productId) ? Math.trunc(r[k] / per(r.productId)!) : 0), 0);
  const short = rows.filter((r) => r.closing < 0).length;
  const when = niceDate(date, c.lang);
  c.trace.push({
    step: L('Read', 'पढ़ा'),
    detail: `${rows.length} ${L('products', 'उत्पाद')} · ${date}`,
  });
  return {
    intent: 'STOCK',
    blocks: rows.length
      ? [
          {
            type: 'text',
            text: L(
              `Stock on ${when}: ${whole('received')} crates received, ${whole('sold')} sent, ${whole('closing')} closing.${short ? ` ${short} products are below zero — a GRN may be missing.` : ''}`,
              `${when} का स्टॉक: ${whole('received')} क्रेट प्राप्त, ${whole('sold')} भेजे, ${whole('closing')} अंतिम।${short ? ` ${short} उत्पाद शून्य से नीचे — कोई GRN छूटा हो सकता है।` : ''}`,
            ),
          },
          {
            type: 'stats',
            items: [
              { label: L('Received', 'प्राप्त'), value: String(whole('received')), tone: 'success' },
              { label: L('Sent', 'भेजे'), value: String(whole('sold')), tone: 'warning' },
              {
                label: L('Closing', 'अंतिम'),
                value: String(whole('closing')),
                tone: short ? 'danger' : 'info',
              },
            ],
          },
          {
            type: 'table',
            title: L(`Stock register · ${when}`, `स्टॉक रजिस्टर · ${when}`),
            columns: [
              { key: 'product', label: L('Product', 'उत्पाद'), align: 'left' },
              { key: 'received', label: L('Received', 'प्राप्त'), align: 'right' },
              { key: 'sold', label: L('Sold', 'बिका'), align: 'right' },
              { key: 'closing', label: L('Closing', 'अंतिम'), align: 'right' },
            ],
            rows: rows.map((r) => ({
              product: label(liveProduct(r.productId)!, c.lang),
              received: cratesText(r.received, per(r.productId), L),
              sold: cratesText(r.sold, per(r.productId), L),
              closing: cratesText(r.closing, per(r.productId), L),
            })),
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
  const list = [...useGrns.getState().grns]
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
    .slice(0, 8);
  c.trace.push({ step: L('Read', 'पढ़ा'), detail: `${list.length} GRN` });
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
              { key: 'number', label: 'GRN', align: 'left' },
              { key: 'vehicle', label: L('Vehicle', 'वाहन'), align: 'left' },
              { key: 'crates', label: L('Crates', 'क्रेट'), align: 'right' },
              { key: 'status', label: L('Status', 'स्थिति'), align: 'left' },
            ],
            rows: list.map((g) => ({
              number: g.grnNumber,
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
  const named = distributorIn(c.q);
  if (named) return account(c, named);
  const rows = accountIdsNow()
    .map((id) => ({
      d: allDistributors().find((x) => x.id === id),
      out: toPaise(accountTotalsNow(id).outstanding),
    }))
    .filter(
      (r): r is { d: Distributor; out: number } =>
        !!r.d && r.out > 0 && (r.d.routeId == null || c.inScope(r.d.routeId)),
    )
    .sort((a, b) => b.out - a.out);
  const total = sumPaise(rows.map((r) => r.out));
  c.trace.push({ step: L('Read', 'पढ़ा'), detail: `${rows.length} ${L('accounts', 'खाते')}` });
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
          {
            type: 'table',
            title: L('Outstanding by distributor', 'वितरक अनुसार बकाया'),
            columns: [
              { key: 'firm', label: L('Distributor', 'वितरक'), align: 'left' },
              { key: 'due', label: L('Outstanding', 'बकाया'), align: 'right' },
            ],
            rows: rows.map((r) => ({ firm: r.d.firmName, due: rupees(r.out) })),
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

function account(c: Ctx, d: Distributor): Answer {
  const { L } = c;
  const s = accountTotalsNow(d.id);
  const entries = statementNow(d.id).slice(-8).reverse();
  const out = toPaise(s.outstanding);
  c.trace.push({ step: L('Found', 'मिला'), detail: `${d.firmName} (${d.code})` });
  const kind = (k: string) =>
    ({
      BROUGHT_FORWARD: L('Brought forward', 'पिछला शेष'),
      BILL: L('Bill', 'बिल'),
      CREDIT: L('Credit', 'क्रेडिट'),
      PAYMENT: L('Payment', 'भुगतान'),
    })[k] ?? k;
  return {
    intent: 'DISTRIBUTOR_ACCOUNT',
    blocks: [
      {
        type: 'text',
        text:
          out > 0
            ? L(`${d.firmName} owes ${rupees(out)}.`, `${d.firmName} पर ${rupees(out)} बकाया है।`)
            : L(`${d.firmName} owes nothing.`, `${d.firmName} पर कोई बकाया नहीं।`),
      },
      {
        type: 'stats',
        items: [
          { label: L('Billed', 'बिल'), value: rupees(toPaise(s.billed)), tone: 'info' },
          { label: L('Paid', 'भुगतान'), value: rupees(toPaise(s.paid)), tone: 'success' },
          {
            label: L('Outstanding', 'बकाया'),
            value: rupees(Math.max(0, out)),
            tone: out > 0 ? 'danger' : 'success',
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
        ],
        rows: entries.map((e) => ({ date: e.date, kind: kind(e.kind), amount: rupees(e.amount) })),
        fileName: `account-${d.code}.xlsx`,
      },
      { type: 'link', label: L('Open Accounts', 'खाते खोलें'), to: '/admin/accounts' },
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
  const hits = assistantMatchProducts(c.q, allProducts());
  if (!hits.length)
    return clarify(
      c,
      'PRICE',
      L(
        'Which product? For example: "Price of Full Cream Milk 500 ml".',
        'कौन-सा उत्पाद? जैसे: "फुल क्रीम दूध 500 ml की कीमत"।',
      ),
    );
  c.trace.push({ step: L('Found', 'मिला'), detail: hits.map((p) => label(p, c.lang)).join(', ') });
  return {
    intent: 'PRODUCT_PRICE',
    blocks: [
      { type: 'text', text: L('Prices per piece, GST inclusive.', 'प्रति नग कीमत, GST सहित।') },
      {
        type: 'table',
        title: L('Prices', 'कीमतें'),
        columns: [
          { key: 'product', label: L('Product', 'उत्पाद'), align: 'left' },
          { key: 'price', label: L('Price', 'कीमत'), align: 'right' },
          { key: 'mrp', label: 'MRP', align: 'right' },
        ],
        rows: hits.map((p) => ({
          product: label(p, c.lang),
          price: `₹${p.price}`,
          mrp: `₹${p.mrp}`,
        })),
        fileName: null,
      },
      { type: 'link', label: L('Open Prices', 'कीमतें खोलें'), to: '/admin/prices' },
    ],
    suggestions: [
      L(
        `Mark ${label(hits[0]!, c.lang)} as unavailable`,
        `${label(hits[0]!, c.lang)} को अनुपलब्ध करो`,
      ),
    ],
  };
}

// ---------------------------------------------------------------------------
// Jobs: proposed as actions, done only when the user confirms
// ---------------------------------------------------------------------------

function confirmOrders(c: Ctx): Answer {
  const { L } = c;
  const date = assistantDate(c.q, today()) ?? addDays(today(), 1);
  const list = allOrders().filter(
    (o) => o.status === 'SUBMITTED' && o.deliveryDate === date && c.inScope(o.routeId),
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
  const ids = list.map((o) => o.id);
  const value = sumPaise(list.map((o) => toPaise(orderValue(o))));
  c.trace.push({ step: L('Prepared', 'तैयार'), detail: `${list.length} ${L('orders', 'ऑर्डर')}` });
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
      action(
        () => {
          // Whatever is still submitted when the user confirms.
          const now = allOrders().filter((o) => ids.includes(o.id) && o.status === 'SUBMITTED');
          const failed = now.map((o) => staffAction(o, 'CONFIRM', c.name)).find((r) => !r.ok);
          return failed && !failed.ok ? failed.code : null;
        },
        {
          title: L('Confirm orders', 'ऑर्डर कन्फर्म करें'),
          lines: [
            { label: L('Delivery', 'डिलीवरी'), value: when },
            { label: L('Orders', 'ऑर्डर'), value: String(list.length) },
            { label: L('Value', 'मूल्य'), value: rupees(value) },
            {
              label: L('Order numbers', 'ऑर्डर नंबर'),
              value:
                list
                  .slice(0, 4)
                  .map((o) => o.orderNumber)
                  .join(', ') + (list.length > 4 ? ' …' : ''),
            },
          ],
          request: {
            method: 'POST',
            path: '/orders/transitions/bulk',
            body: { action: 'CONFIRM', orderIds: ids },
            idempotent: false,
          },
          confirmLabel: L(
            `Confirm ${countEn(list.length, 'order')}`,
            `${list.length} ऑर्डर कन्फर्म करें`,
          ),
          doneText: L(
            `Done: ${countEn(list.length, 'order')} for ${when} ${list.length === 1 ? 'is' : 'are'} confirmed.`,
            `हो गया: ${when} के ${list.length} ऑर्डर कन्फर्म हुए।`,
          ),
          destructive: false,
        },
      ),
    ],
    suggestions: [L('Give me the demand sheet for tomorrow', 'कल की डिमांड शीट दिखाओ')],
  };
}

function cancelOrder(c: Ctx): Answer {
  const { L } = c;
  const number = assistantOrderNumber(c.text);
  const o = number
    ? allOrders().find((x) => x.orderNumber === number && c.inScope(x.routeId))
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
  const d = allDistributors().find((x) => x.id === o.distributorId);
  return {
    intent: 'CANCEL_ORDER',
    blocks: [
      action(
        () => {
          const now = allOrders().find((x) => x.id === o.id);
          if (!now) return 'NOT_FOUND';
          const r = staffAction(now, 'CANCEL', c.name, reason);
          return r.ok ? null : r.code;
        },
        {
          title: L('Cancel order', 'ऑर्डर रद्द करें'),
          lines: [
            { label: L('Order', 'ऑर्डर'), value: o.orderNumber ?? '' },
            { label: L('Distributor', 'वितरक'), value: d?.firmName ?? '' },
            { label: L('Value', 'मूल्य'), value: rupees(toPaise(orderValue(o))) },
            { label: L('Reason', 'कारण'), value: reason },
          ],
          request: {
            method: 'POST',
            path: `/orders/${o.id}/transitions`,
            body: { action: 'CANCEL', reason },
            idempotent: false,
          },
          confirmLabel: L('Cancel the order', 'ऑर्डर रद्द करें'),
          doneText: L(`Order ${o.orderNumber} is cancelled.`, `ऑर्डर ${o.orderNumber} रद्द हुआ।`),
          destructive: true,
        },
      ),
    ],
    suggestions: [],
  };
}

function productAvailability(c: Ctx): Answer {
  const { L } = c;
  const off = assistantMarksUnavailable(c.q);
  const hits = assistantMatchProducts(c.q, allProducts());
  if (hits.length !== 1)
    return clarify(
      c,
      'PRODUCT_AVAILABILITY',
      hits.length
        ? L(
            `Which pack? ${hits.map((p) => label(p, c.lang)).join(', ')}.`,
            `कौन-सा पैक? ${hits.map((p) => label(p, c.lang)).join(', ')}।`,
          )
        : L(
            'Which product? For example: "Mark Paneer 200 g unavailable".',
            'कौन-सा उत्पाद? जैसे: "पनीर 200 ग्रा. अनुपलब्ध करो"।',
          ),
    );
  const p = hits[0]!;
  return {
    intent: 'PRODUCT_AVAILABILITY',
    blocks: [
      action(
        () => {
          useCatalogue.getState().setRules(
            p.id,
            off
              ? {
                  isAvailable: false,
                  reasonEn: 'Temporarily unavailable',
                  reasonHi: 'अस्थायी रूप से उपलब्ध नहीं',
                }
              : { isAvailable: true, reasonEn: null, reasonHi: null },
          );
          return null;
        },
        {
          title: off ? L('Mark unavailable', 'अनुपलब्ध करें') : L('Mark available', 'उपलब्ध करें'),
          lines: [
            { label: L('Product', 'उत्पाद'), value: label(p, c.lang) },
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
            body: { isAvailable: !off },
            idempotent: false,
          },
          confirmLabel: off ? L('Mark unavailable', 'अनुपलब्ध करें') : L('Mark available', 'उपलब्ध करें'),
          doneText: L(
            `${label(p, 'en')} is now ${off ? 'unavailable' : 'available'}.`,
            `${label(p, 'hi')} अब ${off ? 'अनुपलब्ध' : 'उपलब्ध'} है।`,
          ),
          destructive: off,
        },
      ),
    ],
    suggestions: [],
  };
}

function keepWindowOpen(c: Ctx): Answer {
  const { L } = c;
  const d = distributorIn(c.q);
  const time = assistantTime(c.q.replace(d?.firmName.toLowerCase() ?? '', ' '));
  if (!d || !time)
    return clarify(
      c,
      'KEEP_WINDOW_OPEN',
      L(
        'For whom, and until when? For example: "Keep ordering open for Shiv Shakti Dairy until 6 pm".',
        'किसके लिए और कब तक? जैसे: "शिव शक्ति डेयरी के लिए 6 बजे तक ऑर्डर खुला रखो"।',
      ),
    );
  const deliveryDate: BusinessDate = deskDate();
  const until = new Date(`${addDays(deliveryDate, -1)}T${time}:00+05:30`);
  const at = until.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
  return {
    intent: 'KEEP_WINDOW_OPEN',
    blocks: [
      action(
        () => {
          const r = extendWindow(
            {
              distributorId: d.id,
              deliveryDate,
              until,
              reason: `Asked through the AI assistant: ${c.text}`.slice(0, 255),
            },
            c.name,
          );
          return typeof r === 'string' ? r : null;
        },
        {
          title: L('Keep ordering open', 'ऑर्डर खुला रखें'),
          lines: [
            { label: L('Distributor', 'वितरक'), value: `${d.firmName} (${d.code})` },
            { label: L('Delivery', 'डिलीवरी'), value: niceDate(deliveryDate, c.lang) },
            { label: L('Open until', 'कब तक'), value: at },
          ],
          request: {
            method: 'POST',
            path: '/order-windows',
            body: {
              distributorId: d.id,
              deliveryDate,
              cycleCode: 'AM',
              until: until.toISOString(),
            },
            idempotent: false,
          },
          confirmLabel: L('Keep it open', 'खुला रखें'),
          doneText: L(
            `Ordering stays open for ${d.firmName} until ${at}.`,
            `${d.firmName} के लिए ${at} तक ऑर्डर खुला है।`,
          ),
          destructive: false,
        },
      ),
    ],
    suggestions: [L('Who has not ordered yet?', 'किसने अभी ऑर्डर नहीं दिया?')],
  };
}

function payment(c: Ctx): Answer {
  const { L } = c;
  const d = distributorIn(c.q);
  const amount = assistantAmount(c.q);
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
  const paise = Math.round(amount * 100);
  return {
    intent: 'RECORD_PAYMENT',
    blocks: [
      action(
        () =>
          recordPayment(
            d.id,
            { amount: fromPaise(paise), mode, date: today(), reference: null },
            c.name,
          ),
        {
          title: L('Record payment', 'भुगतान दर्ज करें'),
          lines: [
            { label: L('From', 'किससे'), value: `${d.firmName} (${d.code})` },
            { label: L('Amount', 'राशि'), value: rupees(paise) },
            { label: L('Mode', 'तरीका'), value: mode },
            { label: L('Date', 'दिनांक'), value: niceDate(today(), c.lang) },
          ],
          request: {
            method: 'POST',
            path: `/accounts/${d.id}/payments`,
            body: { amount: fromPaise(paise), date: today(), mode },
            idempotent: true,
          },
          confirmLabel: L('Record payment', 'भुगतान दर्ज करें'),
          doneText: L(
            `Recorded ${rupees(paise)} from ${d.firmName}.`,
            `${d.firmName} से ${rupees(paise)} दर्ज हुआ।`,
          ),
          destructive: false,
        },
      ),
    ],
    suggestions: [L(`Show the account of ${d.firmName}`, `${d.firmName} का खाता दिखाओ`)],
  };
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Reports, one order, distributors and messages
// ---------------------------------------------------------------------------

const firmOf = (id: number) => allDistributors().find((d) => d.id === id)?.firmName ?? `#${id}`;

function saleOrders(c: Ctx): AssistantSaleOrder[] {
  return allOrders()
    .filter((o) => c.inScope(o.routeId))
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
  const p = liveProduct(id);
  return { label: p ? label(p, lang) : `#${id}`, perCrate: p?.unitsPerCrate ?? null };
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
  const number = assistantOrderNumber(c.text);
  const o = number
    ? allOrders().find((x) => x.orderNumber === number && c.inScope(x.routeId))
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
  const total = toPaise(orderValue(o));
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
                at: new Date(h.at).toLocaleString(c.lang === 'hi' ? 'hi-IN' : 'en-IN', {
                  day: 'numeric',
                  month: 'short',
                  hour: 'numeric',
                  minute: '2-digit',
                  timeZone: 'Asia/Kolkata',
                }),
                status: assistantStatus(h.status, c.lang),
                by:
                  h.name ??
                  (h.by === 'system'
                    ? L('System', 'सिस्टम')
                    : h.by === 'dairy'
                      ? L('Dairy', 'डेयरी')
                      : L('Distributor', 'वितरक')),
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
  const routes = liveRoutes().filter((r) => {
    const name = r.nameEn.toLowerCase();
    return c.q.includes(name) || c.q.includes(name.split(/[\s-]+/)[0]!) || c.q.includes(r.nameHi);
  });
  const routeIds = routes.map((r) => r.id);
  const list = allDistributors().filter(
    (d) =>
      d.code &&
      (d.routeId == null || c.inScope(d.routeId)) &&
      (!routeIds.length || (d.routeId != null && routeIds.includes(d.routeId))),
  );
  const active = list.filter((d) => d.status === 'ACTIVE').length;
  const where = routes.length ? routes.map((r) => routeName(r.id, c.lang)).join(', ') : '';
  c.trace.push({ step: L('Read', 'पढ़ा'), detail: `${list.length}${where ? ` · ${where}` : ''}` });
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
          mobile: d.mobile,
          route: routeName(d.routeId, c.lang),
          status: assistantStatus(d.status, c.lang),
        })),
        fileName: `distributors${routes.length ? `-${routes[0]!.code}` : ''}.xlsx`,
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
  const cutoff = assistantClock(ruleNow().cutoffTime, lang);
  const note = {
    type: 'text' as const,
    text: L(
      'Here is a draft. Check it, then copy it or share it on WhatsApp. I do not send anything myself.',
      'यह रहा ड्राफ्ट। जाँच लें, फिर कॉपी करें या WhatsApp पर भेजें। मैं खुद कुछ नहीं भेजता।',
    ),
  };
  c.trace.push({ step: L('Message', 'संदेश'), detail: `${kind ?? '?'} · ${lang}` });
  if (kind === 'payment') {
    if (!c.can('accounts.view')) return notAllowed(c);
    const asOf = niceDate(today(), lang);
    const named = distributorIn(c.q);
    const owing = (named ? [named.id] : accountIdsNow())
      .map((id) => ({
        d: allDistributors().find((x) => x.id === id),
        out: toPaise(accountTotalsNow(id).outstanding),
      }))
      .filter(
        (x): x is { d: Distributor; out: number } =>
          !!x.d && x.out > 0 && (x.d.routeId == null || c.inScope(x.d.routeId)),
      )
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
          to: x.d.mobile,
        })),
      ],
      suggestions: [
        L('Write the payment reminder in Hindi', 'भुगतान रिमाइंडर हिंदी में लिखो'),
        L('Who owes money?', 'किस पर बकाया है?'),
      ],
    };
  }
  if (kind === 'order' || kind === 'window') {
    if (!c.can('orders.view')) return notAllowed(c);
    const date = assistantDate(c.q, today()) ?? deskDate();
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
      allOrders()
        .filter((o) => placed(o) && o.deliveryDate === date)
        .map((o) => o.distributorId),
    );
    const missing = (named ? [named] : allDistributors())
      .filter(
        (d) =>
          d.code &&
          d.status === 'ACTIVE' &&
          !ordered.has(d.id) &&
          (d.routeId == null || c.inScope(d.routeId)),
      )
      .slice(0, 8);
    if (!missing.length)
      return {
        intent: 'DRAFT_MESSAGE',
        blocks: [
          {
            type: 'text',
            text: L(
              `Everyone has ordered for ${niceDate(date, 'en')}; no reminder is needed.`,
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
          to: d.mobile,
        })),
      ],
      suggestions: [
        L('Write a notice that ordering closes at 3:30 pm', 'ऑर्डर 3:30 बजे बंद होने की सूचना लिखो'),
      ],
    };
  }
  if (kind === 'unavailable') {
    const hits = assistantMatchProducts(c.q, allProducts());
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
          text: draftUnavailableNotice({
            lang,
            product: hits.map((h) => label(h, lang)).join(', '),
          }),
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

/** Asked for Excel: the main table is made into a file and shared at once. */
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
          'Your Excel file is ready. Save it or send it from the share sheet; tap Excel on any table to make it again.',
          'आपकी Excel फ़ाइल तैयार है। शेयर से सेव करें या भेजें; दोबारा चाहिए तो किसी भी तालिका पर Excel दबाएँ।',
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
          (intent === 'UNKNOWN'
            ? L("Sorry, I didn't understand that. ", 'माफ़ कीजिए, मैं समझ नहीं पाया। ')
            : '') +
          L(
            'I can answer about orders, sales, demand, stock, GRNs, dues and prices, make Excel files, write messages, and do a few jobs after you confirm.',
            'मैं ऑर्डर, बिक्री, डिमांड, स्टॉक, GRN, बकाया और कीमतों के बारे में बता सकता हूँ, Excel फ़ाइल बना सकता हूँ, संदेश लिख सकता हूँ, और आपकी पुष्टि पर कुछ काम कर सकता हूँ।',
          ),
      },
    ],
    suggestions: [
      L('How many orders today?', 'आज कितने ऑर्डर आए?'),
      L('Give me the demand sheet for tomorrow', 'कल की डिमांड शीट दिखाओ'),
      L('Who has not ordered yet?', 'किसने अभी ऑर्डर नहीं दिया?'),
      L('Who owes money?', 'किस पर बकाया है?'),
      L('Sales report for this month', 'इस महीने की बिक्री रिपोर्ट'),
      L(
        'Write a payment reminder for Govind Kumar Traders',
        'गोविंद कुमार ट्रेडर्स के लिए भुगतान रिमाइंडर लिखो',
      ),
    ],
  };
}

const RUN: Record<AssistantTool | 'help', (c: Ctx) => Answer> = {
  record_payment: payment,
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

/** Answer one message, as POST /assistant/messages will. */
export function askAssistant(
  user: AssistantUser,
  text: string,
  lang: Lang,
  conversationId?: string,
): AssistantReply {
  const L = (en: string, hi: string) => (lang === 'hi' ? hi : en);
  const c: Ctx = { ...user, lang, text, q: text.toLowerCase(), L, trace: [] };
  const tool = detectAssistantTool(text);
  const base = {
    conversationId: conversationId ?? `conv_${Math.random().toString(36).slice(2, 12)}`,
    messageId: `msg_${Math.random().toString(36).slice(2, 12)}`,
    engine: ENGINE,
  };
  if (!tool) {
    c.trace.push({
      step: L('Understood', 'समझा'),
      detail: L('Nothing I can do yet', 'अभी यह नहीं कर सकता'),
    });
    return { ...base, ...help(c, 'UNKNOWN'), trace: c.trace };
  }
  const meta = ASSISTANT_TOOLS.find((t) => t.name === tool);
  c.trace.push({
    step: L('Understood', 'समझा'),
    detail: meta
      ? `${tool} (${meta.kind === 'write' ? L('a change', 'बदलाव') : L('a question', 'सवाल')})`
      : 'help',
  });
  if (meta && !user.can(meta.permission)) {
    c.trace.push({ step: L('Stopped', 'रुका'), detail: meta.permission });
    return {
      ...base,
      intent: 'NOT_ALLOWED',
      blocks: [
        {
          type: 'text',
          text: L(
            "Your access doesn't include that, so I can't help with it.",
            'आपकी एक्सेस में यह शामिल नहीं है, इसलिए मैं इसमें मदद नहीं कर सकता।',
          ),
        },
      ],
      suggestions: [],
      trace: c.trace,
    };
  }
  if (meta) c.trace.push({ step: L('Tool', 'टूल'), detail: tool });
  return { ...base, ...withExcel(c, RUN[tool](c)), trace: c.trace };
}

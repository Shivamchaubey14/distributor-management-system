/**
 * Distributor accounts (Q-29, Q-14 as answered 2026-11-21). Bills and
 * short-supply credits are derived from delivered orders, so a corrected
 * delivered quantity corrects the account too; payments are stored.
 */
import { http } from 'msw';
import {
  accountListQuerySchema,
  createPaymentIntentSchema,
  useCreditSchema,
  type OrderPaymentOptions,
  paymentInputSchema,
  type AccountEntry,
  type AccountStatement,
  type AccountSummary,
} from '@dms/contracts';
import {
  allocatePayments,
  businessDateOf,
  entryEffect,
  fromPaise,
  outstandingOf,
  shortQuantity,
  shortSupplyCredit,
  extraQuantity,
  extraSupplyCharge,
  toPaise,
  unusedCredit,
  type AccountEntryKind,
} from '@dms/domain';
import type { MockUser } from './data';
import type { StoredPaymentIntent } from './accounts-data';
import { orderTotals } from './orders-data';
import { notifyBalanceRequested, notifyPayment } from './notifications';
import { recordPaymentAndConfirm } from './orders-handlers';
import {
  API,
  fail,
  invalid,
  invalidFields,
  latency,
  ok,
  page,
  readJson,
  requirePermission,
} from './respond';
import { audit, db, nextId, persist, type StoredDistributor } from './store';

/**
 * Payment status of each placed order of a distributor (DEC-061): payments
 * made for an order pay it, and credit pays it only where the distributor
 * chose to use it.
 */
export function orderPayments(distributorId: number) {
  const state = db();
  const placed = state.orders
    .filter(
      (o) =>
        o.distributorId === distributorId && !['DRAFT', 'CANCELLED', 'REJECTED'].includes(o.status),
    )
    .sort(
      (a, b) =>
        a.deliveryDate.localeCompare(b.deliveryDate) ||
        a.cycleCode.localeCompare(b.cycleCode) ||
        a.id - b.id,
    );
  const paid = state.payments
    .filter((p) => p.distributorId === distributorId)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  return allocatePayments(
    placed.map((o) => ({
      id: o.id,
      due:
        toPaise(orderTotals(o.lines).grandTotal) +
        extraSupplyCharge(o.lines) -
        shortSupplyCredit(o.lines),
    })),
    paid.map((p) => ({ date: p.date, amount: toPaise(p.amount), orderId: p.orderId ?? null })),
    state.creditApplications
      .filter((a) => a.distributorId === distributorId)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
      .map((a) => ({ date: a.date, amount: toPaise(a.amount), orderId: a.orderId })),
  );
}

/** DEC-061: credit on the account not used by any order, in paise. */
export function creditAvailable(distributorId: number): number {
  return unusedCredit(
    orderPayments(distributorId),
    db()
      .payments.filter((p) => p.distributorId === distributorId)
      .map((p) => ({ amount: toPaise(p.amount) })),
  );
}

/** DEC-061: uses up to `amount` of the distributor's credit on an order (never more than there is). */
function recordCreditUse(distributorId: number, orderId: number, amount: number, at: string) {
  const take = Math.min(amount, creditAvailable(distributorId));
  if (take <= 0) return 0;
  db().creditApplications.push({
    id: nextId(db().creditApplications),
    distributorId,
    orderId,
    date: businessDateOf(new Date(at)),
    amount: fromPaise(take),
    createdAt: at,
  });
  return take;
}

const KIND_ORDER: Record<AccountEntryKind, number> = { BILL: 0, CREDIT: 1, PAYMENT: 2 };

type Draft = Omit<AccountEntry, 'balance'> & { paise: number };

function draftsFor(distributorId: number): Draft[] {
  const state = db();
  const drafts: Draft[] = [];
  const blank = {
    mode: null,
    reference: null,
    note: null,
    recordedBy: null,
    shortUnits: null,
    extraUnits: null,
  };
  for (const o of state.orders) {
    if (o.distributorId !== distributorId || o.status !== 'DELIVERED') continue;
    const order = { id: o.id, orderNumber: o.orderNumber };
    const billed = toPaise(orderTotals(o.lines).grandTotal);
    drafts.push({
      ...blank,
      id: `BILL-${o.id}`,
      kind: 'BILL',
      date: o.deliveryDate,
      amount: fromPaise(billed),
      paise: billed,
      order,
    });
    // DEC-048: units sent beyond the order are billed separately, at the order price.
    const extra = extraSupplyCharge(o.lines);
    if (extra > 0)
      drafts.push({
        ...blank,
        id: `EXTRA-${o.id}`,
        kind: 'BILL',
        date: o.deliveryDate,
        amount: fromPaise(extra),
        paise: extra,
        order,
        extraUnits: o.lines.reduce((s, l) => s + extraQuantity(l), 0),
      });
    const credit = shortSupplyCredit(o.lines);
    if (credit > 0)
      drafts.push({
        ...blank,
        id: `CREDIT-${o.id}`,
        kind: 'CREDIT',
        date: o.deliveryDate,
        amount: fromPaise(credit),
        paise: credit,
        order,
        shortUnits: o.lines.reduce((s, l) => s + shortQuantity(l), 0),
      });
  }
  for (const p of state.payments) {
    if (p.distributorId !== distributorId) continue;
    drafts.push({
      ...blank,
      id: `PAYMENT-${p.id}`,
      kind: 'PAYMENT',
      date: p.date,
      amount: p.amount,
      paise: toPaise(p.amount),
      order: null,
      mode: p.mode,
      reference: p.reference,
      note: p.note,
      recordedBy: p.recordedBy,
    });
  }
  return drafts.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.id.localeCompare(b.id, undefined, { numeric: true }),
  );
}

function summaryOf(d: StoredDistributor, drafts: Draft[]): AccountSummary {
  const sum = (kind: AccountEntryKind) =>
    drafts.filter((x) => x.kind === kind).reduce((s, x) => s + x.paise, 0);
  const totals = { billed: sum('BILL'), credit: sum('CREDIT'), paid: sum('PAYMENT') };
  const route = db().routes.find((t) => t.id === d.primaryRouteId) ?? null;
  return {
    distributor: { id: d.id, code: d.code ?? '', name: d.firmName },
    route: route ? { id: route.id, code: route.code, name: route.nameEn } : null,
    billed: fromPaise(totals.billed),
    credit: fromPaise(totals.credit),
    paid: fromPaise(totals.paid),
    outstanding: fromPaise(outstandingOf(totals)),
    lastPaymentDate: drafts.filter((x) => x.kind === 'PAYMENT').at(-1)?.date ?? null,
  };
}

export function statementOf(d: StoredDistributor): AccountStatement {
  const drafts = draftsFor(d.id);
  let balance = 0;
  const entries = drafts.map(({ paise, ...e }) => {
    balance += entryEffect(e.kind, paise);
    return { ...e, balance: fromPaise(balance) };
  });
  return { summary: summaryOf(d, drafts), entries: entries.reverse() };
}

const inScope = (user: MockUser, d: StoredDistributor) =>
  user.routeIds.length === 0 || d.routeIds.some((t) => user.routeIds.includes(t));

/** Approved distributors (they have a code) the staff member may see. */
function accountsFor(user: MockUser) {
  return db().distributors.filter((d) => d.code && inScope(user, d));
}

function staffOnly(request: Request, permission: 'accounts.view' | 'accounts.payments.record') {
  const user = requirePermission(request, permission);
  if (user instanceof Response) return user;
  if (user.userType !== 'STAFF') return fail(403, 'FORBIDDEN', 'Staff only');
  return user;
}

/** Payment requests expire after 15 minutes, as UPI collect requests usually do. */
const INTENT_TTL_MS = 15 * 60_000;

function liveIntent(id: unknown, allowed: (distributorId: number) => boolean) {
  const intent = db().paymentIntents.find((x) => x.id === String(id) && allowed(x.distributorId));
  if (intent?.status === 'PENDING' && Date.parse(intent.expiresAt) < Date.now())
    intent.status = 'EXPIRED';
  return intent ?? null;
}

function ownDistributor(request: Request) {
  const user = requirePermission(request, 'accounts.view');
  if (user instanceof Response) return user;
  const d = db().distributors.find((x) => x.id === user.distributorId);
  if (!d) return fail(403, 'FORBIDDEN', 'Distributors only');
  return { user, d };
}

/**
 * Who may watch a payment request: the distributor it is for, or staff with
 * accounts.view whose routes include that distributor (DEC-060: staff show
 * the balance QR at the depot and see it turn into a receipt).
 */
function intentReader(request: Request) {
  const user = requirePermission(request, 'accounts.view');
  if (user instanceof Response) return user;
  if (user.userType === 'STAFF') {
    return {
      user,
      allowed: (id: number) => {
        const d = db().distributors.find((x) => x.id === id);
        return !!d && inScope(user, d);
      },
    };
  }
  return { user, allowed: (id: number) => id === user.distributorId };
}

/**
 * DEC-060 / DEC-061: what is left to pay on one order and how it was worked
 * out. Credit counts only where the distributor already chose to use it.
 */
function orderBalance(distributorId: number, orderId: number) {
  const p = orderPayments(distributorId).get(orderId);
  if (!p) return { amount: 0, breakdown: null };
  return {
    amount: Math.max(0, p.due - p.paid),
    breakdown: {
      due: fromPaise(p.due),
      paidForOrder: fromPaise(p.paid - p.fromCredit),
      fromCredit: fromPaise(p.fromCredit),
    },
  };
}

function newIntent(
  d: StoredDistributor,
  order: { id: number; orderNumber: string | null } | null,
  amount: number,
  extra: Pick<StoredPaymentIntent, 'breakdown' | 'requestedBy'> & { creditUsed?: string },
): StoredPaymentIntent {
  const now = Date.now();
  const intent: StoredPaymentIntent = {
    id: `pi_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    distributorId: d.id,
    orderId: order?.id ?? null,
    orderNumber: order?.orderNumber ?? null,
    amount: fromPaise(amount),
    reference: order?.orderNumber ?? d.code ?? String(d.id),
    status: 'PENDING',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + INTENT_TTL_MS).toISOString(),
    paid: null,
    ...extra,
  };
  db().paymentIntents.push(intent);
  return intent;
}

const intentHandlers = [
  // DEC-060: staff ask for the balance of an order they (or the dispatcher) increased.
  http.post(`${API}/orders/:id/payment-request`, async ({ request, params }) => {
    await latency();
    const user = staffOnly(request, 'accounts.payments.record');
    if (user instanceof Response) return user;
    const o = db().orders.find((x) => x.id === Number(params.id));
    const d = o && accountsFor(user).find((x) => x.id === o.distributorId);
    // Outside the staff member's routes: 404 (NFR-SEC-03).
    if (!o || !d || (user.routeIds.length > 0 && !user.routeIds.includes(o.routeId)))
      return fail(404, 'NOT_FOUND', 'Not found');
    const { amount, breakdown } = orderBalance(d.id, o.id);
    if (amount <= 0) return fail(409, 'NOTHING_TO_PAY', 'Nothing to pay');
    const intent = newIntent(d, o, amount, { breakdown, requestedBy: user.fullName });
    notifyBalanceRequested(o, intent.amount, breakdown?.fromCredit ?? '0.00');
    audit(user, 'account.balance_requested', 'order', o.id, null, {
      amount: intent.amount,
      intent: intent.id,
      ...breakdown,
    });
    persist();
    return ok(publicIntent(intent), 201);
  }),

  http.post(`${API}/payments/intents`, async ({ request }) => {
    await latency();
    const ctx = ownDistributor(request);
    if (ctx instanceof Response) return ctx;
    const { d } = ctx;
    const parsed = createPaymentIntentSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    let intent: StoredPaymentIntent;
    if (parsed.data.orderId) {
      const o = db().orders.find((x) => x.id === parsed.data.orderId && x.distributorId === d.id);
      if (!o) return fail(404, 'NOT_FOUND', 'Not found');
      const { amount, breakdown } = orderBalance(d.id, o.id);
      if (amount <= 0) return fail(409, 'NOTHING_TO_PAY', 'Nothing to pay');
      // DEC-061: with "Use my credit" ticked, credit goes first and the QR is for the rest.
      const credit = parsed.data.useCredit ? Math.min(creditAvailable(d.id), amount) : 0;
      if (credit >= amount) return fail(409, 'COVERED_BY_CREDIT', 'Your credit covers this order');
      intent = newIntent(d, o, amount - credit, {
        breakdown,
        requestedBy: null,
        creditUsed: fromPaise(credit),
      });
    } else {
      const amount = toPaise(statementOf(d).summary.outstanding);
      if (amount <= 0) return fail(409, 'NOTHING_TO_PAY', 'Nothing to pay');
      intent = newIntent(d, null, amount, { breakdown: null, requestedBy: null });
    }
    persist();
    return ok(publicIntent(intent), 201);
  }),

  // DEC-061: the order's balance and the credit the distributor could use on it.
  http.get(`${API}/payments/options/:orderId`, async ({ request, params }) => {
    await latency();
    const ctx = ownDistributor(request);
    if (ctx instanceof Response) return ctx;
    const o = db().orders.find(
      (x) => x.id === Number(params.orderId) && x.distributorId === ctx.d.id,
    );
    if (!o) return fail(404, 'NOT_FOUND', 'Not found');
    return ok(paymentOptions(ctx.d.id, o));
  }),

  // DEC-061: pay an order from credit alone, when the credit covers what is left.
  http.post(`${API}/payments/credit`, async ({ request }) => {
    await latency();
    const ctx = ownDistributor(request);
    if (ctx instanceof Response) return ctx;
    const { user, d } = ctx;
    const parsed = useCreditSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const o = db().orders.find((x) => x.id === parsed.data.orderId && x.distributorId === d.id);
    if (!o) return fail(404, 'NOT_FOUND', 'Not found');
    const { amount } = orderBalance(d.id, o.id);
    if (amount <= 0) return fail(409, 'NOTHING_TO_PAY', 'Nothing to pay');
    if (creditAvailable(d.id) <= 0) return fail(409, 'NO_CREDIT', 'No credit to use');
    let used = 0;
    // Paid in full from credit confirms the order, as a payment does (DEC-051).
    recordPaymentAndConfirm(d.id, () => {
      used = recordCreditUse(d.id, o.id, amount, new Date().toISOString());
    });
    audit(user, 'account.credit_used', 'order', o.id, null, { amount: fromPaise(used) });
    persist();
    return ok(paymentOptions(d.id, o));
  }),

  http.get(`${API}/payments/intents/:id`, async ({ request, params }) => {
    const ctx = intentReader(request);
    if (ctx instanceof Response) return ctx;
    const intent = liveIntent(params.id, ctx.allowed);
    if (!intent) return fail(404, 'NOT_FOUND', 'Not found');
    return ok(publicIntent(intent));
  }),

  // Demo only: what the payment provider's webhook does when the money lands.
  http.post(`${API}/payments/intents/:id/simulate`, async ({ request, params }) => {
    await latency();
    const ctx = intentReader(request);
    if (ctx instanceof Response) return ctx;
    const { user } = ctx;
    const intent = liveIntent(params.id, ctx.allowed);
    if (!intent) return fail(404, 'NOT_FOUND', 'Not found');
    const d = db().distributors.find((x) => x.id === intent.distributorId)!;
    if (intent.status !== 'PENDING')
      return fail(409, 'INVALID_STATUS_TRANSITION', 'Not waiting for payment');
    const at = new Date().toISOString();
    const utr = String(Math.floor(100_000_000_000 + Math.random() * 899_999_999_999));
    intent.status = 'PAID';
    intent.paid = {
      at,
      utr,
      payerName: d.ownerName,
      payerVpa: `${d.ownerName.split(' ')[0]!.toLowerCase()}${d.id}@okaxis`,
      payeeName: 'Shwetdhara',
    };
    // A fully paid order is confirmed at once (DEC-051).
    recordPaymentAndConfirm(d.id, () => {
      // DEC-061: the credit the distributor chose to use is taken with this payment.
      const credit = toPaise(intent.creditUsed ?? '0');
      if (credit > 0 && intent.orderId) recordCreditUse(d.id, intent.orderId, credit, at);
      db().payments.push({
        id: nextId(db().payments),
        distributorId: d.id,
        date: businessDateOf(new Date(at)),
        amount: intent.amount,
        mode: 'UPI',
        reference: utr,
        note: intent.orderNumber ? `UPI payment for ${intent.orderNumber}` : 'UPI payment',
        recordedBy: 'UPI (automatic)',
        createdAt: at,
        orderId: intent.orderId,
      });
    });
    audit(user, 'account.payment_upi', 'distributor', d.id, null, {
      amount: intent.amount,
      utr,
      intent: intent.id,
    });
    notifyPayment(d.id, intent.amount, businessDateOf(new Date(at)));
    persist();
    return ok(publicIntent(intent));
  }),
];

function publicIntent(i: StoredPaymentIntent) {
  const { distributorId: _, ...rest } = i;
  return {
    ...rest,
    breakdown: rest.breakdown ?? null,
    requestedBy: rest.requestedBy ?? null,
    creditUsed: rest.creditUsed ?? '0.00',
  };
}

function paymentOptions(
  distributorId: number,
  o: { id: number; orderNumber: string | null },
): OrderPaymentOptions {
  const p = orderPayments(distributorId).get(o.id);
  const due = p?.due ?? 0;
  const paid = p?.paid ?? 0;
  return {
    orderId: o.id,
    orderNumber: o.orderNumber,
    due: fromPaise(due),
    paidForOrder: fromPaise(paid - (p?.fromCredit ?? 0)),
    fromCredit: fromPaise(p?.fromCredit ?? 0),
    balance: fromPaise(Math.max(0, due - paid)),
    creditAvailable: fromPaise(creditAvailable(distributorId)),
  };
}

export const accountHandlers = [
  ...intentHandlers,
  http.get(`${API}/accounts/me`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'accounts.view');
    if (user instanceof Response) return user;
    const d = db().distributors.find((x) => x.id === user.distributorId);
    if (!d) return fail(403, 'FORBIDDEN', 'Distributors only');
    return ok(statementOf(d));
  }),

  http.get(`${API}/accounts/overview`, async ({ request }) => {
    await latency();
    const user = staffOnly(request, 'accounts.view');
    if (user instanceof Response) return user;
    const all = accountsFor(user).map((d) => summaryOf(d, draftsFor(d.id)));
    const total = (k: 'billed' | 'credit' | 'paid' | 'outstanding') =>
      fromPaise(all.reduce((s, a) => s + toPaise(a[k]), 0));
    return ok({
      billed: total('billed'),
      credit: total('credit'),
      paid: total('paid'),
      outstanding: total('outstanding'),
      owingCount: all.filter((a) => toPaise(a.outstanding) > 0).length,
      generatedAt: new Date().toISOString(),
    });
  }),

  http.get(`${API}/accounts`, async ({ request }) => {
    await latency();
    const user = staffOnly(request, 'accounts.view');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const parsed = accountListQuerySchema.safeParse(Object.fromEntries(url.searchParams));
    if (!parsed.success) return invalid(parsed.error);
    const { q, routeId, owing, page: pageNo, pageSize } = parsed.data;
    const needle = q?.toLowerCase();
    const rows = accountsFor(user)
      .filter(
        (d) =>
          (!needle ||
            d.firmName.toLowerCase().includes(needle) ||
            (d.code ?? '').toLowerCase().includes(needle) ||
            d.ownerName.toLowerCase().includes(needle)) &&
          (!routeId || d.routeIds.includes(routeId)),
      )
      .map((d) => summaryOf(d, draftsFor(d.id)))
      .filter((a) => owing !== 'true' || toPaise(a.outstanding) > 0)
      .sort((a, b) => toPaise(b.outstanding) - toPaise(a.outstanding));
    return page(rows, pageNo, pageSize);
  }),

  http.get(`${API}/accounts/:id`, async ({ request, params }) => {
    await latency();
    const user = staffOnly(request, 'accounts.view');
    if (user instanceof Response) return user;
    const d = accountsFor(user).find((x) => x.id === Number(params.id));
    if (!d) return fail(404, 'NOT_FOUND', 'Not found');
    return ok(statementOf(d));
  }),

  http.post(`${API}/accounts/:id/payments`, async ({ request, params }) => {
    await latency();
    const user = staffOnly(request, 'accounts.payments.record');
    if (user instanceof Response) return user;
    const d = accountsFor(user).find((x) => x.id === Number(params.id));
    if (!d) return fail(404, 'NOT_FOUND', 'Not found');
    const key = request.headers.get('Idempotency-Key');
    if (key && db().idempotency[key]) return ok(statementOf(d), 201);
    const parsed = paymentInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    if (v.date > businessDateOf(new Date()))
      return invalidFields([{ path: 'date', code: 'validation.futureDate' }]);
    const payment = {
      id: nextId(db().payments),
      distributorId: d.id,
      date: v.date,
      amount: v.amount,
      mode: v.mode,
      reference: v.reference || null,
      note: v.note || null,
      recordedBy: user.fullName,
      createdAt: new Date().toISOString(),
    };
    // A fully paid order is confirmed at once (DEC-051).
    recordPaymentAndConfirm(d.id, () => db().payments.push(payment));
    audit(user, 'account.payment', 'distributor', d.id, null, {
      amount: v.amount,
      date: v.date,
      mode: v.mode,
      reference: payment.reference,
    });
    notifyPayment(d.id, v.amount, v.date);
    if (key) db().idempotency[key] = true;
    persist();
    return ok(statementOf(d), 201);
  }),
];

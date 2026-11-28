import type { Href } from 'expo-router';
/**
 * The distributor's orders for the mobile demo, with the same rules the web
 * demo's mock API applies (apps/web/src/mocks/orders-handlers.ts):
 *
 * - one order per cycle and delivery date (FR-ORD-05);
 * - the next delivery date per cycle is the first whose cutoff has not passed;
 * - a distributor changes or cancels only a submitted order, before cutoff;
 * - drafts can be placed or deleted;
 * - a delivered order not yet accepted holds back new orders (D-14); a
 *   dispatched one shows "To accept" (DEC-049);
 * - paying an order in full confirms it (DEC-051);
 * - totals are always price × quantity, GST inclusive (FR-CAT-08, D-06).
 *
 * Until the API exists (Phase 3) this is the data source for Home and Orders;
 * state lives in memory for the session. Replace the actions with API calls
 * and the screens stay as they are.
 */
import { create } from 'zustand';
import type {
  AccountTotals,
  DispatchSlip,
  DistributorDashboard,
  OrderSummary,
} from '@dms/contracts';
import {
  addDays,
  businessDateOf,
  cutoffInstant,
  formatOrderNumber,
  fromPaise,
  lineTotal,
  sumPaise,
  toPaise,
  type BusinessDate,
  type OrderStatus,
  type PaymentMode,
} from '@dms/domain';
import { type DemoProduct } from './catalogue';
import { liveProduct } from './catalogue-live';
import { deskDate, extensionUntil, windowNow, windowOf, windowOpen } from './order-windows';
import { useMasters } from './masters-live';

// ---------------------------------------------------------------------------
// Cycles and the distributor
// ---------------------------------------------------------------------------

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
/** One morning delivery (DEC-057): ordering closes at 15:30 the day before; no evening cycle. */
export const CYCLES = [
  {
    code: 'AM',
    nameEn: 'Morning',
    nameHi: 'सुबह',
    cutoffTime: '15:30',
    cutoffDayOffset: -1,
    activeWeekdays: EVERY_DAY,
  },
] as const;
export type CycleCode = (typeof CYCLES)[number]['code'];

export const ROUTE = { id: 1, code: 'AYD-01', name: 'Ayodhya - 01' };
/** Govind Kumar Traders, the distributor this app signs in as in the demo. */
export const GOVIND_ID = 1;
/** Sample orders and history on start; off since the business asked for a clean start (2026-11-28). */
export const DEMO_HISTORY = false;
export const PROFILE = {
  fullName: 'Govind Kumar',
  firmName: 'Govind Kumar Traders',
  code: 'SD10001',
  route: ROUTE.name,
};
/** Balance brought forward from before the orders shown here. */
export const OPENING_BALANCE = '9145.40';

/** A cycle's rules as the dairy keeps them now (masters-live: cutoff, delivery days). */
export const cycleOf = (code: string) =>
  useMasters.getState().cycles.find((c) => c.code === code) ??
  CYCLES.find((c) => c.code === code) ??
  CYCLES[0];

/** The cycles distributors can order for now (a cycle switched off is not offered). */
export const activeCycles = () =>
  useMasters
    .getState()
    .cycles.filter((c) => c.isActive)
    .map((c) => ({ ...c, code: c.code as CycleCode }));

/**
 * The delivery the distributor orders for now: the open window's date, or,
 * after the cutoff, the date whose window opens next (DEC-057).
 */
export function nextDelivery(now: Date, code: string): BusinessDate {
  return (
    windowNow(GOVIND_ID, ROUTE.id, now, code)?.window.deliveryDate ??
    addDays(businessDateOf(now), 1)
  );
}

export const cutoffOf = (code: string, date: BusinessDate) =>
  cutoffInstant(date, cycleOf(code)).toISOString();

/** A product as the dairy keeps it now: Govind Kumar's price and its ordering rules (catalogue-live). */
export const productById = (id: number) => liveProduct(id);

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

export interface DemoLine {
  /** With the API: the line's id (dispatch sends quantities per line). */
  lineId?: number;
  productId: number;
  quantity: number;
  /** Price per piece when the order was placed (GST inclusive). */
  unitPrice: string;
  taxRate: string;
  /** What the dispatcher sent, once set (DEC-048). */
  dispatchedQuantity: number | null;
}

export interface DemoEvent {
  status: OrderStatus;
  at: string;
  by: 'you' | 'dairy' | 'system';
  /** Steps the status alone does not explain. */
  event?: 'CHANGED' | 'ACCEPTED' | 'PAID_CONFIRMED' | 'DISPATCH_CHANGED';
  revision?: number;
  /** Staff steps: who did it, and the reason when one was needed. */
  name?: string;
  reason?: string | null;
}

export interface DemoOrder {
  id: number;
  orderNumber: string | null;
  status: OrderStatus;
  cycleCode: CycleCode;
  deliveryDate: BusinessDate;
  lines: DemoLine[];
  revision: number;
  /** With the API: the order's version, sent back with a change (optimistic locking). */
  version?: number;
  /** With the API: what the distributor may do with it now, as the API says. */
  allowedActions?: string[];
  submittedAt: string | null;
  acceptedAt: string | null;
  cancelReason: string | null;
  rejectReason?: string | null;
  /** Paid towards this order (rupees, "1234.50"). */
  paid: string;
  paidOn: BusinessDate | null;
  history: DemoEvent[];
  updatedAt: string;
  /** With the API (DEC-071): the vehicles the delivery comes on, one dispatch slip each. */
  dispatchSlips?: DispatchSlip[];
}

export type CartLines = Record<number, number>;

const line = (productId: number, quantity: number, sent?: number): DemoLine => {
  const p = productById(productId)!;
  return {
    productId,
    quantity,
    unitPrice: p.price,
    taxRate: p.taxRate,
    dispatchedQuantity: sent ?? null,
  };
};

/** Ordered value: price × quantity per line (FR-CAT-08). */
export const orderValue = (o: Pick<DemoOrder, 'lines'>) =>
  fromPaise(sumPaise(o.lines.map((l) => lineTotal(l.quantity, toPaise(l.unitPrice)))));

/** Value as supplied: what was sent once dispatched (DEC-049). */
export const suppliedValue = (o: Pick<DemoOrder, 'lines'>) =>
  fromPaise(
    sumPaise(
      o.lines.map((l) => lineTotal(l.dispatchedQuantity ?? l.quantity, toPaise(l.unitPrice))),
    ),
  );

/** GST included in the ordered value (prices are GST inclusive, D-06). */
export const gstIncluded = (o: Pick<DemoOrder, 'lines'>) =>
  fromPaise(
    sumPaise(
      o.lines.map((l) => {
        const gross = lineTotal(l.quantity, toPaise(l.unitPrice));
        const rate = Number(l.taxRate);
        return Math.round((gross * rate) / (100 + rate));
      }),
    ),
  );

const OPEN: OrderStatus[] = ['DRAFT', 'CANCELLED', 'REJECTED'];

export function paymentOf(o: DemoOrder): OrderSummary['payment'] {
  if (OPEN.includes(o.status)) return null;
  const due = toPaise(suppliedValue(o));
  const paid = toPaise(o.paid);
  return {
    status: paid >= due ? 'PAID' : paid > 0 ? 'PART_PAID' : 'PENDING',
    due: fromPaise(Math.max(due, 0)),
    paid: fromPaise(Math.min(paid, due)),
    paidOn: paid >= due ? o.paidOn : null,
    // The phone demo pays orders whole and keeps no account credit yet (DEC-061 on the web).
    fromCredit: '0.00',
    // Paid beyond what the order is now worth: credited to the account (DEC-060).
    credited: fromPaise(Math.max(0, paid - due)),
  };
}

/**
 * Still open for this order's distributor: before the cutoff, or before the
 * time staff kept their window open until (DEC-057). Staff orders carry their
 * distributor; Govind Kumar's own do not.
 */
export const beforeCutoff = (o: DemoOrder & { distributorId?: number }, now = new Date()) =>
  windowOf(o.distributorId ?? GOVIND_ID, o.deliveryDate, o.cycleCode).closesAt.getTime() >
  now.getTime();

/** What the distributor may do with an order right now. */
export function actionsOf(o: DemoOrder, now = new Date()) {
  const open = beforeCutoff(o, now);
  const pay = paymentOf(o);
  return {
    // DEC-069: a confirmed order too, while the dairy keeps the window open for this distributor
    // (with the API, the API's own answer decides).
    modify: o.allowedActions
      ? o.allowedActions.includes('MODIFY')
      : ((o.status === 'SUBMITTED' || o.status === 'DRAFT') && open) ||
        (o.status === 'CONFIRMED' &&
          open &&
          extensionUntil(GOVIND_ID, o.deliveryDate, o.cycleCode) !== null),
    cancel: o.status === 'SUBMITTED' && open,
    submit: o.status === 'DRAFT' && open,
    deleteDraft: o.status === 'DRAFT',
    accept: (o.status === 'DISPATCHED' || o.status === 'DELIVERED') && !o.acceptedAt,
    pay: !!pay && pay.status !== 'PAID',
  };
}

export function toSummary(o: DemoOrder): OrderSummary {
  const cycle = cycleOf(o.cycleCode);
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    deliveryDate: o.deliveryDate,
    deliveryCycle: { id: o.cycleCode === 'AM' ? 1 : 2, code: o.cycleCode, name: cycle.nameEn },
    route: ROUTE,
    distributor: { id: 1, code: PROFILE.code, name: PROFILE.firmName },
    lineCount: o.lines.length,
    totalQuantity: o.lines.reduce((n, l) => n + l.quantity, 0),
    grandTotal: orderValue(o),
    billedTotal: suppliedValue(o),
    source: 'MOBILE',
    submittedAt: o.submittedAt,
    acceptedAt: o.acceptedAt,
    payment: paymentOf(o),
    updatedAt: o.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Seed: the same picture the web demo shows Govind Kumar
// ---------------------------------------------------------------------------

function seed(now: Date): DemoOrder[] {
  const today = businessDateOf(now);
  const iso = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3_600_000).toISOString();
  // The open window's delivery; after the cutoff, the one that just closed (confirmed).
  const w = windowNow(GOVIND_ID, ROUTE.id, now);
  const open = w?.state === 'OPEN';
  const am = open ? w!.window.deliveryDate : deskDate(now);
  const make = (
    id: number,
    cycleCode: CycleCode,
    deliveryDate: BusinessDate,
    status: OrderStatus,
    lines: DemoLine[],
    extra: Partial<DemoOrder> = {},
  ): DemoOrder => {
    const placedAt = extra.submittedAt ?? iso(30 + id * 20);
    return {
      id,
      orderNumber: formatOrderNumber(cycleCode, deliveryDate, id),
      status,
      cycleCode,
      deliveryDate,
      lines,
      revision: 1,
      submittedAt: placedAt,
      acceptedAt: null,
      cancelReason: null,
      paid: '0.00',
      paidOn: null,
      history: [{ status: 'SUBMITTED', at: placedAt, by: 'you' }],
      updatedAt: placedAt,
      ...extra,
    };
  };
  const delivered = (o: DemoOrder, acceptedHoursAgo: number): DemoOrder => ({
    ...o,
    acceptedAt: iso(acceptedHoursAgo),
    history: [
      ...o.history,
      { status: 'CONFIRMED', at: iso(acceptedHoursAgo + 20), by: 'system' },
      { status: 'DISPATCHED', at: iso(acceptedHoursAgo + 6), by: 'dairy' },
      { status: 'DELIVERED', at: iso(acceptedHoursAgo), by: 'you', event: 'ACCEPTED' },
    ],
  });

  const o1 = make(
    1,
    'AM',
    am,
    open ? 'SUBMITTED' : 'CONFIRMED',
    [line(1, 140), line(2, 56), line(16, 72), line(31, 80), line(36, 20)],
    {
      submittedAt: iso(6),
      updatedAt: iso(6),
      history: open
        ? [{ status: 'SUBMITTED', at: iso(6), by: 'you' }]
        : [
            { status: 'SUBMITTED', at: iso(6), by: 'you' },
            { status: 'CONFIRMED', at: cutoffOf('AM', am), by: 'system' },
          ],
    },
  );
  const o2: DemoOrder = {
    ...make(2, 'AM', addDays(today, -1), 'DISPATCHED', [
      line(3, 112),
      line(5, 56),
      line(21, 48, 40),
    ]),
    paid: '5000.00',
  };
  o2.history = [
    ...o2.history,
    { status: 'CONFIRMED', at: iso(30), by: 'system' },
    { status: 'DISPATCHED', at: iso(14), by: 'dairy' },
  ];
  const o3 = delivered(
    make(3, 'AM', today, 'DELIVERED', [line(1, 168, 168), line(3, 84, 76), line(17, 48, 48)], {
      paidOn: today,
    }),
    4,
  );
  o3.paid = suppliedValue(o3);
  const o4 = delivered(
    make(
      4,
      'AM',
      addDays(today, -2),
      'DELIVERED',
      [line(2, 42, 42), line(16, 108, 108), line(26, 30, 30)],
      {
        paidOn: addDays(today, -1),
      },
    ),
    40,
  );
  o4.paid = suppliedValue(o4);
  return [o1, o2, o3, o4, ...pastMonth(now)];
}

/**
 * A month of earlier deliveries so Reports has something to show (FR-RPT-12):
 * a morning delivery most days, a few skipped, two cancellations and
 * three short supplies. All delivered, accepted and paid, so the account
 * balance is the same as without them. Ids start at 1000 to stay clear of
 * new orders.
 */
function pastMonth(now: Date): DemoOrder[] {
  const today = businessDateOf(now);
  // Products the distributor usually takes, in crates (or pieces when not sold by the crate).
  const basket: [number, number][] = [
    [1, 5],
    [2, 4],
    [3, 3],
    [16, 3],
    [17, 2],
    [21, 2],
    [26, 1],
    [31, 2],
    [36, 1],
  ];
  const out: DemoOrder[] = [];
  let id = 1000;
  for (let back = 31; back >= 1; back -= 1) {
    const date = addDays(today, -back);
    for (const cycleCode of ['AM'] as CycleCode[]) {
      // Slots the main seed already fills (yesterday and the day before).
      if (back === 1 || back === 2) continue;
      const k = back * 2;
      if (k % 11 === 4) continue; // a cycle not ordered
      id += 1;
      const evening = false;
      const lines = basket
        .filter(([, crates], i) => (i + k) % (evening ? 3 : 4) !== 0 || crates > 3)
        .map(([pid, crates], i) => {
          const per = productById(pid)?.unitsPerCrate ?? 1;
          const size = Math.max(1, crates + (((k + i) % 3) - 1) - (evening ? 1 : 0));
          const qty = size * per;
          // Short supply now and then: one crate short, three times in the month.
          const short = k % 20 === 7 && i === 2 ? Math.max(0, qty - per) : qty;
          return line(pid, qty, short);
        });
      const placedAt = new Date(
        Date.parse(`${addDays(date, evening ? 0 : -1)}T${evening ? '01' : '06'}:30:00.000Z`),
      ).toISOString();
      const cancelled = k === 23 || k === 48;
      const base: DemoOrder = {
        id,
        orderNumber: formatOrderNumber(cycleCode, date, id),
        status: cancelled ? 'CANCELLED' : 'DELIVERED',
        cycleCode,
        deliveryDate: date,
        lines: cancelled ? lines.map((l) => ({ ...l, dispatchedQuantity: null })) : lines,
        revision: 1,
        submittedAt: placedAt,
        acceptedAt: cancelled ? null : `${date}T${evening ? '12' : '02'}:00:00.000Z`,
        cancelReason: cancelled ? 'Shop closed for a festival' : null,
        paid: '0.00',
        paidOn: cancelled ? null : date,
        history: cancelled
          ? [
              { status: 'SUBMITTED', at: placedAt, by: 'you' },
              { status: 'CANCELLED', at: placedAt, by: 'you' },
            ]
          : [
              { status: 'SUBMITTED', at: placedAt, by: 'you' },
              { status: 'CONFIRMED', at: placedAt, by: 'system' },
              {
                status: 'DISPATCHED',
                at: `${date}T${evening ? '10' : '00'}:30:00.000Z`,
                by: 'dairy',
              },
              {
                status: 'DELIVERED',
                at: `${date}T${evening ? '12' : '02'}:00:00.000Z`,
                by: 'you',
                event: 'ACCEPTED',
              },
            ],
        updatedAt: placedAt,
      };
      if (!cancelled) base.paid = suppliedValue(base);
      out.push(base);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export type OrderError =
  | 'SLOT_TAKEN'
  | 'CUTOFF_PASSED'
  | 'DELIVERY_NOT_ACCEPTED'
  | 'EMPTY'
  // With the API: any other refusal, shown with its errors:<code> text.
  | 'PRICE_CHANGED'
  | 'QUANTITY_RULE_VIOLATION'
  | 'PRODUCT_UNAVAILABLE'
  | 'NETWORK';

/** The demo answers at once; with the API (live-orders.ts) the answer comes later. */
type Maybe<T> = T | Promise<T>;

interface OrdersState {
  orders: DemoOrder[];
  /** Order numbers count up per cycle and date, as on the server (FR-ORD-10). */
  nextId: number;
  place: (
    slot: { cycle: CycleCode; date: BusinessDate },
    lines: CartLines,
    asDraft?: boolean,
  ) => Maybe<
    | { order: DemoOrder }
    | { error: OrderError; orderId?: number }
    /** With the API and no connection: saved to be sent when online; not placed yet (DEC-068). */
    | { queued: true }
  >;
  change: (id: number, lines: CartLines) => Maybe<{ order: DemoOrder } | { error: OrderError }>;
  submitDraft: (id: number) => Maybe<{ order: DemoOrder } | { error: OrderError }>;
  cancel: (id: number, reason: string | null) => Maybe<void>;
  deleteDraft: (id: number) => Maybe<void>;
  accept: (id: number) => Maybe<void>;
  pay: (id: number) => Maybe<void>;
  /** Staff work on this distributor's orders (the dairy side, same store). */
  staffUpdate: (id: number, fn: (o: DemoOrder) => DemoOrder) => void;
  /** A-08: submitted orders confirm by themselves once the cutoff has passed. */
  sweep: (now?: Date) => void;
  /** Payments made towards the account as a whole (not one order). */
  accountPayments: AccountPayment[];
  /** Pay everything outstanding: delivered bills oldest first, the rest against the balance brought forward. */
  payAccount: () => Maybe<string>;
}

export interface AccountPayment {
  id: number;
  date: BusinessDate;
  /** Rupees, "1234.50". */
  amount: string;
  mode: PaymentMode;
  /** UTR or cheque number, for payments the dairy records (accounts.payments.record). */
  reference?: string | null;
  /** Who at the dairy recorded it; absent when the distributor paid in the app. */
  recordedBy?: string | null;
}

const nowIso = () => new Date().toISOString();
const toLines = (cart: CartLines) =>
  Object.entries(cart)
    .filter(([, q]) => q > 0)
    .map(([id, q]) => line(Number(id), q));

/** Delivered orders still waiting to be accepted (D-14). */
export const awaitingAcceptance = (orders: DemoOrder[]) =>
  orders.filter((o) => o.status === 'DELIVERED' && !o.acceptedAt);

/** The live order for a cycle and date, if any (one per slot). */
export const orderInSlot = (orders: DemoOrder[], cycle: string, date: BusinessDate) =>
  orders.find(
    (o) =>
      o.cycleCode === cycle &&
      o.deliveryDate === date &&
      o.status !== 'CANCELLED' &&
      o.status !== 'REJECTED',
  );

export const useOrders = create<OrdersState>((set, get) => {
  const update = (id: number, fn: (o: DemoOrder) => DemoOrder) =>
    set((s) => ({ orders: s.orders.map((o) => (o.id === id ? fn(o) : o)) }));
  return {
    // The business asked to start with no orders (2026-11-28); DEMO_HISTORY brings the sample back.
    orders: DEMO_HISTORY ? seed(new Date()) : [],
    nextId: 5,
    place: (slot, cart, asDraft = false) => {
      const lines = toLines(cart);
      if (lines.length === 0) return { error: 'EMPTY' };
      const now = new Date();
      // Only while the window is open (or kept open for Govind Kumar), DEC-057.
      if (!windowOpen(GOVIND_ID, slot.date, slot.cycle, now)) return { error: 'CUTOFF_PASSED' };
      if (!asDraft && awaitingAcceptance(get().orders).length)
        return { error: 'DELIVERY_NOT_ACCEPTED' };
      const taken = orderInSlot(get().orders, slot.cycle, slot.date);
      if (taken) return { error: 'SLOT_TAKEN', orderId: taken.id };
      const id = get().nextId;
      const at = now.toISOString();
      const order: DemoOrder = {
        id,
        orderNumber: asDraft ? null : formatOrderNumber(slot.cycle, slot.date, id),
        status: asDraft ? 'DRAFT' : 'SUBMITTED',
        cycleCode: slot.cycle,
        deliveryDate: slot.date,
        lines,
        revision: 1,
        submittedAt: asDraft ? null : at,
        acceptedAt: null,
        cancelReason: null,
        paid: '0.00',
        paidOn: null,
        history: [{ status: asDraft ? 'DRAFT' : 'SUBMITTED', at, by: 'you' }],
        updatedAt: at,
      };
      set((s) => ({ orders: [order, ...s.orders], nextId: id + 1 }));
      return { order };
    },
    change: (id, cart) => {
      const o = get().orders.find((x) => x.id === id);
      if (!o || !actionsOf(o).modify) return { error: 'CUTOFF_PASSED' };
      const lines = toLines(cart);
      if (lines.length === 0) return { error: 'EMPTY' };
      const at = nowIso();
      const changed: DemoOrder = {
        ...o,
        lines,
        revision:
          o.status === 'SUBMITTED' || o.status === 'CONFIRMED' ? o.revision + 1 : o.revision,
        updatedAt: at,
        history:
          o.status === 'SUBMITTED'
            ? [
                ...o.history,
                { status: o.status, at, by: 'you', event: 'CHANGED', revision: o.revision + 1 },
              ]
            : o.history,
      };
      update(id, () => changed);
      return { order: changed };
    },
    submitDraft: (id) => {
      const o = get().orders.find((x) => x.id === id);
      if (!o || !actionsOf(o).submit) return { error: 'CUTOFF_PASSED' };
      if (awaitingAcceptance(get().orders).length) return { error: 'DELIVERY_NOT_ACCEPTED' };
      const at = nowIso();
      const placed: DemoOrder = {
        ...o,
        status: 'SUBMITTED',
        orderNumber: formatOrderNumber(o.cycleCode, o.deliveryDate, o.id),
        submittedAt: at,
        updatedAt: at,
        history: [...o.history, { status: 'SUBMITTED', at, by: 'you' }],
      };
      update(id, () => placed);
      return { order: placed };
    },
    cancel: (id, reason) =>
      update(id, (o) => {
        const at = nowIso();
        return {
          ...o,
          status: 'CANCELLED',
          cancelReason: reason,
          updatedAt: at,
          history: [...o.history, { status: 'CANCELLED', at, by: 'you' }],
        };
      }),
    deleteDraft: (id) => set((s) => ({ orders: s.orders.filter((o) => o.id !== id) })),
    accept: (id) =>
      update(id, (o) => {
        const at = nowIso();
        return {
          ...o,
          status: 'DELIVERED',
          acceptedAt: at,
          updatedAt: at,
          lines: o.lines.map((l) => ({
            ...l,
            dispatchedQuantity: l.dispatchedQuantity ?? l.quantity,
          })),
          history: [...o.history, { status: 'DELIVERED', at, by: 'you', event: 'ACCEPTED' }],
        };
      }),
    staffUpdate: (id, fn) => update(id, fn),
    sweep: (now = new Date()) => {
      const due = get().orders.filter((o) => o.status === 'SUBMITTED' && !beforeCutoff(o, now));
      if (!due.length) return;
      const at = now.toISOString();
      set((st) => ({
        orders: st.orders.map((o) =>
          due.includes(o)
            ? {
                ...o,
                status: 'CONFIRMED',
                updatedAt: at,
                history: [...o.history, { status: 'CONFIRMED', at, by: 'system' }],
              }
            : o,
        ),
      }));
    },
    accountPayments: [],
    payAccount: () => {
      const { orders, accountPayments } = get();
      const due = toPaise(buildAccount(orders, accountPayments).outstanding);
      if (due <= 0) return '0.00';
      let left = due;
      const today = businessDateOf(new Date());
      const at = nowIso();
      const delivered = orders
        .filter((o) => o.status === 'DELIVERED' && toPaise(o.paid) < toPaise(suppliedValue(o)))
        .sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate));
      const paidNow = new Map<number, number>();
      for (const o of delivered) {
        if (left <= 0) break;
        const owe = toPaise(suppliedValue(o)) - toPaise(o.paid);
        const take = Math.min(owe, left);
        paidNow.set(o.id, take);
        left -= take;
      }
      set((s) => ({
        orders: s.orders.map((o) =>
          paidNow.has(o.id)
            ? {
                ...o,
                paid: fromPaise(toPaise(o.paid) + paidNow.get(o.id)!),
                paidOn: today,
                updatedAt: at,
              }
            : o,
        ),
        accountPayments: left
          ? [
              ...s.accountPayments,
              {
                id: s.accountPayments.length + 1,
                date: today,
                amount: fromPaise(left),
                mode: 'UPI',
              },
            ]
          : s.accountPayments,
      }));
      return fromPaise(due);
    },
    pay: (id) =>
      update(id, (o) => {
        const at = nowIso();
        const confirm = o.status === 'SUBMITTED';
        return {
          ...o,
          paid: suppliedValue(o),
          paidOn: businessDateOf(new Date()),
          status: confirm ? 'CONFIRMED' : o.status,
          updatedAt: at,
          history: confirm
            ? [...o.history, { status: 'CONFIRMED', at, by: 'system', event: 'PAID_CONFIRMED' }]
            : o.history,
        };
      }),
  };
});

// ---------------------------------------------------------------------------
// Home, from the orders (the shapes GET /dashboard/distributor and
// GET /accounts/me return)
// ---------------------------------------------------------------------------

export function buildDashboard(orders: DemoOrder[], now: Date): DistributorDashboard {
  const cycles = activeCycles().map((c) => {
    const w = windowNow(GOVIND_ID, ROUTE.id, now, c.code);
    const date = w?.window.deliveryDate ?? nextDelivery(now, c.code);
    const o = orderInSlot(orders, c.code, date);
    // DEC-061: a submitted order is not placed until it is paid in full.
    const unpaid = !!o && o.status === 'SUBMITTED' && paymentOf(o)?.status !== 'PAID';
    const placed = !!o && o.status !== 'DRAFT' && !unpaid;
    return {
      card: {
        // DEC-057: the window, for "opens in" and the live countdown.
        window: w
          ? {
              deliveryDate: date,
              cycleCode: c.code,
              opensAt: w.window.opensAt.toISOString(),
              cutoffAt: w.window.cutoffAt.toISOString(),
              closesAt: w.window.closesAt.toISOString(),
              state: w.state,
              extended: w.window.extended,
            }
          : null,
        cycleCode: c.code,
        cycleNameEn: c.nameEn,
        cycleNameHi: c.nameHi,
        deliveryDate: date,
        cutoffAt: w ? w.window.closesAt.toISOString() : cutoffOf(c.code, date),
        expected: 1,
        submitted: placed ? 1 : 0,
        state: (o?.status ?? 'NOT_PLACED') as DistributorDashboard['cycles'][number]['state'],
        orderId: o?.id ?? null,
        orderValue: o ? orderValue(o) : null,
        itemCount: o ? o.lines.length : null,
        awaitingPayment: unpaid,
      },
      counts: {
        cycleCode: c.code,
        pending: placed ? 0 : 1,
        submitted: o?.status === 'SUBMITTED' && !unpaid ? 1 : 0,
        confirmed:
          o && ['CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED'].includes(o.status) ? 1 : 0,
      },
    };
  });
  const toAccept = awaitingAcceptance(orders).length;
  return {
    today: businessDateOf(now),
    cycles: cycles.map((c) => c.card),
    statusCounts: cycles.map((c) => c.counts),
    alerts: [
      ...(toAccept ? [{ kind: 'DELIVERY_TO_ACCEPT' as const, count: toAccept }] : []),
      { kind: 'RETAILER_LOCATION_MISSING', count: 2 },
      { kind: 'DOCUMENT_EXPIRING', count: 1 },
    ],
    recentOrders: [...orders]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 5)
      .map(toSummary),
    unreadNotifications: 1,
    // DEC-061: orders with something left to pay, oldest delivery first.
    paymentsDue: orders
      .map((o) => ({ o, p: paymentOf(o) }))
      .filter(({ p }) => !!p && toPaise(p.due) > toPaise(p.paid))
      .sort((a, b) => a.o.deliveryDate.localeCompare(b.o.deliveryDate))
      .map(({ o, p }) => ({
        orderId: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        deliveryDate: o.deliveryDate,
        cycleCode: o.cycleCode,
        due: p!.due,
        paid: p!.paid,
        balance: fromPaise(toPaise(p!.due) - toPaise(p!.paid)),
      })),
    creditAvailable: '0.00',
  };
}

/**
 * As the web account (accounts:totalsHint): billed = ordered value of
 * delivered orders, credit = ordered but not delivered on those bills, paid =
 * every payment; outstanding = brought forward + billed − credit − paid.
 */
export function buildAccount(
  orders: DemoOrder[],
  accountPayments: AccountPayment[] = [],
): AccountTotals {
  const delivered = orders.filter((o) => o.status === 'DELIVERED');
  const billed = sumPaise(delivered.map((o) => toPaise(orderValue(o))));
  const credit = sumPaise(
    delivered.map((o) => Math.max(0, toPaise(orderValue(o)) - toPaise(suppliedValue(o)))),
  );
  const paid =
    sumPaise(orders.map((o) => toPaise(o.paid))) +
    sumPaise(accountPayments.map((p) => toPaise(p.amount)));
  return {
    billed: fromPaise(billed),
    credit: fromPaise(credit),
    paid: fromPaise(paid),
    outstanding: fromPaise(toPaise(OPENING_BALANCE) + billed - credit - paid),
  };
}

export type StatementEntry =
  | { kind: 'BROUGHT_FORWARD'; date: BusinessDate; amount: number; balance: number }
  | { kind: 'BILL'; date: BusinessDate; amount: number; balance: number; order: DemoOrder }
  | {
      kind: 'CREDIT';
      date: BusinessDate;
      amount: number;
      balance: number;
      order: DemoOrder;
      shortUnits: number;
    }
  | {
      kind: 'PAYMENT';
      date: BusinessDate;
      amount: number;
      balance: number;
      order: DemoOrder | null;
      mode: PaymentMode;
      recordedBy?: string | null;
      reference?: string | null;
    };

/** Omit that keeps a union's members apart. */
type WithoutBalance<T> = T extends unknown ? Omit<T, 'balance'> : never;

/** The running statement, oldest first, amounts in paise (as the web's StatementCard). */
export function buildStatement(
  orders: DemoOrder[],
  accountPayments: AccountPayment[],
  now: Date,
): StatementEntry[] {
  const raw: (WithoutBalance<StatementEntry> & { sign: 1 | -1; seq: number })[] = [];
  const start = addDays(businessDateOf(now), -32);
  raw.push({
    kind: 'BROUGHT_FORWARD',
    date: start,
    amount: toPaise(OPENING_BALANCE),
    sign: 1,
    seq: 0,
  });
  for (const o of orders) {
    if (o.status === 'DELIVERED') {
      raw.push({
        kind: 'BILL',
        date: o.deliveryDate,
        amount: toPaise(orderValue(o)),
        order: o,
        sign: 1,
        seq: 1,
      });
      const short = toPaise(orderValue(o)) - toPaise(suppliedValue(o));
      if (short > 0)
        raw.push({
          kind: 'CREDIT',
          date: o.deliveryDate,
          amount: short,
          order: o,
          shortUnits: o.lines.reduce(
            (n, l) => n + Math.max(0, l.quantity - (l.dispatchedQuantity ?? l.quantity)),
            0,
          ),
          sign: -1,
          seq: 2,
        });
    }
    if (toPaise(o.paid) > 0)
      raw.push({
        kind: 'PAYMENT',
        date: o.paidOn ?? businessDateOf(new Date(o.updatedAt)),
        amount: toPaise(o.paid),
        order: o,
        mode: 'UPI',
        sign: -1,
        seq: 3,
      });
  }
  for (const p of accountPayments)
    raw.push({
      kind: 'PAYMENT',
      date: p.date,
      amount: toPaise(p.amount),
      order: null,
      mode: p.mode,
      recordedBy: p.recordedBy ?? null,
      reference: p.reference ?? null,
      sign: -1,
      seq: 4,
    });
  raw.sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
  let balance = 0;
  return raw.map(({ sign, seq: _seq, ...e }) => {
    balance += sign * e.amount;
    return { ...e, balance } as StatementEntry;
  });
}

export const productLabel = (p: DemoProduct) => `${p.packSize} ${p.uom}`.trim();

/** Links to an order's screens. */
export const orderHref = (id: number) => `/orders/${id}` as Href;
export const placedHref = (id: number) => `/orders/${id}/placed` as Href;

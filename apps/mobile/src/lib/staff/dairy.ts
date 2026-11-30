/**
 * The dairy's side of the demo, for staff on the phone: every distributor and
 * route the web demo has, the other distributors' orders for today and the
 * next deliveries, and the staff actions on them, with the same rules as the
 * web admin (evaluateOrderAction from @dms/domain, DEC-048 for dispatch).
 *
 * Govind Kumar's (SD10001) orders are not copied: they are read from and
 * written to the distributor app's own store (useOrders), so a confirmation,
 * a rejection or a dispatch on the staff side shows in his app straight away,
 * and crates given or taken back at dispatch land in his crate record.
 * Until the API exists (Phase 3).
 */
import { create } from 'zustand';
import {
  addDays,
  businessDateOf,
  evaluateOrderAction,
  formatOrderNumber,
  type BusinessDate,
  type DistributorStatus,
  type OrderAction,
  type OrderStatus,
} from '@dms/domain';
import { PRODUCTS, type DemoProduct } from '../catalogue';
import {
  beforeCutoff,
  cutoffOf,
  DEMO_HISTORY,
  productById,
  useOrders,
  type CycleCode,
  type DemoLine,
  type DemoOrder,
} from '../demo-orders';
import { useRetailers } from '../demo-retailers';
import { useMasters } from '../masters-live';
import { deskDate } from '../order-windows';

export interface Route {
  id: number;
  code: string;
  nameEn: string;
  nameHi: string;
}

/** The web demo's routes (catalogue-data SEED_ROUTES), active ones only. */
export const ROUTES: Route[] = [
  { id: 1, code: 'AYD-01', nameEn: 'Ayodhya - 01', nameHi: 'अयोध्या - 01' },
  { id: 2, code: 'LKO-01', nameEn: 'Lucknow - 01', nameHi: 'लखनऊ - 01' },
  { id: 3, code: 'LKO-02', nameEn: 'Lucknow - 02', nameHi: 'लखनऊ - 02' },
];
/** Routes as the dairy keeps them now (Masters: added, renamed or switched off). */
export const liveRoutes = (
  rows = useMasters.getState().rows.routes,
): (Route & { isActive: boolean })[] =>
  rows.map((r) => ({
    id: r.id,
    code: r.code,
    nameEn: r.nameEn,
    nameHi: r.nameHi ?? r.nameEn,
    isActive: r.isActive,
  }));
export const routeOf = (id: number) =>
  liveRoutes().find((r) => r.id === id) ?? ROUTES.find((r) => r.id === id);

export type { DistributorStatus };

export interface Distributor {
  id: number;
  code: string | null;
  firmName: string;
  ownerName: string;
  status: DistributorStatus;
  routeId: number | null;
  mobile: string;
  /** Why it was rejected, suspended or deactivated (shown to the distributor). */
  statusReason?: string | null;
}

/** The web demo's distributors (apps/web/src/mocks/data.ts). */
export const DISTRIBUTORS: Distributor[] = [
  {
    id: 1,
    code: 'SD10001',
    firmName: 'Govind Kumar Traders',
    ownerName: 'Govind Kumar',
    status: 'ACTIVE',
    routeId: 1,
    mobile: '+919876543210',
  },
  {
    id: 2,
    code: null,
    firmName: 'Sharma Dairy Agency',
    ownerName: 'Ramesh Sharma',
    status: 'PENDING_APPROVAL',
    routeId: null,
    mobile: '+919123456789',
  },
  {
    id: 3,
    code: null,
    firmName: 'Verma Milk Point',
    ownerName: 'Sunil Verma',
    status: 'REJECTED',
    routeId: null,
    mobile: '+919000000001',
  },
  {
    id: 4,
    code: 'SD10002',
    firmName: 'Shiv Shakti Dairy',
    ownerName: 'Rajesh Tiwari',
    status: 'ACTIVE',
    routeId: 2,
    mobile: '+919870004004',
  },
  {
    id: 5,
    code: 'SD10003',
    firmName: 'Annapurna Milk Agency',
    ownerName: 'Meena Gupta',
    status: 'ACTIVE',
    routeId: 3,
    mobile: '+919870005005',
  },
  {
    id: 6,
    code: 'SD10004',
    firmName: 'Saryu Distributors',
    ownerName: 'Arvind Pandey',
    status: 'ACTIVE',
    routeId: 1,
    mobile: '+919870006006',
  },
  {
    id: 7,
    code: 'SD10005',
    firmName: 'Gomti Dairy Point',
    ownerName: 'Imran Khan',
    status: 'ACTIVE',
    routeId: 2,
    mobile: '+919870007007',
  },
  {
    id: 8,
    code: 'SD10006',
    firmName: 'Ram Janaki Traders',
    ownerName: 'Suresh Yadav',
    status: 'ACTIVE',
    routeId: 1,
    mobile: '+919870008008',
  },
  {
    id: 9,
    code: 'SD10007',
    firmName: 'Hazratganj Milk Centre',
    ownerName: 'Neha Srivastava',
    status: 'ACTIVE',
    routeId: 2,
    mobile: '+919870009009',
  },
  {
    id: 10,
    code: 'SD10008',
    firmName: 'Faizabad Fresh Agency',
    ownerName: 'Manoj Verma',
    status: 'ACTIVE',
    routeId: 1,
    mobile: '+919870010010',
  },
  {
    id: 11,
    code: 'SD10009',
    firmName: 'Chinhat Dairy Supplies',
    ownerName: 'Deepak Maurya',
    status: 'ACTIVE',
    routeId: 3,
    mobile: '+919870011011',
  },
  {
    id: 12,
    code: 'SD10010',
    firmName: 'Kaiserbagh Traders',
    ownerName: 'Alok Mishra',
    status: 'ACTIVE',
    routeId: 2,
    mobile: '+919870012012',
  },
  {
    id: 13,
    code: 'SD10011',
    firmName: 'Bikapur Milk Agency',
    ownerName: 'Ravi Shukla',
    status: 'ACTIVE',
    routeId: 1,
    mobile: '+919870013013',
  },
];
/** A change staff made to a distributor here: approval (code and route), rejection, status. */
export type DistributorChange = Partial<
  Pick<
    Distributor,
    'status' | 'code' | 'routeId' | 'statusReason' | 'firmName' | 'ownerName' | 'mobile'
  >
> & { approvedAt?: string };

const merged = (d: Distributor, c: Record<number, DistributorChange>) =>
  c[d.id] ? { ...d, ...c[d.id] } : d;

/** A distributor with any change staff made (not reactive: for event handlers and lists that re-render anyway). */
export const distributorOf = (id: number) => {
  const s = useDairy.getState();
  const d = DISTRIBUTORS.find((x) => x.id === id) ?? s.added.find((x) => x.id === id);
  return d ? merged(d, s.changes) : undefined;
};

/** Every distributor, seeded and added on the phone (not reactive). */
export const allDistributors = () => [...DISTRIBUTORS, ...useDairy.getState().added];

/** Every distributor, with staff changes, re-rendering when one changes. */
export function useDistributors(): (Distributor & { approvedAt?: string })[] {
  const changes = useDairy((s) => s.changes);
  const added = useDairy((s) => s.added);
  return [...DISTRIBUTORS, ...added].map((d) => merged(d, changes));
}

/** An order as staff see it: whose it is and on which route. */
export type StaffOrder = DemoOrder & { distributorId: number; routeId: number };

/** Crates the dairy gave a distributor with an order, or took back (crates.dairy). */
export interface DairyCrates {
  orderId: number;
  given: number;
  takenBack: number;
}

export const GOVIND = 1;
const DISPATCHABLE: OrderStatus[] = ['CONFIRMED', 'PROCESSING', 'DISPATCHED'];
export const isDispatchable = (o: StaffOrder) => DISPATCHABLE.includes(o.status);

/** Value of the basket each demo distributor usually takes, varied a little per slot. */
const BASKET: [number, number][] = [
  [1, 4],
  [2, 3],
  [3, 2],
  [16, 2],
  [17, 1],
  [21, 1],
  [31, 1],
];

function linesFor(seed: number): DemoLine[] {
  return BASKET.filter((_, i) => (seed + i) % 4 !== 0).map(([pid, crates], i) => {
    const p = productById(pid) as DemoProduct;
    const per = p.unitsPerCrate ?? 1;
    const qty = Math.max(1, crates + ((seed + i) % 3) - 1) * per;
    return {
      productId: pid,
      quantity: qty,
      unitPrice: p.price,
      taxRate: p.taxRate,
      dispatchedQuantity: null,
    };
  });
}

/** Today's and the next deliveries for every active distributor but Govind Kumar. */
function seed(now: Date): { orders: StaffOrder[]; crates: DairyCrates[] } {
  const today = businessDateOf(now);
  const slots: { cycle: CycleCode; date: BusinessDate }[] = [];
  const add = (cycle: CycleCode, date: BusinessDate) => {
    if (!slots.some((s) => s.cycle === cycle && s.date === date)) slots.push({ cycle, date });
  };
  // One morning delivery (DEC-057): today's, and the one being ordered (or just closed).
  add('AM', today);
  add('AM', deskDate(now));

  const orders: StaffOrder[] = [];
  const crates: DairyCrates[] = [];
  let id = 2000;
  for (const d of DISTRIBUTORS.filter((x) => x.status === 'ACTIVE' && x.id !== GOVIND)) {
    for (const s of slots) {
      const k = d.id * 7 + (s.date === today ? 0 : 11);
      // Some distributors have not ordered (FR-DASH-07: "orders not yet received").
      if (k % 6 === 1) continue;
      id += 1;
      const placedAt = new Date(
        Date.parse(cutoffOf(s.cycle, s.date)) - (4 + (k % 9)) * 3_600_000,
      ).toISOString();
      const lines = linesFor(k);
      const o: StaffOrder = {
        id,
        orderNumber: formatOrderNumber(s.cycle, s.date, id),
        status: 'SUBMITTED',
        cycleCode: s.cycle,
        deliveryDate: s.date,
        lines,
        revision: 1,
        submittedAt: placedAt,
        acceptedAt: null,
        cancelReason: null,
        rejectReason: null,
        paid: '0.00',
        paidOn: null,
        history: [{ status: 'SUBMITTED', at: placedAt, by: 'you' }],
        updatedAt: placedAt,
        distributorId: d.id,
        routeId: d.routeId ?? 1,
      };
      const past = !beforeCutoff(o, now);
      if (past) {
        // After the cutoff: confirmed by the system; today's morning is further along.
        const at = cutoffOf(s.cycle, s.date);
        o.status = 'CONFIRMED';
        o.history.push({ status: 'CONFIRMED', at, by: 'system' });
        if (s.date === today && s.cycle === 'AM') {
          const delivered = k % 5 !== 0;
          o.status = delivered ? 'DELIVERED' : 'DISPATCHED';
          o.history.push(
            { status: 'PROCESSING', at, by: 'dairy', name: 'Suresh Yadav' },
            { status: 'DISPATCHED', at, by: 'dairy', name: 'Suresh Yadav' },
          );
          if (delivered) {
            o.acceptedAt = at;
            o.history.push({ status: 'DELIVERED', at, by: 'you', event: 'ACCEPTED' });
          }
          crates.push({
            orderId: id,
            given: Math.ceil(lines.length * 1.5),
            takenBack: lines.length,
          });
        } else if (k % 4 === 0) {
          o.status = 'PROCESSING';
          o.history.push({ status: 'PROCESSING', at, by: 'dairy', name: 'Suresh Yadav' });
        }
      }
      orders.push(o);
    }
  }
  // The last 30 days, delivered, so accounts and reports have a history (as the web seed).
  for (const d of DISTRIBUTORS.filter((x) => x.status === 'ACTIVE' && x.id !== GOVIND)) {
    for (let back = 30; back >= 1; back -= 1) {
      const date = addDays(today, -back);
      for (const cycle of ['AM'] as CycleCode[]) {
        const k = d.id * 7 + back * 3;
        if (k % 6 === 1) continue;
        id += 1;
        const at = cutoffOf(cycle, date);
        const placedAt = new Date(Date.parse(at) - (4 + (k % 9)) * 3_600_000).toISOString();
        orders.push({
          id,
          orderNumber: formatOrderNumber(cycle, date, id),
          status: 'DELIVERED',
          cycleCode: cycle,
          deliveryDate: date,
          lines: linesFor(k),
          revision: 1,
          submittedAt: placedAt,
          acceptedAt: at,
          cancelReason: null,
          rejectReason: null,
          paid: '0.00',
          paidOn: null,
          history: [
            { status: 'SUBMITTED', at: placedAt, by: 'you' },
            { status: 'CONFIRMED', at, by: 'system' },
            { status: 'DISPATCHED', at, by: 'dairy', name: 'Suresh Yadav' },
            { status: 'DELIVERED', at, by: 'you', event: 'ACCEPTED' },
          ],
          updatedAt: at,
          distributorId: d.id,
          routeId: d.routeId ?? 1,
        });
      }
    }
  }
  return { orders, crates };
}

interface DairyState {
  others: StaffOrder[];
  crates: DairyCrates[];
  /** Approvals, rejections and status changes made here (distributor id → change). */
  changes: Record<number, DistributorChange>;
  changeDistributor: (id: number, change: DistributorChange) => void;
  /** Distributors the dairy added on the phone (distributors.create). */
  added: Distributor[];
  sweep: (now?: Date) => void;
  update: (id: number, fn: (o: StaffOrder) => StaffOrder) => void;
  setCrates: (orderId: number, given: number, takenBack: number) => void;
}

// No sample orders unless DEMO_HISTORY (the business asked for a clean start, 2026-11-28).
const initial = DEMO_HISTORY
  ? seed(new Date())
  : { orders: [] as StaffOrder[], crates: [] as DairyCrates[] };

export const useDairy = create<DairyState>((set, get) => ({
  others: initial.orders,
  crates: initial.crates,
  changes: {},
  added: [],
  changeDistributor: (id, change) =>
    set((s) => ({ changes: { ...s.changes, [id]: { ...s.changes[id], ...change } } })),
  sweep: (now = new Date()) => {
    useOrders.getState().sweep(now);
    const due = get().others.filter((o) => o.status === 'SUBMITTED' && !beforeCutoff(o, now));
    if (!due.length) return;
    const at = now.toISOString();
    set((s) => ({
      others: s.others.map((o) =>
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
  update: (id, fn) => set((s) => ({ others: s.others.map((o) => (o.id === id ? fn(o) : o)) })),
  setCrates: (orderId, given, takenBack) =>
    set((s) => ({
      crates: [...s.crates.filter((c) => c.orderId !== orderId), { orderId, given, takenBack }],
    })),
}));

/** Every order staff can see: Govind Kumar's (his app's store) and the others. Drafts are private. */
export function useAllOrders(): StaffOrder[] {
  const mine = useOrders((s) => s.orders);
  const others = useDairy((s) => s.others);
  return [
    ...mine
      .filter((o) => o.status !== 'DRAFT')
      .map((o) => ({ ...o, distributorId: GOVIND, routeId: 1 })),
    ...others,
  ];
}

/** Write to whichever store holds the order. */
export function updateOrder(o: StaffOrder, fn: (o: DemoOrder) => DemoOrder) {
  if (o.distributorId === GOVIND) useOrders.getState().staffUpdate(o.id, fn);
  else useDairy.getState().update(o.id, (x) => ({ ...x, ...fn(x) }));
}

export type StaffActionError =
  'INVALID_STATUS_TRANSITION' | 'CUTOFF_PASSED' | 'CUTOFF_NOT_REACHED' | 'REASON_REQUIRED';

/**
 * A staff action on an order (confirm early, reject, start processing,
 * dispatch, deliver, cancel), through the shared state machine; the history
 * keeps who and why. Returns the new status, or the error code.
 */
export function staffAction(
  o: StaffOrder,
  action: OrderAction,
  who: string,
  reason?: string | null,
): { ok: true; to: OrderStatus } | { ok: false; code: StaffActionError } {
  const decision = evaluateOrderAction(action, {
    status: o.status,
    actor: 'STAFF',
    beforeCutoff: beforeCutoff(o),
    reason,
  });
  if (!decision.ok) return { ok: false, code: decision.code };
  const to = (decision.to ?? o.status) as OrderStatus;
  const at = new Date().toISOString();
  updateOrder(o, (x) => ({
    ...x,
    status: to,
    rejectReason: to === 'REJECTED' ? (reason ?? null) : x.rejectReason,
    cancelReason: to === 'CANCELLED' ? (reason ?? null) : x.cancelReason,
    // Lines not entered count as delivered in full: what was dispatched, else ordered.
    updatedAt: at,
    history: [...x.history, { status: to, at, by: 'dairy', name: who, reason: reason ?? null }],
  }));
  return { ok: true, to };
}

/**
 * Dispatch (DEC-048): what is sent per product, a reason whenever it differs
 * from the order, and optionally mark it dispatched (Confirmed passes through
 * Processing). Crates given and taken back are recorded with the order.
 */
export function dispatchOrder(
  o: StaffOrder,
  input: {
    sent: Record<number, number>;
    reason: string | null;
    markDispatched: boolean;
    given: number;
    takenBack: number;
  },
  who: string,
): 'REASON_REQUIRED' | 'INVALID_STATUS_TRANSITION' | null {
  if (!isDispatchable(o)) return 'INVALID_STATUS_TRANSITION';
  const changed = o.lines.some((l) => (input.sent[l.productId] ?? l.quantity) !== l.quantity);
  if (changed && !input.reason?.trim()) return 'REASON_REQUIRED';
  const at = new Date().toISOString();
  const before = Object.fromEntries(
    o.lines.map((l) => [l.productId, l.dispatchedQuantity ?? l.quantity]),
  );
  const differs = o.lines.some(
    (l) => (input.sent[l.productId] ?? l.quantity) !== before[l.productId],
  );
  updateOrder(o, (x) => {
    let status = x.status;
    const history = [...x.history];
    if (differs)
      history.push({
        status,
        at,
        by: 'dairy',
        name: who,
        event: 'DISPATCH_CHANGED',
        reason: input.reason,
      });
    if (input.markDispatched && status !== 'DISPATCHED') {
      if (status === 'CONFIRMED') {
        status = 'PROCESSING';
        history.push({ status, at, by: 'dairy', name: who });
      }
      status = 'DISPATCHED';
      history.push({ status, at, by: 'dairy', name: who });
    }
    return {
      ...x,
      status,
      history,
      updatedAt: at,
      lines: x.lines.map((l) => {
        const q = input.sent[l.productId] ?? l.quantity;
        // Stored only when it differs from the order, so "as ordered" stays empty.
        return { ...l, dispatchedQuantity: q === l.quantity ? null : q };
      }),
    };
  });
  recordDairyCrates(o, input.given, input.takenBack);
  return null;
}

/** Crates given with an order and taken back; Govind Kumar's go into his crate record. */
function recordDairyCrates(o: StaffOrder, given: number, takenBack: number) {
  useDairy.getState().setCrates(o.id, given, takenBack);
  if (o.distributorId !== GOVIND) return;
  useRetailers.getState().setDairyCrates(o.id, o.deliveryDate, given, takenBack);
}

export const cratesFor = (orderId: number) =>
  useDairy.getState().crates.find((c) => c.orderId === orderId) ?? {
    orderId,
    given: 0,
    takenBack: 0,
  };

/** Delivery slots staff work with: today's and tomorrow's morning (one cycle, DEC-057). */
export function workSlots(now = new Date()) {
  const today = businessDateOf(now);
  const list: { cycle: CycleCode; date: BusinessDate }[] = [];
  for (const date of [today, addDays(today, 1)])
    for (const cycle of ['AM'] as CycleCode[]) list.push({ cycle, date });
  return list;
}

export const PRODUCT_ORDER = new Map(PRODUCTS.map((p, i) => [p.id, i]));

/**
 * Mock order engine: catalogue with resolved prices, ordering slots, order
 * create / modify / submit / cancel / delete, repeat order, the distributor
 * dashboard, and automatic confirmation at cutoff. The server-side checks of
 * FR-ORD-05..08 run here in the same order the real API will run them.
 */
import { http } from 'msw';
import {
  cancelOrderSchema,
  createOrderSchema,
  submitDraftSchema,
  updateOrderSchema,
  type DeliveryCycle,
  type FieldError,
  type OrderDetail,
  type OrderSummary,
} from '@dms/contracts';
import {
  addDays,
  allowedOrderActions,
  businessDateOf,
  checkQuantity,
  awaitsAcceptance,
  awaitsPayment,
  canAcceptDelivery,
  evaluateOrderAction,
  fromPaise,
  toPaise,
  shortSupplyCredit,
  extraSupplyCharge,
  suppliedQuantity,
  nextOrderWindow,
  orderableDeliveryDates,
  orderWindowOf,
  slotState,
  type OrderActor,
  type OrderStatus,
} from '@dms/domain';
import type { MockUser } from './data';
import {
  cycleRule,
  formatOrderNumber,
  orderTotals,
  type StoredOrder,
  type StoredOrderLine,
} from './orders-data';
import { packLabelOf, priceListVersion, resolveFor } from './pricing';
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
import { creditAvailable, orderPayments } from './accounts-handlers';
import { notifyOrder } from './notifications';
import { audit, db, nextId, persist, type StoredDistributor } from './store';
import { slipsOf } from './dispatch-slips';

// ---------------------------------------------------------------------------
// Shared helpers (also used by the staff order handlers)
// ---------------------------------------------------------------------------

/** Statuses that hold a slot (D-03): only cancelled and rejected orders free it. */
const SLOT_HOLDING: readonly OrderStatus[] = [
  'DRAFT',
  'SUBMITTED',
  'CONFIRMED',
  'PROCESSING',
  'DISPATCHED',
  'DELIVERED',
];

export const cycleOf = (code: string) => db().deliveryCycles.find((c) => c.code === code);

/** A cycle's rule with the opening time from Settings (DEC-057). */
export const ruleOf = (cycle: DeliveryCycle) =>
  cycleRule(cycle, db().settings.ordering.windowOpensAt ?? '00:00');

/** How long the dairy kept this distributor's window open for a delivery, if at all (DEC-057). */
export function extensionUntil(
  distributorId: number,
  deliveryDate: string,
  cycleCode: string,
): Date | null {
  const until = (db().windowExtensions ?? [])
    .filter(
      (x) =>
        x.distributorId === distributorId &&
        x.deliveryDate === deliveryDate &&
        x.cycleCode === cycleCode &&
        !x.revokedAt,
    )
    .map((x) => Date.parse(x.until));
  return until.length ? new Date(Math.max(...until)) : null;
}

/** The ordering window of a delivery for one distributor: the cutoff, or the extension. */
export function windowOf(distributorId: number, deliveryDate: string, cycle: DeliveryCycle) {
  return orderWindowOf(
    deliveryDate,
    ruleOf(cycle),
    extensionUntil(distributorId, deliveryDate, cycle.code),
  );
}

/** When the order can no longer be changed by the distributor: the cutoff, or later if extended. */
export function cutoffOf(
  order: Pick<StoredOrder, 'cycleCode' | 'deliveryDate' | 'distributorId'>,
): Date {
  const cycle = cycleOf(order.cycleCode);
  if (!cycle) return new Date(0);
  return windowOf(order.distributorId, order.deliveryDate, cycle).closesAt;
}

export const beforeCutoff = (
  order: Pick<StoredOrder, 'cycleCode' | 'deliveryDate' | 'distributorId'>,
) => Date.now() < cutoffOf(order).getTime();

function holidaysFor(cycle: DeliveryCycle, routeId: number | null): Set<string> {
  return new Set(
    db()
      .nonDeliveryDates.filter(
        (h) =>
          (h.deliveryCycleId === null || h.deliveryCycleId === cycle.id) &&
          (h.routeId === null || h.routeId === routeId),
      )
      .map((h) => h.date),
  );
}

/** The window a distributor is in now, for the live countdown (DEC-057). */
export function currentWindow(distributorId: number, cycle: DeliveryCycle, routeId: number | null) {
  const next = nextOrderWindow({
    now: new Date(),
    rule: ruleOf(cycle),
    horizonDays: Math.max(2, db().settings.ordering.horizonDays + 1),
    nonDeliveryDates: holidaysFor(cycle, routeId),
    extensionFor: (date) => extensionUntil(distributorId, date, cycle.code),
  });
  if (!next) return null;
  const w = next.window;
  return {
    deliveryDate: w.deliveryDate,
    cycleCode: cycle.code,
    opensAt: w.opensAt.toISOString(),
    cutoffAt: w.cutoffAt.toISOString(),
    closesAt: w.closesAt.toISOString(),
    state: next.state,
    extended: w.extended,
  };
}

/**
 * Stands in for the scheduled jobs (FR-ORD-16, FR-ORD-12): submitted orders
 * whose cutoff has passed are confirmed; drafts whose cutoff has passed
 * expire. Idempotent, so running it on every request is safe.
 */
export function sweepOrders(): void {
  const state = db();
  let changed = false;
  const now = new Date().toISOString();
  for (const o of state.orders) {
    if (o.status === 'SUBMITTED' && !beforeCutoff(o)) {
      o.status = 'CONFIRMED';
      o.updatedAt = now;
      o.history.push(historyEntry(o, 'SUBMITTED', 'CONFIRMED', 'System', 'SYSTEM', null, null));
      notifyOrder(o, 'CONFIRMED');
      changed = true;
    }
  }
  const before = state.orders.length;
  state.orders = state.orders.filter((o) => !(o.status === 'DRAFT' && !beforeCutoff(o)));
  if (changed || state.orders.length !== before) persist();
}

export function historyEntry(
  o: StoredOrder,
  from: OrderStatus | null,
  to: OrderStatus,
  actorName: string,
  actorType: 'USER' | 'SYSTEM',
  reason: string | null,
  diff: Record<string, [number, number]> | null,
) {
  return {
    id: nextId(db().orders.flatMap((x) => x.history)),
    fromStatus: from,
    toStatus: to,
    revision: o.revision,
    actorName,
    actorType,
    reason,
    diff,
    createdAt: new Date().toISOString(),
  };
}

/**
 * DEC-051: records a payment and confirms each submitted order that this
 * payment settles in full; there is nothing left to change on it. Orders an
 * earlier advance already covered are left open (only a payment arriving
 * confirms).
 */
export function recordPaymentAndConfirm(distributorId: number, record: () => void): void {
  const before = orderPayments(distributorId);
  record();
  const after = orderPayments(distributorId);
  const now = new Date().toISOString();
  for (const o of db().orders) {
    if (o.distributorId !== distributorId || o.status !== 'SUBMITTED') continue;
    const was = before.get(o.id);
    const is = after.get(o.id);
    if (!is || is.due <= 0 || is.status !== 'PAID' || was?.status === 'PAID') continue;
    o.status = 'CONFIRMED';
    o.updatedAt = now;
    o.version += 1;
    o.history.push({
      ...historyEntry(o, 'SUBMITTED', 'CONFIRMED', 'System', 'SYSTEM', null, null),
      event: 'PAID_CONFIRMED',
    });
    notifyOrder(o, 'PAID_CONFIRMED');
  }
}

/** Records the acceptance on the order and in its history (D-14). */
export function acceptOrder(o: StoredOrder, by: string, byStaff: boolean, reason: string | null) {
  const now = new Date().toISOString();
  if (o.status === 'DISPATCHED') {
    // DEC-049: accepting a dispatched order delivers it at what was sent.
    for (const l of o.lines)
      l.deliveredQuantity = l.deliveredQuantity ?? l.dispatchedQuantity ?? l.quantity;
    o.status = 'DELIVERED';
    o.history.push(historyEntry(o, 'DISPATCHED', 'DELIVERED', by, 'USER', reason, null));
  }
  o.acceptance = { acceptedAt: now, acceptedBy: by, byStaff, reason };
  o.history.push({
    ...historyEntry(o, 'DELIVERED', 'DELIVERED', by, 'USER', reason, null),
    event: 'ACCEPTED',
  });
  o.version += 1;
  o.updatedAt = now;
}

const distributorOfUser = (user: MockUser): StoredDistributor | null =>
  db().distributors.find((d) => d.id === user.distributorId && d.status === 'ACTIVE') ?? null;

function ref(kind: 'cycle' | 'route' | 'distributor', id: number | string) {
  if (kind === 'cycle') {
    const c = cycleOf(String(id));
    return { id: c?.id ?? 0, code: String(id), name: c?.nameEn ?? String(id) };
  }
  if (kind === 'route') {
    const t = db().routes.find((x) => x.id === id);
    return { id: Number(id), code: t?.code ?? '', name: t?.nameEn ?? '' };
  }
  const d = db().distributors.find((x) => x.id === id);
  return { id: Number(id), code: d?.code ?? '', name: d?.firmName ?? '' };
}

export function toSummary(o: StoredOrder): OrderSummary {
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    deliveryDate: o.deliveryDate,
    deliveryCycle: ref('cycle', o.cycleCode),
    route: ref('route', o.routeId),
    distributor: ref('distributor', o.distributorId),
    lineCount: o.lines.length,
    totalQuantity: o.lines.reduce((s, l) => s + l.quantity, 0),
    grandTotal: orderTotals(o.lines).grandTotal,
    billedTotal: fromPaise(
      toPaise(orderTotals(o.lines).grandTotal) +
        extraSupplyCharge(o.lines) -
        shortSupplyCredit(o.lines),
    ),
    source: o.source,
    submittedAt: o.submittedAt,
    acceptedAt: o.acceptance?.acceptedAt ?? null,
    payment: paymentOf(o),
    updatedAt: o.updatedAt,
  };
}

function paymentOf(o: StoredOrder): OrderSummary['payment'] {
  const p = orderPayments(o.distributorId).get(o.id);
  if (!p) return null;
  return {
    status: p.status,
    due: fromPaise(p.due),
    paid: fromPaise(p.paid),
    paidOn: p.paidOn,
    fromCredit: fromPaise(p.fromCredit),
    credited: fromPaise(p.credited),
  };
}

/** Delivered orders this distributor still has to accept, oldest first (D-14). */
export function awaitingAcceptance(distributorId: number) {
  return db()
    .orders.filter(
      (o) =>
        o.distributorId === distributorId &&
        awaitsAcceptance({ status: o.status, acceptedAt: o.acceptance?.acceptedAt ?? null }),
    )
    .sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate));
}

/** 409 when a new order must wait for earlier deliveries to be accepted, else null. */
function acceptanceBlock(distributorId: number) {
  const waiting = awaitingAcceptance(distributorId);
  return waiting.length
    ? fail(409, 'DELIVERY_NOT_ACCEPTED', 'Accept earlier deliveries first', {
        orders: waiting.map((o) => ({ orderId: o.id, orderNumber: o.orderNumber })),
      })
    : null;
}

/**
 * DEC-069 (as the API): a confirmed order may be changed by its distributor while the
 * dairy keeps the window open for them, until the new time and before packing starts.
 */
export const reopenedForChange = (o: StoredOrder) =>
  o.status === 'CONFIRMED' &&
  beforeCutoff(o) &&
  extensionUntil(o.distributorId, o.deliveryDate, o.cycleCode) !== null;

export function toDetail(
  o: StoredOrder,
  actor: OrderActor,
  permissions: readonly string[] = [],
): OrderDetail {
  const totals = orderTotals(o.lines);
  const open = beforeCutoff(o);
  let actions = allowedOrderActions(o.status, actor, open);
  if (actor === 'DISTRIBUTOR' && reopenedForChange(o) && !actions.includes('MODIFY'))
    actions = [...actions, 'MODIFY'];
  if (actor === 'STAFF') {
    const need: Record<string, string> = {
      CONFIRM: 'orders.confirm',
      REJECT: 'orders.reject',
      START_PROCESSING: 'orders.fulfil',
      DISPATCH: 'orders.fulfil',
      DELIVER: 'orders.fulfil',
      CANCEL: 'orders.fulfil',
      MODIFY: 'orders.override',
      SUBMIT: 'orders.override',
    };
    actions = actions.filter((a) => !need[a] || permissions.includes(need[a]!));
  }
  return {
    ...toSummary(o),
    lines: o.lines.map((l, i) => {
      const p = db().products.find((x) => x.id === l.productId);
      const uom = db().uom.find((u) => u.id === p?.uomId)?.code ?? '';
      return {
        id: l.id,
        productId: l.productId,
        sku: p?.sku ?? '',
        nameEn: p?.nameEn ?? '',
        nameHi: p?.nameHi ?? null,
        packLabel: p ? packLabelOf(p, uom) : '',
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        taxRate: l.taxRate,
        lineTotal: totals.lineTotals[i]!,
        deliveredQuantity: l.deliveredQuantity,
        dispatchedQuantity: l.dispatchedQuantity ?? null,
        unitsPerCrate: p?.unitsPerCrate ?? null,
      };
    }),
    subtotal: totals.subtotal,
    taxTotal: totals.taxTotal,
    priceListVersion: o.priceListVersion,
    revision: o.revision,
    version: o.version,
    editableUntil: cutoffOf(o).toISOString(),
    cancelReason: o.cancelReason,
    rejectReason: o.rejectReason,
    overrideReason: o.overrideReason,
    shortSupplyCredit: o.lines.some((l) => suppliedQuantity(l) !== null)
      ? fromPaise(shortSupplyCredit(o.lines))
      : null,
    extraSupplyCharge:
      extraSupplyCharge(o.lines) > 0 ? fromPaise(extraSupplyCharge(o.lines)) : null,
    acceptance: o.acceptance ?? null,
    allowedActions: actions,
    history: o.history.map((h) => ({ ...h, event: h.event ?? null })),
    // DEC-071: the distributor sees the slips in force; staff also see cancelled ones.
    dispatchSlips: slipsOf(o).filter((x) => actor === 'STAFF' || x.status === 'ISSUED'),
  };
}

/**
 * Delivery dates a cycle offers right now, per settings and holidays
 * (FR-ORD-02): only while the order window is open (DEC-057), including a
 * window the dairy kept open for this distributor.
 */
export function openDates(
  cycleCode: string,
  routeId: number | null,
  distributorId: number | null = null,
): string[] {
  const cycle = cycleOf(cycleCode);
  if (!cycle?.isActive) return [];
  const s = db().settings.ordering;
  return orderableDeliveryDates({
    now: new Date(),
    rule: ruleOf(cycle),
    maxOpenDates: s.maxOpenDates,
    horizonDays: Math.max(1, s.horizonDays),
    nonDeliveryDates: holidaysFor(cycle, routeId),
    extensionFor:
      distributorId === null ? undefined : (date) => extensionUntil(distributorId, date, cycleCode),
  });
}

interface LineCheck {
  lines: StoredOrderLine[];
  error: Response | null;
}

/**
 * Validates lines and snapshots prices (FR-ORD-05, FR-ORD-06): products must be
 * orderable, quantities must follow each product's rules, and if prices moved
 * since the version the client saw, the change list comes back as PRICE_CHANGED.
 */
export function priceLines(
  input: { productId: number; quantity: number }[],
  distributorId: number,
  routeId: number,
  clientVersion: number | null,
  existing: StoredOrderLine[] = [],
): LineCheck {
  const state = db();
  const now = Date.now();
  const unavailable = input
    .filter((l) => {
      const p = state.products.find((x) => x.id === l.productId);
      return !p || !p.isActive || !p.isAvailable;
    })
    .map((l) => l.productId);
  if (unavailable.length)
    return {
      lines: [],
      error: fail(422, 'PRODUCT_UNAVAILABLE', 'Products not orderable', {
        productIds: unavailable,
      }),
    };

  const fields: FieldError[] = [];
  input.forEach((l, i) => {
    const p = state.products.find((x) => x.id === l.productId)!;
    const v = checkQuantity(l.quantity, p);
    if (v)
      fields.push({
        path: `lines.${i}.quantity`,
        code: v.code,
        params: { ...('params' in v ? v.params : {}), productId: p.id },
      });
  });
  if (fields.length)
    return { lines: [], error: fail(422, 'QUANTITY_RULE_VIOLATION', 'Quantity rules', { fields }) };

  const current = priceListVersion(state.prices, now);
  const changes: { productId: number; oldPrice: string; newPrice: string }[] = [];
  const lines: StoredOrderLine[] = [];
  let lineId = nextId(state.orders.flatMap((o) => o.lines));
  for (const l of input) {
    const price = resolveFor(state.prices, l.productId, distributorId, routeId, now);
    if (!price)
      return {
        lines: [],
        error: fail(422, 'PRODUCT_UNAVAILABLE', 'No price', { productIds: [l.productId] }),
      };
    if (clientVersion !== null && clientVersion !== current) {
      const seen = resolveFor(
        state.prices,
        l.productId,
        distributorId,
        routeId,
        clientVersion * 1000,
      );
      if (seen && seen.price !== price.price)
        changes.push({ productId: l.productId, oldPrice: seen.price, newPrice: price.price });
    }
    const keep = existing.find((e) => e.productId === l.productId);
    lines.push({
      id: keep?.id ?? lineId++,
      productId: l.productId,
      quantity: l.quantity,
      unitPrice: price.price,
      taxRate: price.taxRate,
      deliveredQuantity: null,
    });
  }
  if (changes.length)
    return {
      lines: [],
      error: fail(409, 'PRICE_CHANGED', 'Prices changed', { priceListVersion: current, changes }),
    };
  return { lines, error: null };
}

export function lineDiff(before: StoredOrderLine[], after: StoredOrderLine[]) {
  const diff: Record<string, [number, number]> = {};
  const ids = new Set([...before, ...after].map((l) => l.productId));
  for (const id of ids) {
    const a = before.find((l) => l.productId === id)?.quantity ?? 0;
    const b = after.find((l) => l.productId === id)?.quantity ?? 0;
    if (a !== b) diff[String(id)] = [a, b];
  }
  return diff;
}

export function nextOrderNumber(cycle: string, date: string): string {
  const key = `${cycle}${date}`;
  const counters = db().orderCounters;
  counters[key] = (counters[key] ?? 0) + 1;
  return formatOrderNumber(cycle, date, counters[key]!);
}

export function slotHolder(
  distributorId: number,
  date: string,
  cycle: string,
  routeId: number,
  exceptId?: number,
) {
  return db().orders.find(
    (o) =>
      o.id !== exceptId &&
      o.distributorId === distributorId &&
      o.deliveryDate === date &&
      o.cycleCode === cycle &&
      o.routeId === routeId &&
      SLOT_HOLDING.includes(o.status),
  );
}

const STATUS_FILTER = (url: URL) =>
  (url.searchParams.get('status') ?? '').split(',').filter(Boolean) as OrderStatus[];

export function filterOrders(rows: StoredOrder[], url: URL) {
  const statuses = STATUS_FILTER(url);
  const cycle = url.searchParams.get('deliveryCycle');
  const from = url.searchParams.get('deliveryDateFrom');
  const to = url.searchParams.get('deliveryDateTo');
  const routeId = Number(url.searchParams.get('routeId')) || null;
  const distributorId = Number(url.searchParams.get('distributorId')) || null;
  const productId = Number(url.searchParams.get('productId')) || null;
  const q = url.searchParams.get('q')?.trim().toLowerCase();
  return rows
    .filter(
      (o) =>
        (statuses.length === 0 || statuses.includes(o.status)) &&
        (!cycle || o.cycleCode === cycle) &&
        (!from || o.deliveryDate >= from) &&
        (!to || o.deliveryDate <= to) &&
        (routeId === null || o.routeId === routeId) &&
        (distributorId === null || o.distributorId === distributorId) &&
        (productId === null || o.lines.some((l) => l.productId === productId)) &&
        (!q || q.length < 2 || (o.orderNumber ?? '').toLowerCase().includes(q)),
    )
    .sort(
      (a, b) =>
        b.deliveryDate.localeCompare(a.deliveryDate) ||
        b.cycleCode.localeCompare(a.cycleCode) ||
        b.id - a.id,
    );
}

function pageOf(url: URL) {
  return {
    pageNo: Math.max(1, Number(url.searchParams.get('page')) || 1),
    pageSize: Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize')) || 20)),
  };
}

// ---------------------------------------------------------------------------
// Distributor endpoints
// ---------------------------------------------------------------------------

/** The first active cycle's window for this distributor (the countdown on slots). */
function firstWindow(d: StoredDistributor) {
  const c = db()
    .deliveryCycles.filter((x) => x.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder)[0];
  return c ? currentWindow(d.id, c, d.primaryRouteId) : null;
}

/** The signed-in active distributor, or the error response to return. */
function requireDistributor(request: Request, permission: Parameters<typeof requirePermission>[1]) {
  const user = requirePermission(request, permission);
  if (user instanceof Response) return user;
  const d = distributorOfUser(user);
  if (!d) return fail(403, 'FORBIDDEN', 'Distributors only');
  sweepOrders();
  return { user, d };
}

function ownOrder(d: StoredDistributor, id: unknown) {
  // Another distributor's order answers 404 (NFR-SEC-03).
  return db().orders.find((o) => o.id === Number(id) && o.distributorId === d.id) ?? null;
}

/**
 * The catalogue priced for one distributor on one route (D-06): what they see
 * when ordering, and what staff see when changing their order (DEC-062).
 */
export function catalogueFor(distributorId: number, routeId: number) {
  const state = db();
  const now = Date.now();
  const items = state.products
    .filter((p) => p.isActive)
    .flatMap((p) => {
      const price = resolveFor(state.prices, p.id, distributorId, routeId, now);
      if (!price) return [];
      const uom = state.uom.find((u) => u.id === p.uomId)?.code ?? '';
      const image = p.images.find((i) => i.isPrimary) ?? p.images[0];
      return [
        {
          productId: p.id,
          sku: p.sku,
          categoryId: p.categoryId,
          nameEn: p.nameEn,
          nameHi: p.nameHi,
          packLabel: `${packLabelOf(p, uom)} · ${p.packType}`,
          packLabelHi: null,
          imageUrl: image?.mediumUrl ?? null,
          price: price.price,
          mrp: price.mrp,
          retailPrice: price.retailPrice ?? null,
          minOrderQty: p.minOrderQty,
          orderMultiple: p.orderMultiple,
          unitsPerCrate: p.crateTypeId ? p.unitsPerCrate : null,
          isAvailable: p.isAvailable,
          unavailableReasonEn: p.unavailableReasonEn,
          unavailableReasonHi: p.unavailableReasonHi,
          sortOrder: p.sortOrder,
        },
      ];
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);
  return {
    priceListVersion: priceListVersion(state.prices, now),
    routeId,
    generatedAt: new Date(now).toISOString(),
    items,
  };
}

export const distributorOrderHandlers = [
  http.get(`${API}/catalogue`, async ({ request }) => {
    await latency();
    const ctx = requireDistributor(request, 'products.view');
    if (ctx instanceof Response) return ctx;
    const { d } = ctx;
    const url = new URL(request.url);
    const routeId = Number(url.searchParams.get('routeId')) || d.primaryRouteId!;
    if (!d.routeIds.includes(routeId)) return fail(422, 'ROUTE_NOT_ASSIGNED', 'Not your route');
    return ok(catalogueFor(d.id, routeId));
  }),

  http.get(`${API}/orders/slots`, async ({ request }) => {
    await latency();
    const ctx = requireDistributor(request, 'orders.create');
    if (ctx instanceof Response) return ctx;
    const { d } = ctx;
    return ok({
      now: new Date().toISOString(),
      awaitingAcceptance: awaitingAcceptance(d.id).map((o) => ({
        orderId: o.id,
        orderNumber: o.orderNumber,
        deliveryDate: o.deliveryDate,
        cycleCode: o.cycleCode,
        vehicles: (o.dispatchSlips ?? [])
          .filter((x) => x.status === 'ISSUED')
          .map((x) => ({ slipNumber: x.slipNumber, vehicleNo: x.vehicleNo })),
      })),
      routes: d.routeIds.map((id) => ({
        ...ref('route', id),
        isPrimary: id === d.primaryRouteId,
      })),
      window: firstWindow(d),
      cycles: db()
        .deliveryCycles.filter((c) => c.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((c) => ({
          code: c.code,
          nameEn: c.nameEn,
          nameHi: c.nameHi,
          dates: openDates(c.code, d.primaryRouteId, d.id).map((date) => ({
            deliveryDate: date,
            cutoffAt: windowOf(d.id, date, c).closesAt.toISOString(),
            existingOrders: d.routeIds.flatMap((t) => {
              const o = slotHolder(d.id, date, c.code, t);
              return o ? [{ routeId: t, orderId: o.id, status: o.status }] : [];
            }),
          })),
        })),
    });
  }),

  http.get(`${API}/dashboard/distributor`, async ({ request }) => {
    await latency();
    const ctx = requireDistributor(request, 'dashboard.distributor.view');
    if (ctx instanceof Response) return ctx;
    const { d } = ctx;
    const state = db();
    const today = businessDateOf(new Date());
    const cycles = state.deliveryCycles
      .filter((c) => c.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const cards = cycles.map((c) => {
      // The next date still open for ordering, else the next delivery for this cycle.
      // The open window's date, else the date whose window opens next (DEC-057).
      const win = currentWindow(d.id, c, d.primaryRouteId);
      const date = win?.deliveryDate ?? addDays(today, 1);
      const orders = d.routeIds.map((t) => slotHolder(d.id, date, c.code, t) ?? null);
      const primary = slotHolder(d.id, date, c.code, d.primaryRouteId!) ?? null;
      // DEC-061: a submitted order is not placed until it is paid in full.
      const unpaid = (o: StoredOrder | null) =>
        !!o && awaitsPayment({ status: o.status, payment: paymentOf(o) });
      const placed = orders.filter((o) => o && o.status !== 'DRAFT' && !unpaid(o));
      return {
        card: {
          cycleCode: c.code,
          cycleNameEn: c.nameEn,
          cycleNameHi: c.nameHi,
          deliveryDate: date,
          cutoffAt: win?.closesAt ?? null,
          window: win,
          expected: d.routeIds.length,
          submitted: placed.length,
          state: slotState(primary),
          orderId: primary?.id ?? null,
          orderValue: primary ? orderTotals(primary.lines).grandTotal : null,
          itemCount: primary ? primary.lines.length : null,
          awaitingPayment: unpaid(primary),
        },
        counts: {
          cycleCode: c.code,
          pending: orders.filter((o) => !o || o.status === 'DRAFT' || unpaid(o)).length,
          submitted: orders.filter((o) => o?.status === 'SUBMITTED' && !unpaid(o)).length,
          confirmed: orders.filter((o) => o && !['DRAFT', 'SUBMITTED'].includes(o.status)).length,
        },
      };
    });
    const in30 = addDays(today, 30);
    const docs = state.documents.filter(
      (x) => x.distributorId === d.id && x.status !== 'SUPERSEDED',
    );
    return ok({
      today,
      cycles: cards.map((c) => c.card),
      statusCounts: cards.map((c) => c.counts),
      alerts: [
        { kind: 'DELIVERY_TO_ACCEPT', count: awaitingAcceptance(d.id).length },
        {
          kind: 'RETAILER_LOCATION_MISSING',
          count: state.retailers.filter(
            (r) => r.distributorId === d.id && r.status === 'ACTIVE' && r.latitude === null,
          ).length,
        },
        {
          kind: 'DOCUMENT_EXPIRING',
          count: docs.filter((x) => x.status === 'VERIFIED' && x.expiryDate && x.expiryDate <= in30)
            .length,
        },
        { kind: 'DOCUMENT_REJECTED', count: docs.filter((x) => x.status === 'REJECTED').length },
        {
          kind: 'BANK_PENDING',
          count: state.bankAccounts.filter(
            (b) => b.distributorId === d.id && b.verificationStatus === 'PENDING',
          ).length,
        },
      ].filter((a) => a.count > 0),
      recentOrders: state.orders
        .filter((o) => o.distributorId === d.id)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 5)
        .map(toSummary),
      unreadNotifications: state.notifications.filter((n) => n.userId === ctx.user.id && !n.readAt)
        .length,
      // DEC-061: everything with something left to pay, oldest delivery first.
      paymentsDue: (() => {
        const pays = orderPayments(d.id);
        return state.orders
          .filter((o) => o.distributorId === d.id && pays.has(o.id))
          .map((o) => ({ o, p: pays.get(o.id)! }))
          .filter(({ p }) => p.due - p.paid > 0)
          .sort(
            (a, b) =>
              a.o.deliveryDate.localeCompare(b.o.deliveryDate) ||
              a.o.cycleCode.localeCompare(b.o.cycleCode) ||
              a.o.id - b.o.id,
          )
          .map(({ o, p }) => ({
            orderId: o.id,
            orderNumber: o.orderNumber,
            status: o.status,
            deliveryDate: o.deliveryDate,
            cycleCode: o.cycleCode,
            due: fromPaise(p.due),
            paid: fromPaise(p.paid),
            balance: fromPaise(p.due - p.paid),
          }));
      })(),
      creditAvailable: fromPaise(creditAvailable(d.id)),
    });
  }),

  http.get(`${API}/orders`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'orders.view');
    if (user instanceof Response) return user;
    sweepOrders();
    if (user.userType !== 'DISTRIBUTOR') return undefined; // staff list: staff handlers
    const d = distributorOfUser(user);
    if (!d) return fail(403, 'FORBIDDEN', 'Distributors only');
    const url = new URL(request.url);
    const rows = filterOrders(
      db().orders.filter((o) => o.distributorId === d.id),
      url,
    );
    const { pageNo, pageSize } = pageOf(url);
    return page(rows.map(toSummary), pageNo, pageSize);
  }),

  http.get(`${API}/orders/:id/repeat-cart`, async ({ request, params }) => {
    await latency();
    const ctx = requireDistributor(request, 'orders.create');
    if (ctx instanceof Response) return ctx;
    const o = ownOrder(ctx.d, params.id);
    if (!o) return fail(404, 'NOT_FOUND', 'Not found');
    const orderable = (id: number) => {
      const p = db().products.find((x) => x.id === id);
      return !!p && p.isActive && p.isAvailable;
    };
    return ok({
      lines: o.lines
        .filter((l) => orderable(l.productId))
        .map((l) => ({ productId: l.productId, quantity: l.quantity })),
      skippedProductIds: o.lines.filter((l) => !orderable(l.productId)).map((l) => l.productId),
    });
  }),

  http.get(`${API}/orders/:id`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'orders.view');
    if (user instanceof Response) return user;
    sweepOrders();
    if (user.userType !== 'DISTRIBUTOR') return undefined;
    const d = distributorOfUser(user);
    const o = d ? ownOrder(d, params.id) : null;
    return o ? ok(toDetail(o, 'DISTRIBUTOR')) : fail(404, 'NOT_FOUND', 'Not found');
  }),

  http.post(`${API}/orders`, async ({ request }) => {
    await latency();
    const ctx = requireDistributor(request, 'orders.create');
    if (ctx instanceof Response) return ctx;
    const { user, d } = ctx;
    const key = request.headers.get('Idempotency-Key');
    // FR-ORD-07: a retried key returns the first response.
    if (key && db().idempotency[key]) return ok(db().idempotency[key], 201);
    const parsed = createOrderSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    if (!d.routeIds.includes(v.routeId)) return fail(422, 'ROUTE_NOT_ASSIGNED', 'Not your route');
    const cycle = cycleOf(v.deliveryCycle);
    if (!cycle?.isActive)
      return invalidFields([{ path: 'deliveryCycle', code: 'validation.required' }]);
    if (!openDates(v.deliveryCycle, v.routeId, d.id).includes(v.deliveryDate)) {
      const w = windowOf(d.id, v.deliveryDate, cycle);
      const passed = Date.now() >= w.closesAt.getTime();
      return passed
        ? fail(422, 'CUTOFF_PASSED', 'Cutoff passed', { cutoffAt: w.closesAt.toISOString() })
        : fail(422, 'DELIVERY_DATE_NOT_ALLOWED', 'Date not open');
    }
    const taken = slotHolder(d.id, v.deliveryDate, v.deliveryCycle, v.routeId);
    if (taken)
      return fail(409, 'ORDER_SLOT_TAKEN', 'Slot taken', {
        orderId: taken.id,
        status: taken.status,
      });
    // D-14: a new order waits until earlier deliveries are accepted (drafts may still be saved).
    if (!v.asDraft) {
      const blocked = acceptanceBlock(d.id);
      if (blocked) return blocked;
    }
    const priced = priceLines(v.lines, d.id, v.routeId, v.priceListVersion);
    if (priced.error) return priced.error;

    const now = new Date().toISOString();
    const status: OrderStatus = v.asDraft ? 'DRAFT' : 'SUBMITTED';
    const order: StoredOrder = {
      id: nextId(db().orders),
      orderNumber: status === 'SUBMITTED' ? nextOrderNumber(v.deliveryCycle, v.deliveryDate) : null,
      distributorId: d.id,
      routeId: v.routeId,
      cycleCode: v.deliveryCycle,
      deliveryDate: v.deliveryDate,
      status,
      source: 'WEB',
      lines: priced.lines,
      priceListVersion: priceListVersion(db().prices),
      revision: 1,
      version: 1,
      cancelReason: null,
      rejectReason: null,
      overrideReason: null,
      submittedAt: status === 'SUBMITTED' ? now : null,
      createdAt: now,
      updatedAt: now,
      history: [],
    };
    order.history.push(historyEntry(order, null, status, user.fullName, 'USER', null, null));
    db().orders.push(order);
    if (status === 'SUBMITTED') notifyOrder(order, 'SUBMITTED');
    audit(user, status === 'DRAFT' ? 'order.draft' : 'order.submit', 'order', order.id, null, {
      orderNumber: order.orderNumber,
      lines: order.lines.length,
      total: orderTotals(order.lines).grandTotal,
    });
    const body = toDetail(order, 'DISTRIBUTOR');
    if (key) db().idempotency[key] = body;
    persist();
    return ok(body, 201);
  }),

  http.put(`${API}/orders/:id`, async ({ request, params }) => {
    await latency();
    const ctx = requireDistributor(request, 'orders.update');
    if (ctx instanceof Response) return ctx;
    const { user, d } = ctx;
    const o = ownOrder(d, params.id);
    if (!o) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = updateOrderSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    if (parsed.data.version !== o.version)
      return fail(409, 'VERSION_CONFLICT', 'Changed elsewhere');
    const decision = evaluateOrderAction('MODIFY', {
      status: o.status,
      actor: 'DISTRIBUTOR',
      beforeCutoff: beforeCutoff(o),
    });
    if (!decision.ok && !reopenedForChange(o))
      return fail(decision.code === 'CUTOFF_PASSED' ? 422 : 409, decision.code, 'Not allowed');
    const priced = priceLines(
      parsed.data.lines,
      d.id,
      o.routeId,
      parsed.data.priceListVersion,
      o.lines,
    );
    if (priced.error) return priced.error;
    const diff = lineDiff(o.lines, priced.lines);
    o.lines = priced.lines;
    o.priceListVersion = priceListVersion(db().prices);
    // FR-ORD-11: each change to a submitted order is a new revision with a line diff.
    if (o.status === 'SUBMITTED') o.revision += 1;
    o.version += 1;
    o.updatedAt = new Date().toISOString();
    o.history.push(historyEntry(o, o.status, o.status, user.fullName, 'USER', null, diff));
    audit(user, 'order.modify', 'order', o.id, null, { revision: o.revision, diff });
    persist();
    return ok(toDetail(o, 'DISTRIBUTOR'));
  }),

  http.post(`${API}/orders/:id/submit`, async ({ request, params }) => {
    await latency();
    const ctx = requireDistributor(request, 'orders.create');
    if (ctx instanceof Response) return ctx;
    const { user, d } = ctx;
    const o = ownOrder(d, params.id);
    if (!o) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = submitDraftSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const decision = evaluateOrderAction('SUBMIT', {
      status: o.status,
      actor: 'DISTRIBUTOR',
      beforeCutoff: beforeCutoff(o),
    });
    if (!decision.ok)
      return fail(decision.code === 'CUTOFF_PASSED' ? 422 : 409, decision.code, 'Not allowed');
    const blocked = acceptanceBlock(d.id);
    if (blocked) return blocked;
    const priced = priceLines(o.lines, d.id, o.routeId, parsed.data.priceListVersion, o.lines);
    if (priced.error) return priced.error;
    o.lines = priced.lines;
    o.status = 'SUBMITTED';
    o.orderNumber = nextOrderNumber(o.cycleCode, o.deliveryDate);
    o.submittedAt = new Date().toISOString();
    o.version += 1;
    o.updatedAt = o.submittedAt;
    o.history.push(historyEntry(o, 'DRAFT', 'SUBMITTED', user.fullName, 'USER', null, null));
    notifyOrder(o, 'SUBMITTED');
    audit(
      user,
      'order.submit',
      'order',
      o.id,
      { status: 'DRAFT' },
      { status: 'SUBMITTED', orderNumber: o.orderNumber },
    );
    persist();
    return ok(toDetail(o, 'DISTRIBUTOR'));
  }),

  http.post(`${API}/orders/:id/accept`, async ({ request, params }) => {
    await latency();
    const ctx = requireDistributor(request, 'orders.view');
    if (ctx instanceof Response) return ctx;
    const { user, d } = ctx;
    const o = ownOrder(d, params.id);
    if (!o) return fail(404, 'NOT_FOUND', 'Not found');
    if (!canAcceptDelivery({ status: o.status, acceptedAt: o.acceptance?.acceptedAt ?? null }))
      return fail(
        409,
        'INVALID_STATUS_TRANSITION',
        'Only a dispatched or delivered order waiting to be accepted',
      );
    acceptOrder(o, user.fullName, false, null);
    audit(user, 'order.accept', 'order', o.id, null, { orderNumber: o.orderNumber });
    persist();
    return ok(toDetail(o, 'DISTRIBUTOR'));
  }),

  http.post(`${API}/orders/:id/cancel`, async ({ request, params }) => {
    await latency();
    const ctx = requireDistributor(request, 'orders.cancel');
    if (ctx instanceof Response) return ctx;
    const { user, d } = ctx;
    const o = ownOrder(d, params.id);
    if (!o) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = cancelOrderSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const decision = evaluateOrderAction('CANCEL', {
      status: o.status,
      actor: 'DISTRIBUTOR',
      beforeCutoff: beforeCutoff(o),
      reason: parsed.data.reason,
    });
    if (!decision.ok)
      return fail(decision.code === 'CUTOFF_PASSED' ? 422 : 409, decision.code, 'Not allowed');
    const from = o.status;
    o.status = 'CANCELLED';
    o.cancelReason = parsed.data.reason ?? null;
    o.version += 1;
    o.updatedAt = new Date().toISOString();
    o.history.push(historyEntry(o, from, 'CANCELLED', user.fullName, 'USER', o.cancelReason, null));
    audit(
      user,
      'order.cancel',
      'order',
      o.id,
      { status: from },
      { status: 'CANCELLED', reason: o.cancelReason },
    );
    persist();
    return ok(toDetail(o, 'DISTRIBUTOR'));
  }),

  http.delete(`${API}/orders/:id`, async ({ request, params }) => {
    await latency();
    const ctx = requireDistributor(request, 'orders.update');
    if (ctx instanceof Response) return ctx;
    const o = ownOrder(ctx.d, params.id);
    if (!o) return fail(404, 'NOT_FOUND', 'Not found');
    const decision = evaluateOrderAction('DELETE_DRAFT', {
      status: o.status,
      actor: 'DISTRIBUTOR',
      beforeCutoff: beforeCutoff(o),
    });
    if (!decision.ok) return fail(409, decision.code, 'Not allowed');
    db().orders = db().orders.filter((x) => x !== o);
    persist();
    return ok(undefined);
  }),
];

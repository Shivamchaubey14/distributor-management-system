/**
 * The order engine (FR-ORD-05..20, D-02, D-03, D-14, DEC-048..062), as the
 * demo behaves: shapes the clients expect, pricing with the price-list
 * version check, delivery slots, order numbers, history, the staff actions
 * through the domain state machine, delivery acceptance, payment state, and
 * the cutoff sweep (submitted orders confirmed, drafts expired).
 */
import {
  allocatePayments,
  allowedOrderActions,
  checkQuantity,
  evaluateOrderAction,
  extraSupplyCharge,
  formatOrderNumber,
  fromPaise,
  includedTax,
  lineTotal,
  rateToBasisPoints,
  shortQuantity,
  shortSupplyCredit,
  suppliedQuantity,
  sumPaise,
  toPaise,
  unusedCredit,
  type OrderAction,
  type OrderActor,
  type OrderPaymentState,
  type OrderStatus,
} from '@dms/domain';
import type { Db } from '../../core/db';
import { AppError, conflict } from '../../core/http/errors';
import { loginsOf, notify } from '../../core/notify';
import { nextNumber } from '../../core/numbers';
import { Prisma } from '../../generated/prisma/client';
import { packOf, priceListVersion, resolvedPrices, taxOf } from '../catalogue/pricing';
import { orderText, shortSupplyText } from './messages';
import type { Ordering } from './windows';

type Tx = Prisma.TransactionClient | Db;

export const orderInclude = {
  items: {
    orderBy: { id: 'asc' },
    include: {
      product: {
        select: { unitsPerCrate: true, sortOrder: true, category: { select: { nameEn: true } } },
      },
    },
  },
  // DEC-071: the vehicles the order goes out on.
  dispatchSlips: { orderBy: { id: 'asc' }, include: { items: true } },
  history: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
  distributor: { select: { id: true, code: true, firmName: true } },
  route: { select: { id: true, code: true, nameEn: true } },
  deliveryCycle: { select: { id: true, code: true, nameEn: true } },
  acceptedBy: { select: { fullName: true } },
} satisfies Prisma.OrderInclude;
export type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export const dateOf = (d: Date) => d.toISOString().slice(0, 10);
export const asDate = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** A line as the domain's money rules read it. */
export const lineOf = (i: Omit<OrderRow['items'][number], 'product'>) => ({
  id: i.id,
  productId: i.productId,
  quantity: i.quantity,
  unitPrice: i.unitPrice.toFixed(2),
  taxRate: taxOf(i.taxRate),
  deliveredQuantity: i.deliveredQuantity,
  dispatchedQuantity: i.dispatchedQuantity,
});
type Line = ReturnType<typeof lineOf>;

export function orderTotals(lines: readonly Line[]) {
  const totals = lines.map((l) => lineTotal(l.quantity, toPaise(l.unitPrice)));
  const taxes = lines.map((l, i) => includedTax(totals[i]!, rateToBasisPoints(l.taxRate)));
  const grand = sumPaise(totals);
  const tax = sumPaise(taxes);
  return {
    grandTotal: fromPaise(grand),
    taxTotal: fromPaise(tax),
    subtotal: fromPaise(grand - tax),
    lineTotals: totals.map(fromPaise),
    grandPaise: grand,
  };
}

/** What a placed order asks the distributor to pay: its value, plus extra and less short supply. */
export const duePaise = (lines: readonly Line[]) =>
  orderTotals(lines).grandPaise + extraSupplyCharge(lines) - shortSupplyCredit(lines);

const PLACED: OrderStatus[] = ['SUBMITTED', 'CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED'];

/**
 * Payment state of every placed order of these distributors (DEC-061): a
 * payment made for an order pays it; credit pays it only where the
 * distributor chose to use it.
 */
export async function paymentStates(db: Tx, distributorIds: number[]) {
  const ids = [...new Set(distributorIds)];
  const out = new Map<number, { orders: Map<number, OrderPaymentState>; credit: number }>();
  if (!ids.length) return out;
  const [orders, payments, credits] = await Promise.all([
    db.order.findMany({
      where: { distributorId: { in: ids }, status: { in: PLACED } },
      include: { items: true, deliveryCycle: { select: { code: true } } },
    }),
    db.payment.findMany({
      where: { distributorId: { in: ids } },
      orderBy: [{ paymentDate: 'asc' }, { id: 'asc' }],
    }),
    db.creditApplication.findMany({
      where: { distributorId: { in: ids } },
      orderBy: [{ appliedOn: 'asc' }, { id: 'asc' }],
    }),
  ]);
  for (const id of ids) {
    const mine = orders
      .filter((o) => o.distributorId === id)
      .sort(
        (a, b) =>
          a.deliveryDate.getTime() - b.deliveryDate.getTime() ||
          a.deliveryCycle.code.localeCompare(b.deliveryCycle.code) ||
          a.id - b.id,
      );
    const paid = payments.filter((p) => p.distributorId === id);
    const allocation = allocatePayments(
      mine.map((o) => ({
        id: o.id,
        due: duePaise(o.items.map((i) => lineOf(i))),
      })),
      paid.map((p) => ({
        date: dateOf(p.paymentDate),
        amount: toPaise(p.amount.toFixed(2)),
        orderId: p.orderId,
      })),
      credits
        .filter((c) => c.distributorId === id)
        .map((c) => ({
          date: dateOf(c.appliedOn),
          amount: toPaise(c.amount.toFixed(2)),
          orderId: c.orderId,
        })),
    );
    out.set(id, {
      orders: allocation,
      credit: unusedCredit(
        allocation,
        paid.map((p) => ({ amount: toPaise(p.amount.toFixed(2)) })),
      ),
    });
  }
  return out;
}

export type Payments = Awaited<ReturnType<typeof paymentStates>>;

function paymentOf(o: OrderRow, pays: Payments) {
  const p = pays.get(o.distributorId)?.orders.get(o.id);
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

export function toSummary(o: OrderRow, pays: Payments) {
  const lines = o.items.map(lineOf);
  const totals = orderTotals(lines);
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    deliveryDate: dateOf(o.deliveryDate),
    deliveryCycle: {
      id: o.deliveryCycle.id,
      code: o.deliveryCycle.code,
      name: o.deliveryCycle.nameEn,
    },
    route: { id: o.route.id, code: o.route.code, name: o.route.nameEn },
    distributor: {
      id: o.distributor.id,
      code: o.distributor.code ?? '',
      name: o.distributor.firmName,
    },
    lineCount: lines.length,
    totalQuantity: lines.reduce((s, l) => s + l.quantity, 0),
    grandTotal: totals.grandTotal,
    billedTotal: fromPaise(duePaise(lines)),
    source: o.source,
    submittedAt: o.submittedAt?.toISOString() ?? null,
    acceptedAt: o.acceptedAt?.toISOString() ?? null,
    payment: paymentOf(o, pays),
    updatedAt: o.updatedAt.toISOString(),
  };
}

/** Staff actions need their permission too (as the demo shows them). */
const ACTION_PERMISSION: Partial<Record<OrderAction, string>> = {
  CONFIRM: 'orders.confirm',
  REJECT: 'orders.reject',
  START_PROCESSING: 'orders.fulfil',
  DISPATCH: 'orders.fulfil',
  DELIVER: 'orders.fulfil',
  CANCEL: 'orders.fulfil',
  MODIFY: 'orders.override',
  SUBMIT: 'orders.override',
};

/**
 * DEC-069: the dairy kept ordering open for this distributor (an extension)
 * after the order was confirmed (at the cutoff, or by paying for it): until the
 * new closing time, and before packing starts, the distributor may change it.
 * A higher total is paid as a balance; a lower total of a paid order is credited.
 */
export function reopenedForChange(
  o: { status: string; distributorId: number; deliveryDate: Date; deliveryCycleId: number },
  ordering: Ordering,
): boolean {
  if (o.status !== 'CONFIRMED') return false;
  const date = o.deliveryDate.toISOString().slice(0, 10);
  return (
    ordering.extensionUntil(o.distributorId, date, o.deliveryCycleId) !== null &&
    ordering.beforeCutoff(o)
  );
}

export function toDetail(
  o: OrderRow,
  actor: OrderActor,
  ordering: Ordering,
  pays: Payments,
  permissions: readonly string[] = [],
) {
  const lines = o.items.map(lineOf);
  const totals = orderTotals(lines);
  let actions = allowedOrderActions(o.status, actor, ordering.beforeCutoff(o));
  if (actor === 'DISTRIBUTOR' && reopenedForChange(o, ordering) && !actions.includes('MODIFY'))
    actions = [...actions, 'MODIFY'];
  if (actor === 'STAFF')
    actions = actions.filter(
      (a) => !ACTION_PERMISSION[a] || permissions.includes(ACTION_PERMISSION[a]!),
    );
  const supplied = lines.some((l) => suppliedQuantity(l) !== null);
  return {
    ...toSummary(o, pays),
    lines: o.items.map((i, n) => ({
      id: i.id,
      productId: i.productId,
      sku: i.skuSnapshot,
      nameEn: i.nameEnSnapshot,
      nameHi: i.nameHiSnapshot,
      packLabel: i.packLabelSnapshot,
      quantity: i.quantity,
      unitPrice: i.unitPrice.toFixed(2),
      taxRate: taxOf(i.taxRate),
      lineTotal: totals.lineTotals[n]!,
      deliveredQuantity: i.deliveredQuantity,
      dispatchedQuantity: i.dispatchedQuantity,
      unitsPerCrate: i.product.unitsPerCrate,
    })),
    subtotal: totals.subtotal,
    taxTotal: totals.taxTotal,
    priceListVersion: o.priceListVersion,
    revision: o.revision,
    version: o.version,
    editableUntil: ordering.cutoffOf(o).toISOString(),
    cancelReason: o.cancelReason,
    rejectReason: o.rejectReason,
    overrideReason: o.overrideReason,
    shortSupplyCredit: supplied ? fromPaise(shortSupplyCredit(lines)) : null,
    extraSupplyCharge: extraSupplyCharge(lines) > 0 ? fromPaise(extraSupplyCharge(lines)) : null,
    acceptance: o.acceptedAt
      ? {
          acceptedAt: o.acceptedAt.toISOString(),
          acceptedBy: o.acceptedBy?.fullName ?? '',
          byStaff: o.acceptedByStaff,
          reason: o.acceptanceReason,
        }
      : null,
    allowedActions: actions,
    // DEC-071: the distributor sees the slips in force; staff also see cancelled ones.
    dispatchSlips: slipsOf(o).filter((x) => actor === 'STAFF' || x.status === 'ISSUED'),
    history: o.history.map((h) => ({
      id: h.id,
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      revision: h.revision,
      actorName: h.actorName ?? 'System',
      actorType: h.actorType,
      reason: h.reason,
      diff: (h.diff as Record<string, [number, number]> | null) ?? null,
      event: h.event ?? null,
      createdAt: h.createdAt.toISOString(),
    })),
  };
}

// ---------------------------------------------------------------------------
// Dispatch slips (DEC-071)
// ---------------------------------------------------------------------------

/** An order's dispatch slips as the API gives them (no prices). */
export function slipsOf(o: OrderRow) {
  const line = new Map(o.items.map((i) => [i.id, i]));
  return o.dispatchSlips.map((s) => ({
    id: s.id,
    slipNumber: s.slipNumber,
    orderId: o.id,
    orderNumber: o.orderNumber,
    deliveryDate: dateOf(o.deliveryDate),
    distributor: {
      id: o.distributor.id,
      code: o.distributor.code ?? '',
      name: o.distributor.firmName,
    },
    route: { id: o.route.id, code: o.route.code, name: o.route.nameEn },
    transporterName: s.transporterName,
    vehicleNo: s.vehicleNo,
    status: s.status,
    issuedAt: s.createdAt.toISOString(),
    issuedBy: s.createdByName,
    cancelReason: s.cancelReason,
    cancelledAt: s.cancelledAt?.toISOString() ?? null,
    cancelledBy: s.cancelledBy,
    driverSignature: s.driverSignature,
    driverSignedAt: s.driverSignedAt?.toISOString() ?? null,
    dispatcherSignature: s.dispatcherSignature,
    dispatcherSignedAt: s.dispatcherSignedAt?.toISOString() ?? null,
    dispatcherSignedBy: s.dispatcherSignedBy,
    lines: s.items.flatMap((it) => {
      const i = line.get(it.orderItemId);
      if (!i || it.quantity === 0) return [];
      return [
        {
          lineId: i.id,
          productId: i.productId,
          sku: i.skuSnapshot,
          nameEn: i.nameEnSnapshot,
          nameHi: i.nameHiSnapshot,
          packLabel: i.packLabelSnapshot,
          categoryName: i.product.category.nameEn,
          sortOrder: i.product.sortOrder,
          unitsPerCrate: i.product.unitsPerCrate,
          quantity: it.quantity,
        },
      ];
    }),
  }));
}

/** Pieces of each order line already on slips in force (DEC-071). */
export async function slippedQuantities(tx: Tx, orderId: number) {
  const rows = await tx.dispatchSlipItem.findMany({
    where: { slip: { orderId, status: 'ISSUED' } },
    select: { orderItemId: true, quantity: true },
  });
  const map = new Map<number, number>();
  for (const r of rows) map.set(r.orderItemId, (map.get(r.orderItemId) ?? 0) + r.quantity);
  return map;
}

// ---------------------------------------------------------------------------
// Pricing lines (FR-ORD-05, FR-ORD-06)
// ---------------------------------------------------------------------------

export interface PricedLine {
  productId: number;
  quantity: number;
  unitPrice: Prisma.Decimal;
  taxRate: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
  productPriceId: number;
  skuSnapshot: string;
  nameEnSnapshot: string;
  nameHiSnapshot: string | null;
  packLabelSnapshot: string;
}

/**
 * Check the lines and price them now: products orderable, quantities by each
 * product's rules, and, when the client saw an older price-list version,
 * 409 PRICE_CHANGED listing what moved. Staff pass no version.
 */
export async function priceLines(
  db: Tx,
  input: { productId: number; quantity: number }[],
  distributorId: number,
  routeId: number,
  clientVersion: number | null,
): Promise<PricedLine[]> {
  const ids = [...new Set(input.map((l) => l.productId))];
  const products = await db.product.findMany({
    where: { id: { in: ids } },
    include: { uom: true },
  });
  const unavailable = input
    .filter((l) => {
      const p = products.find((x) => x.id === l.productId);
      return !p || !p.isActive || !p.isAvailable || p.deletedAt;
    })
    .map((l) => l.productId);
  if (unavailable.length)
    throw new AppError(422, 'PRODUCT_UNAVAILABLE', 'Products not orderable', {
      productIds: unavailable,
    });
  const fields = input.flatMap((l, i) => {
    const p = products.find((x) => x.id === l.productId)!;
    const v = checkQuantity(l.quantity, p);
    return v
      ? [
          {
            path: `lines.${i}.quantity`,
            code: v.code,
            params: { ...('params' in v ? v.params : {}), productId: p.id },
          },
        ]
      : [];
  });
  if (fields.length)
    throw new AppError(422, 'QUANTITY_RULE_VIOLATION', 'Quantity rules', { fields });

  const now = new Date();
  const [prices, current] = await Promise.all([
    resolvedPrices(db, distributorId, routeId, now, ids),
    priceListVersion(db, now),
  ]);
  const missing = ids.filter((id) => !prices.has(id));
  if (missing.length)
    throw new AppError(422, 'PRODUCT_UNAVAILABLE', 'No price', { productIds: missing });
  if (clientVersion !== null && clientVersion !== current) {
    // The version is in whole seconds: the client saw what was in force at the end of that second.
    const seen = await resolvedPrices(
      db,
      distributorId,
      routeId,
      new Date(clientVersion * 1000 + 999),
      ids,
    );
    const changes = ids.flatMap((id) => {
      const was = seen.get(id);
      const is = prices.get(id)!;
      return was && !was.price.equals(is.price)
        ? [{ productId: id, oldPrice: was.price.toFixed(2), newPrice: is.price.toFixed(2) }]
        : [];
    });
    if (changes.length)
      throw conflict('PRICE_CHANGED', 'Prices changed', { priceListVersion: current, changes });
  }
  return input.map((l) => {
    const p = products.find((x) => x.id === l.productId)!;
    const price = prices.get(l.productId)!;
    return {
      productId: l.productId,
      quantity: l.quantity,
      unitPrice: price.price,
      taxRate: price.taxRate,
      lineTotal: new Prisma.Decimal(
        fromPaise(lineTotal(l.quantity, toPaise(price.price.toFixed(2)))),
      ),
      productPriceId: price.id,
      skuSnapshot: p.sku,
      nameEnSnapshot: p.nameEn,
      nameHiSnapshot: p.nameHi,
      packLabelSnapshot: `${packOf(p.packSize)} ${p.uom.code}`.trim(),
    };
  });
}

/** Header totals stored on the order (from its lines). */
export function headerTotals(lines: PricedLine[]) {
  const priced = lines.map((l) => ({
    quantity: l.quantity,
    unitPrice: l.unitPrice.toFixed(2),
    taxRate: taxOf(l.taxRate),
    deliveredQuantity: null,
    dispatchedQuantity: null,
    id: 0,
    productId: l.productId,
  }));
  const t = orderTotals(priced);
  return {
    totalQuantity: lines.reduce((n, l) => n + l.quantity, 0),
    subtotal: new Prisma.Decimal(t.subtotal),
    taxTotal: new Prisma.Decimal(t.taxTotal),
    grandTotal: new Prisma.Decimal(t.grandTotal),
  };
}

/** Line changes for the history: { productId: [before, after] }. */
export function lineDiff(
  before: { productId: number; quantity: number }[],
  after: { productId: number; quantity: number }[],
) {
  const diff: Record<string, [number, number]> = {};
  for (const id of new Set([...before, ...after].map((l) => l.productId))) {
    const a = before.find((l) => l.productId === id)?.quantity ?? 0;
    const b = after.find((l) => l.productId === id)?.quantity ?? 0;
    if (a !== b) diff[String(id)] = [a, b];
  }
  return diff;
}

/** Replace an order's lines, keeping what was dispatched or delivered on lines that stay. */
export async function replaceLines(
  tx: Prisma.TransactionClient,
  orderId: number,
  lines: PricedLine[],
) {
  const existing = await tx.orderItem.findMany({ where: { orderId } });
  const keep = new Set(lines.map((l) => l.productId));
  // DEC-071: a line cannot go below what is already on dispatch slips.
  const slipped = await slippedQuantities(tx, orderId);
  for (const e of existing) {
    const next = lines.find((l) => l.productId === e.productId);
    const sent = next ? (e.dispatchedQuantity ?? next.quantity) : 0;
    if (sent < (slipped.get(e.id) ?? 0))
      throw conflict('DISPATCH_SLIPS_ISSUED', 'Cancel the dispatch slips first');
  }
  await tx.orderItem.deleteMany({ where: { orderId, productId: { notIn: [...keep] } } });
  for (const l of lines) {
    const was = existing.find((e) => e.productId === l.productId);
    if (was) await tx.orderItem.update({ where: { id: was.id }, data: l });
    else await tx.orderItem.create({ data: { ...l, orderId } });
  }
}

// ---------------------------------------------------------------------------
// Slots, numbers, history
// ---------------------------------------------------------------------------

/** An order holding the slot (D-03): any but cancelled and rejected (a draft holds it too). */
export function slotHolder(
  db: Tx,
  distributorId: number,
  deliveryDate: string,
  deliveryCycleId: number,
  routeId: number,
  exceptId?: number,
) {
  return db.order.findFirst({
    where: {
      distributorId,
      deliveryDate: asDate(deliveryDate),
      deliveryCycleId,
      routeId,
      status: { notIn: ['CANCELLED', 'REJECTED'] },
      ...(exceptId ? { NOT: { id: exceptId } } : {}),
    },
  });
}

/** The next order number for a cycle and delivery date (AM261201-000123). */
export async function nextOrderNumber(
  tx: Prisma.TransactionClient,
  cycleCode: string,
  deliveryDate: string,
) {
  const period = deliveryDate.replace(/-/g, '').slice(2);
  return formatOrderNumber(
    cycleCode,
    deliveryDate,
    await nextNumber(tx, `ORD-${cycleCode}`, period),
  );
}

export interface Actor {
  userId: number | null;
  name: string;
  type: 'USER' | 'SYSTEM';
}
export const SYSTEM: Actor = { userId: null, name: 'System', type: 'SYSTEM' };

export function historyRow(
  o: { id: number; revision: number },
  from: OrderStatus | null,
  to: OrderStatus,
  actor: Actor,
  reason: string | null = null,
  diff: Record<string, [number, number]> | null = null,
  event: 'CHANGED' | 'ACCEPTED' | 'DISPATCH_CHANGED' | 'PAID_CONFIRMED' | null = null,
): Prisma.OrderStatusHistoryCreateManyInput {
  return {
    orderId: o.id,
    fromStatus: from,
    toStatus: to,
    revision: o.revision,
    changedById: actor.userId,
    actorName: actor.name,
    actorType: actor.type,
    reason,
    diff: diff ?? Prisma.DbNull,
    event,
  };
}

/** The timestamp column for a status, when it has one. */
const STAMP: Partial<Record<OrderStatus, keyof Prisma.OrderUpdateInput>> = {
  CONFIRMED: 'confirmedAt',
  DISPATCHED: 'dispatchedAt',
  DELIVERED: 'deliveredAt',
  CANCELLED: 'cancelledAt',
};

// ---------------------------------------------------------------------------
// Staff actions, acceptance
// ---------------------------------------------------------------------------

/**
 * Apply one staff action through the state machine. Returns an error code
 * (INVALID_STATUS_TRANSITION, CUTOFF_NOT_REACHED, REASON_REQUIRED …) or null.
 * `delivered` sets received quantities when delivering.
 */
export async function applyAction(
  db: Db,
  ordering: Ordering,
  o: OrderRow,
  action: OrderAction,
  actor: Actor,
  reason?: string | null,
  delivered?: Map<number, number>,
): Promise<string | null> {
  const decision = evaluateOrderAction(action, {
    status: o.status,
    actor: 'STAFF',
    beforeCutoff: ordering.beforeCutoff(o),
    reason,
  });
  if (!decision.ok) return decision.code;
  const to = decision.to as OrderStatus;
  const stamp = STAMP[to];
  const done = await db.$transaction(async (tx) => {
    const r = await tx.order.updateMany({
      where: { id: o.id, version: o.version, status: o.status },
      data: {
        status: to,
        version: { increment: 1 },
        ...(to === 'REJECTED' ? { rejectReason: reason ?? null } : {}),
        ...(to === 'CANCELLED' ? { cancelReason: reason ?? null } : {}),
        ...(stamp ? { [stamp]: new Date() } : {}),
        updatedById: actor.userId,
      },
    });
    if (r.count !== 1) return false;
    if (to === 'DELIVERED')
      // Lines not entered count as delivered in full: what was dispatched (DEC-048), else ordered.
      for (const i of o.items)
        await tx.orderItem.update({
          where: { id: i.id },
          data: {
            deliveredQuantity:
              delivered?.get(i.id) ?? i.deliveredQuantity ?? i.dispatchedQuantity ?? i.quantity,
          },
        });
    await tx.orderStatusHistory.create({
      data: historyRow(o, o.status, to, actor, reason ?? null),
    });
    return true;
  });
  if (!done) return 'VERSION_CONFLICT';
  if (['CONFIRMED', 'REJECTED', 'DISPATCHED', 'DELIVERED', 'CANCELLED'].includes(to))
    await notify(
      db,
      await loginsOf(db, o.distributorId),
      `order.${to.toLowerCase()}`,
      orderText(to, orderMessageOf(o), reason),
      'order',
      o.id,
    );
  if (to === 'DELIVERED') await notifyShortSupply(db, o.id);
  return null;
}

export const orderMessageOf = (o: {
  orderNumber: string | null;
  deliveryDate: Date;
  deliveryCycle: { code: string };
}) => ({
  orderNumber: o.orderNumber,
  cycleCode: o.deliveryCycle.code,
  deliveryDate: dateOf(o.deliveryDate),
});

/** Tell the distributor about a short-supply credit (Q-29). */
export async function notifyShortSupply(db: Db, orderId: number) {
  const o = await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
  const lines = o.items.map((i) => lineOf(i));
  const credit = shortSupplyCredit(lines);
  if (credit > 0)
    await notify(
      db,
      await loginsOf(db, o.distributorId),
      'account.credit',
      shortSupplyText(
        o.orderNumber ?? '',
        lines.reduce((n, l) => n + shortQuantity(l), 0),
        fromPaise(credit),
      ),
      'order',
      o.id,
    );
}

/** Record that the delivery was accepted (D-14); a dispatched order is delivered at what was sent (DEC-049). */
export async function acceptOrder(
  db: Db,
  o: OrderRow,
  actor: Actor,
  byStaff: boolean,
  reason: string | null,
) {
  await db.$transaction(async (tx) => {
    if (o.status === 'DISPATCHED') {
      for (const i of o.items)
        await tx.orderItem.update({
          where: { id: i.id },
          data: { deliveredQuantity: i.deliveredQuantity ?? i.dispatchedQuantity ?? i.quantity },
        });
      await tx.orderStatusHistory.create({
        data: historyRow(o, 'DISPATCHED', 'DELIVERED', actor, reason),
      });
    }
    const r = await tx.order.updateMany({
      where: { id: o.id, version: o.version, acceptedAt: null },
      data: {
        status: 'DELIVERED',
        ...(o.status === 'DISPATCHED' ? { deliveredAt: new Date() } : {}),
        acceptedAt: new Date(),
        acceptedById: actor.userId,
        acceptedByStaff: byStaff,
        acceptanceReason: reason,
        version: { increment: 1 },
      },
    });
    if (r.count !== 1) throw conflict('VERSION_CONFLICT', 'Changed elsewhere');
    await tx.orderStatusHistory.create({
      data: historyRow(o, 'DELIVERED', 'DELIVERED', actor, reason, null, 'ACCEPTED'),
    });
  });
}

// ---------------------------------------------------------------------------
// The cutoff sweep (FR-ORD-16, FR-ORD-12)
// ---------------------------------------------------------------------------

let lastSweep = 0;

/**
 * Submitted orders whose window has closed are confirmed (the cutoff job);
 * drafts whose window has closed expire. Safe to run often; requests run it
 * at most every 20 seconds, and the API also runs it every minute.
 */
export async function sweepOrders(db: Db, ordering: Ordering, force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - lastSweep < 20_000) return;
  lastSweep = now;
  const open = await db.order.findMany({
    where: { status: { in: ['SUBMITTED', 'DRAFT'] } },
    include: { deliveryCycle: { select: { code: true } } },
  });
  for (const o of open) {
    if (ordering.beforeCutoff(o)) continue;
    if (o.status === 'DRAFT') {
      await db.order.deleteMany({ where: { id: o.id, status: 'DRAFT' } });
      continue;
    }
    const done = await db.$transaction(async (tx) => {
      const r = await tx.order.updateMany({
        where: { id: o.id, status: 'SUBMITTED' },
        data: { status: 'CONFIRMED', confirmedAt: new Date(), version: { increment: 1 } },
      });
      if (r.count === 1)
        await tx.orderStatusHistory.create({
          data: historyRow(o, 'SUBMITTED', 'CONFIRMED', SYSTEM),
        });
      return r.count === 1;
    });
    if (done)
      await notify(
        db,
        await loginsOf(db, o.distributorId),
        'order.confirmed',
        orderText('CONFIRMED', orderMessageOf(o)),
        'order',
        o.id,
      );
  }
}

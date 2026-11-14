/**
 * Staff side of the order engine: the all-orders list, staff transitions
 * (WORKFLOWS.md §4 via the domain state machine), bulk transitions, orders on
 * behalf of a distributor, delivered quantities and the demand sheet
 * (FR-ORD-15..20). Staff with assigned routes see only those (USER_ROLES.md §2).
 */
import { http } from 'msw';
import { z } from 'zod';
import {
  acceptOnBehalfSchema,
  bulkTransitionSchema,
  idSchema,
  onBehalfOrderSchema,
  reasonSchema,
  staffTransitionSchema,
} from '@dms/contracts';
import {
  addDays,
  businessDateOf,
  evaluateOrderAction,
  fromPaise,
  lineTotal,
  toPaise,
  shortQuantity,
  shortSupplyCredit,
  type OrderAction,
  type OrderStatus,
} from '@dms/domain';
import type { MockUser } from './data';
import type { StoredOrder } from './orders-data';
import { orderTotals } from './orders-data';
import { resolveFor } from './pricing';
import {
  acceptOrder,
  beforeCutoff,
  catalogueFor,
  cycleOf,
  filterOrders,
  historyEntry,
  nextOrderNumber,
  priceLines,
  slotHolder,
  sweepOrders,
  toDetail,
  toSummary,
} from './orders-handlers';
import { priceListVersion } from './pricing';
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
import { orderPayments } from './accounts-handlers';
import {
  notifyAcceptedForYou,
  notifyEditMoney,
  notifyOrder,
  notifyShortSupply,
} from './notifications';
import { audit, db, nextId, permissionsOf, persist, userFromAuthHeader } from './store';

/** Distributor requests fall through to the distributor handlers. */
const isDistributor = (request: Request) =>
  userFromAuthHeader(request.headers.get('Authorization')) instanceof Object &&
  (userFromAuthHeader(request.headers.get('Authorization')) as MockUser).userType === 'DISTRIBUTOR';

const inScope = (user: MockUser, routeId: number) =>
  user.routeIds.length === 0 || user.routeIds.includes(routeId);

const ACTION_PERMISSION: Record<string, Parameters<typeof requirePermission>[1]> = {
  CONFIRM: 'orders.confirm',
  REJECT: 'orders.reject',
  START_PROCESSING: 'orders.fulfil',
  DISPATCH: 'orders.fulfil',
  DELIVER: 'orders.fulfil',
  CANCEL: 'orders.fulfil',
};

function staff(request: Request, permission: Parameters<typeof requirePermission>[1]) {
  const user = requirePermission(request, permission);
  if (user instanceof Response) return user;
  if (user.userType !== 'STAFF') return fail(403, 'FORBIDDEN', 'Staff only');
  sweepOrders();
  return user;
}

function findOrder(user: MockUser, id: unknown) {
  const o = db().orders.find((x) => x.id === Number(id));
  // Outside the staff member's routes: 404 (NFR-SEC-03).
  return o && inScope(user, o.routeId) ? o : null;
}

/** Applies one staff action; returns an error code or null. */
export function applyAction(
  user: MockUser,
  o: StoredOrder,
  action: OrderAction,
  reason?: string | null,
  delivered?: Map<number, number>,
) {
  const decision = evaluateOrderAction(action, {
    status: o.status,
    actor: 'STAFF',
    beforeCutoff: beforeCutoff(o),
    reason,
  });
  if (!decision.ok) return decision.code;
  const from = o.status;
  const to = decision.to as OrderStatus;
  o.status = to;
  if (to === 'REJECTED') o.rejectReason = reason ?? null;
  if (to === 'CANCELLED') o.cancelReason = reason ?? null;
  if (to === 'DELIVERED') {
    // Lines not entered count as delivered in full: what was dispatched (DEC-048), else ordered.
    for (const l of o.lines)
      l.deliveredQuantity =
        delivered?.get(l.id) ?? l.deliveredQuantity ?? l.dispatchedQuantity ?? l.quantity;
  }
  o.version += 1;
  o.updatedAt = new Date().toISOString();
  o.history.push(historyEntry(o, from, to, user.fullName, 'USER', reason ?? null, null));
  if (['CONFIRMED', 'REJECTED', 'DISPATCHED', 'DELIVERED', 'CANCELLED'].includes(to))
    notifyOrder(o, to, reason);
  if (to === 'DELIVERED') notifyCredit(o);
  audit(
    user,
    `order.${action.toLowerCase()}`,
    'order',
    o.id,
    { status: from },
    { status: to, reason: reason ?? null },
  );
  return null;
}

/** Tells the distributor about a short-supply credit (Q-29). */
function notifyCredit(o: StoredOrder) {
  const credit = shortSupplyCredit(o.lines);
  if (credit > 0)
    notifyShortSupply(
      o,
      o.lines.reduce((sum, l) => sum + shortQuantity(l), 0),
      fromPaise(credit),
    );
}

/** What was sent on a line: the dispatcher's quantity (DEC-048), else what was ordered. */
const sentOf = (l: { quantity: number; dispatchedQuantity?: number | null }) =>
  l.dispatchedQuantity ?? l.quantity;

/** Received quantities sent with DELIVER: each line known and not above what was sent or ordered. */
function checkDelivered(o: StoredOrder, lines: { lineId: number; deliveredQuantity: number }[]) {
  const fields = [];
  for (const [i, entry] of lines.entries()) {
    const line = o.lines.find((l) => l.id === entry.lineId);
    if (!line || entry.deliveredQuantity > Math.max(line.quantity, sentOf(line)))
      fields.push({
        path: `deliveredLines.${i}.deliveredQuantity`,
        code: 'validation.quantity.delivered',
      });
  }
  return fields;
}

const deliveredSchema = z.object({
  lines: z.array(z.object({ lineId: idSchema, deliveredQuantity: z.number().int().min(0) })).min(1),
  reason: reasonSchema,
});

/** Litres (or kg) in one piece: "500" ML → 0.5; null for pieces. */
function packLitres(packSize: string, uom: string): number | null {
  const n = Number(packSize);
  if (!Number.isFinite(n)) return null;
  if (uom === 'L' || uom === 'KG') return n;
  if (uom === 'ML' || uom === 'G') return n / 1000;
  return null;
}

export const staffOrderHandlers = [
  http.get(`${API}/orders/demand-sheet`, async ({ request }) => {
    await latency();
    const user = staff(request, 'orders.view');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const date = url.searchParams.get('date') ?? addDays(businessDateOf(new Date()), 1);
    const cycle = url.searchParams.get('cycle') ?? 'AM';
    const onlyRoute = Number(url.searchParams.get('routeId')) || null;
    const onlyDistributor = Number(url.searchParams.get('distributorId')) || null;
    const state = db();
    // FR-ORD-12: drafts are not demand. Cancelled and rejected orders are not either.
    const counted: OrderStatus[] = [
      'SUBMITTED',
      'CONFIRMED',
      'PROCESSING',
      'DISPATCHED',
      'DELIVERED',
    ];
    const rows = state.orders.filter(
      (o) =>
        o.deliveryDate === date &&
        o.cycleCode === cycle &&
        counted.includes(o.status) &&
        inScope(user, o.routeId) &&
        (onlyRoute === null || o.routeId === onlyRoute) &&
        (onlyDistributor === null || o.distributorId === onlyDistributor),
    );
    const routeIds = [...new Set(rows.map((o) => o.routeId))].sort((a, b) => a - b);
    // Reference crate values: base prices in force at the start of the delivery day (IST).
    const priceAt = Date.parse(`${date}T00:00:00+05:30`);
    const productLabel = (productId: number) => {
      const p = state.products.find((x) => x.id === productId);
      const uom = state.uom.find((u) => u.id === p?.uomId)?.code ?? '';
      const base = resolveFor(state.prices, productId, 0, 0, priceAt);
      const perCrate = p?.unitsPerCrate ?? null;
      const crate = (value: string | null | undefined) =>
        value && perCrate ? fromPaise(lineTotal(perCrate, toPaise(value))) : null;
      return {
        productId,
        sku: p?.sku ?? '',
        name: `${p?.nameEn ?? ''} ${p?.packSize ?? ''} ${uom}`.trim(),
        categoryId: p?.categoryId ?? 0,
        unitsPerCrate: perCrate,
        litresPerCrate: p?.litresPerCrate ?? null,
        packLitres: p ? packLitres(p.packSize, uom) : null,
        crateValue: crate(base?.price),
        retailCrateValue: crate(base?.retailPrice),
        sort: p?.sortOrder ?? 0,
      };
    };
    // What goes out: the dispatcher's quantity once set (DEC-048), else the order's.
    const sent = (l: (typeof rows)[number]['lines'][number]) => l.dispatchedQuantity ?? l.quantity;
    const live = (x: (typeof state.crateTxns)[number]) =>
      x.status !== 'CANCELLED' && x.status !== 'REJECTED';
    const crateCount = (x: (typeof state.crateTxns)[number]) =>
      x.items.reduce((m, i) => m + (i.verifiedQuantity ?? i.quantity), 0);
    // Empty crates brought back: recorded against this order, or on the delivery date.
    const cratesIn = (o: (typeof rows)[number]) =>
      state.crateTxns
        .filter(
          (x) =>
            x.distributorId === o.distributorId &&
            x.txnType === 'DAIRY_RETURN' &&
            live(x) &&
            (x.orderId === o.id || (x.orderId === null && x.txnDate === date)),
        )
        .reduce((n, x) => n + crateCount(x), 0);
    // Crates the dispatcher recorded as loaded for this order; null until recorded.
    const cratesOut = (o: (typeof rows)[number]) => {
      const issued = state.crateTxns.filter(
        (x) => x.orderId === o.id && x.txnType === 'DAIRY_ISSUE' && live(x),
      );
      return issued.length ? issued.reduce((n, x) => n + crateCount(x), 0) : null;
    };
    const routeRef = (tid: number) => {
      const tr = state.routes.find((x) => x.id === tid);
      return { id: tid, code: tr?.code ?? '', name: tr?.nameEn ?? '' };
    };
    return ok({
      deliveryDate: date,
      deliveryCycle: cycle,
      products: [...new Set(rows.flatMap((o) => o.lines.map((l) => l.productId)))]
        .map(productLabel)
        .sort((a, b) => a.sort - b.sort)
        .map(({ sort: _, ...p }) => p),
      distributors: rows
        .map((o) => {
          const d = state.distributors.find((x) => x.id === o.distributorId);
          return {
            distributor: { id: o.distributorId, code: d?.code ?? '', name: d?.firmName ?? '' },
            route: routeRef(o.routeId),
            orderNumber: o.orderNumber,
            cratesIn: cratesIn(o),
            cratesOut: cratesOut(o),
            lines: o.lines.map((l) => ({
              productId: l.productId,
              quantity: sent(l),
              orderedQuantity: l.quantity,
            })),
          };
        })
        .sort(
          (a, b) =>
            a.route.name.localeCompare(b.route.name) ||
            a.distributor.name.localeCompare(b.distributor.name),
        ),
      routes: routeIds.map((tid) => {
        const t = state.routes.find((x) => x.id === tid);
        const mine = rows.filter((o) => o.routeId === tid);
        const totals = new Map<number, number>();
        for (const o of mine)
          for (const l of o.lines)
            totals.set(l.productId, (totals.get(l.productId) ?? 0) + sent(l));
        return {
          route: { id: tid, code: t?.code ?? '', name: t?.nameEn ?? '' },
          orderCount: mine.length,
          lines: [...totals.entries()]
            .map(([productId, quantity]) => {
              const p = state.products.find((x) => x.id === productId);
              const uom = state.uom.find((u) => u.id === p?.uomId)?.code ?? '';
              return {
                productId,
                sku: p?.sku ?? '',
                name: `${p?.nameEn ?? ''} ${p?.packSize ?? ''} ${uom}`.trim(),
                quantity,
                sort: p?.sortOrder ?? 0,
              };
            })
            .sort((a, b) => a.sort - b.sort)
            .map(({ sort: _, ...line }) => line),
        };
      }),
    });
  }),

  http.get(`${API}/orders`, async ({ request }) => {
    if (isDistributor(request)) return undefined; // their own list: distributor handlers
    await latency();
    const user = staff(request, 'orders.view');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const rows = filterOrders(
      db().orders.filter((o) => inScope(user, o.routeId) && o.status !== 'DRAFT'),
      url,
    );
    const pageNo = Math.max(1, Number(url.searchParams.get('page')) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize')) || 20));
    return page(rows.map(toSummary), pageNo, pageSize);
  }),

  http.get(`${API}/orders/:id`, async ({ request, params }) => {
    if (isDistributor(request)) return undefined;
    await latency();
    const user = staff(request, 'orders.view');
    if (user instanceof Response) return user;
    const o = findOrder(user, params.id);
    if (!o || o.status === 'DRAFT') return fail(404, 'NOT_FOUND', 'Not found');
    return ok(toDetail(o, 'STAFF', permissionsOf(user)));
  }),

  http.post(`${API}/orders/:id/transitions`, async ({ request, params }) => {
    await latency();
    const body = await readJson(request);
    const parsed = staffTransitionSchema.safeParse(body);
    if (!parsed.success) return invalid(parsed.error);
    const user = staff(request, ACTION_PERMISSION[parsed.data.action]!);
    if (user instanceof Response) return user;
    const o = findOrder(user, params.id);
    if (!o) return fail(404, 'NOT_FOUND', 'Not found');
    let delivered: Map<number, number> | undefined;
    const lines = parsed.data.deliveredLines;
    if (parsed.data.action === 'DELIVER' && lines?.length) {
      const fields = checkDelivered(o, lines);
      if (fields.length) return invalidFields(fields);
      delivered = new Map(lines.map((l) => [l.lineId, l.deliveredQuantity]));
      // A short delivery changes the account, so staff say why.
      const short = o.lines.some((l) => (delivered!.get(l.id) ?? sentOf(l)) < sentOf(l));
      if (short && !parsed.data.reason)
        return invalidFields([{ path: 'reason', code: 'validation.required' }]);
    }
    const code = applyAction(user, o, parsed.data.action, parsed.data.reason, delivered);
    if (code === 'REASON_REQUIRED')
      return invalidFields([{ path: 'reason', code: 'validation.required' }]);
    if (code) return fail(code === 'CUTOFF_NOT_REACHED' ? 422 : 409, code, 'Not allowed');
    persist();
    return ok(toDetail(o, 'STAFF', permissionsOf(user)));
  }),

  http.post(`${API}/orders/transitions/bulk`, async ({ request }) => {
    await latency();
    const parsed = bulkTransitionSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const user = staff(request, ACTION_PERMISSION[parsed.data.action]!);
    if (user instanceof Response) return user;
    const updated: number[] = [];
    const skipped: { id: number; code: string }[] = [];
    for (const id of parsed.data.orderIds) {
      const o = findOrder(user, id);
      if (!o) {
        skipped.push({ id, code: 'NOT_FOUND' });
        continue;
      }
      const code = applyAction(user, o, parsed.data.action, null);
      if (code) skipped.push({ id, code });
      else updated.push(id);
    }
    persist();
    return ok({ updated, skipped });
  }),

  http.post(`${API}/orders/on-behalf`, async ({ request }) => {
    await latency();
    const user = staff(request, 'orders.override');
    if (user instanceof Response) return user;
    const key = request.headers.get('Idempotency-Key');
    if (key && db().idempotency[key]) return ok(db().idempotency[key], 201);
    const parsed = onBehalfOrderSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    const d = db().distributors.find((x) => x.id === v.distributorId && x.status === 'ACTIVE');
    if (!d) return invalidFields([{ path: 'distributorId', code: 'validation.required' }]);
    if (!d.routeIds.includes(v.routeId) || !inScope(user, v.routeId))
      return fail(422, 'ROUTE_NOT_ASSIGNED', 'Not that distributor’s route');
    if (!cycleOf(v.deliveryCycle)?.isActive)
      return invalidFields([{ path: 'deliveryCycle', code: 'validation.required' }]);
    const taken = slotHolder(d.id, v.deliveryDate, v.deliveryCycle, v.routeId);
    if (taken)
      return fail(409, 'ORDER_SLOT_TAKEN', 'Slot taken', {
        orderId: taken.id,
        status: taken.status,
      });
    // Staff place at current prices; there is no client price list to compare against.
    const priced = priceLines(v.lines, d.id, v.routeId, null);
    if (priced.error) return priced.error;
    const now = new Date().toISOString();
    const order: StoredOrder = {
      id: nextId(db().orders),
      orderNumber: nextOrderNumber(v.deliveryCycle, v.deliveryDate),
      distributorId: d.id,
      routeId: v.routeId,
      cycleCode: v.deliveryCycle,
      deliveryDate: v.deliveryDate,
      // Placed after the cutoff, the sweep below confirms it as the cutoff job would have.
      status: 'SUBMITTED',
      source: 'ADMIN',
      lines: priced.lines,
      priceListVersion: priceListVersion(db().prices),
      revision: 1,
      version: 1,
      cancelReason: null,
      rejectReason: null,
      overrideReason: v.reason,
      submittedAt: now,
      createdAt: now,
      updatedAt: now,
      history: [],
    };
    order.history.push(
      historyEntry(order, null, 'SUBMITTED', user.fullName, 'USER', v.reason, null),
    );
    db().orders.push(order);
    notifyOrder(order, 'SUBMITTED');
    audit(user, 'order.on_behalf', 'order', order.id, null, {
      distributorId: d.id,
      orderNumber: order.orderNumber,
      reason: v.reason,
      total: orderTotals(order.lines).grandTotal,
    });
    sweepOrders();
    const body = toDetail(order, 'STAFF', permissionsOf(user));
    if (key) db().idempotency[key] = body;
    persist();
    return ok(body, 201);
  }),

  // DEC-062: the catalogue priced for this order's distributor and route, for the edit dialog.
  http.get(`${API}/orders/:id/catalogue`, async ({ request, params }) => {
    await latency();
    const actor = staff(request, 'orders.override');
    if (actor instanceof Response) return actor;
    const o = findOrder(actor, params.id);
    if (!o) return fail(404, 'NOT_FOUND', 'Not found');
    return ok(catalogueFor(o.distributorId, o.routeId));
  }),

  http.put(`${API}/orders/:id`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'orders.view');
    if (user instanceof Response) return user;
    if (user.userType !== 'STAFF') return undefined; // distributors: their own handler
    const actor = staff(request, 'orders.override');
    if (actor instanceof Response) return actor;
    const o = findOrder(actor, params.id);
    if (!o) return fail(404, 'NOT_FOUND', 'Not found');
    const body = (await readJson(request)) as {
      version?: number;
      lines?: { productId: number; quantity: number }[];
      reason?: string;
    };
    if (body.version !== o.version) return fail(409, 'VERSION_CONFLICT', 'Changed elsewhere');
    const decision = evaluateOrderAction('MODIFY', {
      status: o.status,
      actor: 'STAFF',
      beforeCutoff: beforeCutoff(o),
      reason: body.reason,
    });
    if (!decision.ok) {
      if (decision.code === 'REASON_REQUIRED')
        return invalidFields([{ path: 'reason', code: 'validation.required' }]);
      return fail(409, decision.code, 'Not allowed');
    }
    const priced = priceLines(body.lines ?? [], o.distributorId, o.routeId, null, o.lines);
    if (priced.error) return priced.error;
    const before = o.lines.map((l) => ({ productId: l.productId, quantity: l.quantity }));
    const diff: Record<string, [number, number]> = {};
    for (const id of new Set([...before, ...priced.lines].map((l) => l.productId))) {
      const a = before.find((l) => l.productId === id)?.quantity ?? 0;
      const b = priced.lines.find((l) => l.productId === id)?.quantity ?? 0;
      if (a !== b) diff[String(id)] = [a, b];
    }
    const paidBefore = orderPayments(o.distributorId).get(o.id);
    o.lines = priced.lines;
    o.revision += 1;
    o.version += 1;
    o.overrideReason = body.reason ?? o.overrideReason;
    o.updatedAt = new Date().toISOString();
    o.history.push(
      historyEntry(o, o.status, o.status, actor.fullName, 'USER', body.reason ?? null, diff),
    );
    // DEC-060: reducing a paid order credits the excess; increasing it leaves a balance.
    const paidAfter = orderPayments(o.distributorId).get(o.id);
    const credited = Math.max(0, (paidAfter?.credited ?? 0) - (paidBefore?.credited ?? 0));
    const balanceOf = (p: typeof paidAfter) => (p ? Math.max(0, p.due - p.paid) : 0);
    const balance =
      (paidBefore?.paid ?? 0) > 0 && balanceOf(paidAfter) > balanceOf(paidBefore)
        ? balanceOf(paidAfter)
        : 0;
    audit(actor, 'order.staff_modify', 'order', o.id, null, {
      diff,
      reason: body.reason ?? null,
      credited: fromPaise(credited),
      balance: fromPaise(balance),
    });
    notifyOrder(o, 'CHANGED', body.reason);
    notifyEditMoney(o, { credited: fromPaise(credited), balance: fromPaise(balance) });
    persist();
    return ok(toDetail(o, 'STAFF', permissionsOf(actor)));
  }),

  http.post(`${API}/orders/:id/accept-on-behalf`, async ({ request, params }) => {
    await latency();
    const user = staff(request, 'orders.override');
    if (user instanceof Response) return user;
    const o = findOrder(user, params.id);
    if (!o) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = acceptOnBehalfSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    if (!['DISPATCHED', 'DELIVERED'].includes(o.status) || o.acceptance)
      return fail(
        409,
        'INVALID_STATUS_TRANSITION',
        'Only a delivered order waiting to be accepted',
      );
    acceptOrder(o, user.fullName, true, parsed.data.reason);
    audit(user, 'order.accept_on_behalf', 'order', o.id, null, { reason: parsed.data.reason });
    notifyAcceptedForYou(o, user.fullName, parsed.data.reason);
    persist();
    return ok(toDetail(o, 'STAFF', permissionsOf(user)));
  }),

  http.put(`${API}/orders/:id/delivered-quantities`, async ({ request, params }) => {
    await latency();
    const user = staff(request, 'orders.fulfil');
    if (user instanceof Response) return user;
    const o = findOrder(user, params.id);
    if (!o) return fail(404, 'NOT_FOUND', 'Not found');
    if (!['DISPATCHED', 'DELIVERED'].includes(o.status))
      return fail(409, 'INVALID_STATUS_TRANSITION', 'Only dispatched or delivered orders');
    const parsed = deliveredSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const fields = [];
    for (const [i, entry] of parsed.data.lines.entries()) {
      const line = o.lines.find((l) => l.id === entry.lineId);
      if (!line || entry.deliveredQuantity > Math.max(line.quantity, sentOf(line)))
        fields.push({
          path: `lines.${i}.deliveredQuantity`,
          code: 'validation.quantity.delivered',
        });
    }
    if (fields.length) return invalidFields(fields);
    const before = Object.fromEntries(o.lines.map((l) => [l.id, l.deliveredQuantity]));
    const creditBefore = shortSupplyCredit(o.lines);
    for (const entry of parsed.data.lines) {
      o.lines.find((l) => l.id === entry.lineId)!.deliveredQuantity = entry.deliveredQuantity;
    }
    o.version += 1;
    o.updatedAt = new Date().toISOString();
    o.history.push(
      historyEntry(o, o.status, o.status, user.fullName, 'USER', parsed.data.reason, null),
    );
    audit(user, 'order.delivered_quantities', 'order', o.id, before, {
      ...Object.fromEntries(o.lines.map((l) => [l.id, l.deliveredQuantity])),
      reason: parsed.data.reason,
    });
    if (o.status === 'DELIVERED' && shortSupplyCredit(o.lines) > creditBefore) notifyCredit(o);
    persist();
    return ok(toDetail(o, 'STAFF', permissionsOf(user)));
  }),
];

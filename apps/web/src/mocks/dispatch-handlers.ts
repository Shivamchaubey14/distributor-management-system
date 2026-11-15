/**
 * Dispatch (DEC-048): the dispatcher works route by route on a delivery's
 * confirmed orders, sends more or less than was ordered when needed, and marks
 * the orders dispatched. The distributor's account follows what is sent:
 * extra pieces are charged and missing ones credited at the order price.
 */
import { http } from 'msw';
import {
  DISPATCHABLE_STATUSES,
  dispatchInputSchema,
  dispatchQuerySchema,
  type DispatchOrder,
} from '@dms/contracts';
import {
  extraQuantity,
  extraSupplyCharge,
  fromPaise,
  shortQuantity,
  shortSupplyCredit,
  type OrderStatus,
} from '@dms/domain';
import type { MockUser } from './data';
import { balancesFor } from './crates-handlers';
import { dispatchLocked, slippedOf, slipsOf } from './dispatch-slips';
import { notifyDispatchChange } from './notifications';
import type { StoredOrder } from './orders-data';
import { packLabelOf } from './pricing';
import {
  API,
  fail,
  invalid,
  invalidFields,
  latency,
  ok,
  readJson,
  requirePermission,
} from './respond';
import { applyAction } from './staff-orders-handlers';
import { audit, db, nextId, persist } from './store';

/** Staff limited to certain routes see only orders in them. */
function mayDispatch(user: MockUser, routeId: number) {
  return user.routeIds.length === 0 || user.routeIds.includes(routeId);
}

/** Routes the user may filter by. */
function visibleRoutes(user: MockUser) {
  return db()
    .routes.filter(
      (t) => t.isActive && (user.routeIds.length === 0 || user.routeIds.includes(t.id)),
    )
    .sort((a, b) => a.sortOrder - b.sortOrder || a.nameEn.localeCompare(b.nameEn))
    .map((t) => ({ id: t.id, code: t.code, name: t.nameEn }));
}

function routeRef(id: number) {
  const t = db().routes.find((x) => x.id === id);
  return t ? { id: t.id, code: t.code, name: t.nameEn } : null;
}

function toDispatchOrder(o: StoredOrder): DispatchOrder {
  const state = db();
  const d = state.distributors.find((x) => x.id === o.distributorId);
  const last = [...o.history].reverse().find((h) => h.event === 'DISPATCH_CHANGED');
  return {
    orderId: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    version: o.version,
    distributor: { id: o.distributorId, code: d?.code ?? '', name: d?.firmName ?? '' },
    route: routeRef(o.routeId),
    lines: o.lines.map((l) => {
      const p = state.products.find((x) => x.id === l.productId);
      const uom = state.uom.find((u) => u.id === p?.uomId)?.code ?? '';
      return {
        lineId: l.id,
        productId: l.productId,
        sku: p?.sku ?? '',
        nameEn: p?.nameEn ?? '',
        nameHi: p?.nameHi ?? null,
        packLabel: p ? packLabelOf(p, uom) : '',
        unitsPerCrate: p?.unitsPerCrate ?? null,
        crateTypeId: p?.crateTypeId ?? null,
        quantity: l.quantity,
        dispatchedQuantity: l.dispatchedQuantity ?? null,
        unitPrice: l.unitPrice,
      };
    }),
    extraSupplyCharge: fromPaise(extraSupplyCharge(o.lines)),
    shortSupplyCredit: fromPaise(shortSupplyCredit(o.lines)),
    changeReason: last?.reason ?? null,
    crates: cratesOf(o),
    slips: slipsOf(o),
  };
}

/** Crates given with the order, empties taken back against it, and what the distributor holds. */
function cratesOf(o: StoredOrder): DispatchOrder['crates'] {
  const live = db().crateTxns.filter(
    (t) => t.orderId === o.id && t.status !== 'CANCELLED' && t.status !== 'REJECTED',
  );
  const sum = (type: 'DAIRY_ISSUE' | 'DAIRY_RETURN') => {
    const map = new Map<number, number>();
    for (const t of live.filter((x) => x.txnType === type))
      for (const i of t.items)
        map.set(i.crateTypeId, (map.get(i.crateTypeId) ?? 0) + (i.verifiedQuantity ?? i.quantity));
    return [...map.entries()].map(([crateTypeId, quantity]) => ({ crateTypeId, quantity }));
  };
  return {
    given: sum('DAIRY_ISSUE'),
    givenNumber: live.find((t) => t.txnType === 'DAIRY_ISSUE')?.txnNumber ?? null,
    takenBack: sum('DAIRY_RETURN'),
    balance: [...balancesFor('DISTRIBUTOR', o.distributorId).values()].reduce((n, v) => n + v, 0),
  };
}

const byRoute = (a: DispatchOrder, b: DispatchOrder) =>
  (a.route?.name ?? '~').localeCompare(b.route?.name ?? '~') ||
  a.distributor.name.localeCompare(b.distributor.name);

export const dispatchHandlers = [
  http.get(`${API}/dispatch`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'orders.dispatch');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const parsed = dispatchQuerySchema.safeParse({
      date: url.searchParams.get('date'),
      cycle: url.searchParams.get('cycle'),
      routeId: url.searchParams.get('routeId')
        ? Number(url.searchParams.get('routeId'))
        : undefined,
    });
    if (!parsed.success) return invalid(parsed.error);
    const q = parsed.data;
    const state = db();
    const mine = state.orders.filter((o) => {
      if (o.deliveryDate !== q.date || o.cycleCode !== q.cycle) return false;
      if (!mayDispatch(user, o.routeId)) return false;
      return q.routeId === undefined || o.routeId === q.routeId;
    });
    const dispatchable = (DISPATCHABLE_STATUSES as readonly OrderStatus[]).concat('DELIVERED');
    return ok({
      deliveryDate: q.date,
      deliveryCycle: q.cycle,
      routes: visibleRoutes(user),
      orders: mine
        .filter((o) => dispatchable.includes(o.status))
        .map(toDispatchOrder)
        .sort(byRoute),
      waiting: mine
        .filter((o) => o.status === 'SUBMITTED')
        .map((o) => {
          const x = toDispatchOrder(o);
          return {
            orderId: x.orderId,
            orderNumber: x.orderNumber,
            distributor: x.distributor,
            route: x.route,
          };
        }),
    });
  }),

  http.put(`${API}/orders/:id/dispatch`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'orders.dispatch');
    if (user instanceof Response) return user;
    const state = db();
    const o = state.orders.find((x) => x.id === Number(params.id));
    const d = o ? state.distributors.find((x) => x.id === o.distributorId) : undefined;
    if (!o || !d || !mayDispatch(user, o.routeId)) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = dispatchInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    if (!(DISPATCHABLE_STATUSES as readonly string[]).includes(o.status))
      return fail(409, 'INVALID_STATUS_TRANSITION', 'Only confirmed orders not yet delivered');
    if (dispatchLocked(user, o))
      return fail(409, 'DISPATCH_LOCKED', 'Dispatched: only an administrator can change it now');
    if (v.version !== o.version) return fail(409, 'VERSION_CONFLICT', 'Changed elsewhere');
    const fields = v.lines
      .map((entry, i) => ({ entry, i }))
      .filter(({ entry }) => !o.lines.some((l) => l.id === entry.lineId))
      .map(({ i }) => ({ path: `lines.${i}.lineId`, code: 'validation.required' }));
    if (fields.length) return invalidFields(fields);
    // DEC-071: what is already on dispatch slips cannot be taken off the load here.
    const slipped = slippedOf(o);
    const below = v.lines.flatMap((entry, i) => {
      const on = slipped.get(entry.lineId) ?? 0;
      return entry.dispatchedQuantity < on
        ? [
            {
              path: `lines.${i}.dispatchedQuantity`,
              code: 'validation.belowSlips',
              params: { count: on },
            },
          ]
        : [];
    });
    if (below.length) return invalidFields(below);

    const sent = new Map(v.lines.map((l) => [l.lineId, l.dispatchedQuantity]));
    const changed = o.lines.some(
      (l) => (sent.get(l.id) ?? l.dispatchedQuantity ?? l.quantity) !== l.quantity,
    );
    // Sending anything other than the order needs a reason, kept in the history (DEC-048).
    if (changed && !v.reason)
      return invalidFields([{ path: 'reason', code: 'validation.required' }]);

    const before = Object.fromEntries(
      o.lines.map((l) => [l.id, l.dispatchedQuantity ?? l.quantity]),
    );
    const diff: Record<string, [number, number]> = {};
    for (const l of o.lines) {
      const qty = sent.get(l.id);
      if (qty === undefined) continue;
      const was = l.dispatchedQuantity ?? l.quantity;
      if (qty !== was) diff[String(l.productId)] = [was, qty];
      // Stored only when it differs from the order, so "as ordered" stays null.
      l.dispatchedQuantity = qty === l.quantity ? null : qty;
    }
    const now = new Date().toISOString();
    if (Object.keys(diff).length) {
      o.version += 1;
      o.updatedAt = now;
      o.history.push({
        id: nextId(state.orders.flatMap((x) => x.history)),
        fromStatus: o.status,
        toStatus: o.status,
        revision: o.revision,
        actorName: user.fullName,
        actorType: 'USER',
        reason: v.reason ?? null,
        diff,
        event: 'DISPATCH_CHANGED',
        createdAt: now,
      });
      audit(user, 'order.dispatch_quantities', 'order', o.id, before, {
        ...Object.fromEntries(o.lines.map((l) => [l.id, l.dispatchedQuantity ?? l.quantity])),
        reason: v.reason ?? null,
      });
      notifyDispatchChange(o, {
        extraUnits: o.lines.reduce((n, l) => n + extraQuantity(l), 0),
        extra: fromPaise(extraSupplyCharge(o.lines)),
        shortUnits: o.lines.reduce((n, l) => n + shortQuantity(l), 0),
        credit: fromPaise(shortSupplyCredit(o.lines)),
        reason: v.reason ?? '',
      });
    }

    if (v.markDispatched && o.status !== 'DISPATCHED') {
      // From Confirmed the order passes through Processing (WORKFLOWS.md §4).
      if (o.status === 'CONFIRMED') {
        const code = applyAction(user, o, 'START_PROCESSING');
        if (code) return fail(409, code, 'Not allowed');
      }
      const code = applyAction(user, o, 'DISPATCH');
      if (code) return fail(409, code, 'Not allowed');
    }
    persist();
    return ok(toDispatchOrder(o));
  }),
];

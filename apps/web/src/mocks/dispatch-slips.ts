/**
 * Dispatch slips in the demo (DEC-071), as the API: the dispatcher loads part
 * or all of what is sent onto a vehicle, one numbered slip (DS/26-27/0001)
 * per vehicle; a slip can be cancelled with a reason. The distributor sees the
 * slips in force on the order.
 */
import { http } from 'msw';
import {
  DISPATCHABLE_STATUSES,
  cancelDispatchSlipSchema,
  signDispatchSlipSchema,
  dispatchSlipInputSchema,
  type DispatchSlip,
  type FieldError,
} from '@dms/contracts';
import { businessDateOf, dispatchSlipNumber, financialYear } from '@dms/domain';
import type { MockUser } from './data';
import { notifyDispatchSlip } from './notifications';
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
import { audit, db, permissionsOf, persist } from './store';

/** DEC-073: a dispatched order is fixed for the dispatcher; administrators may still change it. */
export const dispatchLocked = (user: MockUser, o: StoredOrder) =>
  o.status === 'DISPATCHED' && !permissionsOf(user).includes('orders.dispatched.edit');
const locked = () =>
  fail(409, 'DISPATCH_LOCKED', 'Dispatched: only an administrator can change it now');

/** An order's slips as the API gives them (no prices). */
export function slipsOf(o: StoredOrder): DispatchSlip[] {
  const state = db();
  const d = state.distributors.find((x) => x.id === o.distributorId);
  const r = state.routes.find((x) => x.id === o.routeId);
  return (o.dispatchSlips ?? []).map((s) => ({
    id: s.id,
    slipNumber: s.slipNumber,
    orderId: o.id,
    orderNumber: o.orderNumber,
    deliveryDate: o.deliveryDate,
    distributor: { id: o.distributorId, code: d?.code ?? '', name: d?.firmName ?? '' },
    route: r ? { id: r.id, code: r.code, name: r.nameEn } : null,
    transporterName: s.transporterName,
    vehicleNo: s.vehicleNo,
    status: s.status,
    issuedAt: s.issuedAt,
    issuedBy: s.issuedBy,
    cancelReason: s.cancelReason,
    cancelledAt: s.cancelledAt,
    cancelledBy: s.cancelledBy,
    driverSignature: s.driverSignature ?? null,
    driverSignedAt: s.driverSignedAt ?? null,
    dispatcherSignature: s.dispatcherSignature ?? null,
    dispatcherSignedAt: s.dispatcherSignedAt ?? null,
    dispatcherSignedBy: s.dispatcherSignedBy ?? null,
    lines: s.items.flatMap((it) => {
      const l = o.lines.find((x) => x.id === it.lineId);
      const p = l && state.products.find((x) => x.id === l.productId);
      if (!l || !p || it.quantity === 0) return [];
      const uom = state.uom.find((u) => u.id === p.uomId)?.code ?? '';
      return [
        {
          lineId: l.id,
          productId: p.id,
          sku: p.sku,
          nameEn: p.nameEn,
          nameHi: p.nameHi ?? null,
          packLabel: packLabelOf(p, uom),
          categoryName: state.categories.find((c) => c.id === p.categoryId)?.nameEn ?? '',
          sortOrder: p.sortOrder,
          unitsPerCrate: p.unitsPerCrate ?? null,
          quantity: it.quantity,
        },
      ];
    }),
  }));
}

/** Pieces of each order line on slips in force. */
export function slippedOf(o: StoredOrder) {
  const map = new Map<number, number>();
  for (const s of o.dispatchSlips ?? [])
    if (s.status === 'ISSUED')
      for (const it of s.items) map.set(it.lineId, (map.get(it.lineId) ?? 0) + it.quantity);
  return map;
}

function mayDispatch(user: MockUser, routeId: number) {
  return user.routeIds.length === 0 || user.routeIds.includes(routeId);
}

function nextSlipNumber() {
  const state = db();
  const date = businessDateOf(new Date());
  const fy = financialYear(date);
  state.slipCounters ??= {};
  state.slipCounters[fy] = (state.slipCounters[fy] ?? 0) + 1;
  return dispatchSlipNumber(date, state.slipCounters[fy]!);
}

export const dispatchSlipHandlers = [
  http.post(`${API}/orders/:id/dispatch-slips`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'orders.dispatch');
    if (user instanceof Response) return user;
    const o = db().orders.find((x) => x.id === Number(params.id));
    if (!o || !mayDispatch(user, o.routeId)) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = dispatchSlipInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    if (!(DISPATCHABLE_STATUSES as readonly string[]).includes(o.status))
      return fail(409, 'INVALID_STATUS_TRANSITION', 'Only confirmed orders not yet delivered');
    if (dispatchLocked(user, o)) return locked();
    const slipped = slippedOf(o);
    const fields: FieldError[] = [];
    const items = v.lines.flatMap((entry, i) => {
      const l = o.lines.find((x) => x.id === entry.lineId);
      if (!l) {
        fields.push({ path: `lines.${i}.lineId`, code: 'validation.required' });
        return [];
      }
      const left = (l.dispatchedQuantity ?? l.quantity) - (slipped.get(l.id) ?? 0);
      if (entry.quantity > left)
        fields.push({
          path: `lines.${i}.quantity`,
          code: 'validation.slipExceeds',
          params: { left: Math.max(0, left) },
        });
      return entry.quantity > 0 ? [{ lineId: l.id, quantity: entry.quantity }] : [];
    });
    if (!fields.length && items.length === 0)
      fields.push({ path: 'lines', code: 'validation.slipEmpty' });
    if (fields.length) return invalidFields(fields);
    const all = db().orders.flatMap((x) => x.dispatchSlips ?? []);
    const slip = {
      id: all.reduce((n, s) => Math.max(n, s.id), 0) + 1,
      slipNumber: nextSlipNumber(),
      transporterName: v.transporterName,
      vehicleNo: v.vehicleNo,
      status: 'ISSUED' as const,
      issuedAt: new Date().toISOString(),
      issuedBy: user.fullName,
      cancelReason: null,
      cancelledAt: null,
      cancelledBy: null,
      items,
    };
    (o.dispatchSlips ??= []).push(slip);
    o.updatedAt = slip.issuedAt;
    const issued = slipsOf(o).find((x) => x.id === slip.id)!;
    audit(user, 'order.dispatch_slip_issued', 'order', o.id, null, {
      slip: slip.slipNumber,
      vehicleNo: slip.vehicleNo,
    });
    notifyDispatchSlip(o, {
      slip: slip.slipNumber,
      vehicle: slip.vehicleNo,
      transporter: slip.transporterName,
      crates: issued.lines.reduce(
        (n, l) => n + (l.unitsPerCrate ? Math.ceil(l.quantity / l.unitsPerCrate) : 0),
        0,
      ),
    });
    persist();
    return ok(issued, 201);
  }),

  http.post(`${API}/orders/:id/dispatch-slips/:slipId/cancel`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'orders.dispatch');
    if (user instanceof Response) return user;
    const o = db().orders.find((x) => x.id === Number(params.id));
    if (!o || !mayDispatch(user, o.routeId)) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = cancelDispatchSlipSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const slip = o.dispatchSlips?.find((x) => x.id === Number(params.slipId));
    if (!slip) return fail(404, 'NOT_FOUND', 'Not found');
    if (slip.status !== 'ISSUED' || o.status === 'DELIVERED' || o.acceptance)
      return fail(
        409,
        'INVALID_STATUS_TRANSITION',
        'Only issued slips of orders not yet delivered',
      );
    if (dispatchLocked(user, o)) return locked();
    slip.status = 'CANCELLED';
    slip.cancelReason = parsed.data.reason;
    slip.cancelledAt = new Date().toISOString();
    slip.cancelledBy = user.fullName;
    o.updatedAt = slip.cancelledAt;
    audit(
      user,
      'order.dispatch_slip_cancelled',
      'order',
      o.id,
      { slip: slip.slipNumber },
      {
        slip: slip.slipNumber,
        reason: parsed.data.reason,
      },
    );
    persist();
    return ok(slipsOf(o).find((x) => x.id === slip.id));
  }),

  // DEC-072: the driver signs on the dispatcher's phone; signing again replaces it.
  http.put(`${API}/orders/:id/dispatch-slips/:slipId/signature`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'orders.dispatch');
    if (user instanceof Response) return user;
    const o = db().orders.find((x) => x.id === Number(params.id));
    if (!o || !mayDispatch(user, o.routeId)) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = signDispatchSlipSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const slip = o.dispatchSlips?.find((x) => x.id === Number(params.slipId));
    if (!slip) return fail(404, 'NOT_FOUND', 'Not found');
    if (slip.status !== 'ISSUED' || o.status === 'DELIVERED' || o.acceptance)
      return fail(
        409,
        'INVALID_STATUS_TRANSITION',
        'Only issued slips of orders not yet delivered',
      );
    const driver = parsed.data.signer === 'DRIVER';
    const before = Boolean(driver ? slip.driverSignature : slip.dispatcherSignature);
    // A signature still missing when the order went out can be added; replacing one is locked.
    if (before && dispatchLocked(user, o)) return locked();
    const now = new Date().toISOString();
    if (driver) {
      slip.driverSignature = parsed.data.signature;
      slip.driverSignedAt = now;
    } else {
      slip.dispatcherSignature = parsed.data.signature;
      slip.dispatcherSignedAt = now;
      slip.dispatcherSignedBy = user.fullName;
    }
    o.updatedAt = now;
    audit(
      user,
      'order.dispatch_slip_signed',
      'order',
      o.id,
      { slip: slip.slipNumber, signer: parsed.data.signer, signed: before },
      {
        slip: slip.slipNumber,
        signer: parsed.data.signer,
        signed: true,
        name: driver ? slip.transporterName : user.fullName,
      },
    );
    persist();
    return ok(slipsOf(o).find((x) => x.id === slip.id));
  }),
];

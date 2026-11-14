/**
 * Order windows for staff (DEC-057): the window distributors are ordering in
 * now, who has and has not ordered for it, and keeping one distributor's
 * window open past the 15:30 cutoff until a chosen time (orders.override),
 * or closing that again. The distributor is told, and their app counts down
 * to the new closing time. Validated with the same Zod contracts as the API.
 */
import { http } from 'msw';
import { windowExtensionInputSchema, type WindowExtension } from '@dms/contracts';
import { addDays, istInstant, nextOrderWindow } from '@dms/domain';
import type { MockUser } from './data';
import type { StoredWindowExtension } from './orders-data';
import { cycleOf, ruleOf, slotHolder, sweepOrders, windowOf } from './orders-handlers';
import { notifyWindowOpened } from './notifications';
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
import { audit, db, nextId, persist } from './store';

const inScope = (user: MockUser, routeId: number | null) =>
  user.routeIds.length === 0 || (routeId !== null && user.routeIds.includes(routeId));

function decorate(x: StoredWindowExtension): WindowExtension {
  const d = db().distributors.find((y) => y.id === x.distributorId);
  return { ...x, distributorName: d?.firmName ?? '', distributorCode: d?.code ?? null };
}

/** The first active cycle (one morning cycle since DEC-057). */
const mainCycle = () =>
  db()
    .deliveryCycles.filter((c) => c.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder)[0];

export const windowHandlers = [
  http.get(`${API}/order-windows`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'orders.view');
    if (user instanceof Response) return user;
    sweepOrders();
    const cycle = mainCycle();
    if (!cycle) return ok({ window: null, distributors: [], extensions: [] });
    const url = new URL(request.url);
    // The window that matters now (open, or the next to open), unless a date is asked for.
    const next = nextOrderWindow({ now: new Date(), rule: ruleOf(cycle), horizonDays: 7 });
    // After the cutoff (next window not yet open) the dairy still deals with the date that closed.
    let date = url.searchParams.get('deliveryDate') ?? next?.window.deliveryDate ?? null;
    if (!url.searchParams.get('deliveryDate') && next?.state === 'NOT_YET_OPEN') {
      const before = addDays(next.window.deliveryDate, -1);
      if (Date.now() >= windowOf(0, before, cycle).cutoffAt.getTime()) date = before;
    }
    if (!date) return ok({ window: null, distributors: [], extensions: [] });
    const base = windowOf(0, date, cycle);
    const now = Date.now();
    const distributors = db()
      .distributors.filter(
        (d) => d.status === 'ACTIVE' && d.primaryRouteId && inScope(user, d.primaryRouteId),
      )
      .map((d) => {
        const o = slotHolder(d.id, date, cycle.code, d.primaryRouteId!);
        const w = windowOf(d.id, date, cycle);
        const ext = db()
          .windowExtensions.filter(
            (x) => x.distributorId === d.id && x.deliveryDate === date && !x.revokedAt,
          )
          .sort((a, b) => b.until.localeCompare(a.until))[0];
        return {
          id: d.id,
          code: d.code,
          firmName: d.firmName,
          routeId: d.primaryRouteId,
          ordered: !!o && o.status !== 'DRAFT',
          orderId: o?.id ?? null,
          orderStatus: o?.status ?? null,
          closesAt: w.closesAt.toISOString(),
          open: now >= w.opensAt.getTime() && now < w.closesAt.getTime(),
          extension: ext ? decorate(ext) : null,
        };
      })
      .sort(
        (a, b) => Number(a.ordered) - Number(b.ordered) || a.firmName.localeCompare(b.firmName),
      );
    return ok({
      window: {
        deliveryDate: date,
        cycleCode: cycle.code,
        opensAt: base.opensAt.toISOString(),
        cutoffAt: base.cutoffAt.toISOString(),
        closesAt: base.cutoffAt.toISOString(),
        state:
          now < base.opensAt.getTime()
            ? 'NOT_YET_OPEN'
            : now < base.cutoffAt.getTime()
              ? 'OPEN'
              : 'CLOSED',
        extended: false,
      },
      distributors,
      extensions: db()
        .windowExtensions.filter((x) => x.deliveryDate >= addDays(date, -7))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(decorate),
    });
  }),

  http.post(`${API}/order-windows`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'orders.override');
    if (user instanceof Response) return user;
    const parsed = windowExtensionInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    const d = db().distributors.find((x) => x.id === v.distributorId);
    if (!d || d.status !== 'ACTIVE' || !inScope(user, d.primaryRouteId))
      return fail(404, 'NOT_FOUND', 'Not found');
    const cycle = cycleOf(v.cycleCode);
    if (!cycle?.isActive)
      return invalidFields([{ path: 'cycleCode', code: 'validation.required' }]);
    const base = windowOf(0, v.deliveryDate, cycle);
    const until = Date.parse(v.until);
    // Later than the cutoff and than now, and before the delivery day begins (dispatch).
    if (until <= base.cutoffAt.getTime() || until <= Date.now())
      return invalidFields([{ path: 'until', code: 'validation.afterCutoff' }]);
    if (until > istInstant(v.deliveryDate, '00:00').getTime())
      return invalidFields([{ path: 'until', code: 'validation.beforeDelivery' }]);
    const state = db();
    const at = new Date().toISOString();
    // A new time replaces the one given before for the same delivery.
    for (const x of state.windowExtensions)
      if (
        x.distributorId === d.id &&
        x.deliveryDate === v.deliveryDate &&
        x.cycleCode === cycle.code &&
        !x.revokedAt
      )
        x.revokedAt = at;
    const created: StoredWindowExtension = {
      id: nextId(state.windowExtensions),
      distributorId: d.id,
      deliveryDate: v.deliveryDate,
      cycleCode: cycle.code,
      until: new Date(until).toISOString(),
      reason: v.reason,
      createdBy: user.fullName,
      createdAt: at,
      revokedAt: null,
    };
    state.windowExtensions.push(created);
    audit(user, 'order_window.extend', 'distributor', d.id, null, {
      deliveryDate: created.deliveryDate,
      until: created.until,
      reason: created.reason,
    });
    notifyWindowOpened(d.id, created.until, created.deliveryDate);
    persist();
    return ok(decorate(created), 201);
  }),

  http.post(`${API}/order-windows/:id/revoke`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'orders.override');
    if (user instanceof Response) return user;
    const x = db().windowExtensions.find((y) => y.id === Number(params.id));
    const d = x ? db().distributors.find((y) => y.id === x.distributorId) : undefined;
    if (!x || !d || !inScope(user, d.primaryRouteId)) return fail(404, 'NOT_FOUND', 'Not found');
    if (x.revokedAt) return fail(422, 'INVALID_STATUS_TRANSITION', 'Already closed');
    x.revokedAt = new Date().toISOString();
    audit(user, 'order_window.close', 'distributor', d.id, { until: x.until }, null);
    persist();
    return ok(decorate(x));
  }),
];

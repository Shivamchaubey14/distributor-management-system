/**
 * Orders over HTTP (API_SPECIFICATION §2 Orders; milestone 3.6a). The same
 * paths serve distributors and staff where the demo did (/orders, /orders/:id,
 * PUT /orders/:id), the caller's type choosing the behaviour. Every request
 * first runs the cutoff sweep, as the demo did.
 */
import type { Request, RequestHandler, Router } from 'express';
import {
  acceptOnBehalfSchema,
  bulkTransitionSchema,
  cancelDispatchSlipSchema,
  signDispatchSlipSchema,
  cancelOrderSchema,
  createOrderSchema,
  dispatchInputSchema,
  dispatchQuerySchema,
  dispatchSlipInputSchema,
  idSchema,
  onBehalfOrderSchema,
  orderListQuerySchema,
  reasonSchema,
  staffTransitionSchema,
  submitDraftSchema,
  updateOrderSchema,
  windowExtensionInputSchema,
  DISPATCHABLE_STATUSES,
  type Permission,
} from '@dms/contracts';
import {
  addDays,
  awaitsAcceptance,
  businessDateOf,
  canAcceptDelivery,
  dispatchSlipNumber,
  financialYear,
  evaluateOrderAction,
  extraQuantity,
  extraSupplyCharge,
  fromPaise,
  istInstant,
  lineTotal,
  shortQuantity,
  shortSupplyCredit,
  toPaise,
  type OrderAction,
  type OrderStatus,
} from '@dms/domain';
import { z } from 'zod';
import { audit, requestOrigin } from '../../core/audit';
import type { Db } from '../../core/db';
import { AppError, conflict, forbidden, invalidFields, notFound } from '../../core/http/errors';
import { created, ok, page } from '../../core/http/respond';
import { defineRoutes, type RouteDeclaration } from '../../core/http/routes';
import { idempotent } from '../../core/idempotency';
import { loginsOf, notify } from '../../core/notify';
import { nextNumber } from '../../core/numbers';
import type { FileStore } from '../../core/storage';
import { Prisma } from '../../generated/prisma/client';
import { principalOf } from '../auth/middleware';
import type { LoadedPrincipal } from '../auth/principal';
import { packOf, priceListVersion, resolvedPrices } from '../catalogue/pricing';
import { catalogueFor } from '../catalogue/products';
import {
  acceptedForYouText,
  balanceDueText,
  creditedText,
  dispatchChangeText,
  dispatchSlipText,
  orderText,
  windowOpenedText,
} from './messages';
import {
  acceptOrder,
  applyAction,
  asDate,
  dateOf,
  headerTotals,
  historyRow,
  lineDiff,
  lineOf,
  nextOrderNumber,
  notifyShortSupply,
  orderInclude,
  orderMessageOf,
  paymentStates,
  priceLines,
  replaceLines,
  slippedQuantities,
  slipsOf,
  slotHolder,
  reopenedForChange,
  sweepOrders,
  toDetail,
  toSummary,
  type Actor,
  type OrderRow,
} from './service';
import { loadOrdering, type Ordering } from './windows';

const ACTION_PERMISSION: Record<string, Permission> = {
  CONFIRM: 'orders.confirm',
  REJECT: 'orders.reject',
  START_PROCESSING: 'orders.fulfil',
  DISPATCH: 'orders.fulfil',
  DELIVER: 'orders.fulfil',
  CANCEL: 'orders.fulfil',
};

const actorOf = (p: LoadedPrincipal): Actor => ({
  userId: p.userId,
  name: p.fullName,
  type: 'USER',
});
const failOn = (code: string, message = 'Not allowed'): never => {
  if (code === 'REASON_REQUIRED')
    throw invalidFields([{ path: 'reason', code: 'validation.required' }]);
  if (code === 'VERSION_CONFLICT') throw conflict('VERSION_CONFLICT', 'Changed elsewhere');
  throw new AppError(
    code === 'CUTOFF_PASSED' || code === 'CUTOFF_NOT_REACHED' ? 422 : 409,
    code as never,
    message,
  );
};
/** A unique-index clash (the slot key, the order number) answers as a taken slot. */
const isUniqueClash = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

export function orderRoutes(db: Db, files: FileStore, authenticate: RequestHandler) {
  const orders = defineRoutes('/orders', authenticate);
  const windows = defineRoutes('/order-windows', authenticate);
  const dispatch = defineRoutes('/dispatch', authenticate);

  /** The ordering rules now, after the cutoff sweep. */
  async function ordering(): Promise<Ordering> {
    const o = await loadOrdering(db);
    await sweepOrders(db, o);
    return o;
  }

  const load = (where: Prisma.OrderWhereInput) =>
    db.order.findFirst({ where, include: orderInclude });
  const reload = (id: number) =>
    db.order.findUniqueOrThrow({ where: { id }, include: orderInclude });

  /** The signed-in active distributor. */
  function distributorOf(req: Request) {
    const p = principalOf(req);
    const d = p.distributor;
    if (p.userType !== 'DISTRIBUTOR' || !d || d.status !== 'ACTIVE')
      throw forbidden('Distributors only');
    return { p, d };
  }
  function staffOf(req: Request) {
    const p = principalOf(req);
    if (p.userType !== 'STAFF') throw forbidden('Staff only');
    return p;
  }
  const idOf = (raw: unknown) => {
    const id = Number(raw);
    if (!Number.isInteger(id) || id < 1) throw notFound();
    return id;
  };
  /** A distributor's own order (another's answers 404, NFR-SEC-03). */
  async function ownOrder(req: Request) {
    const { d } = distributorOf(req);
    const o = await load({ id: idOf(req.params.id), distributorId: d.id });
    if (!o) throw notFound();
    return o;
  }
  /** An order a staff member may see: on their routes, not a draft. */
  async function staffOrder(req: Request, p: LoadedPrincipal) {
    const o = await load({
      id: idOf(req.params.id),
      status: { not: 'DRAFT' },
      ...(p.routeIds.length ? { routeId: { in: p.routeIds } } : {}),
    });
    if (!o) throw notFound();
    return o;
  }
  async function detail(
    o: OrderRow,
    actor: 'DISTRIBUTOR' | 'STAFF',
    ord: Ordering,
    p: LoadedPrincipal,
  ) {
    const pays = await paymentStates(db, [o.distributorId]);
    return toDetail(o, actor, ord, pays, p.permissions);
  }

  /** Delivered orders still to be accepted (D-14). */
  const awaiting = (distributorId: number) =>
    db.order
      .findMany({
        where: { distributorId, status: { in: ['DISPATCHED', 'DELIVERED'] }, acceptedAt: null },
        orderBy: { deliveryDate: 'asc' },
        include: {
          deliveryCycle: { select: { code: true } },
          dispatchSlips: {
            where: { status: 'ISSUED' },
            orderBy: { id: 'asc' },
            select: { slipNumber: true, vehicleNo: true },
          },
        },
      })
      .then((rows) => rows.filter((o) => awaitsAcceptance({ status: o.status, acceptedAt: null })));

  async function acceptanceBlock(distributorId: number) {
    const waiting = await awaiting(distributorId);
    if (waiting.length)
      throw conflict('DELIVERY_NOT_ACCEPTED', 'Accept earlier deliveries first', {
        orders: waiting.map((o) => ({ orderId: o.id, orderNumber: o.orderNumber })),
      });
  }

  async function tellDistributor(
    o: { id: number; distributorId: number },
    type: string,
    text: Parameters<typeof notify>[3],
  ) {
    await notify(db, await loginsOf(db, o.distributorId), type, text, 'order', o.id);
  }

  // Lists and filters -------------------------------------------------------------
  function listWhere(req: Request, base: Prisma.OrderWhereInput) {
    const q = orderListQuerySchema.parse(req.query);
    const where: Prisma.OrderWhereInput = {
      ...base,
      ...(q.status?.length ? { status: { in: q.status } } : {}),
      ...(q.deliveryCycle ? { deliveryCycle: { code: q.deliveryCycle } } : {}),
      ...(q.deliveryDateFrom || q.deliveryDateTo
        ? {
            deliveryDate: {
              ...(q.deliveryDateFrom ? { gte: asDate(q.deliveryDateFrom) } : {}),
              ...(q.deliveryDateTo ? { lte: asDate(q.deliveryDateTo) } : {}),
            },
          }
        : {}),
      ...(q.routeId ? { routeId: q.routeId } : {}),
      ...(q.distributorId && !base.distributorId ? { distributorId: q.distributorId } : {}),
      ...(q.productId ? { items: { some: { productId: q.productId } } } : {}),
      ...(q.q ? { orderNumber: { contains: q.q } } : {}),
    };
    return { q, where };
  }

  orders.get('/', ['orders.view'], async (req, res) => {
    await ordering();
    const p = principalOf(req);
    const base: Prisma.OrderWhereInput =
      p.userType === 'DISTRIBUTOR'
        ? { distributorId: distributorOf(req).d.id }
        : {
            status: { not: 'DRAFT' },
            ...(p.routeIds.length ? { routeId: { in: p.routeIds } } : {}),
          };
    const { q, where } = listWhere(req, base);
    const [rows, total] = await Promise.all([
      db.order.findMany({
        where,
        include: orderInclude,
        orderBy: [{ deliveryDate: 'desc' }, { deliveryCycleId: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      db.order.count({ where }),
    ]);
    const pays = await paymentStates(
      db,
      rows.map((o) => o.distributorId),
    );
    page(
      res,
      rows.map((o) => toSummary(o, pays)),
      { page: q.page, pageSize: q.pageSize, total },
    );
  });

  // Distributor: slots, create, change, submit, accept, cancel, delete --------------
  orders.get('/slots', ['orders.create'], async (req, res) => {
    const ord = await ordering();
    const { d } = distributorOf(req);
    const routes = await db.distributorRoute.findMany({
      where: { distributorId: d.id },
      include: { route: true },
    });
    const primary = d.primaryRoute?.id ?? null;
    const holders = await db.order.findMany({
      where: {
        distributorId: d.id,
        status: { notIn: ['CANCELLED', 'REJECTED'] },
        deliveryDate: { gte: asDate(ord.today) },
      },
    });
    const waiting = await awaiting(d.id);
    ok(res, {
      now: ord.now.toISOString(),
      awaitingAcceptance: waiting.map((o) => ({
        orderId: o.id,
        orderNumber: o.orderNumber,
        deliveryDate: dateOf(o.deliveryDate),
        cycleCode: o.deliveryCycle.code,
        vehicles: o.dispatchSlips,
      })),
      routes: routes.map((r) => ({
        id: r.routeId,
        code: r.route.code,
        name: r.route.nameEn,
        isPrimary: r.routeId === primary,
      })),
      window: ord.mainCycle ? ord.currentWindow(d.id, ord.mainCycle, primary) : null,
      cycles: ord.activeCycles.map((c) => ({
        code: c.code,
        nameEn: c.nameEn,
        nameHi: c.nameHi,
        dates: ord.openDates(c, primary, d.id).map((date) => ({
          deliveryDate: date,
          cutoffAt: ord.windowOf(d.id, date, c).closesAt.toISOString(),
          existingOrders: routes.flatMap((r) => {
            const o = holders.find(
              (x) =>
                x.routeId === r.routeId &&
                x.deliveryCycleId === c.id &&
                dateOf(x.deliveryDate) === date,
            );
            return o ? [{ routeId: r.routeId, orderId: o.id, status: o.status }] : [];
          }),
        })),
      })),
    });
  });

  orders.get('/demand-sheet', ['orders.view'], async (req, res) => {
    const ord = await ordering();
    const p = staffOf(req);
    const q = z
      .object({
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        cycle: z.string().max(20).optional(),
        routeId: idSchema.optional(),
        distributorId: idSchema.optional(),
      })
      .parse(req.query);
    const date = q.date ?? addDays(ord.today, 1);
    const cycle = ord.cycleOf(q.cycle ?? 'AM');
    ok(
      res,
      await demandSheet(
        db,
        p,
        date,
        cycle?.id ?? -1,
        q.cycle ?? 'AM',
        q.routeId ?? null,
        q.distributorId ?? null,
      ),
    );
  });

  orders.post('/', ['orders.create'], async (req, res) => {
    const ord = await ordering();
    const { p, d } = distributorOf(req);
    await idempotent(db, req, res, p.userId, { required: false }, async () => {
      const v = createOrderSchema.parse(req.body);
      const assigned = await db.distributorRoute.findUnique({
        where: { distributorId_routeId: { distributorId: d.id, routeId: v.routeId } },
      });
      if (!assigned) throw new AppError(422, 'ROUTE_NOT_ASSIGNED', 'Not your route');
      const cycle = ord.cycleOf(v.deliveryCycle);
      if (!cycle?.isActive)
        throw invalidFields([{ path: 'deliveryCycle', code: 'validation.required' }]);
      if (!ord.openDates(cycle, v.routeId, d.id).includes(v.deliveryDate)) {
        const w = ord.windowOf(d.id, v.deliveryDate, cycle);
        if (Date.now() >= w.closesAt.getTime())
          throw new AppError(422, 'CUTOFF_PASSED', 'Cutoff passed', {
            cutoffAt: w.closesAt.toISOString(),
          });
        throw new AppError(422, 'DELIVERY_DATE_NOT_ALLOWED', 'Date not open');
      }
      const taken = await slotHolder(db, d.id, v.deliveryDate, cycle.id, v.routeId);
      if (taken)
        throw conflict('ORDER_SLOT_TAKEN', 'Slot taken', {
          orderId: taken.id,
          status: taken.status,
        });
      // D-14: a new order waits until earlier deliveries are accepted (a draft may still be saved).
      if (!v.asDraft) await acceptanceBlock(d.id);
      const lines = await priceLines(db, v.lines, d.id, v.routeId, v.priceListVersion);
      const status: OrderStatus = v.asDraft ? 'DRAFT' : 'SUBMITTED';
      const version = await priceListVersion(db);
      let id: number;
      try {
        id = await db.$transaction(async (tx) => {
          const o = await tx.order.create({
            data: {
              orderNumber:
                status === 'SUBMITTED'
                  ? await nextOrderNumber(tx, cycle.code, v.deliveryDate)
                  : null,
              distributorId: d.id,
              routeId: v.routeId,
              deliveryCycleId: cycle.id,
              deliveryDate: asDate(v.deliveryDate),
              status,
              priceListVersion: version,
              source: 'WEB',
              revision: 1,
              submittedAt: status === 'SUBMITTED' ? new Date() : null,
              createdById: p.userId,
              ...headerTotals(lines),
              items: { create: lines },
            },
          });
          await tx.orderStatusHistory.create({ data: historyRow(o, null, status, actorOf(p)) });
          return o.id;
        });
      } catch (e) {
        if (isUniqueClash(e)) throw conflict('ORDER_SLOT_TAKEN', 'Slot taken');
        throw e;
      }
      const o = await reload(id);
      if (status === 'SUBMITTED')
        await tellDistributor(o, 'order.submitted', orderText('SUBMITTED', orderMessageOf(o)));
      await audit(
        db,
        {
          actorUserId: p.userId,
          actorName: p.fullName,
          action: status === 'DRAFT' ? 'order.draft' : 'order.submit',
          entityType: 'order',
          entityId: o.id,
          after: {
            orderNumber: o.orderNumber,
            lines: o.items.length,
            total: o.grandTotal.toFixed(2),
          },
        },
        requestOrigin(req),
      );
      return { status: 201, data: await detail(o, 'DISTRIBUTOR', ord, p) };
    });
  });

  orders.get('/:id/repeat-cart', ['orders.create'], async (req, res) => {
    const o = await ownOrder(req);
    const products = await db.product.findMany({
      where: { id: { in: o.items.map((i) => i.productId) } },
    });
    const orderable = (id: number) => {
      const p = products.find((x) => x.id === id);
      return !!p && p.isActive && p.isAvailable && !p.deletedAt;
    };
    ok(res, {
      lines: o.items
        .filter((i) => orderable(i.productId))
        .map((i) => ({ productId: i.productId, quantity: i.quantity })),
      skippedProductIds: o.items.filter((i) => !orderable(i.productId)).map((i) => i.productId),
    });
  });

  orders.get('/:id/catalogue', ['orders.override'], async (req, res) => {
    const p = staffOf(req);
    const o = await staffOrder(req, p);
    ok(res, await catalogueFor(db, files, o.distributorId, o.routeId));
  });

  orders.get('/:id', ['orders.view'], async (req, res) => {
    const ord = await ordering();
    const p = principalOf(req);
    if (p.userType === 'DISTRIBUTOR')
      return ok(res, await detail(await ownOrder(req), 'DISTRIBUTOR', ord, p));
    ok(res, await detail(await staffOrder(req, p), 'STAFF', ord, p));
  });

  // Changing an order: a distributor before the cutoff; staff with a reason (DEC-062).
  orders.put('/:id', 'signed-in', async (req, res) => {
    const ord = await ordering();
    const p = principalOf(req);
    if (p.userType === 'DISTRIBUTOR') {
      if (!p.permissions.includes('orders.update')) throw forbidden();
      const o = await ownOrder(req);
      const v = updateOrderSchema.parse(req.body);
      if (v.version !== o.version) throw conflict('VERSION_CONFLICT', 'Changed elsewhere');
      // DEC-069: a confirmed order may be changed while the dairy keeps the window open for them.
      const reopened = reopenedForChange(o, ord);
      const decision = evaluateOrderAction('MODIFY', {
        status: o.status,
        actor: 'DISTRIBUTOR',
        beforeCutoff: ord.beforeCutoff(o),
      });
      if (!decision.ok && !reopened) failOn(decision.code);
      const lines = await priceLines(db, v.lines, o.distributorId, o.routeId, v.priceListVersion);
      const diff = lineDiff(o.items, lines);
      const version = await priceListVersion(db);
      const before = reopened
        ? (await paymentStates(db, [o.distributorId])).get(o.distributorId)?.orders.get(o.id)
        : undefined;
      await db.$transaction(async (tx) => {
        const r = await tx.order.updateMany({
          where: { id: o.id, version: o.version },
          data: {
            ...headerTotals(lines),
            priceListVersion: version,
            // FR-ORD-11: a change to a placed order is a new revision with a line diff.
            ...(o.status === 'SUBMITTED' || reopened ? { revision: { increment: 1 } } : {}),
            version: { increment: 1 },
            updatedById: p.userId,
          },
        });
        if (r.count !== 1) throw conflict('VERSION_CONFLICT', 'Changed elsewhere');
        await replaceLines(tx, o.id, lines);
        await tx.orderStatusHistory.create({
          data: historyRow(
            {
              id: o.id,
              revision: o.status === 'SUBMITTED' || reopened ? o.revision + 1 : o.revision,
            },
            o.status,
            o.status,
            actorOf(p),
            null,
            diff,
          ),
        });
      });
      await audit(
        db,
        {
          actorUserId: p.userId,
          actorName: p.fullName,
          action: reopened ? 'order.modify_reopened' : 'order.modify',
          entityType: 'order',
          entityId: o.id,
          after: { diff },
        },
        requestOrigin(req),
      );
      if (reopened && before) {
        // As DEC-060: a paid order raised leaves a balance to pay; lowered, the excess is credited.
        const after = (await paymentStates(db, [o.distributorId]))
          .get(o.distributorId)
          ?.orders.get(o.id);
        const credited = Math.max(0, (after?.credited ?? 0) - (before.credited ?? 0));
        const left = (x: typeof after) => (x ? Math.max(0, x.due - x.paid) : 0);
        const balance = before.paid > 0 && left(after) > left(before) ? left(after) : 0;
        const n = o.orderNumber ?? '';
        if (credited > 0)
          await tellDistributor(o, 'account.credit', creditedText(n, fromPaise(credited)));
        if (balance > 0)
          await tellDistributor(o, 'account.balance_due', balanceDueText(n, fromPaise(balance)));
      }
      return ok(res, await detail(await reload(o.id), 'DISTRIBUTOR', ord, p));
    }

    if (!p.permissions.includes('orders.override')) throw forbidden();
    const o = await staffOrder(req, p);
    const body = z
      .object({
        version: z.number().int(),
        lines: z.array(z.object({ productId: idSchema, quantity: z.number().int().min(1) })).min(1),
        reason: reasonSchema.optional(),
      })
      .parse(req.body);
    if (body.version !== o.version) throw conflict('VERSION_CONFLICT', 'Changed elsewhere');
    const decision = evaluateOrderAction('MODIFY', {
      status: o.status,
      actor: 'STAFF',
      beforeCutoff: ord.beforeCutoff(o),
      reason: body.reason,
    });
    if (!decision.ok) failOn(decision.code);
    const lines = await priceLines(db, body.lines, o.distributorId, o.routeId, null);
    const diff = lineDiff(o.items, lines);
    const before = (await paymentStates(db, [o.distributorId]))
      .get(o.distributorId)
      ?.orders.get(o.id);
    await db.$transaction(async (tx) => {
      const r = await tx.order.updateMany({
        where: { id: o.id, version: o.version },
        data: {
          ...headerTotals(lines),
          revision: { increment: 1 },
          version: { increment: 1 },
          overrideReason: body.reason ?? o.overrideReason,
          updatedById: p.userId,
        },
      });
      if (r.count !== 1) throw conflict('VERSION_CONFLICT', 'Changed elsewhere');
      await replaceLines(tx, o.id, lines);
      await tx.orderStatusHistory.create({
        data: historyRow(
          { id: o.id, revision: o.revision + 1 },
          o.status,
          o.status,
          actorOf(p),
          body.reason ?? null,
          diff,
        ),
      });
    });
    // DEC-060: reducing a paid order credits the excess; increasing it leaves a balance to pay.
    const after = (await paymentStates(db, [o.distributorId]))
      .get(o.distributorId)
      ?.orders.get(o.id);
    const credited = Math.max(0, (after?.credited ?? 0) - (before?.credited ?? 0));
    const left = (x: typeof after) => (x ? Math.max(0, x.due - x.paid) : 0);
    const balance = (before?.paid ?? 0) > 0 && left(after) > left(before) ? left(after) : 0;
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'order.staff_modify',
        entityType: 'order',
        entityId: o.id,
        after: {
          diff,
          reason: body.reason ?? null,
          credited: fromPaise(credited),
          balance: fromPaise(balance),
        },
      },
      requestOrigin(req),
    );
    const n = o.orderNumber ?? '';
    await tellDistributor(o, 'order.changed', orderText('CHANGED', orderMessageOf(o), body.reason));
    if (credited > 0)
      await tellDistributor(o, 'account.credit', creditedText(n, fromPaise(credited)));
    if (balance > 0)
      await tellDistributor(o, 'account.balance_due', balanceDueText(n, fromPaise(balance)));
    ok(res, await detail(await reload(o.id), 'STAFF', ord, p));
  });

  orders.post('/:id/submit', ['orders.create'], async (req, res) => {
    const ord = await ordering();
    const { p, d } = distributorOf(req);
    const o = await ownOrder(req);
    const v = submitDraftSchema.parse(req.body);
    const decision = evaluateOrderAction('SUBMIT', {
      status: o.status,
      actor: 'DISTRIBUTOR',
      beforeCutoff: ord.beforeCutoff(o),
    });
    if (!decision.ok) failOn(decision.code);
    await acceptanceBlock(d.id);
    const lines = await priceLines(
      db,
      o.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
      d.id,
      o.routeId,
      v.priceListVersion,
    );
    try {
      await db.$transaction(async (tx) => {
        const r = await tx.order.updateMany({
          where: { id: o.id, version: o.version, status: 'DRAFT' },
          data: {
            status: 'SUBMITTED',
            orderNumber: await nextOrderNumber(tx, o.deliveryCycle.code, dateOf(o.deliveryDate)),
            submittedAt: new Date(),
            priceListVersion: await priceListVersion(tx),
            version: { increment: 1 },
            ...headerTotals(lines),
          },
        });
        if (r.count !== 1) throw conflict('VERSION_CONFLICT', 'Changed elsewhere');
        await replaceLines(tx, o.id, lines);
        await tx.orderStatusHistory.create({
          data: historyRow(o, 'DRAFT', 'SUBMITTED', actorOf(p)),
        });
      });
    } catch (e) {
      if (isUniqueClash(e)) throw conflict('ORDER_SLOT_TAKEN', 'Slot taken');
      throw e;
    }
    const after = await reload(o.id);
    await tellDistributor(after, 'order.submitted', orderText('SUBMITTED', orderMessageOf(after)));
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'order.submit',
        entityType: 'order',
        entityId: o.id,
        before: { status: 'DRAFT' },
        after: { status: 'SUBMITTED', orderNumber: after.orderNumber },
      },
      requestOrigin(req),
    );
    ok(res, await detail(after, 'DISTRIBUTOR', ord, p));
  });

  orders.post('/:id/accept', ['orders.view'], async (req, res) => {
    const ord = await ordering();
    const { p } = distributorOf(req);
    const o = await ownOrder(req);
    if (!canAcceptDelivery({ status: o.status, acceptedAt: o.acceptedAt?.toISOString() ?? null }))
      throw conflict(
        'INVALID_STATUS_TRANSITION',
        'Only a dispatched or delivered order waiting to be accepted',
      );
    await acceptOrder(db, o, actorOf(p), false, null);
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'order.accept',
        entityType: 'order',
        entityId: o.id,
        after: { orderNumber: o.orderNumber },
      },
      requestOrigin(req),
    );
    ok(res, await detail(await reload(o.id), 'DISTRIBUTOR', ord, p));
  });

  orders.post('/:id/cancel', ['orders.cancel'], async (req, res) => {
    const ord = await ordering();
    const { p } = distributorOf(req);
    const o = await ownOrder(req);
    const { reason } = cancelOrderSchema.parse(req.body ?? {});
    const decision = evaluateOrderAction('CANCEL', {
      status: o.status,
      actor: 'DISTRIBUTOR',
      beforeCutoff: ord.beforeCutoff(o),
      reason,
    });
    if (!decision.ok) failOn(decision.code);
    await db.$transaction(async (tx) => {
      const r = await tx.order.updateMany({
        where: { id: o.id, version: o.version },
        data: {
          status: 'CANCELLED',
          cancelReason: reason ?? null,
          cancelledAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (r.count !== 1) throw conflict('VERSION_CONFLICT', 'Changed elsewhere');
      await tx.orderStatusHistory.create({
        data: historyRow(o, o.status, 'CANCELLED', actorOf(p), reason ?? null),
      });
    });
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'order.cancel',
        entityType: 'order',
        entityId: o.id,
        before: { status: o.status },
        after: { status: 'CANCELLED', reason: reason ?? null },
      },
      requestOrigin(req),
    );
    ok(res, await detail(await reload(o.id), 'DISTRIBUTOR', ord, p));
  });

  orders.delete('/:id', ['orders.update'], async (req, res) => {
    const ord = await ordering();
    distributorOf(req);
    const o = await ownOrder(req);
    const decision = evaluateOrderAction('DELETE_DRAFT', {
      status: o.status,
      actor: 'DISTRIBUTOR',
      beforeCutoff: ord.beforeCutoff(o),
    });
    if (!decision.ok) failOn(decision.code);
    await db.order.deleteMany({ where: { id: o.id, status: 'DRAFT' } });
    ok(res, undefined);
  });

  // Staff: transitions, bulk, on behalf, acceptance, received quantities -------------
  /** Received quantities: each line known, none above what was sent or ordered. */
  function checkReceived(
    o: OrderRow,
    lines: { lineId: number; deliveredQuantity: number }[],
    path: string,
  ) {
    const fields = lines.flatMap((entry, i) => {
      const line = o.items.find((l) => l.id === entry.lineId);
      return !line ||
        entry.deliveredQuantity > Math.max(line.quantity, line.dispatchedQuantity ?? line.quantity)
        ? [{ path: `${path}.${i}.deliveredQuantity`, code: 'validation.quantity.delivered' }]
        : [];
    });
    if (fields.length) throw invalidFields(fields);
  }

  orders.post('/:id/transitions', 'signed-in', async (req, res) => {
    const v = staffTransitionSchema.parse(req.body);
    const p = staffOf(req);
    if (!p.permissions.includes(ACTION_PERMISSION[v.action]!)) throw forbidden();
    const ord = await ordering();
    const o = await staffOrder(req, p);
    let delivered: Map<number, number> | undefined;
    if (v.action === 'DELIVER' && v.deliveredLines?.length) {
      checkReceived(o, v.deliveredLines, 'deliveredLines');
      delivered = new Map(v.deliveredLines.map((l) => [l.lineId, l.deliveredQuantity]));
      // A short delivery changes the account, so staff say why.
      const short = o.items.some(
        (l) =>
          (delivered!.get(l.id) ?? l.dispatchedQuantity ?? l.quantity) <
          (l.dispatchedQuantity ?? l.quantity),
      );
      if (short && !v.reason)
        throw invalidFields([{ path: 'reason', code: 'validation.required' }]);
    }
    const code = await applyAction(
      db,
      ord,
      o,
      v.action as OrderAction,
      actorOf(p),
      v.reason,
      delivered,
    );
    if (code) failOn(code);
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: `order.${v.action.toLowerCase()}`,
        entityType: 'order',
        entityId: o.id,
        before: { status: o.status },
        after: { reason: v.reason ?? null },
      },
      requestOrigin(req),
    );
    ok(res, await detail(await reload(o.id), 'STAFF', ord, p));
  });

  orders.post('/transitions/bulk', 'signed-in', async (req, res) => {
    const v = bulkTransitionSchema.parse(req.body);
    const p = staffOf(req);
    if (!p.permissions.includes(ACTION_PERMISSION[v.action]!)) throw forbidden();
    const ord = await ordering();
    const updated: number[] = [];
    const skipped: { id: number; code: string }[] = [];
    for (const id of v.orderIds) {
      const o = await load({
        id,
        status: { not: 'DRAFT' },
        ...(p.routeIds.length ? { routeId: { in: p.routeIds } } : {}),
      });
      if (!o) {
        skipped.push({ id, code: 'NOT_FOUND' });
        continue;
      }
      const code = await applyAction(db, ord, o, v.action as OrderAction, actorOf(p), null);
      if (code) skipped.push({ id, code });
      else updated.push(id);
    }
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: `order.bulk.${v.action.toLowerCase()}`,
        entityType: 'order',
        entityId: updated.join(',').slice(0, 40) || '-',
        after: { updated, skipped },
      },
      requestOrigin(req),
    );
    ok(res, { updated, skipped });
  });

  orders.post('/on-behalf', ['orders.override'], async (req, res) => {
    const ord = await ordering();
    const p = staffOf(req);
    await idempotent(db, req, res, p.userId, { required: false }, async () => {
      const v = onBehalfOrderSchema.parse(req.body);
      const d = await db.distributor.findFirst({
        where: { id: v.distributorId, status: 'ACTIVE', deletedAt: null },
      });
      if (!d) throw invalidFields([{ path: 'distributorId', code: 'validation.required' }]);
      const assigned = await db.distributorRoute.findUnique({
        where: { distributorId_routeId: { distributorId: d.id, routeId: v.routeId } },
      });
      if (!assigned || (p.routeIds.length && !p.routeIds.includes(v.routeId)))
        throw new AppError(422, 'ROUTE_NOT_ASSIGNED', 'Not that distributor’s route');
      const cycle = ord.cycleOf(v.deliveryCycle);
      if (!cycle?.isActive)
        throw invalidFields([{ path: 'deliveryCycle', code: 'validation.required' }]);
      const taken = await slotHolder(db, d.id, v.deliveryDate, cycle.id, v.routeId);
      if (taken)
        throw conflict('ORDER_SLOT_TAKEN', 'Slot taken', {
          orderId: taken.id,
          status: taken.status,
        });
      // Staff place at current prices; there is no client price list to compare against.
      const lines = await priceLines(db, v.lines, d.id, v.routeId, null);
      let id: number;
      try {
        id = await db.$transaction(async (tx) => {
          const o = await tx.order.create({
            data: {
              orderNumber: await nextOrderNumber(tx, cycle.code, v.deliveryDate),
              distributorId: d.id,
              routeId: v.routeId,
              deliveryCycleId: cycle.id,
              deliveryDate: asDate(v.deliveryDate),
              status: 'SUBMITTED',
              priceListVersion: await priceListVersion(tx),
              source: 'ADMIN',
              revision: 1,
              overrideReason: v.reason,
              submittedAt: new Date(),
              createdById: p.userId,
              ...headerTotals(lines),
              items: { create: lines },
            },
          });
          await tx.orderStatusHistory.create({
            data: historyRow(o, null, 'SUBMITTED', actorOf(p), v.reason),
          });
          return o.id;
        });
      } catch (e) {
        if (isUniqueClash(e)) throw conflict('ORDER_SLOT_TAKEN', 'Slot taken');
        throw e;
      }
      const o = await reload(id);
      await tellDistributor(o, 'order.submitted', orderText('SUBMITTED', orderMessageOf(o)));
      await audit(
        db,
        {
          actorUserId: p.userId,
          actorName: p.fullName,
          action: 'order.on_behalf',
          entityType: 'order',
          entityId: o.id,
          after: {
            distributorId: d.id,
            orderNumber: o.orderNumber,
            reason: v.reason,
            total: o.grandTotal.toFixed(2),
          },
        },
        requestOrigin(req),
      );
      // Placed after the cutoff, it is confirmed at once, as the cutoff job would have.
      await sweepOrders(db, ord, true);
      return { status: 201, data: await detail(await reload(id), 'STAFF', ord, p) };
    });
  });

  orders.post('/:id/accept-on-behalf', ['orders.override'], async (req, res) => {
    const ord = await ordering();
    const p = staffOf(req);
    const o = await staffOrder(req, p);
    const { reason } = acceptOnBehalfSchema.parse(req.body);
    if (!['DISPATCHED', 'DELIVERED'].includes(o.status) || o.acceptedAt)
      throw conflict('INVALID_STATUS_TRANSITION', 'Only a delivered order waiting to be accepted');
    await acceptOrder(db, o, actorOf(p), true, reason);
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'order.accept_on_behalf',
        entityType: 'order',
        entityId: o.id,
        after: { reason },
      },
      requestOrigin(req),
    );
    await tellDistributor(
      o,
      'order.accepted_for_you',
      acceptedForYouText(o.orderNumber ?? '', p.fullName, reason),
    );
    ok(res, await detail(await reload(o.id), 'STAFF', ord, p));
  });

  orders.put('/:id/delivered-quantities', ['orders.fulfil'], async (req, res) => {
    const ord = await ordering();
    const p = staffOf(req);
    const o = await staffOrder(req, p);
    if (!['DISPATCHED', 'DELIVERED'].includes(o.status))
      throw conflict('INVALID_STATUS_TRANSITION', 'Only dispatched or delivered orders');
    const v = z
      .object({
        lines: z
          .array(z.object({ lineId: idSchema, deliveredQuantity: z.number().int().min(0) }))
          .min(1),
        reason: reasonSchema,
      })
      .parse(req.body);
    checkReceived(o, v.lines, 'lines');
    const creditBefore = shortSupplyCredit(o.items.map(lineOf));
    await db.$transaction(async (tx) => {
      for (const l of v.lines)
        await tx.orderItem.update({
          where: { id: l.lineId },
          data: { deliveredQuantity: l.deliveredQuantity },
        });
      await tx.order.update({
        where: { id: o.id },
        data: { version: { increment: 1 }, updatedById: p.userId },
      });
      await tx.orderStatusHistory.create({
        data: historyRow(o, o.status, o.status, actorOf(p), v.reason),
      });
    });
    const after = await reload(o.id);
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'order.delivered_quantities',
        entityType: 'order',
        entityId: o.id,
        before: Object.fromEntries(o.items.map((l) => [l.id, l.deliveredQuantity])),
        after: {
          ...Object.fromEntries(after.items.map((l) => [l.id, l.deliveredQuantity])),
          reason: v.reason,
        },
      },
      requestOrigin(req),
    );
    if (after.status === 'DELIVERED' && shortSupplyCredit(after.items.map(lineOf)) > creditBefore)
      await notifyShortSupply(db, o.id);
    ok(res, await detail(after, 'STAFF', ord, p));
  });

  // Dispatch (DEC-048) -------------------------------------------------------------
  async function cratesOf(o: { id: number; distributorId: number }) {
    const live = await db.crateTransaction.findMany({
      where: { orderId: o.id, status: { notIn: ['CANCELLED', 'REJECTED'] } },
      include: { items: true },
    });
    const sum = (type: 'DAIRY_ISSUE' | 'DAIRY_RETURN') => {
      const map = new Map<number, number>();
      for (const t of live.filter((x) => x.txnType === type))
        for (const i of t.items)
          map.set(
            i.crateTypeId,
            (map.get(i.crateTypeId) ?? 0) + (i.verifiedQuantity ?? i.quantity),
          );
      return [...map.entries()].map(([crateTypeId, quantity]) => ({ crateTypeId, quantity }));
    };
    const held = await db.crateBalance.aggregate({
      where: { partyType: 'DISTRIBUTOR', partyId: o.distributorId },
      _sum: { balance: true },
    });
    return {
      given: sum('DAIRY_ISSUE'),
      givenNumber: live.find((t) => t.txnType === 'DAIRY_ISSUE')?.txnNumber ?? null,
      takenBack: sum('DAIRY_RETURN'),
      balance: held._sum.balance ?? 0,
    };
  }

  async function toDispatchOrder(o: OrderRow) {
    const lines = o.items.map(lineOf);
    const last = [...o.history].reverse().find((h) => h.event === 'DISPATCH_CHANGED');
    const products = await db.product.findMany({
      where: { id: { in: o.items.map((i) => i.productId) } },
      select: { id: true, crateTypeId: true },
    });
    return {
      orderId: o.id,
      orderNumber: o.orderNumber,
      status: o.status,
      version: o.version,
      distributor: {
        id: o.distributor.id,
        code: o.distributor.code ?? '',
        name: o.distributor.firmName,
      },
      route: { id: o.route.id, code: o.route.code, name: o.route.nameEn },
      lines: o.items.map((i) => ({
        lineId: i.id,
        productId: i.productId,
        sku: i.skuSnapshot,
        nameEn: i.nameEnSnapshot,
        nameHi: i.nameHiSnapshot,
        packLabel: i.packLabelSnapshot,
        unitsPerCrate: i.product.unitsPerCrate,
        crateTypeId: products.find((x) => x.id === i.productId)?.crateTypeId ?? null,
        quantity: i.quantity,
        dispatchedQuantity: i.dispatchedQuantity,
        unitPrice: i.unitPrice.toFixed(2),
      })),
      extraSupplyCharge: fromPaise(extraSupplyCharge(lines)),
      shortSupplyCredit: fromPaise(shortSupplyCredit(lines)),
      changeReason: last?.reason ?? null,
      crates: await cratesOf(o),
      // DEC-071: the vehicles it goes out on.
      slips: slipsOf(o),
    };
  }

  dispatch.get('/', ['orders.dispatch'], async (req, res) => {
    await ordering();
    const p = principalOf(req);
    const q = dispatchQuerySchema.parse(req.query);
    const where: Prisma.OrderWhereInput = {
      deliveryDate: asDate(q.date),
      deliveryCycle: { code: q.cycle },
      ...(p.routeIds.length ? { routeId: { in: p.routeIds } } : {}),
      ...(q.routeId ? { routeId: q.routeId } : {}),
    };
    if (q.routeId && p.routeIds.length && !p.routeIds.includes(q.routeId)) where.routeId = -1;
    const rows = await db.order.findMany({ where, include: orderInclude });
    const routes = await db.route.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        ...(p.routeIds.length ? { id: { in: p.routeIds } } : {}),
      },
      orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }],
    });
    const dispatchable = [...(DISPATCHABLE_STATUSES as readonly OrderStatus[]), 'DELIVERED'];
    const byRoute = (a: { route: { name: string }; distributor: { name: string } }, b: typeof a) =>
      a.route.name.localeCompare(b.route.name) ||
      a.distributor.name.localeCompare(b.distributor.name);
    ok(res, {
      deliveryDate: q.date,
      deliveryCycle: q.cycle,
      routes: routes.map((r) => ({ id: r.id, code: r.code, name: r.nameEn })),
      orders: (
        await Promise.all(rows.filter((o) => dispatchable.includes(o.status)).map(toDispatchOrder))
      ).sort(byRoute),
      waiting: rows
        .filter((o) => o.status === 'SUBMITTED')
        .map((o) => ({
          orderId: o.id,
          orderNumber: o.orderNumber,
          distributor: {
            id: o.distributor.id,
            code: o.distributor.code ?? '',
            name: o.distributor.firmName,
          },
          route: { id: o.route.id, code: o.route.code, name: o.route.nameEn },
        })),
    });
  });

  orders.put('/:id/dispatch', ['orders.dispatch'], async (req, res) => {
    const ord = await ordering();
    const p = principalOf(req);
    const o = await load({
      id: idOf(req.params.id),
      ...(p.routeIds.length ? { routeId: { in: p.routeIds } } : {}),
    });
    if (!o) throw notFound();
    const v = dispatchInputSchema.parse(req.body);
    if (!(DISPATCHABLE_STATUSES as readonly string[]).includes(o.status))
      throw conflict('INVALID_STATUS_TRANSITION', 'Only confirmed orders not yet delivered');
    if (dispatchLocked(p, o)) throw conflict('DISPATCH_LOCKED', LOCKED);
    if (v.version !== o.version) throw conflict('VERSION_CONFLICT', 'Changed elsewhere');
    const unknown = v.lines.flatMap((entry, i) =>
      o.items.some((l) => l.id === entry.lineId)
        ? []
        : [{ path: `lines.${i}.lineId`, code: 'validation.required' }],
    );
    if (unknown.length) throw invalidFields(unknown);
    // DEC-071: what is already on dispatch slips cannot be taken off the load here.
    const slipped = await slippedQuantities(db, o.id);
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
    if (below.length) throw invalidFields(below);
    const sent = new Map(v.lines.map((l) => [l.lineId, l.dispatchedQuantity]));
    // Sending anything other than the order needs a reason, kept in the history (DEC-048).
    const changed = o.items.some(
      (l) => (sent.get(l.id) ?? l.dispatchedQuantity ?? l.quantity) !== l.quantity,
    );
    if (changed && !v.reason)
      throw invalidFields([{ path: 'reason', code: 'validation.required' }]);
    const diff: Record<string, [number, number]> = {};
    for (const l of o.items) {
      const qty = sent.get(l.id);
      if (qty === undefined) continue;
      const was = l.dispatchedQuantity ?? l.quantity;
      if (qty !== was) diff[String(l.productId)] = [was, qty];
    }
    if (Object.keys(diff).length) {
      await db.$transaction(async (tx) => {
        for (const l of o.items) {
          const qty = sent.get(l.id);
          // Stored only when it differs from the order, so "as ordered" stays empty.
          if (qty !== undefined)
            await tx.orderItem.update({
              where: { id: l.id },
              data: { dispatchedQuantity: qty === l.quantity ? null : qty },
            });
        }
        const r = await tx.order.updateMany({
          where: { id: o.id, version: o.version },
          data: { version: { increment: 1 }, updatedById: p.userId },
        });
        if (r.count !== 1) throw conflict('VERSION_CONFLICT', 'Changed elsewhere');
        await tx.orderStatusHistory.create({
          data: historyRow(
            o,
            o.status,
            o.status,
            actorOf(p),
            v.reason ?? null,
            diff,
            'DISPATCH_CHANGED',
          ),
        });
      });
      const after = await reload(o.id);
      const lines = after.items.map(lineOf);
      await audit(
        db,
        {
          actorUserId: p.userId,
          actorName: p.fullName,
          action: 'order.dispatch_quantities',
          entityType: 'order',
          entityId: o.id,
          before: Object.fromEntries(
            o.items.map((l) => [l.id, l.dispatchedQuantity ?? l.quantity]),
          ),
          after: {
            ...Object.fromEntries(
              after.items.map((l) => [l.id, l.dispatchedQuantity ?? l.quantity]),
            ),
            reason: v.reason ?? null,
          },
        },
        requestOrigin(req),
      );
      await tellDistributor(
        o,
        'order.dispatch_changed',
        dispatchChangeText(o.orderNumber ?? '', {
          extraUnits: lines.reduce((n, l) => n + extraQuantity(l), 0),
          extra: fromPaise(extraSupplyCharge(lines)),
          shortUnits: lines.reduce((n, l) => n + shortQuantity(l), 0),
          credit: fromPaise(shortSupplyCredit(lines)),
          reason: v.reason ?? '',
        }),
      );
    }
    if (v.markDispatched) {
      let current = await reload(o.id);
      if (current.status !== 'DISPATCHED') {
        // From Confirmed the order passes through Processing (WORKFLOWS.md §4).
        if (current.status === 'CONFIRMED') {
          const code = await applyAction(db, ord, current, 'START_PROCESSING', actorOf(p));
          if (code) failOn(code);
          current = await reload(o.id);
        }
        const code = await applyAction(db, ord, current, 'DISPATCH', actorOf(p));
        if (code) failOn(code);
      }
    }
    ok(res, await toDispatchOrder(await reload(o.id)));
  });

  // Dispatch slips (DEC-071) -----------------------------------------------------------
  /** DS/26-27/0001: by financial year, from a locked counter (starting above any number in use). */
  async function nextSlipNumber(tx: Prisma.TransactionClient, date: string) {
    const fy = financialYear(date as never);
    const last = await tx.dispatchSlip.findFirst({
      where: { slipNumber: { startsWith: `DS/${fy}/` } },
      orderBy: { slipNumber: 'desc' },
      select: { slipNumber: true },
    });
    const seq = await nextNumber(tx, 'DS', fy, last ? Number(last.slipNumber.split('/')[2]) : 0);
    return dispatchSlipNumber(date as never, seq);
  }

  /** The dispatcher's order, within their routes. */
  /**
   * DEC-073: once an order is dispatched, what was loaded and signed is fixed for the
   * dispatcher; only a user with orders.dispatched.edit (administrators) may change it.
   */
  function dispatchLocked(p: { permissions: readonly string[] }, o: { status: string }) {
    return o.status === 'DISPATCHED' && !p.permissions.includes('orders.dispatched.edit');
  }
  const LOCKED = 'Dispatched: only an administrator can change it now';

  async function dispatcherOrder(req: Request) {
    const p = principalOf(req);
    const o = await load({
      id: idOf(req.params.id),
      ...(p.routeIds.length ? { routeId: { in: p.routeIds } } : {}),
    });
    if (!o) throw notFound();
    return o;
  }

  // Load part or all of what is sent onto a vehicle: one slip per vehicle.
  orders.post('/:id/dispatch-slips', ['orders.dispatch'], async (req, res) => {
    const p = principalOf(req);
    const o = await dispatcherOrder(req);
    const v = dispatchSlipInputSchema.parse(req.body);
    if (!(DISPATCHABLE_STATUSES as readonly string[]).includes(o.status))
      throw conflict('INVALID_STATUS_TRANSITION', 'Only confirmed orders not yet delivered');
    if (dispatchLocked(p, o)) throw conflict('DISPATCH_LOCKED', LOCKED);
    const fields: { path: string; code: string; params?: Record<string, unknown> }[] = [];
    const slip = await db.$transaction(async (tx) => {
      // Locks the order so two slips cannot take the same pieces.
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${o.id} FOR UPDATE`;
      const slipped = await slippedQuantities(tx, o.id);
      const items = v.lines.flatMap((entry, i) => {
        const line = o.items.find((l) => l.id === entry.lineId);
        if (!line) {
          fields.push({ path: `lines.${i}.lineId`, code: 'validation.required' });
          return [];
        }
        const left = (line.dispatchedQuantity ?? line.quantity) - (slipped.get(line.id) ?? 0);
        if (entry.quantity > left)
          fields.push({
            path: `lines.${i}.quantity`,
            code: 'validation.slipExceeds',
            params: { left: Math.max(0, left) },
          });
        return entry.quantity > 0 ? [{ orderItemId: line.id, quantity: entry.quantity }] : [];
      });
      if (!fields.length && items.length === 0)
        fields.push({ path: 'lines', code: 'validation.slipEmpty' });
      if (fields.length) throw invalidFields(fields);
      // The order changes for readers (the phone refreshes on updatedAt), not its version.
      await tx.order.update({ where: { id: o.id }, data: { updatedById: p.userId } });
      return tx.dispatchSlip.create({
        data: {
          slipNumber: await nextSlipNumber(tx, businessDateOf(new Date())),
          orderId: o.id,
          transporterName: v.transporterName,
          vehicleNo: v.vehicleNo,
          createdById: p.userId,
          createdByName: p.fullName,
          items: { create: items },
        },
      });
    });
    const after = await reload(o.id);
    const issued = slipsOf(after).find((x) => x.id === slip.id)!;
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'order.dispatch_slip_issued',
        entityType: 'order',
        entityId: o.id,
        before: null,
        after: {
          slip: issued.slipNumber,
          vehicleNo: issued.vehicleNo,
          transporter: issued.transporterName,
          lines: Object.fromEntries(issued.lines.map((l) => [l.lineId, l.quantity])),
        },
      },
      requestOrigin(req),
    );
    await tellDistributor(
      o,
      'order.dispatch_slip',
      dispatchSlipText(o.orderNumber ?? '', {
        slip: issued.slipNumber,
        vehicle: issued.vehicleNo,
        transporter: issued.transporterName,
        crates: issued.lines.reduce(
          (n, l) => n + (l.unitsPerCrate ? Math.ceil(l.quantity / l.unitsPerCrate) : 0),
          0,
        ),
      }),
    );
    created(res, issued);
  });

  // Cancel a slip with a reason (loaded wrongly, vehicle changed); its pieces can be loaded again.
  orders.post('/:id/dispatch-slips/:slipId/cancel', ['orders.dispatch'], async (req, res) => {
    const p = principalOf(req);
    const o = await dispatcherOrder(req);
    const { reason } = cancelDispatchSlipSchema.parse(req.body);
    const slipId = idOf(req.params.slipId);
    const slip = o.dispatchSlips.find((x) => x.id === slipId);
    if (!slip) throw notFound();
    if (slip.status !== 'ISSUED' || o.status === 'DELIVERED' || o.acceptedAt)
      throw conflict('INVALID_STATUS_TRANSITION', 'Only issued slips of orders not yet delivered');
    if (dispatchLocked(p, o)) throw conflict('DISPATCH_LOCKED', LOCKED);
    await db.order.update({ where: { id: o.id }, data: { updatedById: p.userId } });
    await db.dispatchSlip.update({
      where: { id: slip.id },
      data: {
        status: 'CANCELLED',
        cancelReason: reason,
        cancelledAt: new Date(),
        cancelledBy: p.fullName,
      },
    });
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'order.dispatch_slip_cancelled',
        entityType: 'order',
        entityId: o.id,
        before: { slip: slip.slipNumber, status: 'ISSUED' },
        after: { slip: slip.slipNumber, status: 'CANCELLED', reason },
      },
      requestOrigin(req),
    );
    const after = await reload(o.id);
    ok(
      res,
      slipsOf(after).find((x) => x.id === slip.id),
    );
  });

  // DEC-072/073: the driver and the dispatcher sign the slip on the dispatcher's phone.
  // Signing again replaces a signature, until the order is dispatched (then administrators only);
  // a signature still missing when the order went out can be added at the handover.
  orders.put('/:id/dispatch-slips/:slipId/signature', ['orders.dispatch'], async (req, res) => {
    const p = principalOf(req);
    const o = await dispatcherOrder(req);
    const { signature, signer } = signDispatchSlipSchema.parse(req.body);
    const slipId = idOf(req.params.slipId);
    const slip = o.dispatchSlips.find((x) => x.id === slipId);
    if (!slip) throw notFound();
    if (slip.status !== 'ISSUED' || o.status === 'DELIVERED' || o.acceptedAt)
      throw conflict('INVALID_STATUS_TRANSITION', 'Only issued slips of orders not yet delivered');
    const driver = signer === 'DRIVER';
    const had = driver ? slip.driverSignature : slip.dispatcherSignature;
    if (had && dispatchLocked(p, o)) throw conflict('DISPATCH_LOCKED', LOCKED);
    const at = new Date();
    // The order's stamp moves, so phones showing it fetch the signed slip.
    await db.order.update({ where: { id: o.id }, data: { updatedById: p.userId } });
    await db.dispatchSlip.update({
      where: { id: slip.id },
      data: driver
        ? { driverSignature: signature, driverSignedAt: at }
        : {
            dispatcherSignature: signature,
            dispatcherSignedAt: at,
            dispatcherSignedBy: p.fullName,
          },
    });
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'order.dispatch_slip_signed',
        entityType: 'order',
        entityId: o.id,
        before: { slip: slip.slipNumber, signer, signed: had !== null },
        after: {
          slip: slip.slipNumber,
          signer,
          signed: true,
          name: driver ? slip.transporterName : p.fullName,
        },
      },
      requestOrigin(req),
    );
    const after = await reload(o.id);
    ok(
      res,
      slipsOf(after).find((x) => x.id === slip.id),
    );
  });

  // The order-window board and kept-open windows (DEC-057) ----------------------------
  windows.get('/', ['orders.view'], async (req, res) => {
    const ord = await ordering();
    const p = principalOf(req);
    const cycle = ord.mainCycle;
    if (!cycle) return ok(res, { window: null, distributors: [], extensions: [] });
    const asked = z
      .object({
        deliveryDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
      })
      .parse(req.query).deliveryDate;
    // The window that matters now (open, or the next to open), unless a date is asked for.
    const next = ord.currentWindow(0, cycle, null);
    let date = asked ?? next?.deliveryDate ?? null;
    // After the cutoff (next window not yet open) the dairy still deals with the date that closed.
    if (!asked && next?.state === 'NOT_YET_OPEN') {
      const before = addDays(next.deliveryDate, -1);
      if (Date.now() >= ord.windowOf(0, before, cycle).cutoffAt.getTime()) date = before;
    }
    if (!date) return ok(res, { window: null, distributors: [], extensions: [] });
    const base = ord.windowOf(0, date, cycle);
    const now = Date.now();
    const dists = await db.distributor.findMany({
      where: {
        status: 'ACTIVE',
        deletedAt: null,
        primaryRouteId: p.routeIds.length ? { in: p.routeIds } : { not: null },
      },
    });
    const held = await db.order.findMany({
      where: {
        deliveryDate: asDate(date),
        deliveryCycleId: cycle.id,
        status: { notIn: ['CANCELLED', 'REJECTED'] },
      },
    });
    const exts = await db.orderWindowExtension.findMany({
      where: { deliveryDate: { gte: asDate(addDays(date, -7)) } },
      include: {
        distributor: { select: { firmName: true, code: true } },
        createdBy: { select: { fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    const decorate = (x: (typeof exts)[number]) => ({
      id: x.id,
      distributorId: x.distributorId,
      distributorName: x.distributor.firmName,
      distributorCode: x.distributor.code,
      deliveryDate: dateOf(x.deliveryDate),
      cycleCode: cycle.code,
      until: x.until.toISOString(),
      reason: x.reason,
      createdBy: x.createdBy?.fullName ?? '',
      createdAt: x.createdAt.toISOString(),
      revokedAt: x.revokedAt?.toISOString() ?? null,
    });
    ok(res, {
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
      distributors: dists
        .map((d) => {
          const o = held.find((x) => x.distributorId === d.id && x.routeId === d.primaryRouteId);
          const w = ord.windowOf(d.id, date, cycle);
          const ext = exts
            .filter(
              (x) => x.distributorId === d.id && dateOf(x.deliveryDate) === date && !x.revokedAt,
            )
            .sort((a, b) => b.until.getTime() - a.until.getTime())[0];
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
        ),
      extensions: exts.map(decorate),
    });
  });

  windows.post('/', ['orders.override'], async (req, res) => {
    const ord = await ordering();
    const p = principalOf(req);
    const v = windowExtensionInputSchema.parse(req.body);
    const d = await db.distributor.findFirst({
      where: {
        id: v.distributorId,
        status: 'ACTIVE',
        deletedAt: null,
        ...(p.routeIds.length ? { primaryRouteId: { in: p.routeIds } } : {}),
      },
    });
    if (!d) throw notFound();
    const cycle = ord.cycleOf(v.cycleCode);
    if (!cycle?.isActive) throw invalidFields([{ path: 'cycleCode', code: 'validation.required' }]);
    const base = ord.windowOf(0, v.deliveryDate, cycle);
    const until = new Date(v.until);
    // Later than the cutoff and than now, and before the delivery day begins (dispatch).
    if (until.getTime() <= base.cutoffAt.getTime() || until.getTime() <= Date.now())
      throw invalidFields([{ path: 'until', code: 'validation.afterCutoff' }]);
    if (until.getTime() > istInstant(v.deliveryDate, '00:00').getTime())
      throw invalidFields([{ path: 'until', code: 'validation.beforeDelivery' }]);
    const made = await db.$transaction(async (tx) => {
      // A new time replaces the one given before for the same delivery.
      await tx.orderWindowExtension.updateMany({
        where: {
          distributorId: d.id,
          deliveryDate: asDate(v.deliveryDate),
          deliveryCycleId: cycle.id,
          revokedAt: null,
        },
        data: { revokedAt: new Date(), revokedById: p.userId },
      });
      return tx.orderWindowExtension.create({
        data: {
          distributorId: d.id,
          deliveryDate: asDate(v.deliveryDate),
          deliveryCycleId: cycle.id,
          until,
          reason: v.reason,
          createdById: p.userId,
        },
        include: { distributor: { select: { firmName: true, code: true } } },
      });
    });
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'order_window.extend',
        entityType: 'distributor',
        entityId: d.id,
        after: { deliveryDate: v.deliveryDate, until: until.toISOString(), reason: v.reason },
      },
      requestOrigin(req),
    );
    await notify(
      db,
      await loginsOf(db, d.id),
      'order.window_opened',
      windowOpenedText(until, v.deliveryDate),
      'order_window',
      v.deliveryDate,
    );
    created(res, {
      id: made.id,
      distributorId: d.id,
      distributorName: made.distributor.firmName,
      distributorCode: made.distributor.code,
      deliveryDate: v.deliveryDate,
      cycleCode: cycle.code,
      until: made.until.toISOString(),
      reason: made.reason,
      createdBy: p.fullName,
      createdAt: made.createdAt.toISOString(),
      revokedAt: null,
    });
  });

  windows.post('/:id/revoke', ['orders.override'], async (req, res) => {
    const p = principalOf(req);
    const x = await db.orderWindowExtension.findFirst({
      where: {
        id: idOf(req.params.id),
        ...(p.routeIds.length ? { distributor: { primaryRouteId: { in: p.routeIds } } } : {}),
      },
      include: {
        distributor: { select: { firmName: true, code: true } },
        createdBy: { select: { fullName: true } },
        deliveryCycle: true,
      },
    });
    if (!x) throw notFound();
    if (x.revokedAt) throw new AppError(422, 'INVALID_STATUS_TRANSITION', 'Already closed');
    const done = await db.orderWindowExtension.update({
      where: { id: x.id },
      data: { revokedAt: new Date(), revokedById: p.userId },
    });
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'order_window.close',
        entityType: 'distributor',
        entityId: x.distributorId,
        before: { until: x.until.toISOString() },
      },
      requestOrigin(req),
    );
    ok(res, {
      id: x.id,
      distributorId: x.distributorId,
      distributorName: x.distributor.firmName,
      distributorCode: x.distributor.code,
      deliveryDate: dateOf(x.deliveryDate),
      cycleCode: x.deliveryCycle.code,
      until: x.until.toISOString(),
      reason: x.reason,
      createdBy: x.createdBy?.fullName ?? '',
      createdAt: x.createdAt.toISOString(),
      revokedAt: done.revokedAt?.toISOString() ?? null,
    });
  });

  return {
    routers: [
      { base: '/orders', router: orders.router },
      { base: '/order-windows', router: windows.router },
      { base: '/dispatch', router: dispatch.router },
    ] as { base: string; router: Router }[],
    routes: [...orders.routes, ...windows.routes, ...dispatch.routes] as RouteDeclaration[],
  };
}

/** Litres (or kg) in one piece: 500 ML → 0.5; null for pieces. */
function packLitres(packSize: string, uom: string): number | null {
  const n = Number(packSize);
  if (!Number.isFinite(n)) return null;
  if (uom === 'L' || uom === 'KG') return n;
  if (uom === 'ML' || uom === 'G') return n / 1000;
  return null;
}

/**
 * The demand sheet (FR-ORD-15, DEC-046): what goes out for a delivery, per
 * product, per distributor and per route, with the crates in and out.
 * Drafts, cancelled and rejected orders are not demand; once the dispatcher
 * set a quantity, that is what goes out.
 */
async function demandSheet(
  db: Db,
  p: LoadedPrincipal,
  date: string,
  cycleId: number,
  cycleCode: string,
  routeId: number | null,
  distributorId: number | null,
) {
  const rows = await db.order.findMany({
    where: {
      deliveryDate: asDate(date),
      deliveryCycleId: cycleId,
      status: { in: ['SUBMITTED', 'CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED'] },
      ...(p.routeIds.length ? { routeId: { in: p.routeIds } } : {}),
      ...(routeId ? { routeId } : {}),
      ...(distributorId ? { distributorId } : {}),
    },
    include: orderInclude,
  });
  const productIds = [...new Set(rows.flatMap((o) => o.items.map((i) => i.productId)))];
  const products = await db.product.findMany({
    where: { id: { in: productIds } },
    include: { uom: true },
  });
  // Reference crate values: base prices in force at the start of the delivery day (IST).
  const base = await resolvedPrices(db, 0, 0, istInstant(date, '00:00'), productIds);
  const crates = await db.crateTransaction.findMany({
    where: {
      distributorId: { in: [...new Set(rows.map((o) => o.distributorId))] },
      status: { notIn: ['CANCELLED', 'REJECTED'] },
      txnType: { in: ['DAIRY_RETURN', 'DAIRY_ISSUE'] },
    },
    include: { items: true },
  });
  const count = (t: (typeof crates)[number]) =>
    t.items.reduce((n, i) => n + (i.verifiedQuantity ?? i.quantity), 0);
  const sent = (i: OrderRow['items'][number]) => i.dispatchedQuantity ?? i.quantity;
  const label = (id: number) => {
    const pr = products.find((x) => x.id === id);
    return `${pr?.nameEn ?? ''} ${pr ? packOf(pr.packSize) : ''} ${pr?.uom.code ?? ''}`
      .replace(/\s+/g, ' ')
      .trim();
  };
  const crate = (value: Prisma.Decimal | null | undefined, per: number | null) =>
    value && per ? fromPaise(lineTotal(per, toPaise(value.toFixed(2)))) : null;
  const routeIds = [...new Set(rows.map((o) => o.routeId))].sort((a, b) => a - b);
  return {
    deliveryDate: date,
    deliveryCycle: cycleCode,
    products: products
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((pr) => ({
        productId: pr.id,
        sku: pr.sku,
        name: label(pr.id),
        categoryId: pr.categoryId,
        unitsPerCrate: pr.unitsPerCrate,
        litresPerCrate: pr.litresPerCrate == null ? null : Number(pr.litresPerCrate),
        packLitres: packLitres(packOf(pr.packSize), pr.uom.code),
        crateValue: crate(base.get(pr.id)?.price, pr.unitsPerCrate),
        retailCrateValue: crate(base.get(pr.id)?.retailPrice, pr.unitsPerCrate),
      })),
    distributors: rows
      .map((o) => {
        const issued = crates.filter((t) => t.orderId === o.id && t.txnType === 'DAIRY_ISSUE');
        return {
          distributor: {
            id: o.distributor.id,
            code: o.distributor.code ?? '',
            name: o.distributor.firmName,
          },
          route: { id: o.route.id, code: o.route.code, name: o.route.nameEn },
          orderNumber: o.orderNumber,
          // Empty crates brought back: against this order, or on the delivery date.
          cratesIn: crates
            .filter(
              (t) =>
                t.distributorId === o.distributorId &&
                t.txnType === 'DAIRY_RETURN' &&
                (t.orderId === o.id || (t.orderId === null && dateOf(t.txnDate) === date)),
            )
            .reduce((n, t) => n + count(t), 0),
          cratesOut: issued.length ? issued.reduce((n, t) => n + count(t), 0) : null,
          lines: o.items.map((i) => ({
            productId: i.productId,
            quantity: sent(i),
            orderedQuantity: i.quantity,
          })),
        };
      })
      .sort(
        (a, b) =>
          a.route.name.localeCompare(b.route.name) ||
          a.distributor.name.localeCompare(b.distributor.name),
      ),
    routes: routeIds.map((rid) => {
      const mine = rows.filter((o) => o.routeId === rid);
      const totals = new Map<number, number>();
      for (const o of mine)
        for (const i of o.items) totals.set(i.productId, (totals.get(i.productId) ?? 0) + sent(i));
      const r = mine[0]!.route;
      return {
        route: { id: r.id, code: r.code, name: r.nameEn },
        orderCount: mine.length,
        lines: [...totals.entries()]
          .map(([productId, quantity]) => ({
            productId,
            sku: products.find((x) => x.id === productId)?.sku ?? '',
            name: label(productId),
            quantity,
            sort: products.find((x) => x.id === productId)?.sortOrder ?? 0,
          }))
          .sort((a, b) => a.sort - b.sort)
          .map(({ sort: _sort, ...line }) => line),
      };
    }),
  };
}

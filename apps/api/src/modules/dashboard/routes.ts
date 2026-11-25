/**
 * The distributor's Home (FR-DSH-01, D-03, DEC-057, DEC-061), as the demo builds
 * it: a card per active delivery cycle (the date open or opening next, the live
 * window, how many routes are ordered, the primary route's order), status
 * counts, alerts, recent orders, unread notifications, orders with something
 * left to pay, and the credit on the account.
 *
 *   GET /dashboard/distributor   (dashboard.distributor.view)
 *   GET /dashboard/admin?date=&cycle=   the staff Home (dashboard.admin.view)
 */
import type { RequestHandler } from 'express';
import {
  addDays,
  awaitsPayment,
  businessDateOf,
  fromPaise,
  lineTotal,
  slotState,
  toPaise,
} from '@dms/domain';
import { z } from 'zod';
import type { Db } from '../../core/db';
import { forbidden } from '../../core/http/errors';
import { ok } from '../../core/http/respond';
import { defineRoutes } from '../../core/http/routes';
import type { Prisma } from '../../generated/prisma/client';
import { principalOf } from '../auth/middleware';
import { packOf } from '../catalogue/pricing';
import {
  asDate,
  dateOf,
  orderInclude,
  orderTotals,
  lineOf,
  paymentStates,
  sweepOrders,
  toSummary,
} from '../orders/service';
import { loadOrdering } from '../orders/windows';

export function dashboardRoutes(db: Db, authenticate: RequestHandler) {
  const r = defineRoutes('/dashboard', authenticate);

  r.get('/distributor', ['dashboard.distributor.view'], async (req, res) => {
    const p = principalOf(req);
    if (p.userType !== 'DISTRIBUTOR' || !p.distributor) throw forbidden('Distributors only');
    const ord = await loadOrdering(db);
    await sweepOrders(db, ord);
    const d = await db.distributor.findUniqueOrThrow({
      where: { id: p.distributor.id },
      include: { routes: true },
    });
    const today = businessDateOf(new Date());
    const routeIds = d.routes.map((x) => x.routeId);
    const pays = await paymentStates(db, [d.id]);
    const states = pays.get(d.id);
    const live = await db.order.findMany({
      where: {
        distributorId: d.id,
        status: { notIn: ['CANCELLED', 'REJECTED'] },
        deliveryDate: { gte: asDate(addDays(today, -1)) },
      },
      include: orderInclude,
    });
    const paymentOf = (id: number) => {
      const s = states?.orders.get(id);
      return s ? { status: s.status } : null;
    };
    // DEC-061: a submitted order is not placed until it is paid in full.
    const unpaid = (o: (typeof live)[number] | null) =>
      !!o && awaitsPayment({ status: o.status, payment: paymentOf(o.id) });

    const cards = ord.activeCycles.map((c) => {
      // The open window's date, else the date whose window opens next (DEC-057).
      const win = ord.currentWindow(d.id, c, d.primaryRouteId);
      const date = win?.deliveryDate ?? addDays(today, 1);
      const holder = (routeId: number | null) =>
        live.find(
          (o) =>
            o.routeId === routeId && o.deliveryCycleId === c.id && dateOf(o.deliveryDate) === date,
        ) ?? null;
      const orders = routeIds.map(holder);
      const primary = holder(d.primaryRouteId);
      const placed = orders.filter((o) => o && o.status !== 'DRAFT' && !unpaid(o));
      return {
        card: {
          cycleCode: c.code,
          cycleNameEn: c.nameEn,
          cycleNameHi: c.nameHi,
          deliveryDate: date,
          cutoffAt: win?.closesAt ?? null,
          window: win,
          expected: routeIds.length,
          submitted: placed.length,
          state: slotState(primary),
          orderId: primary?.id ?? null,
          orderValue: primary ? orderTotals(primary.items.map(lineOf)).grandTotal : null,
          itemCount: primary ? primary.items.length : null,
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

    const in30 = asDate(addDays(today, 30));
    const [toAccept, noLocation, expiring, rejected, bankPending, recent, unread, dueOrders] =
      await Promise.all([
        db.order.count({ where: { distributorId: d.id, status: 'DELIVERED', acceptedAt: null } }),
        db.retailer.count({
          where: { distributorId: d.id, status: 'ACTIVE', latitude: null, deletedAt: null },
        }),
        db.distributorDocument.count({
          where: { distributorId: d.id, status: 'VERIFIED', expiryDate: { lte: in30 } },
        }),
        db.distributorDocument.count({ where: { distributorId: d.id, status: 'REJECTED' } }),
        db.distributorBankAccount.count({
          where: { distributorId: d.id, verificationStatus: 'PENDING' },
        }),
        db.order.findMany({
          where: { distributorId: d.id },
          orderBy: { updatedAt: 'desc' },
          take: 5,
          include: orderInclude,
        }),
        db.notification.count({ where: { userId: p.userId, readAt: null } }),
        db.order.findMany({
          where: { id: { in: [...(states?.orders.keys() ?? [])] } },
          select: {
            id: true,
            orderNumber: true,
            status: true,
            deliveryDate: true,
            deliveryCycle: { select: { code: true } },
          },
        }),
      ]);
    const owing = dueOrders
      .map((o) => ({ o, s: states!.orders.get(o.id)! }))
      .filter(({ s }) => s.due - s.paid > 0)
      .sort(
        (a, b) =>
          a.o.deliveryDate.getTime() - b.o.deliveryDate.getTime() ||
          a.o.deliveryCycle.code.localeCompare(b.o.deliveryCycle.code) ||
          a.o.id - b.o.id,
      );
    ok(res, {
      today,
      cycles: cards.map((c) => c.card),
      statusCounts: cards.map((c) => c.counts),
      alerts: [
        { kind: 'DELIVERY_TO_ACCEPT', count: toAccept },
        { kind: 'RETAILER_LOCATION_MISSING', count: noLocation },
        { kind: 'DOCUMENT_EXPIRING', count: expiring },
        { kind: 'DOCUMENT_REJECTED', count: rejected },
        { kind: 'BANK_PENDING', count: bankPending },
      ].filter((a) => a.count > 0),
      recentOrders: recent.map((o) => toSummary(o, pays)),
      unreadNotifications: unread,
      paymentsDue: owing.map(({ o, s }) => ({
        orderId: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        deliveryDate: dateOf(o.deliveryDate),
        cycleCode: o.deliveryCycle.code,
        due: fromPaise(s.due),
        paid: fromPaise(s.paid),
        balance: fromPaise(s.due - s.paid),
      })),
      creditAvailable: fromPaise(states?.credit ?? 0),
    });
  });

  /**
   * The staff Home (FR-DASH, as the demo): a delivery day's orders by status
   * and value, who has not ordered yet, the demand by product, the last 30
   * days' trend, the top and bottom distributors, and the waiting crate
   * returns. Staff with routes see only those (USER_ROLES.md §2).
   */
  r.get('/admin', ['dashboard.admin.view'], async (req, res) => {
    const p = principalOf(req);
    const ord = await loadOrdering(db);
    await sweepOrders(db, ord);
    const q = z
      .object({
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        cycle: z.string().max(20).optional(),
      })
      .parse(req.query);
    const date = q.date ?? businessDateOf(new Date());
    const cycle = q.cycle || null;
    const hindi = req.headers['accept-language'] === 'hi';
    const routes = p.routeIds.length ? p.routeIds : null;
    const inRoutes = routes ? { routeId: { in: routes } } : {};
    const placedStatuses = [
      'SUBMITTED',
      'CONFIRMED',
      'PROCESSING',
      'DISPATCHED',
      'DELIVERED',
    ] as const;
    const windowStart = addDays(date, -29);
    const [slotOrders, windowOrders, distributors, retailers, cycles, waitingCrates] =
      await Promise.all([
        db.order.findMany({
          where: {
            deliveryDate: asDate(date),
            ...inRoutes,
            ...(cycle ? { deliveryCycle: { code: cycle } } : {}),
          },
          include: { items: { include: { product: { include: { uom: true } } } } },
        }),
        db.order.findMany({
          where: {
            deliveryDate: { gte: asDate(windowStart), lte: asDate(date) },
            status: { in: [...placedStatuses] },
            ...inRoutes,
            ...(cycle ? { deliveryCycle: { code: cycle } } : {}),
          },
          select: {
            distributorId: true,
            deliveryDate: true,
            items: {
              select: {
                quantity: true,
                unitPrice: true,
                taxRate: true,
                deliveredQuantity: true,
                dispatchedQuantity: true,
                id: true,
                productId: true,
              },
            },
          },
        }),
        db.distributor.findMany({
          where: { deletedAt: null },
          select: { id: true, firmName: true, status: true, routes: { select: { routeId: true } } },
        }),
        db.retailer.findMany({ where: { deletedAt: null, ...inRoutes }, select: { status: true } }),
        db.deliveryCycle.findMany({
          where: { isActive: true, deletedAt: null, ...(cycle ? { code: cycle } : {}) },
          select: { id: true },
        }),
        db.crateTransaction.count({
          where: {
            txnType: 'RETAILER_RETURN',
            status: 'SUBMITTED',
            ...(routes ? { distributor: { routes: { some: { routeId: { in: routes } } } } } : {}),
          },
        }),
      ]);
    const valueOf = (items: { quantity: number; unitPrice: Prisma.Decimal }[]) =>
      items.reduce((n, l) => n + lineTotal(l.quantity, toPaise(l.unitPrice.toFixed(2))), 0);
    const placed = slotOrders.filter((o) =>
      (placedStatuses as readonly string[]).includes(o.status),
    );
    const active = distributors.filter((d) => d.status === 'ACTIVE');
    const scoped = (routeId: number) => !routes || routes.includes(routeId);
    const expected = active.reduce(
      (n, d) => n + d.routes.filter((x) => scoped(x.routeId)).length * cycles.length,
      0,
    );
    const demand = new Map<number, { name: string; quantity: number }>();
    for (const o of placed)
      for (const l of o.items) {
        const c = demand.get(l.productId) ?? {
          name: `${hindi && l.product.nameHi ? l.product.nameHi : l.product.nameEn} ${packOf(l.product.packSize)} ${l.product.uom.code}`.trim(),
          quantity: 0,
        };
        c.quantity += l.quantity;
        demand.set(l.productId, c);
      }
    const trend = Array.from({ length: 30 }, (_, i) => {
      const day = addDays(windowStart, i);
      const list = windowOrders.filter((o) => dateOf(o.deliveryDate) === day);
      return {
        date: day,
        orders: list.length,
        value: fromPaise(list.reduce((n, o) => n + valueOf(o.items), 0)),
      };
    });
    const byDistributor = active
      .map((d) => ({
        id: d.id,
        name: d.firmName,
        paise: windowOrders
          .filter((o) => o.distributorId === d.id)
          .reduce((n, o) => n + valueOf(o.items), 0),
      }))
      .filter((d) => d.paise > 0)
      .sort((a, b) => b.paise - a.paise)
      .map(({ paise, ...d }) => ({ ...d, value: fromPaise(paise) }));
    ok(res, {
      date,
      cycleCode: cycle,
      distributors: {
        total: distributors.length,
        active: active.length,
        pendingApproval: distributors.filter((d) => d.status === 'PENDING_APPROVAL').length,
      },
      retailers: {
        total: retailers.length,
        active: retailers.filter((x) => x.status === 'ACTIVE').length,
      },
      ordersByStatus: (
        [
          'DRAFT',
          'SUBMITTED',
          'CONFIRMED',
          'PROCESSING',
          'DISPATCHED',
          'DELIVERED',
          'CANCELLED',
          'REJECTED',
        ] as const
      ).map((status) => ({
        status,
        count: slotOrders.filter((o) => o.status === status).length,
      })),
      orderValue: fromPaise(valueOf(placed.flatMap((o) => o.items))),
      notYetOrdered: Math.max(0, expected - placed.length),
      pendingCrateVerifications: waitingCrates,
      demandByProduct: [...demand.entries()]
        .map(([productId, c]) => ({ productId, ...c }))
        .sort((a, b) => b.quantity - a.quantity),
      trend,
      topDistributors: byDistributor.slice(0, 10),
      bottomDistributors: [...byDistributor].reverse().slice(0, 10),
    });
  });

  return { router: r.router, routes: r.routes };
}

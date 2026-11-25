/**
 * The data a report run needs, from MySQL, in the shapes the report
 * calculations read (engine.ts Snapshot). Orders cover the period and the
 * same number of days before it (the reports compare with the previous
 * period); crate movements cover everything up to the period's end (balances
 * and ages). A distributor's run loads only that distributor's records.
 */
import type { ReportFilter } from '@dms/contracts';
import { addDays } from '@dms/domain';
import type { Db } from '../../core/db';
import { asDate, dateOf } from '../orders/service';
import type { Scope, Snapshot } from './engine';

const days = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

export async function loadSnapshot(db: Db, scope: Scope, f: ReportFilter): Promise<Snapshot> {
  const from = addDays(f.dateFrom as never, -days(f.dateFrom, f.dateTo));
  const own = scope.distributorId;
  const [
    orders,
    distributors,
    routes,
    products,
    retailers,
    crateTypes,
    crateTxns,
    cycles,
    holidays,
  ] = await Promise.all([
    db.order.findMany({
      where: {
        status: { not: 'DRAFT' },
        deliveryDate: { gte: asDate(from), lte: asDate(f.dateTo) },
        ...(own !== null ? { distributorId: own } : {}),
      },
      include: {
        items: {
          select: {
            productId: true,
            quantity: true,
            unitPrice: true,
            deliveredQuantity: true,
            dispatchedQuantity: true,
          },
        },
        history: {
          select: { toStatus: true, reason: true, actorName: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
        deliveryCycle: { select: { code: true } },
      },
    }),
    db.distributor.findMany({
      where: { deletedAt: null, ...(own !== null ? { id: own } : {}) },
      select: {
        id: true,
        code: true,
        firmName: true,
        primaryRouteId: true,
        status: true,
        routes: { select: { routeId: true } },
      },
    }),
    db.route.findMany({ select: { id: true, nameEn: true, nameHi: true } }),
    db.product.findMany({
      select: {
        id: true,
        sku: true,
        nameEn: true,
        nameHi: true,
        categoryId: true,
        category: { select: { nameEn: true } },
      },
    }),
    db.retailer.findMany({
      where: { deletedAt: null, ...(own !== null ? { distributorId: own } : {}) },
      select: {
        id: true,
        code: true,
        shopName: true,
        distributorId: true,
        routeId: true,
        locality: true,
        city: true,
        latitude: true,
        status: true,
      },
    }),
    db.crateType.findMany({ select: { id: true, nameEn: true, nameHi: true } }),
    db.crateTransaction.findMany({
      where: {
        txnDate: { lte: asDate(f.dateTo) },
        ...(own !== null ? { distributorId: own } : {}),
      },
      include: { items: { select: { crateTypeId: true, quantity: true, verifiedQuantity: true } } },
    }),
    db.deliveryCycle.findMany({
      where: { deletedAt: null },
      select: { id: true, code: true, isActive: true, activeWeekdays: true },
    }),
    db.nonDeliveryDate.findMany({
      where: { date: { gte: asDate(from), lte: asDate(f.dateTo) } },
      select: { date: true, deliveryCycleId: true, routeId: true },
    }),
  ]);
  return {
    orders: orders.map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      status: o.status,
      deliveryDate: dateOf(o.deliveryDate),
      cycleCode: o.deliveryCycle.code,
      distributorId: o.distributorId,
      routeId: o.routeId,
      cancelReason: o.cancelReason,
      rejectReason: o.rejectReason,
      lines: o.items.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        unitPrice: i.unitPrice.toFixed(2),
        deliveredQuantity: i.deliveredQuantity,
        dispatchedQuantity: i.dispatchedQuantity,
      })),
      history: o.history.map((h) => ({
        toStatus: h.toStatus,
        reason: h.reason,
        actorName: h.actorName ?? 'System',
      })),
    })),
    distributors: distributors.map((d) => ({
      id: d.id,
      code: d.code,
      firmName: d.firmName,
      primaryRouteId: d.primaryRouteId,
      routeIds: d.routes.map((r) => r.routeId),
      status: d.status,
    })),
    routes,
    products: products.map((p) => ({
      id: p.id,
      sku: p.sku,
      nameEn: p.nameEn,
      nameHi: p.nameHi,
      categoryId: p.categoryId,
      categoryName: p.category.nameEn,
    })),
    retailers: retailers.map((r) => ({
      ...r,
      latitude: r.latitude === null ? null : Number(r.latitude),
    })),
    crateTypes,
    crateTxns: crateTxns.map((t) => ({
      id: t.id,
      txnNumber: t.txnNumber,
      txnType: t.txnType,
      status: t.status,
      txnDate: dateOf(t.txnDate),
      distributorId: t.distributorId,
      retailerId: t.retailerId,
      adjustmentParty: t.adjustmentParty,
      items: t.items,
    })),
    deliveryCycles: cycles.map((c) => ({
      ...c,
      activeWeekdays: (c.activeWeekdays as number[] | null) ?? [],
    })),
    nonDeliveryDates: holidays.map((h) => ({
      date: dateOf(h.date),
      deliveryCycleId: h.deliveryCycleId,
      routeId: h.routeId,
    })),
  };
}

/**
 * Mock reports (FR-RPT-01..11). Every figure is computed from the same
 * orders and crate ledger the other screens use, so totals agree across the
 * app. Distributors only ever see their own data; route staff only their
 * routes.
 */
import { http, HttpResponse } from 'msw';
import {
  reportCodeSchema,
  reportFilterSchema,
  type ReportCode,
  type ReportFilter,
  type ReportResult,
  type ReportValueKind,
} from '@dms/contracts';
import {
  addDays,
  crateEffect,
  effectiveQuantity,
  fromPaise,
  lineTotal,
  toPaise,
  weekdayOf,
  type BusinessDate,
} from '@dms/domain';
import { resources } from '@dms/i18n';
import type { MockUser } from './data';
import type { StoredOrder } from './orders-data';
import { notifyExportReady } from './notifications';
import { API, fail, invalidFields, latency, ok, readJson, requirePermission } from './respond';
import { db, nextId, persist } from './store';

type Cell = string | number | null;
type Row = Record<string, Cell>;

/** Reports a distributor may run on their own data (clients "W" in REQUIREMENTS.md). */
export const DISTRIBUTOR_REPORTS: readonly ReportCode[] = [
  'daily-orders',
  'cycle-summary',
  'monthly-orders',
  'product-wise',
  'distributor-wise',
  'cancelled-orders',
  'crate-movements',
  'crate-balances',
];

/** Orders that count as demand (placed and not cancelled, rejected or expired). */
const PLACED: readonly string[] = [
  'SUBMITTED',
  'CONFIRMED',
  'PROCESSING',
  'DISPATCHED',
  'DELIVERED',
];

/** FR-RPT-11: larger exports run in the background. */
export const BACKGROUND_EXPORT_ROWS = 5000;
const EXPORT_TTL_MS = 24 * 3_600_000;

export interface StoredExportJob {
  id: number;
  userId: number;
  reportCode: ReportCode;
  format: 'XLSX' | 'PDF';
  filters: ReportFilter;
  status: 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED';
  rowCount: number | null;
  expiresAt: string | null;
  createdAt: string;
}

interface Scope {
  user: MockUser;
  /** Set for a distributor login: everything is limited to this distributor. */
  distributorId: number | null;
  /** Staff route scope; empty means all routes. */
  routeIds: number[];
}

const pct = (part: number, whole: number) =>
  whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10;
const money = (paise: number) => fromPaise(paise);

function lookups() {
  const s = db();
  return {
    distributor: (id: number) => s.distributors.find((d) => d.id === id),
    route: (id: number | null) => s.routes.find((t) => t.id === id),
    product: (id: number) => s.products.find((p) => p.id === id),
    retailer: (id: number | null) => s.retailers.find((r) => r.id === id),
    crateType: (id: number) => s.crateTypes.find((c) => c.id === id),
  };
}

function inDates(date: string, f: ReportFilter) {
  return date >= f.dateFrom && date <= f.dateTo;
}

/** Orders in scope and filter, with lines narrowed to the product filters. */
function scopedOrders(scope: Scope, f: ReportFilter, dates = { from: f.dateFrom, to: f.dateTo }) {
  const L = lookups();
  const productOk = (productId: number) => {
    if (f.productId && productId !== f.productId) return false;
    if (f.categoryId && L.product(productId)?.categoryId !== f.categoryId) return false;
    return true;
  };
  const narrowed = Boolean(f.productId || f.categoryId);
  return db()
    .orders.filter(
      (o) =>
        o.status !== 'DRAFT' &&
        o.deliveryDate >= dates.from &&
        o.deliveryDate <= dates.to &&
        (scope.distributorId === null || o.distributorId === scope.distributorId) &&
        (scope.routeIds.length === 0 || scope.routeIds.includes(o.routeId)) &&
        (!f.deliveryCycle || o.cycleCode === f.deliveryCycle) &&
        (!f.routeId || o.routeId === f.routeId) &&
        (!f.distributorId || o.distributorId === f.distributorId) &&
        (!f.status || o.status === f.status),
    )
    .map((o) => ({ ...o, lines: o.lines.filter((l) => productOk(l.productId)) }))
    .filter((o) => !narrowed || o.lines.length > 0);
}

const units = (o: Pick<StoredOrder, 'lines'>) => o.lines.reduce((n, l) => n + l.quantity, 0);
const valueOf = (o: Pick<StoredOrder, 'lines'>) =>
  o.lines.reduce((n, l) => n + lineTotal(l.quantity, toPaise(l.unitPrice)), 0);
const isPlaced = (o: StoredOrder) => PLACED.includes(o.status);

/** Name fields for the client to show in the reader's language. */
function named<K extends string>(key: K, en: string | undefined, hi: string | null | undefined) {
  return { [key]: en ?? '', [`${key}_hi`]: hi ?? en ?? '' } as Record<K | `${K}_hi`, string>;
}

function distributorCells(id: number) {
  const d = lookups().distributor(id);
  return { distributorCode: d?.code ?? '', distributor: d?.firmName ?? '' };
}

function routeCells(id: number | null) {
  const t = lookups().route(id);
  return named('route', t?.nameEn, t?.nameHi);
}

function orderRow(o: StoredOrder): Row {
  return {
    orderNumber: o.orderNumber ?? '',
    deliveryDate: o.deliveryDate,
    cycle: o.cycleCode,
    ...distributorCells(o.distributorId),
    ...routeCells(o.routeId),
    status: o.status,
    units: units(o),
    value: money(valueOf(o)),
  };
}

type Built = Omit<ReportResult, 'code' | 'generatedAt' | 'filters'>;
const col = (key: string, kind: ReportValueKind) => ({ key, kind });
const sum = (key: string, kind: ReportValueKind, value: number | string) => ({ key, kind, value });

function groupBy<T>(items: readonly T[], key: (t: T) => string | number) {
  const map = new Map<string | number, T[]>();
  for (const item of items) {
    const k = key(item);
    map.set(k, [...(map.get(k) ?? []), item]);
  }
  return map;
}

// ---------------------------------------------------------------------------
// Order reports

function dailyOrders(scope: Scope, f: ReportFilter): Built {
  const orders = scopedOrders(scope, f).sort(
    (a, b) =>
      a.deliveryDate.localeCompare(b.deliveryDate) ||
      (a.orderNumber ?? '').localeCompare(b.orderNumber ?? ''),
  );
  const placed = orders.filter(isPlaced);
  const byStatus = groupBy(orders, (o) => o.status);
  return {
    summary: [
      sum('orders', 'number', orders.length),
      sum('placedValue', 'money', money(placed.reduce((n, o) => n + valueOf(o), 0))),
      ...(scope.distributorId
        ? []
        : [sum('distributorsOrdered', 'number', new Set(placed.map((o) => o.distributorId)).size)]),
      sum(
        'cancelledOrRejected',
        'number',
        orders.filter((o) => o.status === 'CANCELLED' || o.status === 'REJECTED').length,
      ),
    ],
    chart: {
      kind: 'bar',
      xKey: 'status',
      xKind: 'status',
      yKeys: ['orders'],
      rows: [...byStatus].map(([status, list]) => ({
        status: String(status),
        orders: list.length,
      })),
    },
    columns: [
      col('orderNumber', 'text'),
      col('deliveryDate', 'date'),
      col('cycle', 'status'),
      ...(scope.distributorId ? [] : [col('distributor', 'text')]),
      col('route', 'text'),
      col('status', 'status'),
      col('units', 'number'),
      col('value', 'money'),
    ],
    rows: orders.map(orderRow),
  };
}

function cycleSummary(scope: Scope, f: ReportFilter): Built {
  const L = lookups();
  const placed = scopedOrders(scope, f).filter(isPlaced);
  const cells = new Map<
    string,
    { cycle: string; productId: number; quantity: number; value: number }
  >();
  for (const o of placed) {
    for (const l of o.lines) {
      const k = `${o.cycleCode}:${l.productId}`;
      const c = cells.get(k) ?? {
        cycle: o.cycleCode,
        productId: l.productId,
        quantity: 0,
        value: 0,
      };
      c.quantity += l.quantity;
      c.value += lineTotal(l.quantity, toPaise(l.unitPrice));
      cells.set(k, c);
    }
  }
  const byCycle = groupBy(placed, (o) => o.cycleCode);
  return {
    summary: [
      sum('orders', 'number', placed.length),
      sum(
        'units',
        'number',
        placed.reduce((n, o) => n + units(o), 0),
      ),
      sum('value', 'money', money(placed.reduce((n, o) => n + valueOf(o), 0))),
    ],
    chart: {
      kind: 'bar',
      xKey: 'cycle',
      xKind: 'status',
      yKeys: ['value', 'units'],
      rows: [...byCycle].map(([cycle, list]) => ({
        cycle: String(cycle),
        value: Number(money(list.reduce((n, o) => n + valueOf(o), 0))),
        units: list.reduce((n, o) => n + units(o), 0),
      })),
    },
    columns: [
      col('cycle', 'status'),
      col('product', 'text'),
      col('category', 'text'),
      col('units', 'number'),
      col('value', 'money'),
    ],
    rows: [...cells.values()]
      .sort((a, b) => a.cycle.localeCompare(b.cycle) || b.value - a.value)
      .map((c) => {
        const p = L.product(c.productId);
        return {
          cycle: c.cycle,
          ...named('product', p?.nameEn, p?.nameHi),
          category: p?.categoryName ?? '',
          units: c.quantity,
          value: money(c.value),
        };
      }),
  };
}

function daysBetween(from: string, to: string) {
  const days: BusinessDate[] = [];
  for (let d = from as BusinessDate; d <= to; d = addDays(d, 1)) days.push(d);
  return days;
}

function monthlyOrders(scope: Scope, f: ReportFilter): Built {
  const placed = scopedOrders(scope, f).filter(isPlaced);
  const days = daysBetween(f.dateFrom, f.dateTo);
  // Month-on-month: the same number of days immediately before the range.
  const prevTo = addDays(f.dateFrom as BusinessDate, -1);
  const prevFrom = addDays(f.dateFrom as BusinessDate, -days.length);
  const previous = scopedOrders(scope, f, { from: prevFrom, to: prevTo }).filter(isPlaced);
  const total = placed.reduce((n, o) => n + valueOf(o), 0);
  const prevTotal = previous.reduce((n, o) => n + valueOf(o), 0);
  const byDay = groupBy(placed, (o) => o.deliveryDate);
  const rows = days.map((d) => {
    const list = byDay.get(d) ?? [];
    return {
      date: d,
      orders: list.length,
      units: list.reduce((n, o) => n + units(o), 0),
      value: money(list.reduce((n, o) => n + valueOf(o), 0)),
    };
  });
  return {
    summary: [
      sum('orders', 'number', placed.length),
      sum('value', 'money', money(total)),
      sum('averagePerDay', 'money', money(Math.round(total / Math.max(1, days.length)))),
      ...(prevTotal > 0
        ? [sum('changeVsPrevious', 'percent', pct(total - prevTotal, prevTotal))]
        : []),
    ],
    chart: {
      kind: 'line',
      xKey: 'date',
      xKind: 'date',
      yKeys: ['value', 'orders'],
      rows: rows.map((r) => ({ ...r, value: Number(r.value) })),
    },
    columns: [
      col('date', 'date'),
      col('orders', 'number'),
      col('units', 'number'),
      col('value', 'money'),
    ],
    rows,
  };
}

function productWise(scope: Scope, f: ReportFilter): Built {
  const L = lookups();
  const placed = scopedOrders(scope, f).filter(isPlaced);
  const per = new Map<number, { quantity: number; value: number }>();
  for (const o of placed) {
    for (const l of o.lines) {
      const c = per.get(l.productId) ?? { quantity: 0, value: 0 };
      c.quantity += l.quantity;
      c.value += lineTotal(l.quantity, toPaise(l.unitPrice));
      per.set(l.productId, c);
    }
  }
  const total = [...per.values()].reduce((n, c) => n + c.value, 0);
  const rows = [...per]
    .sort((a, b) => b[1].value - a[1].value)
    .map(([id, c]) => {
      const p = L.product(id);
      return {
        sku: p?.sku ?? '',
        ...named('product', p?.nameEn, p?.nameHi),
        category: p?.categoryName ?? '',
        units: c.quantity,
        value: money(c.value),
        share: pct(c.value, total),
      };
    });
  return {
    summary: [
      sum('products', 'number', rows.length),
      sum(
        'units',
        'number',
        rows.reduce((n, r) => n + r.units, 0),
      ),
      sum('value', 'money', money(total)),
    ],
    chart: {
      kind: 'bar',
      xKey: 'product',
      yKeys: ['value', 'units'],
      rows: rows.slice(0, 10).map((r) => ({
        product: r.product,
        product_hi: r.product_hi,
        value: Number(r.value),
        units: r.units,
      })),
    },
    columns: [
      col('sku', 'text'),
      col('product', 'text'),
      col('category', 'text'),
      col('units', 'number'),
      col('value', 'money'),
      col('share', 'percent'),
    ],
    rows,
  };
}

function distributorWise(scope: Scope, f: ReportFilter): Built {
  if (scope.distributorId !== null) return retailerMaster(scope.distributorId);
  const placed = scopedOrders(scope, f).filter(isPlaced);
  const total = placed.reduce((n, o) => n + valueOf(o), 0);
  const rows = [...groupBy(placed, (o) => o.distributorId)]
    .map(([id, list]) => {
      const d = lookups().distributor(Number(id));
      return {
        ...distributorCells(Number(id)),
        ...routeCells(d?.primaryRouteId ?? null),
        orders: list.length,
        units: list.reduce((n, o) => n + units(o), 0),
        value: money(list.reduce((n, o) => n + valueOf(o), 0)),
        share: pct(
          list.reduce((n, o) => n + valueOf(o), 0),
          total,
        ),
      };
    })
    .sort((a, b) => Number(b.value) - Number(a.value));
  return {
    summary: [
      sum('distributorsOrdered', 'number', rows.length),
      sum('orders', 'number', placed.length),
      sum('value', 'money', money(total)),
    ],
    chart: {
      kind: 'bar',
      xKey: 'distributor',
      yKeys: ['value', 'orders'],
      rows: rows
        .slice(0, 10)
        .map((r) => ({ distributor: r.distributor, value: Number(r.value), orders: r.orders })),
    },
    columns: [
      col('distributorCode', 'text'),
      col('distributor', 'text'),
      col('route', 'text'),
      col('orders', 'number'),
      col('units', 'number'),
      col('value', 'money'),
      col('share', 'percent'),
    ],
    rows,
  };
}

/** FR-RPT-05 for a distributor: their shops with location and crates held. */
function retailerMaster(distributorId: number): Built {
  const balances = retailerBalances(new Date().toISOString().slice(0, 10));
  const rows = db()
    .retailers.filter((r) => r.distributorId === distributorId)
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((r) => ({
      retailerCode: r.code,
      retailer: r.shopName,
      locality: r.locality ?? '',
      city: r.city ?? '',
      ...routeCells(r.routeId),
      location: r.latitude !== null ? 'LOCATED' : 'NOT_LOCATED',
      retailerStatus: r.status,
      cratesHeld: [...(balances.get(r.id)?.values() ?? [])].reduce((n, b) => n + b.balance, 0),
    }));
  return {
    summary: [
      sum('retailers', 'number', rows.length),
      sum('activeRetailers', 'number', rows.filter((r) => r.retailerStatus === 'ACTIVE').length),
      sum('withLocation', 'number', rows.filter((r) => r.location === 'LOCATED').length),
      sum(
        'cratesHeld',
        'number',
        rows.reduce((n, r) => n + r.cratesHeld, 0),
      ),
    ],
    chart: null,
    columns: [
      col('retailerCode', 'text'),
      col('retailer', 'text'),
      col('locality', 'text'),
      col('city', 'text'),
      col('route', 'text'),
      col('location', 'status'),
      col('retailerStatus', 'status'),
      col('cratesHeld', 'number'),
    ],
    rows,
  };
}

function routeWise(scope: Scope, f: ReportFilter): Built {
  const placed = scopedOrders(scope, f).filter(isPlaced);
  const total = placed.reduce((n, o) => n + valueOf(o), 0);
  const rows = [...groupBy(placed, (o) => o.routeId)]
    .map(([id, list]) => ({
      ...routeCells(Number(id)),
      distributorsOrdered: new Set(list.map((o) => o.distributorId)).size,
      orders: list.length,
      units: list.reduce((n, o) => n + units(o), 0),
      value: money(list.reduce((n, o) => n + valueOf(o), 0)),
      share: pct(
        list.reduce((n, o) => n + valueOf(o), 0),
        total,
      ),
    }))
    .sort((a, b) => Number(b.value) - Number(a.value));
  return {
    summary: [
      sum('routes', 'number', rows.length),
      sum('orders', 'number', placed.length),
      sum('value', 'money', money(total)),
    ],
    chart: {
      kind: 'bar',
      xKey: 'route',
      yKeys: ['value', 'orders'],
      rows: rows.map((r) => ({
        route: r.route,
        route_hi: r.route_hi,
        value: Number(r.value),
        orders: r.orders,
      })),
    },
    columns: [
      col('route', 'text'),
      col('distributorsOrdered', 'number'),
      col('orders', 'number'),
      col('units', 'number'),
      col('value', 'money'),
      col('share', 'percent'),
    ],
    rows,
  };
}

/** FR-RPT-06: dispatched against delivered, and short supply by route. */
function delivery(scope: Scope, f: ReportFilter): Built {
  const orders = scopedOrders(scope, { ...f, status: undefined }).filter(
    (o) => o.status === 'DISPATCHED' || o.status === 'DELIVERED',
  );
  const rows = orders.map((o) => {
    const ordered = units(o);
    const delivered =
      o.status === 'DELIVERED'
        ? o.lines.reduce((n, l) => n + (l.deliveredQuantity ?? l.quantity), 0)
        : null;
    return {
      orderNumber: o.orderNumber ?? '',
      deliveryDate: o.deliveryDate,
      cycle: o.cycleCode,
      ...distributorCells(o.distributorId),
      ...routeCells(o.routeId),
      status: o.status,
      units: ordered,
      deliveredUnits: delivered,
      shortUnits: delivered === null ? null : Math.max(0, ordered - delivered),
    };
  });
  const byRoute = groupBy(rows, (r) => String(r.route));
  return {
    summary: [
      sum('dispatched', 'number', rows.length),
      sum('delivered', 'number', rows.filter((r) => r.status === 'DELIVERED').length),
      sum(
        'shortUnits',
        'number',
        rows.reduce((n, r) => n + (r.shortUnits ?? 0), 0),
      ),
      sum('shortOrders', 'number', rows.filter((r) => (r.shortUnits ?? 0) > 0).length),
    ],
    chart: {
      kind: 'bar',
      xKey: 'route',
      yKeys: ['shortUnits'],
      rows: [...byRoute].map(([, list]) => ({
        route: list[0]!.route,
        route_hi: list[0]!.route_hi,
        shortUnits: list.reduce((n, r) => n + (r.shortUnits ?? 0), 0),
      })),
    },
    columns: [
      col('orderNumber', 'text'),
      col('deliveryDate', 'date'),
      col('cycle', 'status'),
      col('distributor', 'text'),
      col('route', 'text'),
      col('status', 'status'),
      col('units', 'number'),
      col('deliveredUnits', 'number'),
      col('shortUnits', 'number'),
    ],
    rows: rows.sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate)),
  };
}

/** FR-RPT-07: cancelled and rejected orders with the reasons given. */
function cancelledOrders(scope: Scope, f: ReportFilter): Built {
  const orders = scopedOrders(scope, { ...f, status: undefined }).filter(
    (o) => o.status === 'CANCELLED' || o.status === 'REJECTED',
  );
  const rows = orders
    .sort((a, b) => b.deliveryDate.localeCompare(a.deliveryDate))
    .map((o) => {
      const last = [...o.history].reverse().find((h) => h.toStatus === o.status);
      return {
        orderNumber: o.orderNumber ?? '',
        deliveryDate: o.deliveryDate,
        cycle: o.cycleCode,
        ...distributorCells(o.distributorId),
        status: o.status,
        reason: o.cancelReason ?? o.rejectReason ?? last?.reason ?? '',
        by: last?.actorName ?? '',
        value: money(valueOf(o)),
      };
    });
  return {
    summary: [
      sum('cancelled', 'number', rows.filter((r) => r.status === 'CANCELLED').length),
      sum('rejected', 'number', rows.filter((r) => r.status === 'REJECTED').length),
      sum('valueLost', 'money', money(orders.reduce((n, o) => n + valueOf(o), 0))),
    ],
    chart: null,
    columns: [
      col('orderNumber', 'text'),
      col('deliveryDate', 'date'),
      col('cycle', 'status'),
      ...(scope.distributorId ? [] : [col('distributor', 'text')]),
      col('status', 'status'),
      col('reason', 'text'),
      col('by', 'text'),
      col('value', 'money'),
    ],
    rows,
  };
}

/** FR-RPT-09: cycles ordered out of cycles available, value trend and cancellations. */
function distributorPerformance(scope: Scope, f: ReportFilter): Built {
  const s = db();
  const days = daysBetween(f.dateFrom, f.dateTo);
  const prevFrom = addDays(f.dateFrom as BusinessDate, -days.length);
  const prevTo = addDays(f.dateFrom as BusinessDate, -1);
  const cycles = s.deliveryCycles.filter(
    (c) => c.isActive && (!f.deliveryCycle || c.code === f.deliveryCycle),
  );
  const closed = (date: string, cycleId: number, routeId: number | null) =>
    s.nonDeliveryDates.some(
      (n) =>
        n.date === date &&
        (n.deliveryCycleId === null || n.deliveryCycleId === cycleId) &&
        (n.routeId === null || n.routeId === routeId),
    );
  const all = scopedOrders(scope, f);
  const previous = scopedOrders(scope, f, { from: prevFrom, to: prevTo }).filter(isPlaced);
  const rows = s.distributors
    .filter(
      (d) =>
        d.status === 'ACTIVE' &&
        (!f.distributorId || d.id === f.distributorId) &&
        (!f.routeId || d.routeIds.includes(f.routeId)) &&
        (scope.routeIds.length === 0 || d.routeIds.some((t) => scope.routeIds.includes(t))),
    )
    .map((d) => {
      let available = 0;
      for (const date of days) {
        for (const c of cycles) {
          if (c.activeWeekdays.length > 0 && !c.activeWeekdays.includes(weekdayOf(date))) continue;
          if (closed(date, c.id, d.primaryRouteId)) continue;
          available += 1;
        }
      }
      const mine = all.filter((o) => o.distributorId === d.id);
      const placed = mine.filter(isPlaced);
      const ordered = new Set(placed.map((o) => `${o.deliveryDate}:${o.cycleCode}`)).size;
      const value = placed.reduce((n, o) => n + valueOf(o), 0);
      const before = previous
        .filter((o) => o.distributorId === d.id)
        .reduce((n, o) => n + valueOf(o), 0);
      return {
        distributorCode: d.code ?? '',
        distributor: d.firmName,
        ...routeCells(d.primaryRouteId),
        cyclesOrdered: ordered,
        cyclesAvailable: available,
        regularity: pct(ordered, available),
        value: money(value),
        valueChange: before > 0 ? pct(value - before, before) : null,
        cancellations: mine.filter((o) => o.status === 'CANCELLED').length,
      };
    })
    .sort((a, b) => b.regularity - a.regularity || Number(b.value) - Number(a.value));
  const avg = rows.length
    ? Math.round((rows.reduce((n, r) => n + r.regularity, 0) / rows.length) * 10) / 10
    : 0;
  return {
    summary: [
      sum('distributors', 'number', rows.length),
      sum('averageRegularity', 'percent', avg),
      sum('neverOrdered', 'number', rows.filter((r) => r.cyclesOrdered === 0).length),
      sum(
        'cancellations',
        'number',
        rows.reduce((n, r) => n + r.cancellations, 0),
      ),
    ],
    chart: {
      kind: 'bar',
      xKey: 'distributor',
      yKeys: ['regularity'],
      rows: [...rows]
        .reverse()
        .slice(0, 10)
        .map((r) => ({ distributor: r.distributor, regularity: r.regularity })),
    },
    columns: [
      col('distributorCode', 'text'),
      col('distributor', 'text'),
      col('route', 'text'),
      col('cyclesOrdered', 'number'),
      col('cyclesAvailable', 'number'),
      col('regularity', 'percent'),
      col('value', 'money'),
      col('valueChange', 'percent'),
      col('cancellations', 'number'),
    ],
    rows,
  };
}

// ---------------------------------------------------------------------------
// Crate reports

function scopedTxns(scope: Scope, f: ReportFilter) {
  const L = lookups();
  return db().crateTxns.filter((t) => {
    if (scope.distributorId !== null && t.distributorId !== scope.distributorId) return false;
    if (f.distributorId && t.distributorId !== f.distributorId) return false;
    if (f.retailerId && t.retailerId !== f.retailerId) return false;
    if (scope.routeIds.length > 0) {
      const d = L.distributor(t.distributorId);
      if (!d?.routeIds.some((x) => scope.routeIds.includes(x))) return false;
    }
    if (f.routeId) {
      const routeId = t.retailerId
        ? L.retailer(t.retailerId)?.routeId
        : L.distributor(t.distributorId)?.primaryRouteId;
      if (routeId !== f.routeId) return false;
    }
    return true;
  });
}

const COUNTED = ['SUBMITTED', 'VERIFIED'];

/** FR-RPT-08: every crate movement in the range, one row per crate type. */
function crateMovements(scope: Scope, f: ReportFilter): Built {
  const L = lookups();
  const txns = scopedTxns(scope, f)
    .filter((t) => inDates(t.txnDate, f))
    .sort((a, b) => a.txnDate.localeCompare(b.txnDate) || a.txnNumber.localeCompare(b.txnNumber));
  const rows = txns.flatMap((t) =>
    t.items.map((it) => {
      const r = L.retailer(t.retailerId);
      const ct = L.crateType(it.crateTypeId);
      return {
        txnNumber: t.txnNumber,
        date: t.txnDate,
        txnType: t.txnType,
        ...distributorCells(t.distributorId),
        retailer: r?.shopName ?? '',
        ...named('crateType', ct?.nameEn, ct?.nameHi),
        quantity: effectiveQuantity(it),
        txnStatus: t.status,
      };
    }),
  );
  const total = (type: string) =>
    rows
      .filter((r) => r.txnType === type && COUNTED.includes(r.txnStatus))
      .reduce((n, r) => n + r.quantity, 0);
  const byDate = groupBy(
    rows.filter((r) => COUNTED.includes(r.txnStatus)),
    (r) => r.date,
  );
  return {
    summary: [
      sum('issuedToRetailers', 'number', total('RETAILER_ISSUE')),
      sum('returnedByRetailers', 'number', total('RETAILER_RETURN')),
      sum('receivedFromDairy', 'number', total('DAIRY_ISSUE')),
      sum('returnedToDairy', 'number', total('DAIRY_RETURN')),
    ],
    chart: {
      kind: 'line',
      xKey: 'date',
      xKind: 'date',
      yKeys: ['issued', 'returned'],
      rows: daysBetween(f.dateFrom, f.dateTo).map((d) => {
        const list = byDate.get(d) ?? [];
        return {
          date: d,
          issued: list
            .filter((r) => r.txnType === 'RETAILER_ISSUE')
            .reduce((n, r) => n + r.quantity, 0),
          returned: list
            .filter((r) => r.txnType === 'RETAILER_RETURN')
            .reduce((n, r) => n + r.quantity, 0),
        };
      }),
    },
    columns: [
      col('txnNumber', 'text'),
      col('date', 'date'),
      col('txnType', 'status'),
      ...(scope.distributorId ? [] : [col('distributor', 'text')]),
      col('retailer', 'text'),
      col('crateType', 'text'),
      col('quantity', 'number'),
      col('txnStatus', 'status'),
    ],
    rows,
  };
}

interface Outstanding {
  balance: number;
  /** Date of the oldest crate still out, matching returns to issues oldest first. */
  oldest: string | null;
}

/**
 * Balance and age per party and crate type as of a date. Returns are matched
 * to the oldest issues first, so the age is how long the oldest crate still
 * out has been with the party.
 */
function outstandingBy(
  txns: ReturnType<typeof scopedTxns>,
  partyOf: (t: (typeof txns)[number]) => number | null,
  asOf: string,
): Map<number, Map<number, Outstanding>> {
  const lots = new Map<string, { date: string; qty: number }[]>();
  const sorted = txns
    .filter((t) => COUNTED.includes(t.status) && t.txnDate <= asOf)
    .sort((a, b) => a.txnDate.localeCompare(b.txnDate) || a.id - b.id);
  for (const t of sorted) {
    const party = partyOf(t);
    if (party === null) continue;
    const { sign } = crateEffect({
      txnType: t.txnType,
      adjustmentParty: t.adjustmentParty ?? undefined,
    });
    for (const it of t.items) {
      const key = `${party}:${it.crateTypeId}`;
      const queue = lots.get(key) ?? [];
      let change = sign * effectiveQuantity(it);
      if (change > 0) queue.push({ date: t.txnDate, qty: change });
      while (change < 0 && queue.length > 0) {
        const head = queue[0]!;
        const used = Math.min(head.qty, -change);
        head.qty -= used;
        change += used;
        if (head.qty === 0) queue.shift();
      }
      lots.set(key, queue);
    }
  }
  const result = new Map<number, Map<number, Outstanding>>();
  for (const [key, queue] of lots) {
    const [party, crateTypeId] = key.split(':').map(Number) as [number, number];
    const balance = queue.reduce((n, l) => n + l.qty, 0);
    if (balance <= 0) continue;
    const perParty = result.get(party) ?? new Map<number, Outstanding>();
    perParty.set(crateTypeId, { balance, oldest: queue[0]?.date ?? null });
    result.set(party, perParty);
  }
  return result;
}

function retailerBalances(asOf: string, scope?: Scope, f?: ReportFilter) {
  const txns = (scope && f ? scopedTxns(scope, f) : db().crateTxns).filter(
    (t) =>
      t.retailerId !== null && (t.txnType !== 'ADJUSTMENT' || t.adjustmentParty === 'RETAILER'),
  );
  return outstandingBy(txns as ReturnType<typeof scopedTxns>, (t) => t.retailerId, asOf);
}

const ageDays = (from: string | null, asOf: string) =>
  from === null ? null : Math.round((Date.parse(asOf) - Date.parse(from)) / 86_400_000);

/** FR-RPT-08: who holds crates as of the end date, and for how long. */
function crateBalancesReport(scope: Scope, f: ReportFilter): Built {
  const L = lookups();
  const asOf = f.dateTo;
  const rows: Row[] = [];
  for (const [retailerId, perType] of retailerBalances(asOf, scope, f)) {
    const r = L.retailer(retailerId);
    for (const [crateTypeId, o] of perType) {
      const ct = L.crateType(crateTypeId);
      rows.push({
        party: 'RETAILER',
        partyCode: r?.code ?? '',
        partyName: r?.shopName ?? '',
        ...(scope.distributorId ? {} : distributorCells(r?.distributorId ?? 0)),
        ...named('crateType', ct?.nameEn, ct?.nameHi),
        balance: o.balance,
        oldestSince: o.oldest,
        daysOutstanding: ageDays(o.oldest, asOf),
      });
    }
  }
  if (!f.retailerId) {
    const dairyTxns = scopedTxns(scope, f).filter(
      (t) =>
        t.txnType === 'DAIRY_ISSUE' ||
        t.txnType === 'DAIRY_RETURN' ||
        (t.txnType === 'ADJUSTMENT' && t.adjustmentParty === 'DISTRIBUTOR'),
    );
    for (const [distributorId, perType] of outstandingBy(dairyTxns, (t) => t.distributorId, asOf)) {
      const d = L.distributor(distributorId);
      for (const [crateTypeId, o] of perType) {
        const ct = L.crateType(crateTypeId);
        rows.push({
          party: 'DISTRIBUTOR',
          partyCode: d?.code ?? '',
          partyName: d?.firmName ?? '',
          ...(scope.distributorId ? {} : distributorCells(distributorId)),
          ...named('crateType', ct?.nameEn, ct?.nameHi),
          balance: o.balance,
          oldestSince: o.oldest,
          daysOutstanding: ageDays(o.oldest, asOf),
        });
      }
    }
  }
  rows.sort((a, b) => Number(b.daysOutstanding ?? 0) - Number(a.daysOutstanding ?? 0));
  const retailerRows = rows.filter((r) => r.party === 'RETAILER');
  return {
    summary: [
      sum(
        'withRetailers',
        'number',
        retailerRows.reduce((n, r) => n + Number(r.balance), 0),
      ),
      sum(
        'withDistributors',
        'number',
        rows.filter((r) => r.party === 'DISTRIBUTOR').reduce((n, r) => n + Number(r.balance), 0),
      ),
      sum('retailersHolding', 'number', new Set(retailerRows.map((r) => r.partyCode)).size),
      sum(
        'oldestDays',
        'number',
        rows.reduce((m, r) => Math.max(m, Number(r.daysOutstanding ?? 0)), 0),
      ),
    ],
    chart: null,
    columns: [
      col('party', 'status'),
      col('partyCode', 'text'),
      col('partyName', 'text'),
      ...(scope.distributorId ? [] : [col('distributor', 'text')]),
      col('crateType', 'text'),
      col('balance', 'number'),
      col('oldestSince', 'date'),
      col('daysOutstanding', 'number'),
    ],
    rows,
  };
}

const BUILDERS: Record<ReportCode, (scope: Scope, f: ReportFilter) => Built> = {
  'daily-orders': dailyOrders,
  'cycle-summary': cycleSummary,
  'monthly-orders': monthlyOrders,
  'product-wise': productWise,
  'distributor-wise': distributorWise,
  'route-wise': routeWise,
  delivery,
  'cancelled-orders': cancelledOrders,
  'crate-movements': crateMovements,
  'crate-balances': crateBalancesReport,
  'distributor-performance': distributorPerformance,
};

export function runReport(user: MockUser, code: ReportCode, filters: ReportFilter): ReportResult {
  const scope: Scope = {
    user,
    distributorId: user.userType === 'DISTRIBUTOR' ? (user.distributorId ?? -1) : null,
    routeIds: user.userType === 'STAFF' ? user.routeIds : [],
  };
  // A distributor cannot widen the scope with their own filters.
  const f =
    scope.distributorId !== null
      ? { ...filters, distributorId: undefined, routeId: filters.routeId }
      : filters;
  return { code, generatedAt: new Date().toISOString(), filters, ...BUILDERS[code](scope, f) };
}

// ---------------------------------------------------------------------------
// HTTP

const NUMERIC = ['productId', 'categoryId', 'distributorId', 'retailerId', 'routeId'] as const;

function parseFilters(
  raw: Record<string, unknown>,
): { ok: true; filters: ReportFilter } | { ok: false; fields: { path: string; code: string }[] } {
  const input: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === '' || v === null || v === undefined) continue;
    input[k] = (NUMERIC as readonly string[]).includes(k) ? Number(v) : v;
  }
  const parsed = reportFilterSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      fields: parsed.error.issues.map((i) => ({
        path: i.path.join('.'),
        code: i.message.startsWith('validation.') ? i.message : 'validation.invalid',
      })),
    };
  }
  if (parsed.data.dateFrom > parsed.data.dateTo) {
    return { ok: false, fields: [{ path: 'dateTo', code: 'validation.dateRange' }] };
  }
  return { ok: true, filters: parsed.data };
}

function allowed(user: MockUser, code: ReportCode) {
  return user.userType === 'STAFF' || DISTRIBUTOR_REPORTS.includes(code);
}

function toJob(j: StoredExportJob) {
  const expired = j.expiresAt !== null && Date.parse(j.expiresAt) < Date.now();
  return {
    id: j.id,
    reportCode: j.reportCode,
    format: j.format,
    status: j.status,
    rowCount: j.rowCount,
    downloadUrl: j.status === 'DONE' && !expired ? `/reports/exports/${j.id}/file` : null,
    expiresAt: j.expiresAt,
    createdAt: j.createdAt,
  };
}

export const reportHandlers = [
  // Exports first, so "/reports/exports" is not read as a report code.
  http.get(`${API}/reports/exports`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'reports.export');
    if (user instanceof Response) return user;
    return ok(
      db()
        .exportJobs.filter((j) => j.userId === user.id)
        .sort((a, b) => b.id - a.id)
        .slice(0, 20)
        .map(toJob),
    );
  }),

  http.get(`${API}/reports/exports/:id/file`, async ({ request, params }) => {
    const user = requirePermission(request, 'reports.export');
    if (user instanceof Response) return user;
    const job = db().exportJobs.find((j) => j.id === Number(params.id) && j.userId === user.id);
    if (!job) return fail(404, 'NOT_FOUND', 'Not found');
    if (job.expiresAt && Date.parse(job.expiresAt) < Date.now()) {
      return fail(410, 'EXPORT_EXPIRED', 'This download link has expired');
    }
    // The mock rebuilds the file on download; the real server stores it for 24 h.
    const report = runReport(user, job.reportCode, job.filters);
    const stamp = job.createdAt.slice(0, 10);
    const name = `${job.reportCode}-${stamp}.${job.format === 'XLSX' ? 'xlsx' : 'pdf'}`;
    const body =
      job.format === 'XLSX'
        ? await toXlsx(report, user.language === 'hi' ? 'hi' : 'en')
        : toPdf(report);
    return new HttpResponse(body, {
      headers: {
        'Content-Type':
          job.format === 'XLSX'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf',
        'Content-Disposition': `attachment; filename="${name}"`,
      },
    });
  }),

  http.get(`${API}/reports/exports/:id`, async ({ request, params }) => {
    const user = requirePermission(request, 'reports.export');
    if (user instanceof Response) return user;
    const job = db().exportJobs.find((j) => j.id === Number(params.id) && j.userId === user.id);
    return job ? ok(toJob(job)) : fail(404, 'NOT_FOUND', 'Not found');
  }),

  http.post(`${API}/reports/:code/exports`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'reports.export');
    if (user instanceof Response) return user;
    const code = reportCodeSchema.safeParse(params.code);
    if (!code.success || !allowed(user, code.data)) return fail(404, 'NOT_FOUND', 'Not found');
    const body = (await readJson(request)) as {
      format?: string;
      filters?: Record<string, unknown>;
    };
    if (body.format !== 'XLSX' && body.format !== 'PDF') {
      return invalidFields([{ path: 'format', code: 'validation.required' }]);
    }
    const parsed = parseFilters(body.filters ?? {});
    if (!parsed.ok) return invalidFields(parsed.fields);
    const rowCount = runReport(user, code.data, parsed.filters).rows.length;
    const state = db();
    const background = rowCount > BACKGROUND_EXPORT_ROWS;
    const job: StoredExportJob = {
      id: nextId(state.exportJobs),
      userId: user.id,
      reportCode: code.data,
      format: body.format,
      filters: parsed.filters,
      status: background ? 'RUNNING' : 'DONE',
      rowCount,
      expiresAt: background ? null : new Date(Date.now() + EXPORT_TTL_MS).toISOString(),
      createdAt: new Date().toISOString(),
    };
    state.exportJobs.push(job);
    persist();
    if (background) {
      setTimeout(() => {
        const j = db().exportJobs.find((x) => x.id === job.id);
        if (!j) return;
        j.status = 'DONE';
        j.expiresAt = new Date(Date.now() + EXPORT_TTL_MS).toISOString();
        notifyExportReady(user.id, j.id, j.reportCode);
        persist();
      }, 3000);
    }
    return ok(toJob(job), 201);
  }),

  http.get(`${API}/reports/:code`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'reports.view');
    if (user instanceof Response) return user;
    const code = reportCodeSchema.safeParse(params.code);
    if (!code.success || !allowed(user, code.data)) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = parseFilters(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.ok) return invalidFields(parsed.fields);
    return ok(runReport(user, code.data, parsed.filters));
  }),
];

// ---------------------------------------------------------------------------
// Files

type ReportStrings = {
  titles: Record<string, string>;
  columns: Record<string, string>;
  /** Labels per column: an order's SUBMITTED reads differently from a crate return's. */
  codes: Record<string, Record<string, string>>;
};

function cellText(
  key: string,
  value: Cell,
  kind: ReportValueKind,
  s: ReportStrings,
): string | number | null {
  if (value === null) return null;
  if (kind === 'status') return s.codes[key]?.[String(value)] ?? String(value);
  if (kind === 'money') return Number(value);
  return value;
}

async function toXlsx(report: ReportResult, lang: 'en' | 'hi'): Promise<ArrayBuffer> {
  const s = (resources[lang] as unknown as { reports: ReportStrings }).reports;
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet((s.titles[report.code] ?? report.code).slice(0, 31));
  sheet.addRow([s.titles[report.code] ?? report.code]).font = { bold: true, size: 13 };
  sheet.addRow([`${report.filters.dateFrom} – ${report.filters.dateTo}`]);
  sheet.addRow([]);
  const header = sheet.addRow(report.columns.map((c) => s.columns[c.key] ?? c.key));
  header.font = { bold: true };
  for (const r of report.rows) {
    const row = sheet.addRow(
      report.columns.map((c) =>
        cellText(
          c.key,
          lang === 'hi' && r[`${c.key}_hi`] ? r[`${c.key}_hi`]! : (r[c.key] ?? null),
          c.kind,
          s,
        ),
      ),
    );
    report.columns.forEach((c, i) => {
      if (c.kind === 'money') row.getCell(i + 1).numFmt = '"₹"#,##,##0.00';
    });
  }
  sheet.columns.forEach((c) => (c.width = 18));
  return workbook.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}

/**
 * A plain landscape A4 table in Helvetica. The mock writes the PDF by hand
 * and only in English (Helvetica has no Devanagari); the real server renders
 * PDFs with the app's fonts in the reader's language.
 */
function toPdf(report: ReportResult): Uint8Array {
  const s = (resources.en as unknown as { reports: ReportStrings }).reports;
  const ascii = (v: unknown) =>
    String(v ?? '')
      .replace(/[^\x20-\x7E]/g, '?')
      .replace(/[\\()]/g, (m) => `\\${m}`);
  const width = 842;
  const height = 595;
  const left = 36;
  const colWidth = (width - 2 * left) / Math.max(1, report.columns.length);
  const maxChars = Math.max(6, Math.floor(colWidth / 4.4));
  const lineText = (cells: unknown[], y: number, bold = false) =>
    cells
      .map(
        (c, i) =>
          `BT /${bold ? 'F2' : 'F1'} 8 Tf ${(left + i * colWidth).toFixed(1)} ${y} Td (${ascii(c).slice(0, maxChars)}) Tj ET`,
      )
      .join('\n');
  const headers = report.columns.map((c) => s.columns[c.key] ?? c.key);
  const body = report.rows.map((r) =>
    report.columns.map((c) => {
      const v = cellText(c.key, r[c.key] ?? null, c.kind, s);
      return c.kind === 'money' && v !== null ? `Rs ${Number(v).toFixed(2)}` : (v ?? '-');
    }),
  );
  const perPage = 44;
  const pages: string[] = [];
  for (let i = 0; i === 0 || i < body.length; i += perPage) {
    const chunk = body.slice(i, i + perPage);
    let y = height - 40;
    const parts = [
      `BT /F2 13 Tf ${left} ${y} Td (${ascii(s.titles[report.code] ?? report.code)}) Tj ET`,
      `BT /F1 9 Tf ${left} ${y - 16} Td (${ascii(`${report.filters.dateFrom} to ${report.filters.dateTo}  -  Shwetdhara  -  page ${pages.length + 1}`)}) Tj ET`,
    ];
    y -= 40;
    parts.push(lineText(headers, y, true));
    y -= 4;
    parts.push(`${left} ${y} m ${width - left} ${y} l S`);
    for (const row of chunk) {
      y -= 11;
      parts.push(lineText(row, y));
    }
    pages.push(parts.join('\n'));
  }
  const objects: string[] = [];
  const pageIds = pages.map((_, i) => 5 + i * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>';
  pages.forEach((content, i) => {
    const pageId = pageIds[i]!;
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageId + 1} 0 R >>`;
    objects[pageId + 1] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = out.length;
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1)
    out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

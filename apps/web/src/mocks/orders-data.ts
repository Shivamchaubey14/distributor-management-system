/**
 * Orders as the mock stores them, and a seeded history: two weeks of
 * delivered orders per active distributor, so lists, history and the
 * dashboard have content. Generated relative to the seed time.
 */
import type { OrderStatus } from '@dms/domain';
import {
  addDays,
  businessDateOf,
  cutoffInstant,
  fromPaise,
  includedTax,
  lineTotal,
  rateToBasisPoints,
  sumPaise,
  toPaise,
  type CycleRule,
} from '@dms/domain';
import type { DeliveryCycle, Product, WindowExtension } from '@dms/contracts';
import type { StoredPrice } from './catalogue-data';
import { rng } from './parties-data';
import { priceListVersion, resolveFor } from './pricing';

export interface StoredOrderLine {
  id: number;
  productId: number;
  quantity: number;
  unitPrice: string;
  taxRate: string;
  deliveredQuantity: number | null;
  /** What the dispatcher sent when it differs from the order (DEC-048). */
  dispatchedQuantity?: number | null;
}

export interface StoredOrderHistory {
  id: number;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  revision: number;
  actorName: string;
  actorType: 'USER' | 'SYSTEM';
  reason: string | null;
  diff: Record<string, [number, number]> | null;
  /** Non-status events, e.g. the delivery being accepted (D-14). */
  event?: 'ACCEPTED' | 'DISPATCH_CHANGED' | 'PAID_CONFIRMED' | null;
  createdAt: string;
}

/** The distributor (or staff for them) confirming the delivery arrived (D-14). */
export interface StoredAcceptance {
  acceptedAt: string;
  acceptedBy: string;
  byStaff: boolean;
  reason: string | null;
}

export interface StoredOrder {
  id: number;
  orderNumber: string | null;
  distributorId: number;
  routeId: number;
  cycleCode: string;
  deliveryDate: string;
  status: OrderStatus;
  source: 'MOBILE' | 'WEB' | 'ADMIN';
  lines: StoredOrderLine[];
  priceListVersion: number;
  revision: number;
  version: number;
  cancelReason: string | null;
  rejectReason: string | null;
  overrideReason: string | null;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
  history: StoredOrderHistory[];
  /** Set once the delivery is accepted; missing or null means not yet (D-14). */
  acceptance?: StoredAcceptance | null;
  /** DEC-071: the vehicles the order goes out on, one dispatch slip each. */
  dispatchSlips?: StoredDispatchSlip[];
}

/** DEC-071: one vehicle's share of an order (pieces per order line). */
export interface StoredDispatchSlip {
  id: number;
  slipNumber: string;
  transporterName: string;
  vehicleNo: string;
  status: 'ISSUED' | 'CANCELLED';
  issuedAt: string;
  issuedBy: string;
  cancelReason: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  /** DEC-072: the driver's signature (SVG path data, 600 x 200 box) and when. */
  driverSignature?: string | null;
  driverSignedAt?: string | null;
  /** DEC-073: the dispatcher's own signature, when and by whom. */
  dispatcherSignature?: string | null;
  dispatcherSignedAt?: string | null;
  dispatcherSignedBy?: string | null;
  items: { lineId: number; quantity: number }[];
}

/** A cycle's rule; opensTime is when ordering opens on the cutoff day (Settings, DEC-057). */
export function cycleRule(c: DeliveryCycle, opensTime = '00:00'): CycleRule {
  return {
    code: c.code,
    cutoffTime: c.cutoffTime,
    cutoffDayOffset: c.cutoffDayOffset,
    activeWeekdays: c.activeWeekdays,
    opensTime,
  };
}

/** A distributor's window kept open past the cutoff (DEC-057); names are added when sent. */
export type StoredWindowExtension = Omit<WindowExtension, 'distributorName' | 'distributorCode'>;

/** Totals from snapshot line prices. Prices include GST (D-06), so tax is the included part. */
export function orderTotals(lines: readonly StoredOrderLine[]) {
  const totals = lines.map((l) => lineTotal(l.quantity, toPaise(l.unitPrice)));
  const taxes = lines.map((l, i) => includedTax(totals[i]!, rateToBasisPoints(l.taxRate)));
  const grand = sumPaise(totals);
  const tax = sumPaise(taxes);
  return {
    grandTotal: fromPaise(grand),
    taxTotal: fromPaise(tax),
    subtotal: fromPaise(grand - tax),
    lineTotals: totals.map(fromPaise),
  };
}

/** "AM251101-000123" (FR-ORD-10); the sequence runs per prefix. */
export function formatOrderNumber(cycle: string, deliveryDate: string, seq: number): string {
  return `${cycle}${deliveryDate.slice(2).replace(/-/g, '')}-${String(seq).padStart(6, '0')}`;
}

interface SeedInput {
  distributors: {
    id: number;
    ownerName: string;
    status: string;
    routeIds: number[];
    primaryRouteId: number | null;
  }[];
  products: Product[];
  prices: StoredPrice[];
  cycles: DeliveryCycle[];
}

/**
 * Past 14 delivery dates: delivered. Today's slots: confirmed or later,
 * depending on the cycle. The next open slot: some distributors have already
 * submitted, so the dashboard shows a mix of placed and pending.
 */
export function seedOrders({ distributors, products, prices, cycles }: SeedInput) {
  const now = Date.now();
  const today = businessDateOf(new Date(now));
  const orders: StoredOrder[] = [];
  const counters: Record<string, number> = {};
  const version = priceListVersion(prices, now);
  const orderable = products.filter((p) => p.isActive && p.isAvailable);
  let id = 1;
  let lineId = 1;
  let historyId = 1;

  for (const d of distributors.filter((x) => x.status === 'ACTIVE' && x.primaryRouteId)) {
    const r = rng(d.id * 4513);
    for (let offset = -14; offset <= 1; offset += 1) {
      const date = addDays(today, offset);
      for (const cycle of cycles.filter((c) => c.isActive)) {
        const cutoff = cutoffInstant(date, cycleRule(cycle)).getTime();
        const open = now < cutoff;
        // Skip some slots so not every distributor orders every cycle.
        if (r() < (open ? 0.45 : 0.12)) continue;
        let status: OrderStatus;
        if (open) status = 'SUBMITTED';
        else if (offset < 0) status = 'DELIVERED';
        else if (cycle.code === 'AM') status = offset === 0 ? 'DELIVERED' : 'CONFIRMED';
        else status = 'CONFIRMED';

        const picks = [...orderable].sort(() => r() - 0.5).slice(0, 4 + Math.floor(r() * 5));
        const lines: StoredOrderLine[] = [];
        for (const p of picks) {
          const price = resolveFor(prices, p.id, d.id, d.primaryRouteId!, Math.min(now, cutoff));
          if (!price) continue;
          const step = Math.max(1, p.orderMultiple);
          const min = Math.max(p.minOrderQty, step);
          const perCrate = p.crateTypeId ? (p.unitsPerCrate ?? 0) : 0;
          // Crate products: one to five crates, sometimes with loose pieces.
          const quantity = perCrate
            ? (1 + Math.floor(r() * 5)) * perCrate + (r() < 0.4 ? Math.floor(r() * perCrate) : 0)
            : Math.ceil((min + Math.floor(r() * 6) * step) / step) * step;
          lines.push({
            id: lineId++,
            productId: p.id,
            quantity,
            unitPrice: price.price,
            taxRate: price.taxRate,
            deliveredQuantity: status === 'DELIVERED' ? quantity : null,
          });
        }
        if (lines.length === 0) continue;
        const prefix = `${cycle.code}${date}`;
        counters[prefix] = (counters[prefix] ?? 0) + 1;
        const submittedAt = new Date(
          Math.min(now, cutoff) - (3 + r() * 20) * 3_600_000,
        ).toISOString();
        const history: StoredOrderHistory[] = [
          {
            id: historyId++,
            fromStatus: null,
            toStatus: 'SUBMITTED',
            revision: 1,
            actorName: d.ownerName,
            actorType: 'USER',
            reason: null,
            diff: null,
            createdAt: submittedAt,
          },
        ];
        const steps: OrderStatus[] = ['CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED'];
        const upTo = steps.indexOf(status);
        for (let i = 0; i <= upTo; i += 1) {
          history.push({
            id: historyId++,
            fromStatus: i === 0 ? 'SUBMITTED' : steps[i - 1]!,
            toStatus: steps[i]!,
            revision: 1,
            actorName: i === 0 ? 'System' : 'Pooja Yadav',
            actorType: i === 0 ? 'SYSTEM' : 'USER',
            reason: null,
            diff: null,
            createdAt: new Date(cutoff + i * 3 * 3_600_000).toISOString(),
          });
        }
        orders.push({
          id,
          orderNumber: formatOrderNumber(cycle.code, date, counters[prefix]!),
          distributorId: d.id,
          routeId: d.primaryRouteId!,
          cycleCode: cycle.code,
          deliveryDate: date,
          status,
          source: r() > 0.3 ? 'MOBILE' : 'WEB',
          lines,
          priceListVersion: version,
          revision: 1,
          version: 1,
          cancelReason: null,
          rejectReason: null,
          overrideReason: null,
          submittedAt,
          createdAt: submittedAt,
          updatedAt: history.at(-1)!.createdAt,
          history,
        });
        id += 1;
      }
    }
  }
  // D-14: earlier deliveries were accepted the next morning; today's still wait for the distributor.
  for (const o of orders.filter((x) => x.status === 'DELIVERED' && x.deliveryDate < today)) {
    const owner = distributors.find((x) => x.id === o.distributorId)!;
    const acceptedAt = `${addDays(o.deliveryDate, 1)}T03:30:00.000Z`;
    o.acceptance = { acceptedAt, acceptedBy: owner.ownerName, byStaff: false, reason: null };
    o.history.push({
      id: historyId++,
      fromStatus: 'DELIVERED',
      toStatus: 'DELIVERED',
      revision: 1,
      actorName: owner.ownerName,
      actorType: 'USER',
      reason: null,
      diff: null,
      event: 'ACCEPTED',
      createdAt: acceptedAt,
    });
  }

  // Some deliveries fell short (Q-29), so accounts show short-supply credits.
  // A separate random stream keeps the rest of the seed unchanged.
  for (const o of orders.filter((x) => x.status === 'DELIVERED')) {
    const s = rng(o.id * 7919);
    if (s() >= 0.2) continue;
    const line = o.lines[Math.floor(s() * o.lines.length)]!;
    const step = Math.max(1, products.find((p) => p.id === line.productId)?.orderMultiple ?? 1);
    line.deliveredQuantity = Math.max(0, line.quantity - step * (1 + Math.floor(s() * 2)));
    const delivered = o.history.at(-1)!;
    delivered.reason = 'Short supply at the plant';
  }
  return { orders, counters };
}

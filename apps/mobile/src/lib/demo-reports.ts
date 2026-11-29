/**
 * The distributor's own figures for the Reports tab (FR-RPT-12), worked out
 * from the demo orders and crate movements, so Reports always agrees with
 * Orders and Retailers. Values are as supplied (DEC-049); cancelled and
 * rejected orders are counted apart and add nothing to value.
 * Until the API exists; then GET /reports/* returns the same figures.
 */
import {
  addDays,
  businessDateOf,
  fromPaise,
  lineTotal,
  sumPaise,
  toPaise,
  type BusinessDate,
} from '@dms/domain';
import type { Retailer } from '@dms/contracts';
import { create } from 'zustand';
import { suppliedValue, type DemoOrder } from './demo-orders';
import { crateBalance, type CrateMove } from './demo-retailers';

export type Period = 7 | 30;

export interface DayBar {
  date: BusinessDate;
  /** Paise. */
  am: number;
  pm: number;
}

export interface Report {
  from: BusinessDate;
  to: BusinessDate;
  orders: number;
  /** Rupees, "1234.50". */
  value: string;
  units: number;
  perDay: string;
  cancelled: number;
  /** Change in value from the period before, as a fraction; null when that period had none. */
  change: number | null;
  days: DayBar[];
  cycles: Record<'AM' | 'PM', { orders: number; value: number }>;
  top: { productId: number; units: number; value: number }[];
  crates: { issued: number; returned: number; withShops: number };
}

const DEAD = new Set(['DRAFT', 'CANCELLED', 'REJECTED']);
const live = (o: DemoOrder) => !DEAD.has(o.status);
const inRange = (o: DemoOrder, from: BusinessDate, to: BusinessDate) =>
  o.deliveryDate >= from && o.deliveryDate <= to;
const paiseOf = (o: DemoOrder) => toPaise(suppliedValue(o));

export function buildReport(
  orders: DemoOrder[],
  moves: CrateMove[],
  retailers: Retailer[],
  period: Period,
  now: Date,
): Report {
  const to = businessDateOf(now);
  const from = addDays(to, -(period - 1));
  const mine = orders.filter((o) => inRange(o, from, to));
  const kept = mine.filter(live);
  const value = sumPaise(kept.map(paiseOf));

  const before = orders.filter(
    (o) => live(o) && inRange(o, addDays(from, -period), addDays(from, -1)),
  );
  const prev = sumPaise(before.map(paiseOf));

  const days: DayBar[] = [];
  for (let i = 0; i < period; i += 1) {
    const date = addDays(from, i);
    const of = (c: 'AM' | 'PM') =>
      sumPaise(kept.filter((o) => o.deliveryDate === date && o.cycleCode === c).map(paiseOf));
    days.push({ date, am: of('AM'), pm: of('PM') });
  }

  const cycles = { AM: { orders: 0, value: 0 }, PM: { orders: 0, value: 0 } };
  for (const o of kept) {
    cycles[o.cycleCode].orders += 1;
    cycles[o.cycleCode].value += paiseOf(o);
  }

  const products = new Map<number, { units: number; value: number }>();
  let units = 0;
  for (const o of kept)
    for (const l of o.lines) {
      const q = l.dispatchedQuantity ?? l.quantity;
      units += q;
      const p = products.get(l.productId) ?? { units: 0, value: 0 };
      p.units += q;
      p.value += lineTotal(q, toPaise(l.unitPrice));
      products.set(l.productId, p);
    }
  const top = [...products.entries()]
    .map(([productId, v]) => ({ productId, ...v }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);

  const window = moves.filter((m) => m.date >= from && m.date <= to && m.status !== 'CANCELLED');
  const crates = {
    issued: window.filter((m) => m.kind === 'RETAILER_ISSUE').reduce((n, m) => n + m.quantity, 0),
    returned: window
      .filter((m) => m.kind === 'RETAILER_RETURN')
      .reduce((n, m) => n + m.quantity, 0),
    withShops: retailers.reduce((n, r) => n + crateBalance(moves, r.id), 0),
  };

  return {
    from,
    to,
    orders: kept.length,
    value: fromPaise(value),
    units,
    perDay: fromPaise(Math.round(value / period)),
    cancelled: mine.filter((o) => o.status === 'CANCELLED' || o.status === 'REJECTED').length,
    change: prev > 0 ? (value - prev) / prev : null,
    days,
    cycles,
    top,
    crates,
  };
}

/** The reports a distributor can download (the portal's list, FR-RPT-01..08). */
export const DOWNLOADABLE = [
  'daily-orders',
  'cycle-summary',
  'monthly-orders',
  'product-wise',
  'distributor-wise',
  'cancelled-orders',
  'crate-movements',
  'crate-balances',
] as const;
export type DownloadCode = (typeof DOWNLOADABLE)[number];

export interface ExportRequest {
  id: number;
  code: DownloadCode;
  format: 'XLSX' | 'PDF';
  from: BusinessDate;
  to: BusinessDate;
  /** FAILED only with the API, when the dairy server could not make the file. */
  status: 'RUNNING' | 'READY' | 'FAILED';
  at: string;
}

/**
 * Export requests (FR-RPT-11): each is prepared, then ready for 24 hours.
 * In the demo the dairy server that makes the file is not connected yet.
 */
interface ExportsState {
  requests: ExportRequest[];
  request: (
    code: DownloadCode,
    format: ExportRequest['format'],
    from: BusinessDate,
    to: BusinessDate,
  ) => void;
}

export const useExports = create<ExportsState>((set, get) => ({
  requests: [],
  request: (code, format, from, to) => {
    const id = (get().requests[0]?.id ?? 0) + 1;
    set((s) => ({
      requests: [
        {
          id,
          code,
          format,
          from,
          to,
          status: 'RUNNING',
          at: new Date().toISOString(),
        } as ExportRequest,
        ...s.requests,
      ].slice(0, 8),
    }));
    setTimeout(
      () =>
        set((s) => ({
          requests: s.requests.map((r): ExportRequest =>
            r.id === id ? { ...r, status: 'READY' } : r,
          ),
        })),
      1800,
    );
  },
}));

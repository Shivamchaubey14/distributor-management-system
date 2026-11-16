/**
 * Crate ledger seed (D-08, D-09): opening balances as adjustments at go-live,
 * crates sent with recent orders and returned at the depot, and retailer
 * issues and returns recorded by distributors. Balances are always derived
 * from these entries (FR-CRT-09), never stored.
 */
import type { CratePartyType, CrateTxnStatus, CrateTxnType } from '@dms/domain';
import { addDays, businessDateOf, suggestedDispatchCrates } from '@dms/domain';
import type { Product } from '@dms/contracts';
import type { StoredOrder } from './orders-data';
import { rng, type StoredRetailer } from './parties-data';

export interface StoredCrateTxn {
  id: number;
  txnNumber: string;
  txnType: CrateTxnType;
  status: CrateTxnStatus;
  txnDate: string;
  distributorId: number;
  retailerId: number | null;
  orderId: number | null;
  /** For ADJUSTMENT only: whose balance the signed quantities change. */
  adjustmentParty: CratePartyType | null;
  items: { crateTypeId: number; quantity: number; verifiedQuantity: number | null }[];
  notes: string | null;
  verificationRemarks: string | null;
  createdByName: string;
  createdByUserId: number | null;
  createdAt: string;
}

export const TXN_PREFIX: Record<CrateTxnType, string> = {
  RETAILER_RETURN: 'CR',
  RETAILER_ISSUE: 'CI',
  DAIRY_ISSUE: 'DI',
  DAIRY_RETURN: 'DR',
  ADJUSTMENT: 'CA',
};

/** "CR261120-000004" (FR-CRT-05); the sequence runs per prefix and date. */
export function formatTxnNumber(type: CrateTxnType, date: string, seq: number): string {
  return `${TXN_PREFIX[type]}${date.slice(2).replace(/-/g, '')}-${String(seq).padStart(6, '0')}`;
}

interface SeedInput {
  distributors: { id: number; status: string; ownerName: string }[];
  retailers: StoredRetailer[];
  orders: StoredOrder[];
  products: Product[];
}

export function seedCrates({ distributors, retailers, orders, products }: SeedInput) {
  const today = businessDateOf(new Date());
  const goLive = '2026-11-01';
  const txns: StoredCrateTxn[] = [];
  const counters: Record<string, number> = {};
  const add = (t: Omit<StoredCrateTxn, 'id' | 'txnNumber'>) => {
    const key = `${TXN_PREFIX[t.txnType]}${t.txnDate}`;
    counters[key] = (counters[key] ?? 0) + 1;
    txns.push({
      ...t,
      id: txns.length + 1,
      txnNumber: formatTxnNumber(t.txnType, t.txnDate, counters[key]!),
    });
  };
  const base = {
    status: 'SUBMITTED' as CrateTxnStatus,
    orderId: null,
    notes: null,
    verificationRemarks: null,
    createdByUserId: null,
  };

  for (const d of distributors.filter((x) => x.status === 'ACTIVE')) {
    const r = rng(d.id * 271);
    add({
      ...base,
      txnType: 'ADJUSTMENT',
      txnDate: goLive,
      distributorId: d.id,
      retailerId: null,
      adjustmentParty: 'DISTRIBUTOR',
      items: [{ crateTypeId: 1, quantity: 85 + Math.floor(r() * 80), verifiedQuantity: null }],
      notes: 'Opening balance at go-live',
      createdByName: 'Rahul Mishra',
      createdAt: '2026-11-01T04:30:00.000Z',
    });
    const mine = retailers.filter((x) => x.distributorId === d.id);
    for (const ret of mine) {
      const rr = rng(ret.id * 131);
      add({
        ...base,
        txnType: 'ADJUSTMENT',
        txnDate: goLive,
        distributorId: d.id,
        retailerId: ret.id,
        adjustmentParty: 'RETAILER',
        items: [{ crateTypeId: 1, quantity: 2 + Math.floor(rr() * 10), verifiedQuantity: null }],
        notes: 'Opening balance at go-live',
        createdByName: 'Rahul Mishra',
        createdAt: '2026-11-01T04:30:00.000Z',
      });
    }

    // Crates that went out with delivered orders in the last two weeks, and came back next day.
    for (const o of orders.filter(
      (x) =>
        x.distributorId === d.id &&
        x.status === 'DELIVERED' &&
        x.deliveryDate >= addDays(today, -14),
    )) {
      const crates = suggestedDispatchCrates(
        o.lines.map((l) => {
          const p = products.find((x) => x.id === l.productId);
          return {
            quantity: l.quantity,
            crateTypeId: p?.crateTypeId ?? null,
            unitsPerCrate: p?.unitsPerCrate ?? null,
          };
        }),
      );
      if (crates.size === 0) continue;
      const items = [...crates.entries()].map(([crateTypeId, quantity]) => ({
        crateTypeId,
        quantity,
        verifiedQuantity: null,
      }));
      add({
        ...base,
        txnType: 'DAIRY_ISSUE',
        txnDate: o.deliveryDate,
        distributorId: d.id,
        retailerId: null,
        orderId: o.id,
        adjustmentParty: null,
        items,
        createdByName: 'Pooja Yadav',
        createdAt: o.updatedAt,
      });
      if (o.deliveryDate < today) {
        add({
          ...base,
          txnType: 'DAIRY_RETURN',
          txnDate: addDays(o.deliveryDate, 1),
          distributorId: d.id,
          retailerId: null,
          adjustmentParty: null,
          items: items.map((i) => ({
            ...i,
            quantity: Math.max(1, Math.round(i.quantity * (0.8 + r() * 0.2))),
          })),
          createdByName: 'Pooja Yadav',
          createdAt: `${addDays(o.deliveryDate, 1)}T05:00:00.000Z`,
        });
      }
    }

    // Retailer movements recorded by the distributor: a few shops a day over two weeks.
    const active = mine.filter((x) => x.status === 'ACTIVE');
    const visits = Array.from({ length: 14 }, (_, back) =>
      active
        .filter(() => r() < 0.35)
        .slice(0, 3)
        .map((ret) => ({ ret, day: addDays(today, -back) })),
    ).flat();
    for (const { ret, day } of visits) {
      add({
        ...base,
        txnType: 'RETAILER_ISSUE',
        txnDate: day,
        distributorId: d.id,
        retailerId: ret.id,
        adjustmentParty: null,
        items: [{ crateTypeId: 1, quantity: 2 + Math.floor(r() * 3), verifiedQuantity: null }],
        createdByName: d.ownerName,
        createdAt: `${day}T03:00:00.000Z`,
      });
      add({
        ...base,
        status: r() > 0.5 ? 'VERIFIED' : 'SUBMITTED',
        txnType: 'RETAILER_RETURN',
        txnDate: day,
        distributorId: d.id,
        retailerId: ret.id,
        adjustmentParty: null,
        items: [{ crateTypeId: 1, quantity: 1 + Math.floor(r() * 3), verifiedQuantity: null }],
        createdByName: d.ownerName,
        createdAt: `${day}T12:00:00.000Z`,
      });
    }
  }
  return { crateTxns: txns, crateCounters: counters };
}

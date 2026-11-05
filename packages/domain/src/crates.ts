import { addDays } from './business-time';
import type { CratePartyType, CrateTxnStatus, CrateTxnType } from './enums';

/**
 * Crate balances (decision D-08). A balance is always derived from the
 * transaction ledger:
 *   retailer balance    = issued to retailer − returned by retailer ± adjustments
 *   distributor balance = issued by dairy − returned to dairy ± adjustments
 */

export interface CrateTxnItem {
  crateTypeId: number;
  /** Quantity as recorded. For ADJUSTMENT this is signed. */
  quantity: number;
  /** Quantity confirmed by ops on verification, if any. */
  verifiedQuantity?: number | null;
}

export interface CrateTxn {
  txnType: CrateTxnType;
  status: CrateTxnStatus;
  /** For ADJUSTMENT: which party the delta applies to. Ignored for other types. */
  adjustmentParty?: CratePartyType;
  items: readonly CrateTxnItem[];
}

/** Statuses that count towards balances. */
const COUNTED: readonly CrateTxnStatus[] = ['SUBMITTED', 'VERIFIED'];

/** The party whose balance a transaction changes, and the sign of the change. */
export function crateEffect(txn: Pick<CrateTxn, 'txnType' | 'adjustmentParty'>): {
  party: CratePartyType;
  sign: 1 | -1;
} {
  switch (txn.txnType) {
    case 'RETAILER_ISSUE':
      return { party: 'RETAILER', sign: 1 };
    case 'RETAILER_RETURN':
      return { party: 'RETAILER', sign: -1 };
    case 'DAIRY_ISSUE':
      return { party: 'DISTRIBUTOR', sign: 1 };
    case 'DAIRY_RETURN':
      return { party: 'DISTRIBUTOR', sign: -1 };
    case 'ADJUSTMENT':
      if (!txn.adjustmentParty) {
        throw new Error('An adjustment must name the party it applies to');
      }
      return { party: txn.adjustmentParty, sign: 1 };
  }
}

export function effectiveQuantity(item: CrateTxnItem): number {
  return item.verifiedQuantity ?? item.quantity;
}

/** Balance per crate type for one party, from that party's transactions. */
export function crateBalances(
  party: CratePartyType,
  txns: readonly CrateTxn[],
): Map<number, number> {
  const balances = new Map<number, number>();
  for (const txn of txns) {
    if (!COUNTED.includes(txn.status)) continue;
    const effect = crateEffect(txn);
    if (effect.party !== party) continue;
    for (const item of txn.items) {
      const delta = effect.sign * effectiveQuantity(item);
      balances.set(item.crateTypeId, (balances.get(item.crateTypeId) ?? 0) + delta);
    }
  }
  return balances;
}

export interface OrderLineForCrates {
  quantity: number;
  crateTypeId: number | null;
  unitsPerCrate: number | null;
}

/**
 * Suggested crate count per crate type when ops record a dispatch (Q-33):
 * each product line needs ceil(quantity / unitsPerCrate) crates. Lines whose
 * product has no crate type are skipped. Ops can edit the result.
 */
export function suggestedDispatchCrates(lines: readonly OrderLineForCrates[]): Map<number, number> {
  const result = new Map<number, number>();
  for (const line of lines) {
    if (line.crateTypeId === null || !line.unitsPerCrate || line.unitsPerCrate < 1) continue;
    const crates = Math.ceil(line.quantity / line.unitsPerCrate);
    result.set(line.crateTypeId, (result.get(line.crateTypeId) ?? 0) + crates);
  }
  return result;
}

/** One day of crate movement for a distributor (all quantities are crates). */
export interface DailyCrateRow {
  date: string;
  receivedFromDairy: number;
  returnedToDairy: number;
  issuedToRetailers: number;
  returnedByRetailers: number;
  /** Signed corrections to the distributor's own balance. */
  adjustedWithYou: number;
  /** Signed corrections to retailer balances. */
  adjustedWithRetailers: number;
  /** End-of-day balance with the distributor (dairy issues − dairy returns ± corrections). */
  withYou: number;
  /** End-of-day balance held by the distributor's retailers. */
  withRetailers: number;
  /** Counted transactions on the day. */
  movements: number;
}

export interface DatedCrateTxn extends CrateTxn {
  txnDate: string;
}

/**
 * Day-by-day crate movement between two business dates (inclusive), newest
 * first, with balances carried from everything before the range. Only
 * submitted and verified transactions count; a crate type narrows it to that type.
 */
export function dailyCrateMovements(
  txns: readonly DatedCrateTxn[],
  from: string,
  to: string,
  crateTypeId: number | null = null,
): { opening: { withYou: number; withRetailers: number }; days: DailyCrateRow[] } {
  const qty = (t: DatedCrateTxn) =>
    t.items
      .filter((i) => crateTypeId === null || i.crateTypeId === crateTypeId)
      .reduce((s, i) => s + effectiveQuantity(i), 0);
  const counted = txns.filter((t) => COUNTED.includes(t.status));

  let withYou = 0;
  let withRetailers = 0;
  const apply = (t: DatedCrateTxn) => {
    const e = crateEffect(t);
    const q = e.sign * qty(t);
    if (e.party === 'DISTRIBUTOR') withYou += q;
    else withRetailers += q;
  };
  for (const t of counted) if (t.txnDate < from) apply(t);
  const opening = { withYou, withRetailers };

  const days: DailyCrateRow[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const today = counted.filter((t) => t.txnDate === d && qty(t) !== 0);
    const of = (type: CrateTxn['txnType']) =>
      today.filter((t) => t.txnType === type).reduce((s, t) => s + qty(t), 0);
    const adjusted = (party: 'DISTRIBUTOR' | 'RETAILER') =>
      today
        .filter((t) => t.txnType === 'ADJUSTMENT' && t.adjustmentParty === party)
        .reduce((s, t) => s + qty(t), 0);
    for (const t of today) apply(t);
    days.push({
      date: d,
      receivedFromDairy: of('DAIRY_ISSUE'),
      returnedToDairy: of('DAIRY_RETURN'),
      issuedToRetailers: of('RETAILER_ISSUE'),
      returnedByRetailers: of('RETAILER_RETURN'),
      adjustedWithYou: adjusted('DISTRIBUTOR'),
      adjustedWithRetailers: adjusted('RETAILER'),
      withYou,
      withRetailers,
      movements: today.length,
    });
  }
  return { opening, days: days.reverse() };
}

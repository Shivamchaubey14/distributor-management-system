/**
 * The dairy's stock register (DEC-059), one row per product per business
 * date, in pieces:
 *
 *   closing = opening + received − sold − returned + adjusted
 *
 * - received: what arrived from the supplier on posted GRNs for that date;
 * - sold: what was sent to distributors for that delivery date (dispatched or
 *   delivered orders, the quantity actually sent);
 * - returned: what went back to the supplier on those GRNs (leaking, damaged,
 *   short-dated);
 * - adjusted: signed corrections and opening balances entered by staff.
 *
 * Opening is the closing of the day before: every movement dated earlier,
 * added up from zero at go-live.
 */
import type { BusinessDate } from './business-time';

export type StockMoveKind = 'RECEIVED' | 'SOLD' | 'RETURNED' | 'ADJUSTED';

export interface StockMove {
  productId: number;
  date: BusinessDate;
  kind: StockMoveKind;
  /** Pieces; ADJUSTED may be negative, the others are counted as given. */
  pieces: number;
}

export interface StockRow {
  productId: number;
  opening: number;
  received: number;
  sold: number;
  returned: number;
  adjusted: number;
  closing: number;
}

const effect = (m: StockMove) =>
  m.kind === 'RECEIVED' || m.kind === 'ADJUSTED' ? m.pieces : -m.pieces;

/** One row per product asked for, in that order; products with no movement show zeros. */
export function stockRegister(
  date: BusinessDate,
  productIds: readonly number[],
  moves: readonly StockMove[],
): StockRow[] {
  const rows = new Map<number, StockRow>(
    productIds.map((id) => [
      id,
      { productId: id, opening: 0, received: 0, sold: 0, returned: 0, adjusted: 0, closing: 0 },
    ]),
  );
  for (const m of moves) {
    const r = rows.get(m.productId);
    if (!r) continue;
    if (m.date < date) r.opening += effect(m);
    else if (m.date === date) {
      if (m.kind === 'RECEIVED') r.received += m.pieces;
      else if (m.kind === 'SOLD') r.sold += m.pieces;
      else if (m.kind === 'RETURNED') r.returned += m.pieces;
      else r.adjusted += m.pieces;
    }
  }
  for (const r of rows.values())
    r.closing = r.opening + r.received - r.sold - r.returned + r.adjusted;
  return [...rows.values()];
}

/** Pieces as whole crates and loose pieces (crates only when the product travels in crates). */
export function asCrates(
  pieces: number,
  unitsPerCrate: number | null,
): { crates: number; loose: number } {
  if (!unitsPerCrate || unitsPerCrate <= 0) return { crates: 0, loose: pieces };
  const sign = pieces < 0 ? -1 : 1;
  const abs = Math.abs(pieces);
  return { crates: sign * Math.floor(abs / unitsPerCrate), loose: sign * (abs % unitsPerCrate) };
}

/** The GRN book's numbering: GRN/26-27/0001, by Indian financial year (April to March). */
export function grnNumber(date: BusinessDate, sequence: number): string {
  return `GRN/${financialYear(date)}/${String(sequence).padStart(4, '0')}`;
}

/** The Indian financial year (April to March) a date falls in, as 26-27. */
export function financialYear(date: BusinessDate): string {
  const [y, m] = date.split('-').map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

/** DEC-071: a dispatch slip's number, DS/26-27/0001, running through the financial year. */
export function dispatchSlipNumber(date: BusinessDate, sequence: number): string {
  return `DS/${financialYear(date)}/${String(sequence).padStart(4, '0')}`;
}

/**
 * The crate desk for staff on the phone (DEC-055 part 2), as the web admin's
 * Crates: what each distributor holds, returns from shops waiting for the
 * dairy's check (crates.verify), and crates sent or brought back outside
 * dispatch (crates.dairy) or adjusted (crates.adjust).
 *
 * Govind Kumar's (SD10001) crates are his app's own record (useRetailers), so
 * a check or a movement here shows in his Crates at once. The other
 * distributors start from an opening balance and move with dispatch
 * (useDairy.crates) and what is recorded here. Until the API exists.
 */
import { create } from 'zustand';
import { businessDateOf, type BusinessDate } from '@dms/domain';
import { LIVE } from '../api';
import { heldBalance, useRetailers, type CrateMove } from '../demo-retailers';
import { GOVIND, useDairy, type StaffOrder } from './dairy';

export type DairyKind = 'DAIRY_ISSUE' | 'DAIRY_RETURN' | 'ADJUSTMENT';

export interface DeskMove {
  id: number;
  distributorId: number;
  kind: DairyKind;
  date: BusinessDate;
  /** Crates; an adjustment may be negative. */
  quantity: number;
  notes: string | null;
  number: string;
  by: string;
  at: string;
}

/** Opening balance at go-live for the distributors without an app record here. */
export const openingOf = (distributorId: number) => 30 + ((distributorId * 7) % 25);

export const useCrateDesk = create<{
  moves: DeskMove[];
  /** With the API: crates each distributor holds (GET /crates/balances). */
  held: Map<number, number> | null;
  /** With the API: returns from shops waiting for the dairy's check. */
  toVerify: CrateMove[];
}>(() => ({ moves: [], held: null, toVerify: [] }));

const PREFIX: Record<DairyKind, string> = {
  DAIRY_ISSUE: 'DI',
  DAIRY_RETURN: 'DR',
  ADJUSTMENT: 'CA',
};

/** Crates each distributor holds (FR-CRT-10), by distributor id. */
export function useCratesHeld(): Map<number, number> {
  const govind = useRetailers((s) => s.moves);
  const dispatch = useDairy((s) => s.crates);
  const orders = useDairy((s) => s.others);
  const desk = useCrateDesk((s) => s.moves);
  const fromApi = useCrateDesk((s) => s.held);
  if (LIVE) return fromApi ?? new Map();
  const held = new Map<number, number>();
  held.set(GOVIND, heldBalance(govind));
  const owner = new Map<number, StaffOrder>(orders.map((o) => [o.id, o]));
  const add = (did: number, n: number) => held.set(did, (held.get(did) ?? openingOf(did)) + n);
  for (const c of dispatch) {
    const o = owner.get(c.orderId);
    if (o) add(o.distributorId, c.given - c.takenBack);
  }
  for (const m of desk) add(m.distributorId, m.kind === 'DAIRY_RETURN' ? -m.quantity : m.quantity);
  return held;
}

export const heldBy = (held: Map<number, number>, distributorId: number) =>
  held.get(distributorId) ??
  // With the API every balance comes from it (no made-up opening figures).
  (LIVE ? 0 : undefined) ??
  (distributorId === GOVIND ? 0 : openingOf(distributorId));

/** Returns from shops waiting for the dairy's check (only Govind Kumar records them in the demo). */
export function useReturnsToVerify(): CrateMove[] {
  const moves = useRetailers((s) => s.moves);
  const fromApi = useCrateDesk((s) => s.toVerify);
  if (LIVE) return fromApi;
  return moves.filter((m) => m.kind === 'RETAILER_RETURN' && m.status === 'SUBMITTED');
}

/**
 * Record crates sent to or brought back by a distributor, or an adjustment
 * (signed quantity, reason required). Returns the movement number.
 */
export function recordDeskMove(
  distributorId: number,
  kind: DairyKind,
  quantity: number,
  notes: string | null,
  who: string,
): string | null {
  if (quantity === 0) return null;
  if (kind !== 'ADJUSTMENT' && quantity < 0) return null;
  if (kind === 'ADJUSTMENT' && !notes?.trim()) return null;
  const date = businessDateOf(new Date());
  if (distributorId === GOVIND)
    return useRetailers
      .getState()
      .recordDairyMove({ kind, date, quantity, notes: notes?.trim() || null }).number;
  const moves = useCrateDesk.getState().moves;
  const head = `${PREFIX[kind]}${date.replace(/-/g, '').slice(2)}`;
  const seq = moves.filter((m) => m.number.startsWith(head)).length + 1;
  const number = `${head}-${String(seq + 500).padStart(4, '0')}`;
  useCrateDesk.setState({
    moves: [
      {
        id: moves.length + 1,
        distributorId,
        kind,
        date,
        quantity,
        notes: notes?.trim() || null,
        number,
        by: who,
        at: new Date().toISOString(),
      },
      ...moves,
    ],
  });
  return number;
}

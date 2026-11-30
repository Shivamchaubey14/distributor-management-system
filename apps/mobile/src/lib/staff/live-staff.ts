/**
 * The staff app on the phone with the API: the daily work (orders, dispatch,
 * crates at dispatch) on the dairy's real data.
 *
 * As on the distributor side, the screens keep reading the same stores
 * (useDairy, useMasters); with the API (LIVE) those are filled from it:
 *
 *   GET /masters/routes, /masters/delivery-cycles, /masters/non-delivery-dates
 *   GET /distributors                 every distributor (approvals change it on the API)
 *   GET /orders, GET /orders/:id      every route the staff member may see, the last 14 days and ahead
 *   GET /crates/transactions          crates given and taken back with each order
 *
 * and the staff actions go to the API (its state machine, cutoff and
 * permissions apply):
 *
 *   POST /orders/:id/transitions      confirm, reject, start processing, deliver, cancel
 *   PUT  /orders/:id/dispatch         what is sent, the reason, mark dispatched (DEC-048)
 *   POST /crates/dairy-movements      crates given with the order (once) and taken back
 */
import * as Crypto from 'expo-crypto';
import { useQuery } from '@tanstack/react-query';
import { isApiError } from '@dms/api-client';
import type { CrateTxn, OrderDetail, OrderSummary } from '@dms/contracts';
import {
  addDays,
  businessDateOf,
  type OrderAction,
  type OrderStatus,
  type PaymentMode,
} from '@dms/domain';
import { useSession } from '@/stores/session';
import {
  accounts as accountsApi,
  crates,
  distributors,
  LIVE,
  orders as ordersApi,
  retailers,
} from '../api';
import { useRetailers, type CrateMove } from '../demo-retailers';
import { toMove } from '../live-retailers';
import { toDemoOrder } from '../live-orders';
import { DISTRIBUTORS, useDairy, type Distributor, type StaffOrder } from './dairy';
import { loadStatement, useLiveAccounts, type AccountRow } from './accounts';
import { useCrateDesk, type DairyKind } from './crates';
import { loadAdmin } from './live-admin';
import { loadAllMasters } from './live-masters';
import { loadGrns } from './grn';
import { useParties, type PartyDetails } from './parties';

/** Every page of a list (the API gives at most 100 rows a page). */
async function allPages<T>(
  read: (q: { page: number; pageSize: number }) => Promise<{ data: T[]; meta: { total: number } }>,
) {
  const rows: T[] = [];
  for (let page = 1; ; page++) {
    const p = await read({ page, pageSize: 100 });
    rows.push(...p.data);
    if (rows.length >= p.meta.total || p.data.length === 0) return rows;
  }
}

/** A read the staff member's role may not allow (e.g. masters for a dispatcher): skip it. */
const allowed = <T>(p: Promise<T>) => p.catch(() => null);

let crateTypeId: number | null = null;

export async function loadMasters() {
  // Every master list, the cycles' rules and the non-delivery days (live-masters.ts).
  const [, types] = await Promise.all([loadAllMasters(), allowed(crates.types())]);
  if (types) crateTypeId = types.find((t) => t.isActive)?.id ?? null;
}

export async function loadDistributors() {
  const rows = await allPages((q) => distributors.list(q));
  const list: Distributor[] = rows.map((d) => ({
    id: d.id,
    code: d.code,
    firmName: d.firmName,
    ownerName: d.ownerName,
    status: d.status,
    routeId: d.routes.find((r) => r.isPrimary)?.id ?? d.routes[0]?.id ?? null,
    mobile: d.mobile,
    statusReason: d.statusReason,
  }));
  // The screens read the seeded list plus "added": with the API, all of them are the API's.
  DISTRIBUTORS.length = 0;
  useDairy.setState({ added: list, changes: {} });
  // Their business details, as the API keeps them (the demo's made-up ones are not used).
  useParties.setState({
    details: Object.fromEntries(
      rows.map((d): [number, PartyDetails] => [
        d.id,
        {
          email: d.email,
          gstin: d.gstin,
          panMasked: d.panMasked ?? '',
          address: [d.addressLine1, d.addressLine2, d.locality, d.city, d.district, d.state]
            .filter(Boolean)
            .join(', ')
            .concat(d.pincode ? ` ${d.pincode}` : ''),
          city: d.city,
          district: d.district,
          latitude: d.latitude,
          longitude: d.longitude,
          submittedAt: d.createdAt,
        },
      ]),
    ),
  });
}

const stamp = (o: OrderSummary) =>
  [o.updatedAt, o.status, o.payment?.paid ?? '', o.acceptedAt ?? ''].join('|');
const seen = new Map<number, string>();

const toStaffOrder = (d: OrderDetail): StaffOrder => ({
  ...toDemoOrder(d),
  distributorId: d.distributor.id,
  routeId: d.route.id,
});

/**
 * How far back orders are kept: two weeks for the daily work; two months once
 * the dairy reports are opened (a 30-day view compared with the 30 days before).
 */
let historyDays = 14;

export async function loadStaffOrders() {
  const today = businessDateOf(new Date());
  const rows = await allPages((q) =>
    ordersApi.list({ ...q, deliveryDateFrom: addDays(today, -historyDays) }),
  );
  // Drafts are the distributor's own.
  const visible = rows.filter((o) => o.status !== 'DRAFT');
  const held = new Map(useDairy.getState().others.map((o) => [o.id, o]));
  const stale = visible.filter((o) => !held.has(o.id) || seen.get(o.id) !== stamp(o));
  for (let i = 0; i < stale.length; i += 6)
    for (const d of await Promise.all(stale.slice(i, i + 6).map((o) => ordersApi.get(o.id)))) {
      held.set(d.id, toStaffOrder(d));
      seen.set(d.id, stamp(d));
    }
  const list = visible.map((o) => held.get(o.id)!);
  useDairy.setState({ others: list });
  await loadDispatchCrates(list);
}

/** Crates given with each order and taken back (DAIRY_ISSUE / DAIRY_RETURN with the order). */
async function loadDispatchCrates(list: StaffOrder[]) {
  const byNumber = new Map(list.map((o) => [o.orderNumber, o.id]));
  const counts = (t: CrateTxn) => t.status !== 'CANCELLED' && t.status !== 'REJECTED';
  const [issued, returned] = await Promise.all([
    allowed(allPages((q) => crates.transactions({ ...q, txnType: 'DAIRY_ISSUE' }))),
    allowed(allPages((q) => crates.transactions({ ...q, txnType: 'DAIRY_RETURN' }))),
  ]);
  const sums = new Map<number, { given: number; takenBack: number }>();
  const add = (rows: CrateTxn[] | null, key: 'given' | 'takenBack') => {
    for (const t of rows ?? []) {
      const id = t.orderNumber ? byNumber.get(t.orderNumber) : undefined;
      if (!id || !counts(t)) continue;
      const s = sums.get(id) ?? { given: 0, takenBack: 0 };
      s[key] += t.totalQuantity;
      sums.set(id, s);
    }
  };
  add(issued, 'given');
  add(returned, 'takenBack');
  useDairy.setState({
    crates: [...sums].map(([orderId, s]) => ({ orderId, ...s })),
  });
}

const keep = async (id: number) => {
  const d = await ordersApi.get(id);
  seen.set(d.id, stamp(d));
  const o = toStaffOrder(d);
  useDairy.setState((s) => ({ others: s.others.map((x) => (x.id === id ? o : x)) }));
  return o;
};

const codeOf = (err: unknown) => (isApiError(err) ? err.code : 'NETWORK');

/** DEC-072/073: the driver's or the dispatcher's signature on a slip; null when saved, else the API's code. */
export async function liveSignSlip(
  o: StaffOrder,
  slipId: number,
  signature: string,
  signer: 'DRIVER' | 'DISPATCHER' = 'DRIVER',
): Promise<string | null> {
  try {
    await ordersApi.signDispatchSlip(o.id, slipId, signature, signer);
    await keep(o.id);
    return null;
  } catch (err) {
    return codeOf(err);
  }
}

/** A staff action on an order, by the API's state machine; the new status or the API's code. */
export async function liveStaffAction(
  o: StaffOrder,
  action: OrderAction,
  reason?: string | null,
): Promise<{ ok: true; to: OrderStatus } | { ok: false; code: string }> {
  if (action === 'DISPATCH') return { ok: false, code: 'INVALID_STATUS_TRANSITION' };
  try {
    await ordersApi.transition(o.id, {
      action: action as 'CONFIRM',
      ...(reason?.trim() ? { reason: reason.trim() } : {}),
    });
    const after = await keep(o.id);
    return { ok: true, to: after.status };
  } catch (err) {
    return { ok: false, code: codeOf(err) };
  }
}

/**
 * Dispatch (DEC-048) with the API: the quantities sent per line, the reason
 * when they differ, optionally marked dispatched; then the crates. The API
 * keeps one "given" record per order (corrections are adjustments), so a
 * different figure later is refused; crates taken back add to what was
 * recorded.
 */
export async function liveDispatch(
  o: StaffOrder,
  input: {
    sent: Record<number, number>;
    reason: string | null;
    markDispatched: boolean;
    given: number;
    takenBack: number;
  },
): Promise<string | null> {
  const changed = o.lines.some((l) => (input.sent[l.productId] ?? l.quantity) !== l.quantity);
  if (changed && !input.reason?.trim()) return 'REASON_REQUIRED';
  try {
    await ordersApi.dispatch(o.id, {
      version: o.version ?? 1,
      lines: o.lines.map((l) => ({
        lineId: l.lineId!,
        dispatchedQuantity: input.sent[l.productId] ?? l.quantity,
      })),
      ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
      markDispatched: input.markDispatched,
    });
  } catch (err) {
    return codeOf(err);
  }
  const before = useDairy.getState().crates.find((c) => c.orderId === o.id) ?? {
    given: 0,
    takenBack: 0,
  };
  const move = async (type: 'DAIRY_ISSUE' | 'DAIRY_RETURN', quantity: number) => {
    if (quantity <= 0) return;
    if (crateTypeId === null) await loadMasters();
    await crates.recordDairyMovement(
      {
        type,
        distributorId: o.distributorId,
        orderId: o.id,
        txnDate: businessDateOf(new Date()),
        items: [{ crateTypeId: crateTypeId!, quantity }],
      },
      Crypto.randomUUID(),
    );
  };
  try {
    if (before.given > 0 && input.given !== before.given) return 'DUPLICATE';
    if (input.takenBack < before.takenBack) return 'DUPLICATE';
    if (before.given === 0) await move('DAIRY_ISSUE', input.given);
    await move('DAIRY_RETURN', input.takenBack - before.takenBack);
  } catch (err) {
    return codeOf(err);
  } finally {
    await keep(o.id).catch(() => undefined);
    await loadDispatchCrates(useDairy.getState().others).catch(() => undefined);
  }
  return null;
}

/** The crate desk: what each distributor holds, returns to check, and shop names. */
export async function loadCrateDesk() {
  const [balances, toVerify, shops] = await Promise.all([
    allowed(allPages((q) => crates.balances({ ...q, partyType: 'DISTRIBUTOR' }))),
    allowed(
      allPages((q) =>
        crates.transactions({ ...q, txnType: 'RETAILER_RETURN', status: 'SUBMITTED' }),
      ),
    ),
    allowed(allPages((q) => retailers.list(q))),
  ]);
  useCrateDesk.setState({
    held: balances ? new Map(balances.map((b) => [b.partyId, b.total])) : null,
    toVerify: (toVerify ?? []).map(toMove),
  });
  if (shops) useRetailers.setState({ retailers: shops });
}

/** The dairy's check of a recorded return (FR-CRT-07); false when the API refused it. */
export async function liveVerifyReturn(
  move: CrateMove,
  decision: 'VERIFIED' | 'REJECTED',
  counted: number,
  remarks: string | null,
): Promise<boolean> {
  if (crateTypeId === null) await loadMasters();
  try {
    await crates.verify(move.id, {
      decision,
      ...(decision === 'VERIFIED'
        ? { items: [{ crateTypeId: crateTypeId!, verifiedQuantity: counted }] }
        : {}),
      ...(remarks?.trim() ? { remarks: remarks.trim() } : {}),
    });
    await loadCrateDesk();
    return true;
  } catch {
    return false;
  }
}

/**
 * Crates sent to or brought back by a distributor outside dispatch, or an
 * adjustment (signed, with a reason). The movement number, or the API's code.
 */
export async function liveDeskMove(
  distributorId: number,
  kind: DairyKind,
  quantity: number,
  notes: string | null,
): Promise<{ number: string } | { code: string }> {
  if (crateTypeId === null) await loadMasters();
  const txnDate = businessDateOf(new Date());
  try {
    const t =
      kind === 'ADJUSTMENT'
        ? await crates.adjust({
            partyType: 'DISTRIBUTOR',
            partyId: distributorId,
            txnDate,
            items: [{ crateTypeId: crateTypeId!, delta: quantity }],
            reason: notes?.trim() ?? '',
          })
        : await crates.recordDairyMovement(
            {
              type: kind,
              distributorId,
              txnDate,
              items: [{ crateTypeId: crateTypeId!, quantity }],
              ...(notes?.trim() ? { notes: notes.trim() } : {}),
            },
            Crypto.randomUUID(),
          );
    await loadCrateDesk();
    return { number: t.txnNumber };
  } catch (err) {
    return { code: codeOf(err) };
  }
}

/** Every distributor's account totals (GET /accounts, every page). */
export async function loadAccounts() {
  const rows = await allowed(allPages((q) => accountsApi.list(q)));
  if (!rows) return;
  useLiveAccounts.setState({
    rows: new Map(
      rows.map((a): [number, AccountRow] => [
        a.distributor.id,
        {
          distributorId: a.distributor.id,
          totals: { billed: a.billed, credit: a.credit, paid: a.paid, outstanding: a.outstanding },
          lastPayment: a.lastPaymentDate,
        },
      ]),
    ),
  });
}

/** A payment received outside the app, recorded by staff (credit to the account, DEC-061). */
export async function liveRecordPayment(
  distributorId: number,
  input: { amount: string; mode: PaymentMode; date: string; reference: string | null },
): Promise<string | null> {
  try {
    await accountsApi.recordPayment(
      distributorId,
      {
        amount: input.amount,
        mode: input.mode,
        date: input.date,
        ...(input.reference?.trim() ? { reference: input.reference.trim() } : {}),
      },
      Crypto.randomUUID(),
    );
    await Promise.all([loadAccounts(), loadStatement(distributorId)]);
    return null;
  } catch (err) {
    return codeOf(err);
  }
}

/** Approve an application (FR-AUTH-13) on the API: its route; the API gives the code. */
export async function liveApprove(id: number, routeId: number | null): Promise<string> {
  if (routeId === null) return 'ROUTE_REQUIRED';
  try {
    const d = await distributors.approve(id, [routeId], routeId);
    await loadDistributors();
    return d.code ?? '';
  } catch (err) {
    return codeOf(err);
  }
}

/** Reject an application with the reason the applicant sees; null when done. */
export async function liveReject(id: number, reason: string): Promise<string | null> {
  try {
    await distributors.reject(id, reason.trim());
    await loadDistributors();
    return null;
  } catch (err) {
    return codeOf(err);
  }
}

/** Suspend, deactivate (with a reason) or reactivate; null when done. */
export async function liveSetStatus(
  id: number,
  status: 'ACTIVE' | 'SUSPENDED' | 'INACTIVE',
  reason: string | null,
): Promise<string | null> {
  try {
    await distributors.setStatus(id, status, reason?.trim() || undefined);
    await loadDistributors();
    return null;
  } catch (err) {
    return codeOf(err);
  }
}

if (LIVE) {
  useDairy.setState({ others: [], crates: [], sweep: () => undefined });
  // The demo's sample documents, bank accounts and history are not shown with the API.
  useParties.setState({ documents: [], banks: [], events: [] });
}

/** Keep the staff data fresh while the staff app is open (every minute). */
export function useLiveStaff() {
  return useQuery({
    queryKey: ['live-staff'],
    enabled: LIVE && useSession.getState().session?.kind === 'staff',
    refetchInterval: 60_000,
    queryFn: async () => {
      await loadMasters();
      await Promise.all([
        loadDistributors(),
        loadStaffOrders(),
        loadCrateDesk(),
        loadAccounts(),
        allowed(loadGrns()),
        allowed(loadAdmin()),
      ]);
      return Date.now();
    },
  });
}

/** The dairy reports screen: keep two months of orders (read once; then only changed ones). */
export function useLongerOrderHistory() {
  return useQuery({
    queryKey: ['live-staff-history'],
    enabled: LIVE,
    staleTime: Infinity,
    queryFn: async () => {
      historyDays = 62;
      await loadStaffOrders();
      return Date.now();
    },
  });
}

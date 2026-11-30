/**
 * Distributor accounts for staff on the phone (DEC-055 part 2), as the web
 * admin's Accounts: billed, short-supply credit, paid and outstanding per
 * distributor, the running statement, and payments received outside the app
 * (accounts.payments.record).
 *
 * Govind Kumar's (SD10001) account is his app's own (useOrders), so a payment
 * recorded here shows in his Account at once. The other distributors start
 * from a balance brought forward and add their delivered orders here.
 * Until the API exists.
 */
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { accounts as accountsApi, LIVE } from '../api';
import type { AccountTotals } from '@dms/contracts';
import {
  addDays,
  businessDateOf,
  fromPaise,
  sumPaise,
  toPaise,
  type BusinessDate,
  type PaymentMode,
} from '@dms/domain';
import {
  buildAccount,
  buildStatement,
  orderValue,
  suppliedValue,
  useOrders,
  type AccountPayment,
  type StatementEntry,
} from '../demo-orders';
import { GOVIND, useDairy, type StaffOrder } from './dairy';

export interface StaffPayment extends AccountPayment {
  distributorId: number;
}

/** Brought forward for the other distributors: most owe a few days' supply, one is in advance. */
export const openingOf = (distributorId: number): string =>
  distributorId === 9 ? '-2500.00' : fromPaise(((distributorId * 7919) % 6_000) * 100);

/**
 * Payments before today, as the web seed: most distributors settle every
 * three days, so the last few deliveries are still owed; one (SD10005) is
 * behind, with nothing paid in the last nine days.
 */
function seedPayments(): StaffPayment[] {
  const orders = useDairy.getState().others;
  const today = businessDateOf(new Date());
  const out: StaffPayment[] = [];
  const modes: PaymentMode[] = ['UPI', 'BANK_TRANSFER', 'CASH', 'CHEQUE'];
  for (const did of new Set(orders.map((o) => o.distributorId))) {
    const delivered = orders.filter((o) => o.distributorId === did && o.status === 'DELIVERED');
    const lastDay = did === 7 ? -9 : -3;
    for (let day = -30; day <= lastDay; day += 3) {
      const date = addDays(today, day);
      const from = addDays(date, -3);
      const due = sumPaise(
        delivered
          .filter((o) => o.deliveryDate > from && o.deliveryDate <= date)
          .map((o) => toPaise(suppliedValue(o))),
      );
      if (due <= 0) continue;
      const mode = modes[(did + day + 30) % modes.length]!;
      out.push({
        id: out.length + 1,
        distributorId: did,
        date,
        amount: fromPaise(due),
        mode,
        reference:
          mode === 'CASH'
            ? null
            : `${mode === 'CHEQUE' ? 'CHQ' : 'UTR'}${100000 + did * 977 + day * -13}`,
        recordedBy: 'Rahul Mishra',
      });
    }
  }
  return out;
}

export const useStaffPayments = create<{ payments: StaffPayment[] }>(() => ({
  payments: seedPayments(),
}));

/** With the API: every distributor's account (GET /accounts) and the statements read. */
export const useLiveAccounts = create<{
  rows: Map<number, AccountRow> | null;
  statements: Record<number, StatementEntry[]>;
}>(() => ({ rows: null, statements: {} }));

/** A statement from the API, oldest first, amounts in paise, as the screens hold it. */
export async function loadStatement(distributorId: number) {
  const s = await accountsApi.statement(distributorId);
  const stub = (o: { id: number; orderNumber: string | null } | null) =>
    (o ? { id: o.id, orderNumber: o.orderNumber } : null) as unknown as StaffOrder;
  const entries: StatementEntry[] = [...s.entries].reverse().map((e) => {
    const base = {
      date: e.date as BusinessDate,
      amount: toPaise(e.amount),
      balance: toPaise(e.balance),
    };
    if (e.kind === 'PAYMENT')
      return {
        ...base,
        kind: 'PAYMENT' as const,
        order: e.order ? stub(e.order) : null,
        mode: e.mode!,
        recordedBy: e.recordedBy,
        reference: e.reference,
      };
    if (e.kind === 'CREDIT')
      return {
        ...base,
        kind: 'CREDIT' as const,
        order: stub(e.order),
        shortUnits: e.shortUnits ?? 0,
      };
    return { ...base, kind: 'BILL' as const, order: stub(e.order) };
  });
  useLiveAccounts.setState((st) => ({
    statements: { ...st.statements, [distributorId]: entries },
  }));
  return entries.length;
}

export interface AccountRow {
  distributorId: number;
  totals: AccountTotals;
  lastPayment: BusinessDate | null;
}

function totalsFor(
  distributorId: number,
  orders: StaffOrder[],
  payments: StaffPayment[],
): AccountTotals {
  const delivered = orders.filter(
    (o) => o.distributorId === distributorId && o.status === 'DELIVERED',
  );
  const billed = sumPaise(delivered.map((o) => toPaise(orderValue(o))));
  const credit = sumPaise(
    delivered.map((o) => Math.max(0, toPaise(orderValue(o)) - toPaise(suppliedValue(o)))),
  );
  const paid = sumPaise(
    payments.filter((p) => p.distributorId === distributorId).map((p) => toPaise(p.amount)),
  );
  return {
    billed: fromPaise(billed),
    credit: fromPaise(credit),
    paid: fromPaise(paid),
    outstanding: fromPaise(toPaise(openingOf(distributorId)) + billed - credit - paid),
  };
}

/** Every distributor's account totals, by distributor id. */
export function useAccounts(): Map<number, AccountRow> {
  const mine = useOrders((s) => s.orders);
  const minePaid = useOrders((s) => s.accountPayments);
  const others = useDairy((s) => s.others);
  const payments = useStaffPayments((s) => s.payments);
  const fromApi = useLiveAccounts((s) => s.rows);
  if (LIVE) return fromApi ?? new Map();
  const out = new Map<number, AccountRow>();
  const govindLast = [
    ...minePaid.map((p) => p.date),
    ...mine.filter((o) => toPaise(o.paid) > 0).map((o) => o.paidOn ?? o.deliveryDate),
  ].sort();
  out.set(GOVIND, {
    distributorId: GOVIND,
    totals: buildAccount(mine, minePaid),
    lastPayment: govindLast.at(-1) ?? null,
  });
  for (const did of new Set(others.map((o) => o.distributorId))) {
    const last = payments
      .filter((p) => p.distributorId === did)
      .map((p) => p.date)
      .sort()
      .at(-1);
    out.set(did, {
      distributorId: did,
      totals: totalsFor(did, others, payments),
      lastPayment: last ?? null,
    });
  }
  return out;
}

/** The running statement for one distributor, oldest first (as the web's StatementCard). */
export function useStatement(distributorId: number): StatementEntry[] {
  const mine = useOrders((s) => s.orders);
  const minePaid = useOrders((s) => s.accountPayments);
  const others = useDairy((s) => s.others);
  const payments = useStaffPayments((s) => s.payments);
  const fromApi = useLiveAccounts((s) => s.statements[distributorId]);
  useQuery({
    queryKey: ['live-statement', distributorId],
    enabled: LIVE,
    refetchInterval: 60_000,
    queryFn: () => loadStatement(distributorId),
  });
  if (LIVE) return fromApi ?? [];
  if (distributorId === GOVIND) return buildStatement(mine, minePaid, new Date());
  const theirs = others.filter((o) => o.distributorId === distributorId);
  const paid = payments.filter((p) => p.distributorId === distributorId);
  // buildStatement starts from Govind Kumar's balance; move it to this distributor's.
  const entries = buildStatement(theirs, paid, new Date());
  const shift = toPaise(openingOf(distributorId)) - (entries[0]?.amount ?? 0);
  return entries.map((e) =>
    e.kind === 'BROUGHT_FORWARD'
      ? { ...e, amount: e.amount + shift, balance: e.balance + shift }
      : { ...e, balance: e.balance + shift },
  );
}

export type PaymentError = 'AMOUNT' | 'FUTURE_DATE';

/** A payment received outside the app (cash, cheque, transfer or UPI), recorded by staff. */
export function recordPayment(
  distributorId: number,
  input: { amount: string; mode: PaymentMode; date: BusinessDate; reference: string | null },
  who: string,
): PaymentError | null {
  const paise = toPaise(input.amount);
  if (!Number.isFinite(paise) || paise <= 0) return 'AMOUNT';
  if (input.date > businessDateOf(new Date())) return 'FUTURE_DATE';
  const payment = {
    date: input.date,
    amount: fromPaise(paise),
    mode: input.mode,
    reference: input.reference?.trim() || null,
    recordedBy: who,
  };
  if (distributorId === GOVIND) {
    useOrders.setState((s) => ({
      accountPayments: [...s.accountPayments, { id: s.accountPayments.length + 1, ...payment }],
    }));
    return null;
  }
  useStaffPayments.setState((s) => ({
    payments: [...s.payments, { id: s.payments.length + 1, distributorId, ...payment }],
  }));
  return null;
}

/**
 * An account's totals right now, outside a screen (the AI assistant, DEC-066):
 * the same figures useAccounts gives a screen.
 */
export function accountTotalsNow(distributorId: number): AccountTotals {
  const { orders, accountPayments } = useOrders.getState();
  if (distributorId === GOVIND) return buildAccount(orders, accountPayments);
  return totalsFor(distributorId, useDairy.getState().others, useStaffPayments.getState().payments);
}

/** Distributors with an account (Govind Kumar and everyone with an order), outside a screen. */
export function accountIdsNow(): number[] {
  return [GOVIND, ...new Set(useDairy.getState().others.map((o) => o.distributorId))];
}

/** The running statement right now, outside a screen (as useStatement). */
export function statementNow(distributorId: number): StatementEntry[] {
  const { orders, accountPayments } = useOrders.getState();
  if (distributorId === GOVIND) return buildStatement(orders, accountPayments, new Date());
  const theirs = useDairy.getState().others.filter((o) => o.distributorId === distributorId);
  const paid = useStaffPayments
    .getState()
    .payments.filter((p) => p.distributorId === distributorId);
  const entries = buildStatement(theirs, paid, new Date());
  const shift = toPaise(openingOf(distributorId)) - (entries[0]?.amount ?? 0);
  return entries.map((e) =>
    e.kind === 'BROUGHT_FORWARD'
      ? { ...e, amount: e.amount + shift, balance: e.balance + shift }
      : { ...e, balance: e.balance + shift },
  );
}

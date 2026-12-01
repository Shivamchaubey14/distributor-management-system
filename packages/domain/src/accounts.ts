/**
 * Distributor account (Q-29, Q-14 as answered 2026-11-21; DEC-048). A
 * delivered order is billed at its ordered value. The dispatcher may send more
 * or less than was ordered: what is supplied (received if recorded, else what
 * was dispatched) decides the account. Units short are credited back and extra
 * units are charged, both at the order's GST-inclusive unit price. Payments
 * that staff record reduce what is owed:
 *
 *   outstanding = billed + extra supply − short-supply credit − paid
 *
 * A negative outstanding is money the dairy holds for the distributor (advance).
 */
import { lineTotal, sumPaise, toPaise, type Paise } from './money';

export const PAYMENT_MODES = ['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const ACCOUNT_ENTRY_KINDS = ['BILL', 'CREDIT', 'PAYMENT'] as const;
export type AccountEntryKind = (typeof ACCOUNT_ENTRY_KINDS)[number];

export interface DeliveredLine {
  quantity: number;
  /** Null until staff record what was delivered. */
  deliveredQuantity: number | null;
  /** What the dispatcher sent (DEC-048); null or absent when sent as ordered. */
  dispatchedQuantity?: number | null;
  /** GST-inclusive unit price, e.g. "30.00". */
  unitPrice: string;
}

type SuppliedLine = Pick<DeliveredLine, 'quantity' | 'deliveredQuantity' | 'dispatchedQuantity'>;

/** What the distributor got on a line: received when recorded, else dispatched; null if neither. */
export function suppliedQuantity(line: SuppliedLine): number | null {
  return line.deliveredQuantity ?? line.dispatchedQuantity ?? null;
}

/** Units ordered but not supplied on one line (never negative). */
export function shortQuantity(line: SuppliedLine): number {
  const supplied = suppliedQuantity(line);
  if (supplied === null) return 0;
  return Math.max(0, line.quantity - supplied);
}

/** Units supplied beyond the order on one line (never negative, DEC-048). */
export function extraQuantity(line: SuppliedLine): number {
  const supplied = suppliedQuantity(line);
  if (supplied === null) return 0;
  return Math.max(0, supplied - line.quantity);
}

/** Value charged for extra supply: extra units × unit price, summed over lines (DEC-048). */
export function extraSupplyCharge(lines: readonly DeliveredLine[]): Paise {
  return sumPaise(lines.map((l) => lineTotal(extraQuantity(l), toPaise(l.unitPrice))));
}

/** Value credited for short supply: missing units × unit price, summed over lines. */
export function shortSupplyCredit(lines: readonly DeliveredLine[]): Paise {
  return sumPaise(lines.map((l) => lineTotal(shortQuantity(l), toPaise(l.unitPrice))));
}

/** Signed effect of an entry on what the distributor owes. */
export function entryEffect(kind: AccountEntryKind, amount: Paise): Paise {
  return kind === 'BILL' ? amount : -amount;
}

export function outstandingOf(totals: { billed: Paise; credit: Paise; paid: Paise }): Paise {
  return totals.billed - totals.credit - totals.paid;
}

/**
 * DEC-061: an order the distributor has submitted but not paid for in full is
 * not placed yet; it shows as payment pending. (At the cutoff it is still
 * confirmed and the amount stays owed, as the owner decided.)
 */
export function awaitsPayment(order: {
  status: string;
  payment: { status: OrderPaymentStatus } | null;
}): boolean {
  return order.status === 'SUBMITTED' && !!order.payment && order.payment.status !== 'PAID';
}

export const ORDER_PAYMENT_STATUSES = ['PAID', 'PART_PAID', 'PENDING'] as const;
export type OrderPaymentStatus = (typeof ORDER_PAYMENT_STATUSES)[number];

export interface OrderPaymentState {
  /** Amount the order asks for: its value less any short-supply credit. */
  due: Paise;
  paid: Paise;
  status: OrderPaymentStatus;
  /** Date of the payment that settled the order in full. */
  paidOn: string | null;
  /**
   * DEC-060: part of `paid` that came from the account (credit left by a
   * reduced or short-supplied order, an advance, or a payment not made for
   * this order) rather than from payments made for this order.
   */
  fromCredit: Paise;
  /**
   * DEC-060: money paid for this order beyond what it now asks for (staff
   * reduced it, or the dispatcher sent less). It is credited to the
   * distributor's account and settles other orders.
   */
  credited: Paise;
}

/**
 * DEC-061 (replaces DEC-042's oldest-first rule): a payment made for an order
 * (paid from that order's payment window) settles that order; anything it no
 * longer needs is credit. Every other payment (e.g. cash recorded by staff)
 * is credit too. Credit pays an order only when the distributor chooses to use
 * it there ("Use my credit"), recorded as a credit application, in date order
 * and never beyond the credit there is. Nothing is settled automatically.
 */
export function allocatePayments(
  orders: readonly { id: number; due: Paise }[],
  payments: readonly { date: string; amount: Paise; orderId?: number | null }[],
  applications: readonly { date: string; amount: Paise; orderId: number }[] = [],
): Map<number, OrderPaymentState> {
  const result = new Map<number, OrderPaymentState>();
  // First, payments tied to an order go to that order.
  const tied = new Map<number, { paid: Paise; paidOn: string | null; credited: Paise }>();
  const general: { date: string; amount: Paise }[] = [];
  for (const pay of payments) {
    const target = pay.orderId != null ? orders.find((o) => o.id === pay.orderId) : undefined;
    if (!target) {
      general.push(pay);
      continue;
    }
    const t = tied.get(target.id) ?? { paid: 0, paidOn: null, credited: 0 };
    const take = Math.min(pay.amount, Math.max(0, target.due - t.paid));
    t.paid += take;
    if (t.paid >= target.due && t.paidOn === null && take > 0) t.paidOn = pay.date;
    // DEC-060: what this order no longer needs goes to the account as credit.
    t.credited += pay.amount - take;
    tied.set(target.id, t);
    if (pay.amount > take) general.push({ date: pay.date, amount: pay.amount - take });
  }
  // The credit pool, used only where the distributor chose to (DEC-061).
  let pool = sumPaise(general.map((g) => g.amount));
  const applied = new Map<number, { amount: Paise; date: string }>();
  for (const app of [...applications].sort((a, b) => a.date.localeCompare(b.date))) {
    const target = orders.find((o) => o.id === app.orderId);
    if (!target) continue;
    const already = (tied.get(target.id)?.paid ?? 0) + (applied.get(target.id)?.amount ?? 0);
    const take = Math.min(app.amount, Math.max(0, target.due - already), pool);
    if (take <= 0) continue;
    pool -= take;
    applied.set(target.id, {
      amount: (applied.get(target.id)?.amount ?? 0) + take,
      date: app.date,
    });
  }
  for (const o of orders) {
    const direct = tied.get(o.id)?.paid ?? 0;
    const fromCredit = applied.get(o.id)?.amount ?? 0;
    const paid = direct + fromCredit;
    let paidOn: string | null = tied.get(o.id)?.paidOn ?? null;
    if (paid >= o.due && fromCredit > 0) {
      const last = applied.get(o.id)!.date;
      paidOn = paidOn && paidOn > last ? paidOn : last;
    }
    if (o.due <= 0) paidOn = null;
    result.set(o.id, {
      due: o.due,
      paid,
      status: paid >= o.due ? 'PAID' : paid > 0 ? 'PART_PAID' : 'PENDING',
      paidOn,
      fromCredit,
      credited: tied.get(o.id)?.credited ?? 0,
    });
  }
  return result;
}

/**
 * DEC-060 / DEC-061: account money not used by any order: credit from reduced
 * or short orders, advances and payments not made for an order. The
 * distributor chooses to use it on an order ("Use my credit").
 */
export function unusedCredit(
  allocation: ReadonlyMap<number, OrderPaymentState>,
  payments: readonly { amount: Paise }[],
): Paise {
  const received = sumPaise(payments.map((p) => p.amount));
  const used = sumPaise([...allocation.values()].map((s) => s.paid));
  return Math.max(0, received - used);
}

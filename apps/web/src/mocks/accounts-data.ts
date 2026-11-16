/**
 * Payments, payment requests and credit use as the mock stores them, and a
 * seeded payment history (see seedPayments).
 */
import {
  addDays,
  businessDateOf,
  fromPaise,
  PAYMENT_MODES,
  shortSupplyCredit,
  extraSupplyCharge,
  toPaise,
  type PaymentMode,
} from '@dms/domain';
import type { StoredOrder } from './orders-data';
import { orderTotals } from './orders-data';
import { rng } from './parties-data';

export interface StoredPayment {
  id: number;
  distributorId: number;
  date: string;
  amount: string;
  mode: PaymentMode;
  reference: string | null;
  note: string | null;
  recordedBy: string;
  createdAt: string;
  /** The order a payment was made for (paid from its payment window), if any (DEC-061). */
  orderId?: number | null;
}

/** A UPI payment request (DEC-043); see paymentIntentSchema. */
export interface StoredPaymentIntent {
  id: string;
  distributorId: number;
  orderId: number | null;
  orderNumber: string | null;
  amount: string;
  reference: string;
  status: 'PENDING' | 'PAID' | 'EXPIRED';
  createdAt: string;
  expiresAt: string;
  paid: { at: string; utr: string; payerName: string; payerVpa: string; payeeName: string } | null;
  /** DEC-060: how an order balance was worked out, in rupees. */
  breakdown?: { due: string; paidForOrder: string; fromCredit: string } | null;
  /** DEC-060: staff member who asked for the balance. */
  requestedBy?: string | null;
  /** DEC-061: credit (rupees) to use on the order when this payment arrives. */
  creditUsed?: string;
}

/** DEC-061: credit the distributor chose to use on one order. */
export interface StoredCreditApplication {
  id: number;
  distributorId: number;
  orderId: number;
  date: string;
  amount: string;
  createdAt: string;
}

/** What a delivered order adds to the account: its value plus extra supply less short supply. */
export function netBillPaise(o: StoredOrder): number {
  return (
    toPaise(orderTotals(o.lines).grandTotal) +
    extraSupplyCharge(o.lines) -
    shortSupplyCredit(o.lines)
  );
}

/**
 * Seeded payment history (DEC-061): each order is paid from its own payment
 * window the day before delivery, so it is placed. Orders still waiting for
 * payment (submitted) are left unpaid, distributor 3 is behind (nothing paid
 * for the last nine days) and distributor 2 has ₹5,000 of credit from a
 * payment recorded at the depot.
 */
export function seedPayments(orders: StoredOrder[]): StoredPayment[] {
  const today = businessDateOf(new Date());
  const payments: StoredPayment[] = [];
  let id = 1;
  const placed = orders
    .filter((o) => !['DRAFT', 'SUBMITTED', 'CANCELLED', 'REJECTED'].includes(o.status))
    .sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate) || a.id - b.id);
  for (const o of placed) {
    if (o.distributorId === 3 && o.deliveryDate > addDays(today, -9)) continue;
    const r = rng(o.id * 131);
    const date = addDays(o.deliveryDate, -1) > today ? today : addDays(o.deliveryDate, -1);
    const mode = PAYMENT_MODES[Math.floor(r() * PAYMENT_MODES.length)]!;
    payments.push({
      id: id++,
      distributorId: o.distributorId,
      date,
      amount: fromPaise(netBillPaise(o)),
      mode,
      reference:
        mode === 'CASH'
          ? null
          : `${mode === 'CHEQUE' ? 'CHQ' : 'UTR'}${String(Math.floor(r() * 1e9)).padStart(9, '0')}`,
      note: o.orderNumber ? `Payment for ${o.orderNumber}` : null,
      recordedBy: mode === 'UPI' ? 'UPI (automatic)' : 'Rahul Mishra',
      createdAt: `${date}T06:30:00.000Z`,
      orderId: o.id,
    });
  }
  if (orders.some((o) => o.distributorId === 2)) {
    const date = addDays(today, -3);
    payments.push({
      id,
      distributorId: 2,
      date,
      amount: fromPaise(500_000),
      mode: 'CASH',
      reference: null,
      note: 'Paid at the depot',
      recordedBy: 'Rahul Mishra',
      createdAt: `${date}T06:30:00.000Z`,
      orderId: null,
    });
  }
  return payments;
}

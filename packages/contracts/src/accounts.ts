import { z } from 'zod';
import { ACCOUNT_ENTRY_KINDS, PAYMENT_MODES } from '@dms/domain';
import {
  businessDateSchema,
  idSchema,
  moneySchema,
  optionalText,
  pageQuerySchema,
  timestampSchema,
} from './common';

/**
 * Distributor accounts (Q-29 / Q-14, answered 2026-11-21): bills for delivered
 * orders, short-supply credits and payments recorded by staff.
 */
export const paymentModeSchema = z.enum(PAYMENT_MODES);
export const accountEntryKindSchema = z.enum(ACCOUNT_ENTRY_KINDS);

const refSchema = z.object({ id: idSchema, code: z.string(), name: z.string() });

export const accountTotalsSchema = z.object({
  /** Ordered value of delivered orders. */
  billed: moneySchema,
  /** Value of units ordered but not delivered. */
  credit: moneySchema,
  paid: moneySchema,
  /** billed − credit − paid; negative means the distributor has paid ahead. */
  outstanding: moneySchema,
});
export type AccountTotals = z.infer<typeof accountTotalsSchema>;

export const accountSummarySchema = accountTotalsSchema.extend({
  distributor: refSchema,
  route: refSchema.nullable(),
  lastPaymentDate: businessDateSchema.nullable(),
});
export type AccountSummary = z.infer<typeof accountSummarySchema>;

export const accountEntrySchema = z.object({
  /** "BILL-12", "EXTRA-12", "CREDIT-12" (order id) or "PAYMENT-3". EXTRA is a BILL for extra supply. */
  id: z.string(),
  kind: accountEntryKindSchema,
  date: businessDateSchema,
  amount: moneySchema,
  order: z.object({ id: idSchema, orderNumber: z.string().nullable() }).nullable(),
  /** Credit lines: units short across the order. */
  shortUnits: z.number().int().nullable(),
  /** Extra-supply bills (DEC-048): units sent beyond the order. */
  extraUnits: z.number().int().nullable().default(null),
  mode: paymentModeSchema.nullable(),
  reference: z.string().nullable(),
  note: z.string().nullable(),
  recordedBy: z.string().nullable(),
  /** Outstanding after this entry. */
  balance: moneySchema,
});
export type AccountEntry = z.infer<typeof accountEntrySchema>;

export const accountStatementSchema = z.object({
  summary: accountSummarySchema,
  /** Newest first. */
  entries: z.array(accountEntrySchema),
});
export type AccountStatement = z.infer<typeof accountStatementSchema>;

export const accountListQuerySchema = pageQuerySchema.extend({
  routeId: idSchema.optional(),
  /** Only accounts with something owed. */
  owing: z.enum(['true', 'false']).optional(),
});
export type AccountListQuery = Partial<z.infer<typeof accountListQuerySchema>>;

export const paymentInputSchema = z.object({
  amount: moneySchema.refine((v) => Number(v) > 0, { error: 'validation.amountPositive' }),
  date: businessDateSchema,
  mode: paymentModeSchema,
  reference: optionalText(60),
  note: optionalText(255),
});
export type PaymentInput = z.input<typeof paymentInputSchema>;

/** Staff-side list totals across every account in scope. */
export const accountsOverviewSchema = accountTotalsSchema.extend({
  owingCount: z.number().int(),
  generatedAt: timestampSchema,
});
export type AccountsOverview = z.infer<typeof accountsOverviewSchema>;

/**
 * A payment request for UPI (DEC-043). In production a payment provider
 * creates it (dynamic QR or virtual account) and calls our webhook when the
 * money arrives; the app polls it and shows the receipt. The demo build has a
 * simulate endpoint standing in for that webhook.
 */
export const paymentIntentSchema = z.object({
  id: z.string(),
  orderId: idSchema.nullable(),
  orderNumber: z.string().nullable(),
  amount: moneySchema,
  /** What the payer quotes: the order number, or the distributor code. */
  reference: z.string(),
  status: z.enum(['PENDING', 'PAID', 'EXPIRED']),
  createdAt: timestampSchema,
  expiresAt: timestampSchema,
  /** Receipt details once the money has arrived. */
  paid: z
    .object({
      at: timestampSchema,
      utr: z.string(),
      payerName: z.string(),
      payerVpa: z.string(),
      payeeName: z.string(),
    })
    .nullable(),
  /**
   * DEC-060, order payments only: how the amount was worked out. The order's
   * value now, less what was paid for it, less account credit used = amount.
   */
  breakdown: z
    .object({ due: moneySchema, paidForOrder: moneySchema, fromCredit: moneySchema })
    .nullable()
    .default(null),
  /** DEC-060: the staff member who asked for this balance; null when the distributor started it. */
  requestedBy: z.string().nullable().default(null),
  /**
   * DEC-061: account credit the distributor chose to use on the order ("Use my
   * credit"). It is taken when this payment arrives; `amount` is what is left.
   */
  creditUsed: moneySchema.default('0.00'),
});
export type PaymentIntent = z.infer<typeof paymentIntentSchema>;

export const createPaymentIntentSchema = z.object({
  /** Pay for this order; without it, pay the account's outstanding balance. */
  orderId: idSchema.optional(),
  /** DEC-061, order payments: use account credit first and pay the rest. */
  useCredit: z.boolean().default(false),
});
export type CreatePaymentIntentInput = z.input<typeof createPaymentIntentSchema>;

/** DEC-061: what is left to pay on an order, and the credit the distributor could use on it. */
export const orderPaymentOptionsSchema = z.object({
  orderId: idSchema,
  orderNumber: z.string().nullable(),
  /** The order's value now. */
  due: moneySchema,
  paidForOrder: moneySchema,
  /** Credit already used on this order. */
  fromCredit: moneySchema,
  /** due − paid; zero when settled. */
  balance: moneySchema,
  /** Credit on the account not used by any order. */
  creditAvailable: moneySchema,
});
export type OrderPaymentOptions = z.infer<typeof orderPaymentOptionsSchema>;

export const useCreditSchema = z.object({ orderId: idSchema });

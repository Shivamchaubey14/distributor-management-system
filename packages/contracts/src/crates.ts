import { z } from 'zod';
import { CRATE_PARTY_TYPES, CRATE_TXN_STATUSES, CRATE_TXN_TYPES } from '@dms/domain';
import {
  businessDateSchema,
  msg,
  idSchema,
  optionalText,
  pageQuerySchema,
  reasonSchema,
  timestampSchema,
} from './common';

export const crateTxnTypeSchema = z.enum(CRATE_TXN_TYPES);
export const crateTxnStatusSchema = z.enum(CRATE_TXN_STATUSES);
export const cratePartyTypeSchema = z.enum(CRATE_PARTY_TYPES);

const crateLinesSchema = z
  .array(
    z.object({
      crateTypeId: idSchema,
      quantity: z
        .number()
        .int({ error: 'validation.quantity.integer' })
        .min(1, { error: 'validation.quantity.integer' })
        .max(10_000),
    }),
  )
  .min(1, { error: 'validation.crates.noLines' })
  .refine((items) => new Set(items.map((i) => i.crateTypeId)).size === items.length, {
    error: 'validation.crates.duplicateType',
  });

/** Retailer return or issue, recorded by the distributor (D-08, Q-33). */
export const retailerCrateTxnSchema = z.object({
  retailerId: idSchema,
  txnDate: businessDateSchema,
  items: crateLinesSchema,
  notes: optionalText(500),
  clientRef: z.uuid().optional(),
});
export type RetailerCrateTxnInput = z.input<typeof retailerCrateTxnSchema>;

/** Dairy ↔ distributor movement, recorded by ops. */
export const dairyCrateTxnSchema = z.object({
  type: z.enum(['DAIRY_ISSUE', 'DAIRY_RETURN']),
  distributorId: idSchema,
  orderId: idSchema.optional(),
  txnDate: businessDateSchema,
  items: crateLinesSchema,
  notes: optionalText(500),
});
export type DairyCrateTxnInput = z.input<typeof dairyCrateTxnSchema>;

/** Opening balance or correction; quantities are signed deltas. */
export const crateAdjustmentSchema = z.object({
  partyType: cratePartyTypeSchema,
  partyId: idSchema,
  txnDate: businessDateSchema,
  items: z
    .array(
      z.object({
        crateTypeId: idSchema,
        delta: z
          .number()
          .int()
          .refine((v) => v !== 0, { error: 'validation.crates.zeroDelta' }),
      }),
    )
    .min(1),
  reason: reasonSchema,
});

export const crateVerifySchema = z.object({
  decision: z.enum(['VERIFIED', 'REJECTED']),
  items: z
    .array(z.object({ crateTypeId: idSchema, verifiedQuantity: z.number().int().min(0) }))
    .optional(),
  remarks: optionalText(255),
});

export const crateTxnSchema = z.object({
  id: idSchema,
  txnNumber: z.string(),
  txnType: crateTxnTypeSchema,
  status: crateTxnStatusSchema,
  txnDate: businessDateSchema,
  distributor: z.object({ id: idSchema, code: z.string().nullable(), name: z.string() }),
  retailer: z.object({ id: idSchema, code: z.string(), name: z.string() }).nullable(),
  orderNumber: z.string().nullable(),
  items: z.array(
    z.object({
      crateTypeId: idSchema,
      crateTypeName: z.string(),
      quantity: z.number().int(),
      verifiedQuantity: z.number().int().nullable(),
    }),
  ),
  totalQuantity: z.number().int(),
  notes: z.string().nullable(),
  verificationRemarks: z.string().nullable(),
  createdByName: z.string(),
  createdAt: timestampSchema,
  canCancel: z.boolean(),
});
export type CrateTxn = z.infer<typeof crateTxnSchema>;

export const crateTxnListQuerySchema = pageQuerySchema.extend({
  txnType: crateTxnTypeSchema.optional(),
  status: crateTxnStatusSchema.optional(),
  retailerId: idSchema.optional(),
  distributorId: idSchema.optional(),
  dateFrom: businessDateSchema.optional(),
  dateTo: businessDateSchema.optional(),
});
export type CrateTxnListQuery = z.input<typeof crateTxnListQuerySchema>;

export const crateBalanceSchema = z.object({
  partyType: cratePartyTypeSchema,
  partyId: idSchema,
  partyCode: z.string().nullable(),
  partyName: z.string(),
  balances: z.array(
    z.object({ crateTypeId: idSchema, crateTypeName: z.string(), balance: z.number().int() }),
  ),
  total: z.number().int(),
  lastMovementAt: timestampSchema.nullable(),
});
export type CrateBalance = z.infer<typeof crateBalanceSchema>;

export const crateBalanceQuerySchema = pageQuerySchema.extend({
  partyType: cratePartyTypeSchema.default('RETAILER'),
  distributorId: idSchema.optional(),
  routeId: idSchema.optional(),
  retailerId: idSchema.optional(),
});
export type CrateBalanceQuery = z.input<typeof crateBalanceQuerySchema>;
export type CrateAdjustmentInput = z.input<typeof crateAdjustmentSchema>;
export type CrateVerifyInput = z.input<typeof crateVerifySchema>;

/** Day-by-day crate movement for one distributor (FR-CRT, added 23 Nov 2026). */
export const crateDailyQuerySchema = z
  .object({
    dateFrom: businessDateSchema,
    dateTo: businessDateSchema,
    crateTypeId: idSchema.optional(),
    /** Staff only; distributors always see their own. */
    distributorId: idSchema.optional(),
  })
  .refine((q) => q.dateTo >= q.dateFrom, { error: msg.dateRange, path: ['dateTo'] });
export type CrateDailyQuery = z.input<typeof crateDailyQuerySchema>;

const dailyRowSchema = z.object({
  date: businessDateSchema,
  receivedFromDairy: z.number().int(),
  returnedToDairy: z.number().int(),
  issuedToRetailers: z.number().int(),
  returnedByRetailers: z.number().int(),
  adjustedWithYou: z.number().int(),
  adjustedWithRetailers: z.number().int(),
  withYou: z.number().int(),
  withRetailers: z.number().int(),
  movements: z.number().int(),
});
export type CrateDailyRow = z.infer<typeof dailyRowSchema>;

export const crateDailySchema = z.object({
  opening: z.object({ withYou: z.number().int(), withRetailers: z.number().int() }),
  /** Newest first. */
  days: z.array(dailyRowSchema),
});
export type CrateDaily = z.infer<typeof crateDailySchema>;

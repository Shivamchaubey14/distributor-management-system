/**
 * Goods received notes and the stock register (DEC-059). The dairy orders
 * from its supplier (Mother Dairy) on the distributors' demand; when the
 * truck arrives the dispatcher records a GRN, as in the paper GRN book:
 * transporter, vehicle, date and time, crates (and loose pieces) per product,
 * items written in by hand, empty crates sent back, items returned to the
 * supplier with the reason, and remarks. A posted GRN adds to stock; the
 * stock register shows opening, received, sold, returned and closing.
 */
import { z } from 'zod';
import { signatureSchema } from './signature';
import {
  businessDateSchema,
  idSchema,
  reasonSchema,
  requiredText,
  timestampSchema,
} from './common';

export const GRN_STATUSES = ['DRAFT', 'POSTED', 'CANCELLED'] as const;
export const grnStatusSchema = z.enum(GRN_STATUSES);
export type GrnStatus = z.infer<typeof grnStatusSchema>;

const count = z.number().int().min(0).max(99_999);

/** One line received: a catalogue product, or an item written in by hand (productId null). */
export const grnLineSchema = z.object({
  productId: idSchema.nullable(),
  /** Product name and pack as printed, or what was written in. */
  name: z.string(),
  crates: count,
  /** Loose pieces beyond whole crates. */
  pieces: count,
  /** Counted in TOTAL MILK CRATE (milk category) rather than PRODUCT CRATE. */
  isMilk: z.boolean(),
  /** crates × units per crate + pieces; 0 for hand-written items. */
  totalPieces: z.number().int(),
});
export type GrnLine = z.infer<typeof grnLineSchema>;

/** Goods sent back to the supplier on this truck (leaking, damaged, short-dated). */
export const grnReturnSchema = z.object({
  productId: idSchema.nullable(),
  name: z.string(),
  crates: count,
  pieces: count,
  reason: z.string(),
  totalPieces: z.number().int(),
});
export type GrnReturn = z.infer<typeof grnReturnSchema>;

export const grnSchema = z.object({
  id: idSchema,
  /** GRN/26-27/0001, by financial year. */
  grnNumber: z.string(),
  status: grnStatusSchema,
  /** The business date the stock is for (the delivery it serves). */
  stockDate: businessDateSchema,
  receivedAt: timestampSchema,
  supplierName: z.string(),
  transporterName: z.string(),
  vehicleNo: z.string(),
  lines: z.array(grnLineSchema),
  returns: z.array(grnReturnSchema),
  /** Empty crates handed back to the supplier with this truck. */
  emptyCratesSent: count,
  remarks: z.string().nullable(),
  totals: z.object({
    milkCrates: z.number().int(),
    productCrates: z.number().int(),
    netCrates: z.number().int(),
    returnedCrates: z.number().int(),
  }),
  createdBy: z.string(),
  createdAt: timestampSchema,
  postedBy: z.string().nullable(),
  postedAt: timestampSchema.nullable(),
  cancelledBy: z.string().nullable(),
  cancelledAt: timestampSchema.nullable(),
  cancelReason: z.string().nullable(),
  /**
   * DEC-075: the receiver's signature (SVG path data in SIGNATURE_BOX), taken
   * on the phone or the web while the GRN is recorded; it prints above the
   * receiver's line on the GRN. Who signed and when.
   */
  receiverSignature: z.string().nullable().default(null),
  receiverSignedAt: timestampSchema.nullable().default(null),
  receiverSignedBy: z.string().nullable().default(null),
});
export type Grn = z.infer<typeof grnSchema>;

const lineInput = z.object({
  productId: idSchema.nullable(),
  /** Required for a hand-written item. */
  name: z.string().trim().max(120).nullish(),
  crates: count,
  pieces: count.default(0),
});

/** Indian registration numbers, loosely: UP32MN1280, UP 32 MN 1280, DL1C1234. */
export const vehicleNoSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase().replace(/[\s-]+/g, ''))
  .pipe(z.string().regex(/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{3,4}$/, { error: 'validation.vehicleNo' }));

export const grnInputSchema = z.object({
  stockDate: businessDateSchema,
  receivedAt: timestampSchema,
  supplierName: requiredText(120),
  transporterName: requiredText(120),
  vehicleNo: vehicleNoSchema,
  lines: z.array(lineInput).max(300),
  returns: z.array(lineInput.extend({ reason: z.string().trim().max(255).nullish() })).max(100),
  emptyCratesSent: count.default(0),
  remarks: z.string().trim().max(1000).nullish(),
  /** DEC-075: the receiver signs while recording the GRN; left out, any signature already on a draft stays. */
  receiverSignature: signatureSchema.nullish(),
  /** True: post now (it counts in stock and cannot be edited); false: keep as a draft. */
  post: z.boolean(),
});
export type GrnInput = z.input<typeof grnInputSchema>;

export const grnCancelSchema = z.object({ reason: reasonSchema });

/** DEC-075: the receiver signs a GRN already recorded (PUT /grns/:id/signature). */
export const signGrnSchema = z.object({ signature: signatureSchema });

export const stockRowSchema = z.object({
  productId: idSchema,
  sku: z.string(),
  nameEn: z.string(),
  nameHi: z.string().nullable(),
  pack: z.string(),
  categoryCode: z.string(),
  unitsPerCrate: z.number().int().nullable(),
  opening: z.number().int(),
  received: z.number().int(),
  sold: z.number().int(),
  returned: z.number().int(),
  adjusted: z.number().int(),
  closing: z.number().int(),
});
export type StockRow = z.infer<typeof stockRowSchema>;

export const stockRegisterSchema = z.object({
  date: businessDateSchema,
  rows: z.array(stockRowSchema),
  /** Posted GRNs that day. */
  grns: z.array(z.object({ id: idSchema, grnNumber: z.string() })),
});
export type StockRegister = z.infer<typeof stockRegisterSchema>;

/** A correction or an opening balance (stock.adjust), signed, in pieces. */
export const stockAdjustInputSchema = z.object({
  date: businessDateSchema,
  productId: idSchema,
  pieces: z
    .number()
    .int()
    .min(-999_999)
    .max(999_999)
    .refine((v) => v !== 0, { error: 'validation.required' }),
  reason: reasonSchema,
});
export type StockAdjustInput = z.infer<typeof stockAdjustInputSchema>;

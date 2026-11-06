import { z } from 'zod';
import { isBusinessDate, normaliseIndianMobile, PLATFORMS } from '@dms/domain';

/**
 * Validation messages are translation keys (namespace "validation"), never
 * English sentences. Clients render them through i18n (NFR-I18N-06).
 */
export const msg = {
  required: 'validation.required',
  invalid: 'validation.invalid',
  mobile: 'validation.mobile',
  date: 'validation.date',
  dateRange: 'validation.dateRange',
  money: 'validation.money',
  tooLong: 'validation.tooLong',
  email: 'validation.email',
  pan: 'validation.pan',
  gstin: 'validation.gstin',
  ifsc: 'validation.ifsc',
  pincode: 'validation.pincode',
} as const;

export const idSchema = z.coerce.number().int().positive();
export type Id = z.infer<typeof idSchema>;

/** Money on the wire: a two-decimal string such as "1080.00". */
export const moneySchema = z.string().regex(/^-?\d{1,13}\.\d{2}$/, { error: msg.money });

/** Business date "YYYY-MM-DD" in Asia/Kolkata. */
export const businessDateSchema = z
  .string()
  .refine((value) => isBusinessDate(value), { error: msg.date });

/** ISO-8601 timestamp in UTC. */
export const timestampSchema = z.iso.datetime({ offset: true });

/** Accepts any common Indian mobile format and outputs E.164 (+91XXXXXXXXXX). */
export const mobileInputSchema = z
  .string({ error: msg.required })
  .trim()
  .min(1, { error: msg.required })
  .transform((value, ctx) => {
    const normalised = normaliseIndianMobile(value);
    if (!normalised) {
      ctx.addIssue({ code: 'custom', message: msg.mobile });
      return z.NEVER;
    }
    return normalised;
  });

/** Stored or returned mobile number, always E.164. */
export const mobileSchema = z.string().regex(/^\+91[6-9]\d{9}$/, { error: msg.mobile });

export const pincodeSchema = z.string().regex(/^[1-9]\d{5}$/, { error: msg.pincode });

export const requiredText = (max: number) =>
  z
    .string({ error: msg.required })
    .trim()
    .min(1, { error: msg.required })
    .max(max, { error: msg.tooLong });

export const optionalText = (max: number) =>
  z.string().trim().max(max, { error: msg.tooLong }).nullish();

/** Paired bilingual master data: English required, Hindi optional (falls back to English). */
export const bilingualNameInput = z.object({
  nameEn: requiredText(150),
  nameHi: optionalText(150),
});

export const latLngSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

// ---------------------------------------------------------------------------
// Pagination, sorting, envelopes
// ---------------------------------------------------------------------------

export const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().min(2).max(100).optional(),
  sort: z.string().max(100).optional(),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

export const cursorQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const pageMetaSchema = z.object({
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});
export type PageMeta = z.infer<typeof pageMetaSchema>;

export const cursorMetaSchema = z.object({
  nextCursor: z.string().nullable(),
});

export const dataEnvelope = <T extends z.ZodType>(data: T) => z.object({ data });

export const pageEnvelope = <T extends z.ZodType>(item: T) =>
  z.object({ data: z.array(item), meta: pageMetaSchema });

export const cursorEnvelope = <T extends z.ZodType>(item: T) =>
  z.object({ data: z.array(item), meta: cursorMetaSchema });

/** Delta sync for master data cached on mobile. */
export const updatedSinceQuerySchema = z.object({
  updatedSince: timestampSchema.optional(),
});

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'INVALID_CREDENTIALS',
  'TOKEN_EXPIRED',
  'OTP_INVALID',
  'OTP_EXPIRED',
  'FORBIDDEN',
  'ACCOUNT_INACTIVE',
  'ACCOUNT_PENDING_APPROVAL',
  'APP_VERSION_UNSUPPORTED',
  'NOT_FOUND',
  'VERSION_CONFLICT',
  'ORDER_SLOT_TAKEN',
  'DELIVERY_NOT_ACCEPTED',
  'DISPATCH_SLIPS_ISSUED',
  'DISPATCH_LOCKED',
  // DEC-075: a GRN's receiver signature, once given, is replaced only by an administrator.
  'SIGNATURE_LOCKED',
  'NOTHING_TO_PAY',
  'COVERED_BY_CREDIT',
  'NO_CREDIT',
  'PRICE_CHANGED',
  'INVALID_STATUS_TRANSITION',
  'DUPLICATE',
  'FILE_TOO_LARGE',
  'FILE_TYPE_NOT_ALLOWED',
  'CUTOFF_PASSED',
  'CUTOFF_NOT_REACHED',
  'REASON_REQUIRED',
  'DELIVERY_DATE_NOT_ALLOWED',
  'ROUTE_NOT_ASSIGNED',
  'PRODUCT_UNAVAILABLE',
  'QUANTITY_RULE_VIOLATION',
  'RETAILER_INACTIVE',
  'BACKDATE_LIMIT_EXCEEDED',
  'IDEMPOTENCY_KEY_REUSED',
  'RATE_LIMITED',
  'SERVICE_UNAVAILABLE',
  'EXPORT_EXPIRED',
  'OTP_SEND_LIMIT',
  'OTP_ATTEMPTS_EXCEEDED',
  'INTERNAL_ERROR',
] as const;
export const errorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const fieldErrorSchema = z.object({
  path: z.string(),
  code: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});
export type FieldError = z.infer<typeof fieldErrorSchema>;

export const errorEnvelopeSchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string(),
    details: z
      .object({
        fields: z.array(fieldErrorSchema).optional(),
      })
      .catchall(z.unknown())
      .optional(),
    requestId: z.string().optional(),
  }),
});
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;

/** Converts Zod issues to the API's field-error format. */
export function toFieldErrors(error: z.ZodError): FieldError[] {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    code: issue.message.startsWith('validation.') ? issue.message : msg.invalid,
  }));
}

export const reasonSchema = requiredText(255);
export const idempotencyKeySchema = z.uuid();

/** The device a session is for (sign-in, registration). */
export const deviceInfoSchema = z.object({
  deviceUid: z.string().min(8).max(64),
  platform: z.enum(PLATFORMS),
  deviceName: z.string().max(100).optional(),
  appVersion: z.string().max(20).optional(),
  osVersion: z.string().max(40).optional(),
});
export type DeviceInfo = z.infer<typeof deviceInfoSchema>;

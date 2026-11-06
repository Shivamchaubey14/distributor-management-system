import { z } from 'zod';
import {
  DISTRIBUTOR_STATUSES,
  DOCUMENT_STATUSES,
  VERIFICATION_STATUSES,
  isValidGstin,
  isValidIfsc,
  isValidPan,
} from '@dms/domain';
import {
  businessDateSchema,
  idSchema,
  latLngSchema,
  mobileInputSchema,
  mobileSchema,
  msg,
  optionalText,
  pageQuerySchema,
  pincodeSchema,
  reasonSchema,
  requiredText,
  timestampSchema,
  deviceInfoSchema,
} from './common';

export const distributorStatusSchema = z.enum(DISTRIBUTOR_STATUSES);

const upper = z.string().trim().toUpperCase();
export const panSchema = upper.refine(isValidPan, { error: msg.pan });
export const gstinSchema = upper.refine(isValidGstin, { error: msg.gstin });
export const ifscSchema = upper.refine(isValidIfsc, { error: msg.ifsc });

const addressFields = {
  addressLine1: requiredText(150),
  addressLine2: optionalText(150),
  locality: optionalText(100),
  city: requiredText(80),
  district: requiredText(80),
  state: requiredText(80),
  pincode: pincodeSchema,
};

export const distributorSchema = z.object({
  id: idSchema,
  code: z.string().nullable(),
  firmName: z.string(),
  ownerName: z.string(),
  mobile: mobileSchema,
  altMobile: mobileSchema.nullable(),
  email: z.string().nullable(),
  gstin: z.string().nullable(),
  panMasked: z.string().nullable(),
  addressLine1: z.string(),
  addressLine2: z.string().nullable(),
  locality: z.string().nullable(),
  city: z.string(),
  district: z.string(),
  state: z.string(),
  pincode: z.string(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  status: distributorStatusSchema,
  statusReason: z.string().nullable(),
  routes: z.array(
    z.object({ id: idSchema, code: z.string(), name: z.string(), isPrimary: z.boolean() }),
  ),
  retailerCount: z.number().int(),
  approvedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  version: z.number().int(),
});
export type Distributor = z.infer<typeof distributorSchema>;

export const distributorInputSchema = z.object({
  firmName: requiredText(150),
  ownerName: requiredText(120),
  mobile: mobileInputSchema,
  altMobile: mobileInputSchema.nullish(),
  email: z.email({ error: msg.email }).nullish(),
  gstin: gstinSchema.nullish(),
  pan: panSchema.nullish(),
  ...addressFields,
  location: latLngSchema.nullish(),
});
export type DistributorInput = z.input<typeof distributorInputSchema>;

/** Self-registration (FR-AUTH-12). Documents are uploaded separately once the application exists. */
export const registrationSchema = distributorInputSchema
  .omit({ mobile: true, location: true })
  .extend({
    registrationToken: z.string().min(1),
    preferredRouteText: optionalText(100),
    acceptTerms: z.literal(true, { error: 'validation.acceptTerms' }),
    /** The phone sends its device (its session tokens then come in the body); the web may not. */
    device: deviceInfoSchema.optional(),
  });
export type RegistrationInput = z.input<typeof registrationSchema>;

export const approveDistributorSchema = z.object({
  routeIds: z
    .array(idSchema)
    .min(1, { error: 'validation.route.required' })
    .max(1, { error: 'validation.route.one' }),
  primaryRouteId: idSchema,
});

export const rejectDistributorSchema = z.object({ reason: reasonSchema });

export const distributorStatusChangeSchema = z.object({
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']),
  reason: reasonSchema.optional(),
});

export const assignRoutesSchema = approveDistributorSchema;

export const distributorListQuerySchema = pageQuerySchema.extend({
  status: distributorStatusSchema.optional(),
  routeId: idSchema.optional(),
});
export type DistributorListQuery = z.input<typeof distributorListQuerySchema>;

// Bank accounts
export const bankAccountSchema = z.object({
  id: idSchema,
  accountHolder: z.string(),
  accountNumberMasked: z.string(),
  ifsc: z.string(),
  bankName: z.string().nullable(),
  branchName: z.string().nullable(),
  isPrimary: z.boolean(),
  verificationStatus: z.enum(VERIFICATION_STATUSES),
  remarks: z.string().nullable(),
  updatedAt: timestampSchema,
});
export type BankAccount = z.infer<typeof bankAccountSchema>;

export const bankAccountInputSchema = z
  .object({
    accountHolder: requiredText(120),
    accountNumber: z.string().regex(/^\d{9,18}$/, { error: 'validation.accountNumber' }),
    confirmAccountNumber: z.string(),
    ifsc: ifscSchema,
    bankName: optionalText(100),
    branchName: optionalText(100),
  })
  .refine((v) => v.accountNumber === v.confirmAccountNumber, {
    error: 'validation.accountNumberMismatch',
    path: ['confirmAccountNumber'],
  });
export type BankAccountInput = z.input<typeof bankAccountInputSchema>;

// Documents
export const distributorDocumentSchema = z.object({
  id: idSchema,
  documentTypeId: idSchema,
  documentTypeName: z.string(),
  documentNumberMasked: z.string().nullable(),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  expiryDate: businessDateSchema.nullable(),
  status: z.enum(DOCUMENT_STATUSES),
  remarks: z.string().nullable(),
  uploadedAt: timestampSchema,
});
export type DistributorDocument = z.infer<typeof distributorDocumentSchema>;

/** Metadata sent alongside the multipart file. */
export const documentUploadSchema = z.object({
  documentTypeId: idSchema,
  documentNumber: optionalText(40),
  expiryDate: businessDateSchema.nullish(),
});

export const ALLOWED_DOCUMENT_MIME = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

export const verifySchema = z.object({
  decision: z.enum(['VERIFIED', 'REJECTED']),
  remarks: optionalText(255),
});

// Profile (self)
export const profileUpdateSchema = z.object({
  email: z.email({ error: msg.email }).nullish(),
  altMobile: mobileInputSchema.nullish(),
  addressLine1: requiredText(150).optional(),
  addressLine2: optionalText(150),
  locality: optionalText(100),
  city: requiredText(80).optional(),
  pincode: pincodeSchema.optional(),
});

/** The applicant's view of their own registration (FR-AUTH-12/13). */
export const registrationStatusSchema = z.object({
  id: idSchema,
  status: z.enum(['PENDING_APPROVAL', 'REJECTED', 'ACTIVE']),
  firmName: z.string(),
  ownerName: z.string(),
  submittedAt: timestampSchema,
  rejectionReason: z.string().nullable(),
  documentsUploaded: z.number().int(),
});
export type RegistrationStatus = z.infer<typeof registrationStatusSchema>;

/** Active distributors for pickers (e.g. distributor-level prices). */
export const distributorOptionSchema = z.object({
  id: idSchema,
  code: z.string(),
  firmName: z.string(),
});
export type DistributorOption = z.infer<typeof distributorOptionSchema>;

/** Admin-created distributors start ACTIVE, so routes come with the details (J5). */
export const distributorCreateSchema = distributorInputSchema.extend({
  routeIds: z
    .array(idSchema)
    .min(1, { error: 'validation.route.required' })
    .max(1, { error: 'validation.route.one' }),
  primaryRouteId: idSchema,
});
export type DistributorCreateInput = z.input<typeof distributorCreateSchema>;

export const distributorUpdateSchema = distributorInputSchema.extend({
  version: z.number().int().positive(),
});
export type DistributorUpdateInput = z.input<typeof distributorUpdateSchema>;

/** Counts per status for the list's summary tiles. */
export const distributorStatsSchema = z.object({
  total: z.number().int(),
  active: z.number().int(),
  pendingApproval: z.number().int(),
  rejected: z.number().int(),
  inactive: z.number().int(),
  suspended: z.number().int(),
});
export type DistributorStats = z.infer<typeof distributorStatsSchema>;

/** Full account number, returned only to `distributors.bank.reveal` and always audited. */
export const bankRevealSchema = z.object({ accountNumber: z.string() });

/** The signed-in distributor's own profile for the More screen (read-only in release 1). */
export const myProfileSchema = z.object({
  distributor: distributorSchema,
  documents: z.array(distributorDocumentSchema),
  bankAccounts: z.array(bankAccountSchema),
  support: z.object({
    phone: z.string().nullable(),
    whatsapp: z.string().nullable(),
    email: z.string().nullable(),
    hoursEn: z.string().nullable(),
    hoursHi: z.string().nullable(),
  }),
});
export type MyProfile = z.infer<typeof myProfileSchema>;

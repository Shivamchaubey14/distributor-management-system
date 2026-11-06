import { z } from 'zod';
import {
  bilingualNameInput,
  businessDateSchema,
  idSchema,
  moneySchema,
  optionalText,
  requiredText,
  timestampSchema,
} from './common';

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/, { error: 'validation.code' });

const auditFields = {
  isActive: z.boolean(),
  updatedAt: timestampSchema,
  deletedAt: timestampSchema.nullable().optional(),
};

/** Text fields in both languages, as stored. Clients pick by language with English fallback. */
const bilingualName = {
  nameEn: z.string(),
  nameHi: z.string().nullable(),
};

// Routes (decision D-07: "Ayodhya - 01" is a route)
export const routeSchema = z.object({
  id: idSchema,
  code: z.string(),
  ...bilingualName,
  depotName: z.string().nullable(),
  city: z.string().nullable(),
  district: z.string().nullable(),
  state: z.string().nullable(),
  sortOrder: z.number().int(),
  /** Distributors on it (list only). */
  distributorCount: z.number().int().optional(),
  ...auditFields,
});
export type Route = z.infer<typeof routeSchema>;

export const routeInputSchema = bilingualNameInput.extend({
  code: codeSchema,
  depotName: optionalText(100),
  city: optionalText(80),
  district: optionalText(80),
  state: optionalText(80),
  sortOrder: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});
export type RouteInput = z.input<typeof routeInputSchema>;

// Delivery cycles (AM / PM)
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, { error: 'validation.time' });

export const deliveryCycleSchema = z.object({
  id: idSchema,
  code: z.string(),
  ...bilingualName,
  cutoffTime: z.string(),
  cutoffDayOffset: z.number().int(),
  activeWeekdays: z.array(z.number().int().min(0).max(6)),
  deliveryWindowLabel: z.string().nullable(),
  sortOrder: z.number().int(),
  ...auditFields,
});
export type DeliveryCycle = z.infer<typeof deliveryCycleSchema>;

export const deliveryCycleInputSchema = bilingualNameInput.extend({
  code: codeSchema,
  cutoffTime: timeSchema,
  cutoffDayOffset: z.number().int().min(-7).max(0),
  activeWeekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  deliveryWindowLabel: optionalText(60),
  sortOrder: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});
export type DeliveryCycleInput = z.input<typeof deliveryCycleInputSchema>;

export const nonDeliveryDateSchema = z.object({
  id: idSchema,
  date: businessDateSchema,
  deliveryCycleId: idSchema.nullable(),
  routeId: idSchema.nullable(),
  reasonEn: z.string(),
  reasonHi: z.string().nullable(),
});
export type NonDeliveryDate = z.infer<typeof nonDeliveryDateSchema>;

export const nonDeliveryDateInputSchema = z.object({
  date: businessDateSchema,
  deliveryCycleId: idSchema.nullable(),
  routeId: idSchema.nullable(),
  reasonEn: requiredText(150),
  reasonHi: optionalText(150),
});
export type NonDeliveryDateInput = z.input<typeof nonDeliveryDateInputSchema>;

// Units of measure
export const uomSchema = z.object({
  id: idSchema,
  code: z.string(),
  ...bilingualName,
  ...auditFields,
});
export type Uom = z.infer<typeof uomSchema>;
export const uomInputSchema = bilingualNameInput.extend({
  code: codeSchema,
  isActive: z.boolean().default(true),
});
export type UomInput = z.input<typeof uomInputSchema>;

// Crate types
export const crateTypeSchema = z.object({
  id: idSchema,
  code: z.string(),
  ...bilingualName,
  colourHex: z.string().nullable(),
  imageUrl: z.string().nullable(),
  capacityUnits: z.number().int().nullable(),
  depositValue: moneySchema.nullable(),
  ...auditFields,
});
export type CrateType = z.infer<typeof crateTypeSchema>;

export const crateTypeInputSchema = bilingualNameInput.extend({
  code: codeSchema,
  colourHex: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/, { error: 'validation.colour' })
    .nullish(),
  capacityUnits: z.number().int().positive().nullish(),
  depositValue: moneySchema.nullish(),
  isActive: z.boolean().default(true),
});
export type CrateTypeInput = z.input<typeof crateTypeInputSchema>;

// Document types
export const documentTypeSchema = z.object({
  id: idSchema,
  code: z.string(),
  ...bilingualName,
  isMandatory: z.boolean(),
  hasExpiry: z.boolean(),
  ...auditFields,
});
export type DocumentType = z.infer<typeof documentTypeSchema>;

export const documentTypeInputSchema = bilingualNameInput.extend({
  code: codeSchema,
  isMandatory: z.boolean().default(false),
  hasExpiry: z.boolean().default(false),
  isActive: z.boolean().default(true),
});
export type DocumentTypeInput = z.input<typeof documentTypeInputSchema>;

// Product categories
export const categorySchema = z.object({
  id: idSchema,
  code: z.string(),
  ...bilingualName,
  iconKey: z.string().nullable(),
  sortOrder: z.number().int(),
  productCount: z.number().int().optional(),
  ...auditFields,
});
export type Category = z.infer<typeof categorySchema>;

export const categoryInputSchema = bilingualNameInput.extend({
  code: codeSchema,
  iconKey: optionalText(40),
  sortOrder: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});
export type CategoryInput = z.input<typeof categoryInputSchema>;

export const faqSchema = z.object({
  id: idSchema,
  questionEn: z.string(),
  questionHi: z.string().nullable(),
  answerEn: z.string(),
  answerHi: z.string().nullable(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
});
export type Faq = z.infer<typeof faqSchema>;

export const statusChangeSchema = z.object({
  isActive: z.boolean(),
});

import { z } from 'zod';
import { RETAILER_STATUSES } from '@dms/domain';
import {
  idSchema,
  latLngSchema,
  mobileInputSchema,
  mobileSchema,
  optionalText,
  pageQuerySchema,
  pincodeSchema,
  reasonSchema,
  requiredText,
  timestampSchema,
} from './common';

export const retailerStatusSchema = z.enum(RETAILER_STATUSES);

export const retailerSchema = z.object({
  id: idSchema,
  code: z.string(),
  distributorId: idSchema,
  distributorName: z.string().optional(),
  shopName: z.string(),
  ownerName: z.string().nullable(),
  mobile: mobileSchema,
  altMobile: mobileSchema.nullable(),
  address: z.string().nullable(),
  locality: z.string().nullable(),
  city: z.string().nullable(),
  pincode: z.string().nullable(),
  routeId: idSchema,
  routeName: z.string(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  locationAccuracyM: z.number().nullable(),
  locationCapturedAt: timestampSchema.nullable(),
  status: retailerStatusSchema,
  statusReason: z.string().nullable(),
  version: z.number().int(),
  updatedAt: timestampSchema,
});
export type Retailer = z.infer<typeof retailerSchema>;

export const retailerInputSchema = z.object({
  shopName: requiredText(150),
  ownerName: optionalText(120),
  mobile: mobileInputSchema,
  altMobile: mobileInputSchema.nullish(),
  address: optionalText(255),
  locality: optionalText(100),
  city: optionalText(80),
  pincode: pincodeSchema.nullish(),
  routeId: idSchema,
  /** Client UUID for offline creation; the server de-duplicates on it. */
  clientRef: z.uuid().optional(),
});
export type RetailerInput = z.input<typeof retailerInputSchema>;

export const retailerUpdateSchema = retailerInputSchema.omit({ clientRef: true }).extend({
  version: z.number().int().positive(),
});
export type RetailerUpdateInput = z.input<typeof retailerUpdateSchema>;

export const retailerLocationSchema = latLngSchema.extend({
  accuracyM: z.number().nonnegative().max(10_000),
});

export const retailerStatusChangeSchema = z.object({
  status: retailerStatusSchema,
  reason: reasonSchema.optional(),
});

export const retailerReassignSchema = z.object({
  distributorId: idSchema,
  routeId: idSchema,
  reason: reasonSchema,
});

export const retailerListQuerySchema = pageQuerySchema.extend({
  status: retailerStatusSchema.optional(),
  routeId: idSchema.optional(),
  missingLocation: z.enum(['true', 'false']).optional(),
  distributorId: idSchema.optional(),
  updatedSince: timestampSchema.optional(),
});
export type RetailerListQuery = z.input<typeof retailerListQuerySchema>;

export const retailerStatsSchema = z.object({
  total: z.number().int(),
  active: z.number().int(),
  inactive: z.number().int(),
  missingLocation: z.number().int(),
});
export type RetailerStats = z.infer<typeof retailerStatsSchema>;

/** Staff create retailers on behalf of a distributor; distributors never send this field. */
export const retailerAdminCreateSchema = retailerInputSchema.extend({ distributorId: idSchema });
export type RetailerAdminCreateInput = z.input<typeof retailerAdminCreateSchema>;

/** One reassignment from one distributor to another (FR-RET-10: history is kept). */
export const retailerReassignmentSchema = z.object({
  id: idSchema,
  fromDistributorName: z.string(),
  toDistributorName: z.string(),
  reason: z.string(),
  byName: z.string(),
  at: timestampSchema,
});
export type RetailerReassignment = z.infer<typeof retailerReassignmentSchema>;

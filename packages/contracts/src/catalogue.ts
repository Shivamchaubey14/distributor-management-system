import { z } from 'zod';
import { PRICE_SCOPES } from '@dms/domain';
import {
  bilingualNameInput,
  idSchema,
  moneySchema,
  optionalText,
  pageQuerySchema,
  timestampSchema,
} from './common';

const skuSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/, { error: 'validation.sku' });

const taxRateSchema = z.string().regex(/^\d{1,2}(\.\d{1,2})?$/, { error: 'validation.taxRate' });

export const productImageSchema = z.object({
  id: idSchema,
  thumbUrl: z.string(),
  mediumUrl: z.string(),
  largeUrl: z.string(),
  isPrimary: z.boolean(),
});

/** Admin view of a product. */
export const productSchema = z.object({
  id: idSchema,
  sku: z.string(),
  categoryId: idSchema,
  categoryName: z.string(),
  nameEn: z.string(),
  nameHi: z.string().nullable(),
  descriptionEn: z.string().nullable(),
  descriptionHi: z.string().nullable(),
  packSize: z.string(),
  uomId: idSchema,
  uomCode: z.string(),
  packType: z.string(),
  hsnCode: z.string().nullable(),
  crateTypeId: idSchema.nullable(),
  unitsPerCrate: z.number().int().nullable(),
  /** Litres (or kg) in a full crate, as the business counts it on demand sheets (DEC-046). */
  litresPerCrate: z.number().nullable(),
  minOrderQty: z.number().int(),
  orderMultiple: z.number().int(),
  isActive: z.boolean(),
  isAvailable: z.boolean(),
  unavailableReasonEn: z.string().nullable(),
  unavailableReasonHi: z.string().nullable(),
  sortOrder: z.number().int(),
  images: z.array(productImageSchema),
  basePrice: moneySchema.nullable(),
  version: z.number().int(),
  updatedAt: timestampSchema,
});
export type Product = z.infer<typeof productSchema>;

export const productInputSchema = bilingualNameInput
  .extend({
    sku: skuSchema,
    categoryId: idSchema,
    descriptionEn: optionalText(1000),
    descriptionHi: optionalText(1000),
    packSize: z.string().regex(/^\d{1,7}(\.\d{1,3})?$/, { error: 'validation.packSize' }),
    uomId: idSchema,
    packType: z.string().trim().min(1).max(30),
    hsnCode: z
      .string()
      .regex(/^\d{4,8}$/, { error: 'validation.hsn' })
      .nullish(),
    crateTypeId: idSchema.nullish(),
    unitsPerCrate: z.number().int().positive().nullish(),
    litresPerCrate: z.number().positive().max(10_000).nullish(),
    minOrderQty: z.number().int().min(1).default(1),
    orderMultiple: z.number().int().min(1).default(1),
    sortOrder: z.number().int().min(0).default(0),
    isActive: z.boolean().default(true),
    isAvailable: z.boolean().default(true),
    unavailableReasonEn: optionalText(150),
    unavailableReasonHi: optionalText(150),
  })
  .refine((v) => (v.crateTypeId == null) === (v.unitsPerCrate == null), {
    error: 'validation.crateTypeWithUnits',
    path: ['unitsPerCrate'],
  });
export type ProductInput = z.input<typeof productInputSchema>;

export const productListQuerySchema = pageQuerySchema.extend({
  categoryId: idSchema.optional(),
  isActive: z.enum(['true', 'false']).optional(),
  isAvailable: z.enum(['true', 'false']).optional(),
});
export type ProductListQuery = Partial<z.output<typeof productListQuerySchema>>;

/**
 * A catalogue entry as a distributor sees it: price already resolved for the
 * caller (D-06). The client never computes or sends prices.
 */
export const catalogueItemSchema = z.object({
  productId: idSchema,
  sku: z.string(),
  categoryId: idSchema,
  nameEn: z.string(),
  nameHi: z.string().nullable(),
  packLabel: z.string(),
  packLabelHi: z.string().nullable(),
  imageUrl: z.string().nullable(),
  price: moneySchema,
  mrp: moneySchema.nullable(),
  /** What the distributor sells one piece to retailers at (DEC-044); null when not set. */
  retailPrice: moneySchema.nullable(),
  minOrderQty: z.number().int(),
  orderMultiple: z.number().int(),
  /** Pieces in one crate (e.g. 28 half-litre pouches in a 14 L crate); null when not sold by the crate. */
  unitsPerCrate: z.number().int().nullable(),
  isAvailable: z.boolean(),
  unavailableReasonEn: z.string().nullable(),
  unavailableReasonHi: z.string().nullable(),
  sortOrder: z.number().int(),
});
export type CatalogueItem = z.infer<typeof catalogueItemSchema>;

export const catalogueResponseSchema = z.object({
  data: z.object({
    priceListVersion: z.number().int(),
    routeId: idSchema,
    generatedAt: timestampSchema,
    items: z.array(catalogueItemSchema),
  }),
});
export type CatalogueResponse = z.infer<typeof catalogueResponseSchema>['data'];

export const catalogueQuerySchema = z.object({
  /** Prices can differ by route; defaults to the distributor's primary route. */
  routeId: idSchema.optional(),
});

// Prices
export const priceSchema = z.object({
  id: idSchema,
  productId: idSchema,
  productSku: z.string(),
  productNameEn: z.string(),
  productNameHi: z.string().nullable(),
  /** Pack label such as "500 ML", for telling pack sizes of one product apart. */
  productPack: z.string(),
  scope: z.enum(PRICE_SCOPES),
  scopeRefId: idSchema.nullable(),
  scopeLabel: z.string().nullable(),
  price: moneySchema,
  mrp: moneySchema.nullable(),
  /** Retail price to retailers, shown read-only to the distributor (DEC-044). */
  retailPrice: moneySchema.nullable(),
  /** The dairy's own purchase cost per piece. Staff only, never sent to distributors. */
  purchasePrice: moneySchema.nullable(),
  taxRate: z.string(),
  effectiveFrom: timestampSchema,
  effectiveTo: timestampSchema.nullable(),
  createdBy: z.string(),
  createdAt: timestampSchema,
});
export type Price = z.infer<typeof priceSchema>;

export const priceInputSchema = z
  .object({
    productId: idSchema,
    scope: z.enum(PRICE_SCOPES),
    scopeRefId: idSchema.nullable(),
    price: moneySchema,
    mrp: moneySchema.nullish(),
    retailPrice: moneySchema.nullish(),
    purchasePrice: moneySchema.nullish(),
    taxRate: taxRateSchema,
    effectiveFrom: timestampSchema,
  })
  .refine((v) => (v.scope === 'BASE') === (v.scopeRefId === null), {
    error: 'validation.priceScopeRef',
    path: ['scopeRefId'],
  });
export type PriceInput = z.input<typeof priceInputSchema>;

export const priceImportRowSchema = z.object({
  rowNumber: z.number().int(),
  sku: z.string(),
  productName: z.string().nullable(),
  scope: z.enum(PRICE_SCOPES),
  scopeCode: z.string().nullable(),
  oldPrice: moneySchema.nullable(),
  newPrice: moneySchema,
  changePercent: z.string().nullable(),
  errors: z.array(z.string()),
});

export const priceImportPreviewSchema = z.object({
  importId: z.string(),
  effectiveFrom: timestampSchema,
  rows: z.array(priceImportRowSchema),
  validCount: z.number().int(),
  errorCount: z.number().int(),
});
export type PriceImportPreview = z.infer<typeof priceImportPreviewSchema>;
export type PriceImportRow = z.infer<typeof priceImportRowSchema>;

export const priceImportCommitSchema = z.object({ importId: z.string() });
export const priceImportResultSchema = z.object({ created: z.number().int() });

/**
 * Price list query. `at` limits the result to rows effective at that moment
 * (the current price list); without it the full history comes back.
 */
export const priceListQuerySchema = pageQuerySchema.extend({
  productId: idSchema.optional(),
  scope: z.enum(PRICE_SCOPES).optional(),
  at: timestampSchema.optional(),
});
export type PriceListQuery = Partial<z.output<typeof priceListQuerySchema>>;

export const productStatusSchema = z.object({
  isActive: z.boolean().optional(),
  isAvailable: z.boolean().optional(),
  unavailableReasonEn: optionalText(150),
  unavailableReasonHi: optionalText(150),
});

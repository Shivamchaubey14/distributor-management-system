/**
 * Masters upload before go-live (DEC-047): one Excel template per master,
 * checked row by row, then applied in one step. Nothing changes until the
 * upload is applied.
 */
import { z } from 'zod';
import type { Permission } from './permissions';

/** In upload order: a later master refers to codes from an earlier one. */
export const MASTER_IMPORT_KINDS = [
  'routes',
  'categories',
  'products',
  'distributors',
  'retailers',
  'crateBalances',
] as const;
export const masterImportKindSchema = z.enum(MASTER_IMPORT_KINDS);
export type MasterImportKind = z.infer<typeof masterImportKindSchema>;

/** Who may upload each master: the permission that creates it one at a time. */
export const MASTER_IMPORT_PERMISSION: Record<MasterImportKind, Permission> = {
  routes: 'masters.manage',
  categories: 'masters.manage',
  products: 'products.manage',
  distributors: 'distributors.create',
  retailers: 'retailers.create',
  crateBalances: 'crates.adjust',
};

/**
 * CREATE adds a record, UPDATE changes the one with the same code, SKIP means
 * nothing to do (unchanged, or the party already exists), ERROR is not applied.
 */
export const MASTER_IMPORT_ACTIONS = ['CREATE', 'UPDATE', 'SKIP', 'ERROR'] as const;
export type MasterImportAction = (typeof MASTER_IMPORT_ACTIONS)[number];

export const masterImportRowSchema = z.object({
  rowNumber: z.number().int(),
  /** The row's code: route or category code, SKU, mobile, or party and crate type. */
  key: z.string(),
  label: z.string(),
  action: z.enum(MASTER_IMPORT_ACTIONS),
  /** Why a row is skipped: an i18n key in the masters namespace (`upload.skip.*`). */
  note: z.string().nullable(),
  /** Column header (as in the template) and a validation or import error code. */
  errors: z.array(z.object({ column: z.string(), code: z.string() })),
});
export type MasterImportRow = z.infer<typeof masterImportRowSchema>;

export const masterImportPreviewSchema = z.object({
  importId: z.string(),
  kind: masterImportKindSchema,
  fileName: z.string(),
  rows: z.array(masterImportRowSchema),
  counts: z.object({
    create: z.number().int(),
    update: z.number().int(),
    skip: z.number().int(),
    error: z.number().int(),
  }),
});
export type MasterImportPreview = z.infer<typeof masterImportPreviewSchema>;

export const masterImportCommitSchema = z.object({ importId: z.string() });
export const masterImportResultSchema = z.object({
  created: z.number().int(),
  updated: z.number().int(),
  skipped: z.number().int(),
  failed: z.number().int(),
});
export type MasterImportResult = z.infer<typeof masterImportResultSchema>;

/**
 * Masters upload for go-live (DEC-047; milestone 3.10), as the demo does it:
 * routes, categories, products, distributors, retailers and opening crate
 * balances from Excel templates. Each upload is checked row by row with the
 * same rules as the forms and nothing changes until it is applied; rows are
 * checked again when applied, so a change made in between is respected.
 *
 *   GET  /imports/:kind/template   the template, with today's records and the codes
 *   POST /imports/:kind/preview    multipart "file": what each row would do
 *   POST /imports/:kind/commit     { importId }: apply it (Idempotency-Key honoured)
 *
 * Who may upload each master: the permission that creates it one at a time.
 */
import { randomUUID } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import multer from 'multer';
import {
  categoryInputSchema,
  distributorCreateSchema,
  MASTER_IMPORT_PERMISSION,
  masterImportCommitSchema,
  masterImportKindSchema,
  productInputSchema,
  retailerAdminCreateSchema,
  routeInputSchema,
  type MasterImportAction,
  type MasterImportKind,
} from '@dms/contracts';
import { businessDateOf, isBusinessDate, normaliseIndianMobile } from '@dms/domain';
import ExcelJS from 'exceljs';
import type { z } from 'zod';
import { audit, requestOrigin } from '../../core/audit';
import type { Db } from '../../core/db';
import { AppError, forbidden, invalidFields, notFound } from '../../core/http/errors';
import { ok } from '../../core/http/respond';
import { defineRoutes } from '../../core/http/routes';
import { idempotent } from '../../core/idempotency';
import type { Kv } from '../../core/kv';
import type { Prisma } from '../../generated/prisma/client';
import { principalOf } from '../auth/middleware';
import type { LoadedPrincipal } from '../auth/principal';
import { nulls } from '../catalogue/masters';
import { packOf } from '../catalogue/pricing';
import { productData } from '../catalogue/products';
import { nextTxnNumber, syncBalances } from '../crates/routes';
import { asDate } from '../orders/service';
import { nextCode } from '../parties/distributors';
import { nextRetailerCode } from '../parties/retailers';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PENDING_TTL_S = 3600;

interface Column {
  header: string;
  field: string;
  paths?: string[];
  required?: boolean;
  width?: number;
}
type Values = Record<string, string>;
type RowError = { column: string; code: string };
type Apply = (
  tx: Prisma.TransactionClient,
  p: LoadedPrincipal,
) => Promise<{
  action: string;
  entityType: string;
  entityId: string | number;
  after: Record<string, unknown>;
}>;
interface Analysed {
  key: string;
  label: string;
  action: MasterImportAction;
  note: string | null;
  errors: RowError[];
  apply?: Apply;
}

/** What the checks compare against, read once per preview or commit. */
async function loadContext(db: Db) {
  const [routes, categories, uom, crateTypes, products, distributors, users, retailers, balances] =
    await Promise.all([
      db.route.findMany({ where: { deletedAt: null } }),
      db.productCategory.findMany({ where: { deletedAt: null } }),
      db.unitOfMeasure.findMany(),
      db.crateType.findMany({ where: { deletedAt: null } }),
      db.product.findMany({ where: { deletedAt: null } }),
      db.distributor.findMany({
        where: { deletedAt: null },
        include: { routes: { select: { routeId: true } } },
      }),
      db.user.findMany({ where: { deletedAt: null }, select: { mobile: true } }),
      db.retailer.findMany({
        where: { deletedAt: null },
        select: {
          id: true,
          code: true,
          shopName: true,
          distributorId: true,
          mobile: true,
          status: true,
        },
      }),
      db.crateBalance.findMany(),
    ]);
  return {
    routes,
    categories,
    uom,
    crateTypes,
    products,
    distributors: distributors.map((d) => ({ ...d, routeIds: d.routes.map((r) => r.routeId) })),
    userMobiles: new Set(users.map((u) => u.mobile)),
    retailers,
    balance: (party: 'RETAILER' | 'DISTRIBUTOR', id: number, crateTypeId: number) =>
      balances.find(
        (b) => b.partyType === party && b.partyId === id && b.crateTypeId === crateTypeId,
      )?.balance ?? 0,
  };
}
type Ctx = Awaited<ReturnType<typeof loadContext>>;

interface KindConfig {
  sheetName: string;
  columns: Column[];
  templateRows?: (c: Ctx) => (string | number | null)[][];
  analyse: (c: Ctx, values: Values, seen: Set<string>) => Analysed;
}

// Cell helpers (as the demo) ------------------------------------------------------------------

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    const v = value as { result?: unknown; text?: unknown; richText?: { text: string }[] };
    if (v.result !== undefined) return cellText(v.result);
    if (typeof v.text === 'string') return v.text.trim();
    if (Array.isArray(v.richText))
      return v.richText
        .map((r) => r.text)
        .join('')
        .trim();
  }
  return String(value).trim();
}
const blank = (s: string) => (s === '' ? null : s);
const int = (s: string) => (s === '' ? null : /^-?\d+$/.test(s) ? Number(s) : Number.NaN);
const decimal = (s: string) => (s === '' ? null : /^\d+(\.\d+)?$/.test(s) ? Number(s) : Number.NaN);
function yesNo(s: string): boolean | null {
  const v = s.toLowerCase();
  if (v === '' || ['yes', 'y', 'true', '1', 'active', 'हाँ'].includes(v)) return true;
  if (['no', 'n', 'false', '0', 'inactive', 'नहीं'].includes(v)) return false;
  return null;
}
const yesNoText = (b: boolean) => (b ? 'Yes' : 'No');

function columnErrors(
  columns: Column[],
  error: z.ZodError | null,
  fields: { path: string; code: string }[] = [],
) {
  const all = [
    ...(error?.issues ?? []).map((i) => ({
      path: String(i.path[0] ?? ''),
      code: i.message.startsWith('validation.') ? i.message : 'validation.invalid',
    })),
    ...fields.map((f) => ({ path: f.path.split('.')[0]!, code: f.code })),
  ];
  return all.map(({ path, code }) => {
    const col = columns.find((c) => c.field === path || c.paths?.includes(path));
    return { column: col?.header ?? columns[0]!.header, code };
  });
}
const result = (
  key: string,
  label: string,
  errors: RowError[],
  rest: Partial<Analysed> = {},
): Analysed =>
  errors.length
    ? { key, label, action: 'ERROR', note: null, errors }
    : { key, label, action: 'CREATE', note: null, errors: [], ...rest };
const skip = (key: string, label: string, note: string): Analysed => ({
  key,
  label,
  action: 'SKIP',
  note,
  errors: [],
});
const same = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  Object.keys(a).every((k) => (a[k] ?? null) === (b[k] ?? null));

/** An active distributor by code (SD10001) or by registered mobile. */
function findDistributor(c: Ctx, text: string) {
  const code = text.toUpperCase();
  const mobile = normaliseIndianMobile(text);
  return c.distributors.find(
    (d) => d.status === 'ACTIVE' && (d.code === code || (mobile !== null && d.mobile === mobile)),
  );
}

// Routes and categories -------------------------------------------------------------------------

const routes: KindConfig = {
  sheetName: 'Routes',
  columns: [
    { header: 'Code', field: 'code', required: true, width: 12 },
    { header: 'Name (English)', field: 'nameEn', required: true, width: 24 },
    { header: 'Name (Hindi)', field: 'nameHi', width: 24 },
    { header: 'Depot', field: 'depotName', width: 20 },
    { header: 'City', field: 'city', width: 16 },
    { header: 'District', field: 'district', width: 16 },
    { header: 'State', field: 'state', width: 16 },
    { header: 'Sort order', field: 'sortOrder', width: 10 },
    { header: 'Active', field: 'isActive', width: 8 },
  ],
  templateRows: (c) =>
    c.routes.map((t) => [
      t.code,
      t.nameEn,
      t.nameHi,
      t.depotName,
      t.city,
      t.district,
      t.state,
      t.sortOrder,
      yesNoText(t.isActive),
    ]),
  analyse(c, v, seen) {
    const active = yesNo(v.isActive!);
    const parsed = routeInputSchema.safeParse({
      code: v.code,
      nameEn: v.nameEn,
      nameHi: blank(v.nameHi!),
      depotName: blank(v.depotName!),
      city: blank(v.city!),
      district: blank(v.district!),
      state: blank(v.state!),
      sortOrder: int(v.sortOrder!) ?? 0,
      isActive: active ?? true,
    });
    const key = v.code!.toUpperCase();
    const errors = columnErrors(this.columns, parsed.success ? null : parsed.error);
    if (active === null) errors.push({ column: 'Active', code: 'upload.errors.yesNo' });
    if (seen.has(key)) errors.push({ column: 'Code', code: 'upload.errors.duplicateRow' });
    seen.add(key);
    if (!parsed.success || errors.length) return result(key, v.nameEn!, errors);
    const data = nulls(parsed.data as Record<string, unknown>) as typeof parsed.data;
    const existing = c.routes.find((t) => t.code === data.code);
    if (existing && same(data, existing)) return skip(key, data.nameEn, 'upload.skip.unchanged');
    const fields = {
      code: data.code,
      nameEn: data.nameEn,
      nameHi: data.nameHi ?? null,
      depotName: data.depotName ?? null,
      city: data.city ?? null,
      district: data.district ?? null,
      state: data.state ?? null,
      sortOrder: data.sortOrder,
      isActive: data.isActive,
    };
    return {
      ...result(key, data.nameEn, []),
      action: existing ? 'UPDATE' : 'CREATE',
      apply: async (tx) => {
        const row = existing
          ? await tx.route.update({ where: { id: existing.id }, data: fields })
          : await tx.route.create({ data: fields });
        return {
          action: existing ? 'routes.update' : 'routes.create',
          entityType: 'routes',
          entityId: row.id,
          after: fields,
        };
      },
    };
  },
};

const categories: KindConfig = {
  sheetName: 'Categories',
  columns: [
    { header: 'Code', field: 'code', required: true, width: 14 },
    { header: 'Name (English)', field: 'nameEn', required: true, width: 26 },
    { header: 'Name (Hindi)', field: 'nameHi', width: 26 },
    { header: 'Icon', field: 'iconKey', width: 12 },
    { header: 'Sort order', field: 'sortOrder', width: 10 },
    { header: 'Active', field: 'isActive', width: 8 },
  ],
  templateRows: (c) =>
    c.categories.map((x) => [
      x.code,
      x.nameEn,
      x.nameHi,
      x.iconKey,
      x.sortOrder,
      yesNoText(x.isActive),
    ]),
  analyse(c, v, seen) {
    const active = yesNo(v.isActive!);
    const parsed = categoryInputSchema.safeParse({
      code: v.code,
      nameEn: v.nameEn,
      nameHi: blank(v.nameHi!),
      iconKey: blank(v.iconKey!.toLowerCase()),
      sortOrder: int(v.sortOrder!) ?? 0,
      isActive: active ?? true,
    });
    const key = v.code!.toUpperCase();
    const errors = columnErrors(this.columns, parsed.success ? null : parsed.error);
    if (active === null) errors.push({ column: 'Active', code: 'upload.errors.yesNo' });
    if (seen.has(key)) errors.push({ column: 'Code', code: 'upload.errors.duplicateRow' });
    seen.add(key);
    if (!parsed.success || errors.length) return result(key, v.nameEn!, errors);
    const data = nulls(parsed.data as Record<string, unknown>) as typeof parsed.data;
    const existing = c.categories.find((x) => x.code === data.code);
    if (existing && same(data, existing)) return skip(key, data.nameEn, 'upload.skip.unchanged');
    const fields = {
      code: data.code,
      nameEn: data.nameEn,
      nameHi: data.nameHi ?? null,
      iconKey: data.iconKey ?? null,
      sortOrder: data.sortOrder,
      isActive: data.isActive,
    };
    return {
      ...result(key, data.nameEn, []),
      action: existing ? 'UPDATE' : 'CREATE',
      apply: async (tx) => {
        const row = existing
          ? await tx.productCategory.update({ where: { id: existing.id }, data: fields })
          : await tx.productCategory.create({ data: fields });
        return {
          action: existing ? 'categories.update' : 'categories.create',
          entityType: 'categories',
          entityId: row.id,
          after: fields,
        };
      },
    };
  },
};

// Products ----------------------------------------------------------------------------------------

const products: KindConfig = {
  sheetName: 'Products',
  columns: [
    { header: 'SKU', field: 'sku', required: true, width: 16 },
    { header: 'Name (English)', field: 'nameEn', required: true, width: 26 },
    { header: 'Name (Hindi)', field: 'nameHi', width: 22 },
    {
      header: 'Category code',
      field: 'category',
      paths: ['categoryId'],
      required: true,
      width: 14,
    },
    { header: 'Pack size', field: 'packSize', required: true, width: 10 },
    { header: 'Unit', field: 'unit', paths: ['uomId'], required: true, width: 8 },
    { header: 'Pack type', field: 'packType', required: true, width: 10 },
    { header: 'HSN code', field: 'hsnCode', width: 10 },
    { header: 'Crate type code', field: 'crate', paths: ['crateTypeId'], width: 14 },
    { header: 'Pieces per crate', field: 'unitsPerCrate', width: 10 },
    { header: 'Litres per crate', field: 'litresPerCrate', width: 10 },
    { header: 'Min order qty', field: 'minOrderQty', width: 10 },
    { header: 'Order multiple', field: 'orderMultiple', width: 10 },
    { header: 'Sort order', field: 'sortOrder', width: 10 },
    { header: 'Active', field: 'isActive', width: 8 },
  ],
  templateRows: (c) =>
    c.products.map((p) => [
      p.sku,
      p.nameEn,
      p.nameHi,
      c.categories.find((x) => x.id === p.categoryId)?.code ?? '',
      packOf(p.packSize),
      c.uom.find((u) => u.id === p.uomId)?.code ?? '',
      p.packType,
      p.hsnCode,
      c.crateTypes.find((x) => x.id === p.crateTypeId)?.code ?? '',
      p.unitsPerCrate,
      p.litresPerCrate === null ? null : Number(p.litresPerCrate),
      p.minOrderQty,
      p.orderMultiple,
      p.sortOrder,
      yesNoText(p.isActive),
    ]),
  analyse(c, v, seen) {
    const key = v.sku!.toUpperCase();
    const errors: RowError[] = [];
    const category = c.categories.find((x) => x.code === v.category!.toUpperCase());
    if (v.category && !category)
      errors.push({ column: 'Category code', code: 'upload.errors.unknownCategory' });
    const uom = c.uom.find((u) => u.code === v.unit!.toUpperCase());
    if (v.unit && !uom) errors.push({ column: 'Unit', code: 'upload.errors.unknownUnit' });
    const crate = v.crate ? c.crateTypes.find((x) => x.code === v.crate!.toUpperCase()) : null;
    if (v.crate && !crate)
      errors.push({ column: 'Crate type code', code: 'upload.errors.unknownCrateType' });
    const active = yesNo(v.isActive!);
    if (active === null) errors.push({ column: 'Active', code: 'upload.errors.yesNo' });
    const existing = c.products.find((p) => p.sku === key);
    const parsed = productInputSchema.safeParse({
      // Fields not in the template keep their current values.
      descriptionEn: existing?.descriptionEn ?? null,
      descriptionHi: existing?.descriptionHi ?? null,
      isAvailable: existing?.isAvailable ?? true,
      unavailableReasonEn: existing?.unavailableReasonEn ?? null,
      unavailableReasonHi: existing?.unavailableReasonHi ?? null,
      sku: v.sku,
      nameEn: v.nameEn,
      nameHi: blank(v.nameHi!),
      categoryId: category?.id ?? (v.category ? 0 : undefined),
      packSize: v.packSize,
      uomId: uom?.id ?? (v.unit ? 0 : undefined),
      packType: v.packType,
      hsnCode: blank(v.hsnCode!),
      crateTypeId: crate?.id ?? null,
      unitsPerCrate: int(v.unitsPerCrate!),
      litresPerCrate: decimal(v.litresPerCrate!),
      minOrderQty: int(v.minOrderQty!) ?? 1,
      orderMultiple: int(v.orderMultiple!) ?? 1,
      sortOrder: int(v.sortOrder!) ?? existing?.sortOrder ?? 0,
      isActive: active ?? true,
    });
    // An unknown code is already reported in words; skip the schema's echo of it.
    errors.push(
      ...columnErrors(this.columns, parsed.success ? null : parsed.error).filter(
        (e) => !errors.some((x) => x.column === e.column),
      ),
    );
    if (seen.has(key)) errors.push({ column: 'SKU', code: 'upload.errors.duplicateRow' });
    seen.add(key);
    const label = `${v.nameEn} ${v.packSize} ${v.unit!.toUpperCase()}`.trim();
    if (!parsed.success || errors.length) return result(key, label, errors);
    const data = productData(parsed.data);
    if (existing) {
      const now = {
        ...data,
        packSize: packOf(data.packSize),
        litresPerCrate: data.litresPerCrate === null ? null : Number(data.litresPerCrate),
      };
      const was = {
        ...existing,
        packSize: packOf(existing.packSize),
        litresPerCrate: existing.litresPerCrate === null ? null : Number(existing.litresPerCrate),
      };
      if (same(now, was)) return skip(key, label, 'upload.skip.unchanged');
    }
    return {
      ...result(key, label, []),
      action: existing ? 'UPDATE' : 'CREATE',
      apply: async (tx) => {
        const row = existing
          ? await tx.product.update({
              where: { id: existing.id },
              data: { ...data, version: { increment: 1 } },
            })
          : await tx.product.create({ data });
        return {
          action: existing ? 'product.update' : 'product.create',
          entityType: 'product',
          entityId: row.id,
          after: { sku: row.sku, nameEn: row.nameEn },
        };
      },
    };
  },
};

// Distributors and retailers ----------------------------------------------------------------------

const distributors: KindConfig = {
  sheetName: 'Distributors',
  columns: [
    { header: 'Firm name', field: 'firmName', required: true, width: 26 },
    { header: 'Owner name', field: 'ownerName', required: true, width: 20 },
    { header: 'Mobile', field: 'mobile', required: true, width: 14 },
    { header: 'Alternate mobile', field: 'altMobile', width: 14 },
    { header: 'Email', field: 'email', width: 22 },
    { header: 'GSTIN', field: 'gstin', width: 17 },
    { header: 'PAN', field: 'pan', width: 12 },
    { header: 'Address line 1', field: 'addressLine1', required: true, width: 26 },
    { header: 'Address line 2', field: 'addressLine2', width: 20 },
    { header: 'Locality', field: 'locality', width: 18 },
    { header: 'City', field: 'city', required: true, width: 14 },
    { header: 'District', field: 'district', required: true, width: 14 },
    { header: 'State', field: 'state', required: true, width: 14 },
    { header: 'Pincode', field: 'pincode', required: true, width: 9 },
    {
      header: 'Route code',
      field: 'route',
      paths: ['routeIds', 'primaryRouteId'],
      required: true,
      width: 16,
    },
  ],
  analyse(c, v, seen) {
    const errors: RowError[] = [];
    // One route per distributor (2026-11-25).
    const route = c.routes.find((r) => r.code === v.route!.trim().toUpperCase());
    if (v.route && !route)
      errors.push({ column: 'Route code', code: 'upload.errors.unknownRoute' });
    const parsed = distributorCreateSchema.safeParse({
      firmName: v.firmName,
      ownerName: v.ownerName,
      mobile: v.mobile,
      altMobile: blank(v.altMobile!),
      email: blank(v.email!),
      gstin: blank(v.gstin!.toUpperCase()),
      pan: blank(v.pan!.toUpperCase()),
      addressLine1: v.addressLine1,
      addressLine2: blank(v.addressLine2!),
      locality: blank(v.locality!),
      city: v.city,
      district: v.district,
      state: v.state,
      pincode: v.pincode,
      routeIds: route ? [route.id] : [],
      primaryRouteId: route?.id ?? 0,
    });
    errors.push(
      ...columnErrors(this.columns, parsed.success ? null : parsed.error).filter(
        (e) => !errors.some((x) => x.column === e.column),
      ),
    );
    const key = parsed.success ? parsed.data.mobile : v.mobile!;
    const label = v.firmName!;
    if (parsed.success) {
      if (seen.has(key)) errors.push({ column: 'Mobile', code: 'upload.errors.duplicateRow' });
      seen.add(key);
    }
    if (!parsed.success || errors.length) return result(key, label, errors);
    const data = parsed.data;
    if (!route!.isActive)
      return result(key, label, [{ column: 'Route code', code: 'validation.route.required' }]);
    const existing = c.distributors.find((d) => d.mobile === data.mobile);
    if (existing) return skip(key, `${label} · ${existing.code}`, 'upload.skip.distributorExists');
    if (c.userMobiles.has(data.mobile))
      return result(key, label, [{ column: 'Mobile', code: 'validation.duplicate' }]);
    return {
      ...result(key, label, []),
      apply: async (tx, p) => {
        const role = await tx.role.findUniqueOrThrow({ where: { code: 'DISTRIBUTOR' } });
        const d = await tx.distributor.create({
          data: {
            code: await nextCode(tx),
            firmName: data.firmName,
            ownerName: data.ownerName,
            mobile: data.mobile,
            altMobile: data.altMobile ?? null,
            email: data.email ?? null,
            gstin: data.gstin ?? null,
            pan: data.pan ?? null,
            addressLine1: data.addressLine1,
            addressLine2: data.addressLine2 ?? null,
            locality: data.locality ?? null,
            city: data.city,
            district: data.district,
            state: data.state,
            pincode: data.pincode,
            status: 'ACTIVE',
            primaryRouteId: data.primaryRouteId,
            approvedById: p.userId,
            approvedAt: new Date(),
            routes: {
              create: data.routeIds.map((routeId) => ({ routeId, assignedById: p.userId })),
            },
          },
        });
        // The distributor signs in with an OTP on this mobile (J5).
        await tx.user.create({
          data: {
            userType: 'DISTRIBUTOR',
            distributorId: d.id,
            fullName: data.ownerName,
            mobile: data.mobile,
            email: data.email ?? null,
            preferredLanguage: 'hi',
            roles: { create: { roleId: role.id } },
          },
        });
        return {
          action: 'distributor.create',
          entityType: 'distributor',
          entityId: d.id,
          after: { code: d.code, firmName: d.firmName, source: 'upload' },
        };
      },
    };
  },
};

const retailers: KindConfig = {
  sheetName: 'Retailers',
  columns: [
    {
      header: 'Distributor code or mobile',
      field: 'distributor',
      paths: ['distributorId'],
      required: true,
      width: 18,
    },
    { header: 'Shop name', field: 'shopName', required: true, width: 26 },
    { header: 'Owner name', field: 'ownerName', width: 20 },
    { header: 'Mobile', field: 'mobile', required: true, width: 14 },
    { header: 'Alternate mobile', field: 'altMobile', width: 14 },
    { header: 'Address', field: 'address', width: 28 },
    { header: 'Locality', field: 'locality', width: 16 },
    { header: 'City', field: 'city', width: 14 },
    { header: 'Pincode', field: 'pincode', width: 9 },
    { header: 'Route code', field: 'route', paths: ['routeId'], width: 12 },
  ],
  analyse(c, v, seen) {
    const errors: RowError[] = [];
    const d = v.distributor ? findDistributor(c, v.distributor) : undefined;
    if (v.distributor && !d)
      errors.push({
        column: 'Distributor code or mobile',
        code: 'upload.errors.unknownDistributor',
      });
    const route = v.route
      ? c.routes.find((t) => t.code === v.route!.toUpperCase())
      : c.routes.find((t) => t.id === d?.primaryRouteId);
    if (v.route && !route)
      errors.push({ column: 'Route code', code: 'upload.errors.unknownRoute' });
    const parsed = retailerAdminCreateSchema.safeParse({
      distributorId: d?.id ?? (v.distributor ? 1 : undefined),
      shopName: v.shopName,
      ownerName: blank(v.ownerName!),
      mobile: v.mobile,
      altMobile: blank(v.altMobile!),
      address: blank(v.address!),
      locality: blank(v.locality!),
      city: blank(v.city!),
      pincode: blank(v.pincode!),
      routeId: route?.id ?? (v.route ? 1 : undefined),
    });
    errors.push(
      ...columnErrors(this.columns, parsed.success ? null : parsed.error).filter(
        (e) => !errors.some((x) => x.column === e.column),
      ),
    );
    const key = parsed.success ? parsed.data.mobile : v.mobile!;
    const label = d ? `${v.shopName} · ${d.code}` : v.shopName!;
    if (parsed.success && d) {
      const dupKey = `${d.id}|${key}`;
      if (seen.has(dupKey)) errors.push({ column: 'Mobile', code: 'upload.errors.duplicateRow' });
      seen.add(dupKey);
    }
    if (!parsed.success || errors.length || !d) return result(key, label, errors);
    const data = parsed.data;
    if (!d.routeIds.includes(data.routeId))
      return result(key, label, [
        { column: 'Route code', code: 'upload.errors.routeNotDistributors' },
      ]);
    if (
      c.retailers.some(
        (r) =>
          r.distributorId === data.distributorId &&
          r.status === 'ACTIVE' &&
          r.mobile === data.mobile,
      )
    )
      return skip(key, label, 'upload.skip.retailerExists');
    return {
      ...result(key, label, []),
      apply: async (tx) => {
        const r = await tx.retailer.create({
          data: {
            distributorId: data.distributorId,
            code: await nextRetailerCode(tx),
            shopName: data.shopName,
            ownerName: data.ownerName ?? null,
            mobile: data.mobile,
            altMobile: data.altMobile ?? null,
            address: data.address ?? null,
            locality: data.locality ?? null,
            city: data.city ?? null,
            pincode: data.pincode ?? null,
            routeId: data.routeId,
          },
        });
        return {
          action: 'retailer.create',
          entityType: 'retailer',
          entityId: r.id,
          after: { shopName: r.shopName, distributorId: r.distributorId, source: 'upload' },
        };
      },
    };
  },
};

// Opening crate balances ----------------------------------------------------------------------------

const crateBalances: KindConfig = {
  sheetName: 'Crate balances',
  columns: [
    { header: 'Distributor code or mobile', field: 'distributor', required: true, width: 18 },
    { header: 'Retailer code', field: 'retailer', width: 14 },
    { header: 'Crate type code', field: 'crate', required: true, width: 14 },
    { header: 'Balance', field: 'balance', required: true, width: 10 },
    { header: 'As of date', field: 'date', width: 12 },
  ],
  analyse(c, v, seen) {
    const errors: RowError[] = [];
    const d = v.distributor ? findDistributor(c, v.distributor) : undefined;
    if (!v.distributor)
      errors.push({ column: 'Distributor code or mobile', code: 'validation.required' });
    else if (!d)
      errors.push({
        column: 'Distributor code or mobile',
        code: 'upload.errors.unknownDistributor',
      });
    const retailer = v.retailer
      ? c.retailers.find((r) => r.code === v.retailer!.toUpperCase())
      : null;
    if (v.retailer && (!retailer || (d && retailer.distributorId !== d.id)))
      errors.push({ column: 'Retailer code', code: 'upload.errors.unknownRetailer' });
    const crate = c.crateTypes.find((x) => x.isActive && x.code === v.crate!.toUpperCase());
    if (!v.crate) errors.push({ column: 'Crate type code', code: 'validation.required' });
    else if (!crate)
      errors.push({ column: 'Crate type code', code: 'upload.errors.unknownCrateType' });
    const balance = int(v.balance!);
    if (balance === null) errors.push({ column: 'Balance', code: 'validation.required' });
    else if (Number.isNaN(balance) || balance < 0)
      errors.push({ column: 'Balance', code: 'upload.errors.wholeNumber' });
    const today = businessDateOf(new Date());
    const date = v.date || today;
    if (!isBusinessDate(date) || date > today)
      errors.push({ column: 'As of date', code: 'upload.errors.date' });
    const party = retailer
      ? `${retailer.shopName} (${retailer.code})`
      : d
        ? `${d.firmName} (${d.code})`
        : v.distributor!;
    const key = `${retailer?.code ?? d?.code ?? v.distributor} · ${crate?.code ?? v.crate}`;
    if (seen.has(key))
      errors.push({ column: 'Crate type code', code: 'upload.errors.duplicateRow' });
    seen.add(key);
    if (errors.length || !d || !crate || balance === null) return result(key, party, errors);
    const partyType = retailer ? ('RETAILER' as const) : ('DISTRIBUTOR' as const);
    const partyId = retailer?.id ?? d.id;
    const current = c.balance(partyType, partyId, crate.id);
    const label = `${party} · ${crate.nameEn}: ${current} → ${balance}`;
    if (current === balance) return skip(key, label, 'upload.skip.balanceSame');
    return {
      ...result(key, label, []),
      action: 'UPDATE',
      apply: async (tx, p) => {
        // Balances come from the ledger (D-08): the upload adds the difference as an adjustment.
        const t = await tx.crateTransaction.create({
          data: {
            txnNumber: await nextTxnNumber(tx, 'ADJUSTMENT', date),
            distributorId: d.id,
            retailerId: retailer?.id ?? null,
            txnType: 'ADJUSTMENT',
            adjustmentParty: partyType,
            txnDate: asDate(date),
            notes: 'Opening balance (masters upload)',
            createdById: p.userId,
            createdByName: p.fullName,
            items: { create: [{ crateTypeId: crate.id, quantity: balance - current }] },
          },
        });
        await syncBalances(tx, partyType, partyId);
        return {
          action: 'crates.adjustment',
          entityType: 'crate_txn',
          entityId: t.id,
          after: {
            partyType,
            partyId,
            crateTypeId: crate.id,
            delta: balance - current,
            reason: 'Opening balance (masters upload)',
          },
        };
      },
    };
  },
};

const KINDS: Record<MasterImportKind, KindConfig> = {
  routes,
  categories,
  products,
  distributors,
  retailers,
  crateBalances,
};

// Reading files, checking and applying ---------------------------------------------------------------

const norm = (h: string) => h.replace(/\*/g, '').trim().toLowerCase();

/** The first sheet's rows keyed by field; null when it is not the template. */
export async function readTemplate(
  kind: MasterImportKind,
  buffer: Buffer,
): Promise<{ rowNumber: number; values: Values }[] | null> {
  const cfg = KINDS[kind];
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    return null;
  }
  const sheet = book.worksheets[0];
  if (!sheet) return null;
  const header = (sheet.getRow(1).values as unknown[]).slice(1).map((v) => norm(cellText(v)));
  const index = cfg.columns.map((c) => header.indexOf(norm(c.header)));
  // Every required column must be present.
  if (cfg.columns.some((c, i) => c.required && index[i]! < 0)) return null;
  const rows: { rowNumber: number; values: Values }[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const cells = (row.values as unknown[]).slice(1);
    const values: Values = {};
    cfg.columns.forEach((c, i) => {
      values[c.field] = index[i]! < 0 ? '' : cellText(cells[index[i]!]);
    });
    if (Object.values(values).every((x) => x === '')) return;
    rows.push({ rowNumber, values });
  });
  return rows;
}

const check = (c: Ctx, kind: MasterImportKind, rows: { rowNumber: number; values: Values }[]) => {
  const seen = new Set<string>();
  return rows.map((r) => ({ rowNumber: r.rowNumber, ...KINDS[kind].analyse(c, r.values, seen) }));
};

async function templateWorkbook(db: Db, kind: MasterImportKind) {
  const cfg = KINDS[kind];
  const c = await loadContext(db);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(cfg.sheetName, { views: [{ state: 'frozen', ySplit: 1 }] });
  const head = sheet.addRow(cfg.columns.map((x) => (x.required ? `${x.header} *` : x.header)));
  head.font = { bold: true, color: { argb: 'FF963509' } };
  head.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF0E5' } };
  });
  for (const row of cfg.templateRows?.(c) ?? []) sheet.addRow(row);
  cfg.columns.forEach((x, i) => {
    const col = sheet.getColumn(i + 1);
    col.width = x.width ?? 14;
    col.numFmt = '@'; // codes, mobiles and pincodes stay text
  });
  const lists = book.addWorksheet('Codes and help');
  const section = (title: string, header: string[], rows: (string | number | null)[][]) => {
    lists.addRow([title]).font = { bold: true, size: 12 };
    lists.addRow(header).font = { bold: true };
    for (const r of rows) lists.addRow(r);
    lists.addRow([]);
  };
  section(
    'How to fill this template',
    ['Rule'],
    [
      ['Columns marked * are required. Keep the header row as it is.'],
      ['Active: Yes or No (blank means Yes).'],
      ['Mobile numbers: 10 digits; +91 is added.'],
      ['Rows with the same code as an existing record update it; unchanged rows are skipped.'],
      ['Distributors and retailers that already exist (same mobile) are skipped.'],
      [
        'Crate balances: the balance is set to the figure given; the difference is recorded as an adjustment.',
      ],
    ],
  );
  section(
    'Routes',
    ['Code', 'Name'],
    c.routes.filter((t) => t.isActive).map((t) => [t.code, t.nameEn]),
  );
  if (kind === 'products') {
    section(
      'Categories',
      ['Code', 'Name'],
      c.categories.map((x) => [x.code, x.nameEn]),
    );
    section(
      'Units',
      ['Code', 'Name'],
      c.uom.map((u) => [u.code, u.nameEn]),
    );
  }
  if (kind === 'products' || kind === 'crateBalances')
    section(
      'Crate types',
      ['Code', 'Name', 'Capacity'],
      c.crateTypes.filter((x) => x.isActive).map((x) => [x.code, x.nameEn, x.capacityUnits]),
    );
  if (kind === 'categories')
    section(
      'Icons',
      ['Icon'],
      ['milk', 'curd', 'paneer', 'beverage', 'flavoured', 'yoghurt', 'ghee'].map((x) => [x]),
    );
  if (kind === 'retailers' || kind === 'crateBalances')
    section(
      'Distributors',
      ['Code', 'Firm', 'Primary route'],
      c.distributors
        .filter((d) => d.status === 'ACTIVE')
        .map((d) => [
          d.code,
          d.firmName,
          c.routes.find((t) => t.id === d.primaryRouteId)?.code ?? '',
        ]),
    );
  lists.getColumn(1).width = 60;
  lists.getColumn(2).width = 30;
  lists.getColumn(3).width = 16;
  return book;
}

interface Pending {
  kind: MasterImportKind;
  userId: number;
  rows: { rowNumber: number; values: Values }[];
}

export function importRoutes(db: Db, kv: Kv, authenticate: RequestHandler) {
  const r = defineRoutes('/imports', authenticate);
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

  /** The kind, and the permission that creates it one at a time. */
  const kindFor = (req: Request) => {
    const kind = masterImportKindSchema.safeParse(req.params.kind);
    if (!kind.success) throw notFound();
    const p = principalOf(req);
    if (!p.permissions.includes(MASTER_IMPORT_PERMISSION[kind.data])) throw forbidden();
    return { kind: kind.data, p };
  };

  r.get('/:kind/template', 'signed-in', async (req, res) => {
    const { kind } = kindFor(req);
    const buffer = await (await templateWorkbook(db, kind)).xlsx.writeBuffer();
    res
      .status(200)
      .set({
        'Content-Type': XLSX_MIME,
        'Content-Disposition': `attachment; filename="${kind}-upload-template.xlsx"`,
      })
      .send(Buffer.from(buffer));
  });

  r.post('/:kind/preview', 'signed-in', async (req, res) => {
    const { kind, p } = kindFor(req);
    await new Promise<void>((resolve, reject) =>
      upload.single('file')(req, res, (err: unknown) =>
        err
          ? reject(
              (err as { code?: string }).code === 'LIMIT_FILE_SIZE'
                ? new AppError(413, 'FILE_TOO_LARGE', 'File too large')
                : err,
            )
          : resolve(),
      ),
    );
    const file = (
      req as Request & { file?: { buffer: Buffer; originalname: string; mimetype: string } }
    ).file;
    if (!file) throw invalidFields([{ path: 'file', code: 'validation.required' }]);
    if (file.mimetype !== XLSX_MIME && !file.originalname.toLowerCase().endsWith('.xlsx'))
      throw new AppError(415, 'FILE_TYPE_NOT_ALLOWED', 'Upload an .xlsx file');
    const rows = await readTemplate(kind, file.buffer);
    if (!rows) throw invalidFields([{ path: 'file', code: 'validation.uploadTemplate' }]);
    const checked = check(await loadContext(db), kind, rows);
    const importId = randomUUID();
    await kv.set(
      `import:${importId}`,
      { kind, userId: p.userId, rows } satisfies Pending,
      PENDING_TTL_S,
    );
    const count = (a: MasterImportAction) => checked.filter((x) => x.action === a).length;
    ok(res, {
      importId,
      kind,
      fileName: file.originalname,
      rows: checked.map(({ apply: _apply, ...x }) => ({ ...x, note: x.note ?? null })),
      counts: {
        create: count('CREATE'),
        update: count('UPDATE'),
        skip: count('SKIP'),
        error: count('ERROR'),
      },
    });
  });

  r.post('/:kind/commit', 'signed-in', async (req, res) => {
    const { kind, p } = kindFor(req);
    await idempotent(db, req, res, p.userId, { required: false }, async () => {
      const { importId } = masterImportCommitSchema.parse(req.body);
      const pending = await kv.get<Pending>(`import:${importId}`);
      if (!pending || pending.kind !== kind || pending.userId !== p.userId)
        throw notFound('Upload expired; upload the file again');
      // Checked again just before applying: the data may have changed since the preview.
      const checked = check(await loadContext(db), kind, pending.rows);
      const counts = { created: 0, updated: 0, skipped: 0, failed: 0 };
      for (const row of checked) {
        if (row.action === 'ERROR') counts.failed += 1;
        else if (row.action === 'SKIP' || !row.apply) counts.skipped += 1;
        else {
          const done = await db.$transaction((tx) => row.apply!(tx, p));
          await audit(
            db,
            {
              actorUserId: p.userId,
              actorName: p.fullName,
              action: done.action,
              entityType: done.entityType,
              entityId: done.entityId,
              after: done.after,
            },
            requestOrigin(req),
          );
          if (row.action === 'CREATE') counts.created += 1;
          else counts.updated += 1;
        }
      }
      await kv.del(`import:${importId}`);
      await audit(
        db,
        {
          actorUserId: p.userId,
          actorName: p.fullName,
          action: 'masters.upload',
          entityType: 'import',
          entityId: importId,
          after: { kind, ...counts },
        },
        requestOrigin(req),
      );
      return { status: 200, data: counts };
    });
  });

  return { router: r.router, routes: r.routes };
}

/**
 * Masters upload for go-live (DEC-047): routes, categories, products,
 * distributors, retailers and opening crate balances from Excel templates.
 * Each upload is checked row by row with the same rules as the forms, and
 * nothing changes until it is applied. Rows are checked again when applied,
 * so a change made in between is respected.
 */
import { http, HttpResponse } from 'msw';
import type { z } from 'zod';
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
  type MasterImportPreview,
  type MasterImportRow,
} from '@dms/contracts';
import { businessDateOf, isBusinessDate, normaliseIndianMobile } from '@dms/domain';
import type { MockUser } from './data';
import { newProduct, normaliseNulls, productReferenceErrors } from './admin-handlers';
import { balancesFor, nextTxnNumber } from './crates-handlers';
import {
  createDistributorRecord,
  createRetailerRecord,
  mobileClash,
  retailerRouteOk,
  routeErrors,
} from './parties-handlers';
import {
  API,
  fail,
  invalid,
  invalidFields,
  latency,
  ok,
  readJson,
  requirePermission,
} from './respond';
import { audit, db, nextId, persist } from './store';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

interface Column {
  header: string;
  /** Row value key, and the input paths whose errors belong to this column. */
  field: string;
  paths?: string[];
  required?: boolean;
  width?: number;
}

type Values = Record<string, string>;
type RowError = { column: string; code: string };

interface Analysed {
  key: string;
  label: string;
  action: MasterImportAction;
  note: string | null;
  errors: RowError[];
  apply?: (user: MockUser) => void;
}

interface KindConfig {
  sheetName: string;
  columns: Column[];
  /** Current records, so the template can be corrected and uploaded again. */
  templateRows?: () => (string | number | null)[][];
  analyse: (values: Values, seen: Set<string>) => Analysed;
}

// ---------------------------------------------------------------------------
// Cell helpers
// ---------------------------------------------------------------------------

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
/** Whole numbers; blank is null, anything else not a number is NaN (a validation error). */
const int = (s: string) => (s === '' ? null : /^-?\d+$/.test(s) ? Number(s) : Number.NaN);
const decimal = (s: string) => (s === '' ? null : /^\d+(\.\d+)?$/.test(s) ? Number(s) : Number.NaN);
/** Yes/No columns: blank means yes (active). */
function yesNo(s: string): boolean | null {
  const v = s.toLowerCase();
  if (v === '' || ['yes', 'y', 'true', '1', 'active', 'हाँ'].includes(v)) return true;
  if (['no', 'n', 'false', '0', 'inactive', 'नहीं'].includes(v)) return false;
  return null;
}
const yesNoText = (b: boolean) => (b ? 'Yes' : 'No');

/** Maps schema errors to the template's column headers. */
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

function result(
  key: string,
  label: string,
  errors: RowError[],
  rest: Partial<Analysed> = {},
): Analysed {
  return errors.length
    ? { key, label, action: 'ERROR', note: null, errors }
    : { key, label, action: 'CREATE', note: null, errors: [], ...rest };
}

const skip = (key: string, label: string, note: string): Analysed => ({
  key,
  label,
  action: 'SKIP',
  note,
  errors: [],
});

const same = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  Object.keys(a).every((k) => (a[k] ?? null) === (b[k] ?? null));

/** A distributor by code (SD10001) or by registered mobile. */
function findDistributor(text: string) {
  const code = text.toUpperCase();
  const mobile = normaliseIndianMobile(text);
  return db().distributors.find(
    (d) => d.status === 'ACTIVE' && (d.code === code || (mobile !== null && d.mobile === mobile)),
  );
}

// ---------------------------------------------------------------------------
// Routes and categories
// ---------------------------------------------------------------------------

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
  templateRows: () =>
    db().routes.map((t) => [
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
  analyse(v, seen) {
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
    const data = normaliseNulls(parsed.data);
    const existing = db().routes.find((t) => t.code === data.code);
    if (existing && same(data, existing)) return skip(key, data.nameEn, 'upload.skip.unchanged');
    return {
      ...result(key, data.nameEn, []),
      action: existing ? 'UPDATE' : 'CREATE',
      apply: (user) => {
        const now = new Date().toISOString();
        if (existing) {
          const before = { ...existing };
          Object.assign(existing, data, { updatedAt: now });
          audit(user, 'routes.update', 'routes', existing.id, before, data);
        } else {
          const row = {
            ...data,
            nameHi: data.nameHi ?? null,
            depotName: data.depotName ?? null,
            city: data.city ?? null,
            district: data.district ?? null,
            state: data.state ?? null,
            id: nextId(db().routes),
            updatedAt: now,
            deletedAt: null,
          };
          db().routes.push(row);
          audit(user, 'routes.create', 'routes', row.id, null, data);
        }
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
  templateRows: () =>
    db().categories.map((c) => [
      c.code,
      c.nameEn,
      c.nameHi,
      c.iconKey,
      c.sortOrder,
      yesNoText(c.isActive),
    ]),
  analyse(v, seen) {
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
    const data = normaliseNulls(parsed.data);
    const existing = db().categories.find((c) => c.code === data.code);
    if (existing && same(data, existing)) return skip(key, data.nameEn, 'upload.skip.unchanged');
    return {
      ...result(key, data.nameEn, []),
      action: existing ? 'UPDATE' : 'CREATE',
      apply: (user) => {
        const now = new Date().toISOString();
        if (existing) {
          const before = { ...existing };
          Object.assign(existing, data, { updatedAt: now });
          audit(user, 'categories.update', 'categories', existing.id, before, data);
        } else {
          const row = {
            ...data,
            iconKey: data.iconKey ?? null,
            nameHi: data.nameHi ?? null,
            id: nextId(db().categories),
            updatedAt: now,
            deletedAt: null,
          };
          db().categories.push(row);
          audit(user, 'categories.create', 'categories', row.id, null, data);
        }
      },
    };
  },
};

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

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
  templateRows: () => {
    const state = db();
    return state.products.map((p) => [
      p.sku,
      p.nameEn,
      p.nameHi,
      state.categories.find((c) => c.id === p.categoryId)?.code ?? '',
      p.packSize,
      state.uom.find((u) => u.id === p.uomId)?.code ?? '',
      p.packType,
      p.hsnCode,
      state.crateTypes.find((c) => c.id === p.crateTypeId)?.code ?? '',
      p.unitsPerCrate,
      p.litresPerCrate,
      p.minOrderQty,
      p.orderMultiple,
      p.sortOrder,
      yesNoText(p.isActive),
    ]);
  },
  analyse(v, seen) {
    const state = db();
    const key = v.sku!.toUpperCase();
    const errors: RowError[] = [];
    const category = state.categories.find((c) => c.code === v.category!.toUpperCase());
    if (v.category && !category)
      errors.push({ column: 'Category code', code: 'upload.errors.unknownCategory' });
    const uom = state.uom.find((u) => u.code === v.unit!.toUpperCase());
    if (v.unit && !uom) errors.push({ column: 'Unit', code: 'upload.errors.unknownUnit' });
    const crate = v.crate ? state.crateTypes.find((c) => c.code === v.crate!.toUpperCase()) : null;
    if (v.crate && !crate)
      errors.push({ column: 'Crate type code', code: 'upload.errors.unknownCrateType' });
    const active = yesNo(v.isActive!);
    if (active === null) errors.push({ column: 'Active', code: 'upload.errors.yesNo' });
    const existing = state.products.find((p) => p.sku === key);
    const input = {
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
    };
    const parsed = productInputSchema.safeParse(input);
    errors.push(
      ...columnErrors(this.columns, parsed.success ? null : parsed.error).filter(
        // An unknown code is already reported in words; skip the schema's echo of it.
        (e) => !errors.some((x) => x.column === e.column),
      ),
    );
    if (seen.has(key)) errors.push({ column: 'SKU', code: 'upload.errors.duplicateRow' });
    seen.add(key);
    const label = `${v.nameEn} ${v.packSize} ${v.unit!.toUpperCase()}`.trim();
    if (!parsed.success || errors.length) return result(key, label, errors);
    const data = normaliseNulls(parsed.data);
    const refs = productReferenceErrors(data);
    if (refs.length) return result(key, label, columnErrors(this.columns, null, refs));
    if (existing && same(data, existing)) return skip(key, label, 'upload.skip.unchanged');
    return {
      ...result(key, label, []),
      action: existing ? 'UPDATE' : 'CREATE',
      apply: (user) => {
        if (existing) {
          const before = { sku: existing.sku, nameEn: existing.nameEn };
          Object.assign(existing, data, {
            version: existing.version + 1,
            updatedAt: new Date().toISOString(),
          });
          audit(user, 'product.update', 'product', existing.id, before, {
            sku: existing.sku,
            nameEn: existing.nameEn,
          });
        } else {
          const product = newProduct(data);
          db().products.push(product);
          audit(user, 'product.create', 'product', product.id, null, {
            sku: product.sku,
            nameEn: product.nameEn,
          });
        }
      },
    };
  },
};

// ---------------------------------------------------------------------------
// Distributors and retailers
// ---------------------------------------------------------------------------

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
  analyse(v, seen) {
    const state = db();
    const errors: RowError[] = [];
    // One route per distributor (2026-11-25).
    const route = state.routes.find((r) => r.code === v.route!.trim().toUpperCase());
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
    const placed = routeErrors(data.routeIds, data.primaryRouteId);
    if (placed.length) return result(key, label, columnErrors(this.columns, null, placed));
    const existing = state.distributors.find((d) => d.mobile === data.mobile);
    if (existing) return skip(key, `${label} · ${existing.code}`, 'upload.skip.distributorExists');
    if (state.users.some((u) => u.mobile === data.mobile))
      return result(key, label, [{ column: 'Mobile', code: 'validation.duplicate' }]);
    return {
      ...result(key, label, []),
      apply: (user) => {
        const d = createDistributorRecord(data, user);
        audit(user, 'distributor.create', 'distributor', d.id, null, {
          code: d.code,
          firmName: d.firmName,
          source: 'upload',
        });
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
  analyse(v, seen) {
    const state = db();
    const errors: RowError[] = [];
    const d = v.distributor ? findDistributor(v.distributor) : undefined;
    if (v.distributor && !d)
      errors.push({
        column: 'Distributor code or mobile',
        code: 'upload.errors.unknownDistributor',
      });
    const route = v.route
      ? state.routes.find((t) => t.code === v.route!.toUpperCase())
      : state.routes.find((t) => t.id === d?.primaryRouteId);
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
    const bad = retailerRouteOk(data.distributorId, data.routeId);
    if (bad)
      return result(key, label, [
        { column: 'Route code', code: 'upload.errors.routeNotDistributors' },
      ]);
    if (mobileClash(data.distributorId, data.mobile))
      return skip(key, label, 'upload.skip.retailerExists');
    return {
      ...result(key, label, []),
      apply: (user) => {
        const r = createRetailerRecord(data, user);
        audit(user, 'retailer.create', 'retailer', r.id, null, {
          shopName: r.shopName,
          distributorId: r.distributorId,
          source: 'upload',
        });
      },
    };
  },
};

// ---------------------------------------------------------------------------
// Opening crate balances
// ---------------------------------------------------------------------------

const crateBalances: KindConfig = {
  sheetName: 'Crate balances',
  columns: [
    { header: 'Distributor code or mobile', field: 'distributor', required: true, width: 18 },
    { header: 'Retailer code', field: 'retailer', width: 14 },
    { header: 'Crate type code', field: 'crate', required: true, width: 14 },
    { header: 'Balance', field: 'balance', required: true, width: 10 },
    { header: 'As of date', field: 'date', width: 12 },
  ],
  analyse(v, seen) {
    const state = db();
    const errors: RowError[] = [];
    const d = v.distributor ? findDistributor(v.distributor) : undefined;
    if (!v.distributor)
      errors.push({ column: 'Distributor code or mobile', code: 'validation.required' });
    else if (!d)
      errors.push({
        column: 'Distributor code or mobile',
        code: 'upload.errors.unknownDistributor',
      });
    const retailer = v.retailer
      ? state.retailers.find((r) => r.code === v.retailer!.toUpperCase())
      : null;
    if (v.retailer && (!retailer || (d && retailer.distributorId !== d.id)))
      errors.push({ column: 'Retailer code', code: 'upload.errors.unknownRetailer' });
    const crate = state.crateTypes.find((c) => c.isActive && c.code === v.crate!.toUpperCase());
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
    const current =
      balancesFor(retailer ? 'RETAILER' : 'DISTRIBUTOR', retailer?.id ?? d.id).get(crate.id) ?? 0;
    const label = `${party} · ${crate.nameEn}: ${current} → ${balance}`;
    if (current === balance) return skip(key, label, 'upload.skip.balanceSame');
    return {
      ...result(key, label, []),
      action: 'UPDATE',
      apply: (user) => {
        // Balances come from the ledger (D-08): the upload adds the difference as an adjustment.
        const t = {
          id: nextId(state.crateTxns),
          txnNumber: nextTxnNumber('ADJUSTMENT', date),
          txnType: 'ADJUSTMENT' as const,
          status: 'SUBMITTED' as const,
          txnDate: date,
          distributorId: d.id,
          retailerId: retailer?.id ?? null,
          orderId: null,
          adjustmentParty: retailer ? ('RETAILER' as const) : ('DISTRIBUTOR' as const),
          items: [{ crateTypeId: crate.id, quantity: balance - current, verifiedQuantity: null }],
          notes: 'Opening balance (masters upload)',
          verificationRemarks: null,
          createdByName: user.fullName,
          createdByUserId: user.id,
          createdAt: new Date().toISOString(),
        };
        state.crateTxns.push(t);
        audit(user, 'crates.adjustment', 'crate_txn', t.id, null, {
          partyType: t.adjustmentParty,
          partyId: retailer?.id ?? d.id,
          items: t.items,
          reason: t.notes,
        });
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

// ---------------------------------------------------------------------------
// Reading files, checking and applying
// ---------------------------------------------------------------------------

const norm = (h: string) => h.replace(/\*/g, '').trim().toLowerCase();

/** Reads the first sheet into row values keyed by field; null when it is not the template. */
export async function readTemplate(
  kind: MasterImportKind,
  buffer: ArrayBuffer,
): Promise<{ rowNumber: number; values: Values }[] | null> {
  const cfg = KINDS[kind];
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(buffer);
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
    if (Object.values(values).every((x) => x === '')) return; // blank line
    rows.push({ rowNumber, values });
  });
  return rows;
}

function check(kind: MasterImportKind, rows: { rowNumber: number; values: Values }[]) {
  const cfg = KINDS[kind];
  const seen = new Set<string>();
  return rows.map((r) => ({ rowNumber: r.rowNumber, ...cfg.analyse(r.values, seen) }));
}

interface Pending {
  kind: MasterImportKind;
  userId: number;
  rows: { rowNumber: number; values: Values }[];
}
const pending = new Map<string, Pending>();

/** Checks an upload and keeps it for applying. Exported for UI tests. */
export async function previewMasterImport(
  kind: MasterImportKind,
  buffer: ArrayBuffer,
  fileName: string,
  userId: number,
): Promise<MasterImportPreview | null> {
  const rows = await readTemplate(kind, buffer);
  if (!rows) return null;
  const checked = check(kind, rows);
  const importId = crypto.randomUUID();
  pending.set(importId, { kind, userId, rows });
  const count = (a: MasterImportAction) => checked.filter((r) => r.action === a).length;
  return {
    importId,
    kind,
    fileName,
    rows: checked.map(({ apply: _, ...r }): MasterImportRow => ({ ...r, note: r.note ?? null })),
    counts: {
      create: count('CREATE'),
      update: count('UPDATE'),
      skip: count('SKIP'),
      error: count('ERROR'),
    },
  };
}

async function templateWorkbook(kind: MasterImportKind) {
  const cfg = KINDS[kind];
  const state = db();
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(cfg.sheetName, { views: [{ state: 'frozen', ySplit: 1 }] });
  const head = sheet.addRow(cfg.columns.map((c) => (c.required ? `${c.header} *` : c.header)));
  head.font = { bold: true, color: { argb: 'FF963509' } };
  head.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF0E5' } };
  });
  for (const row of cfg.templateRows?.() ?? []) sheet.addRow(row);
  cfg.columns.forEach((c, i) => {
    const col = sheet.getColumn(i + 1);
    col.width = c.width ?? 14;
    col.numFmt = '@'; // codes, mobiles and pincodes stay text
  });

  // A second sheet with the codes the template refers to, and how to fill it in.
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
    state.routes.filter((t) => t.isActive).map((t) => [t.code, t.nameEn]),
  );
  if (kind === 'products') {
    section(
      'Categories',
      ['Code', 'Name'],
      state.categories.map((c) => [c.code, c.nameEn]),
    );
    section(
      'Units',
      ['Code', 'Name'],
      state.uom.map((u) => [u.code, u.nameEn]),
    );
  }
  if (kind === 'products' || kind === 'crateBalances')
    section(
      'Crate types',
      ['Code', 'Name', 'Capacity'],
      state.crateTypes.filter((c) => c.isActive).map((c) => [c.code, c.nameEn, c.capacityUnits]),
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
      state.distributors
        .filter((d) => d.status === 'ACTIVE')
        .map((d) => [
          d.code,
          d.firmName,
          state.routes.find((t) => t.id === d.primaryRouteId)?.code ?? '',
        ]),
    );
  lists.getColumn(1).width = 60;
  lists.getColumn(2).width = 30;
  lists.getColumn(3).width = 16;
  return book;
}

const kindOf = (raw: unknown) => {
  const parsed = masterImportKindSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
};

export const importHandlers = [
  http.get(`${API}/imports/:kind/template`, async ({ request, params }) => {
    const kind = kindOf(params.kind);
    if (!kind) return fail(404, 'NOT_FOUND', 'Not found');
    const user = requirePermission(request, MASTER_IMPORT_PERMISSION[kind]);
    if (user instanceof Response) return user;
    const book = await templateWorkbook(kind);
    const buffer = await book.xlsx.writeBuffer();
    return new HttpResponse(buffer as ArrayBuffer, {
      headers: {
        'Content-Type': XLSX_MIME,
        'Content-Disposition': `attachment; filename="${kind}-upload-template.xlsx"`,
      },
    });
  }),

  http.post(`${API}/imports/:kind/preview`, async ({ request, params }) => {
    await latency();
    const kind = kindOf(params.kind);
    if (!kind) return fail(404, 'NOT_FOUND', 'Not found');
    const user = requirePermission(request, MASTER_IMPORT_PERMISSION[kind]);
    if (user instanceof Response) return user;
    const entry = (await request.formData()).get('file');
    if (!entry || typeof entry === 'string')
      return invalidFields([{ path: 'file', code: 'validation.required' }]);
    const file = entry as File;
    if (file.size > 5 * 1024 * 1024) return fail(413, 'FILE_TOO_LARGE', 'File too large');
    if (file.type !== XLSX_MIME && !file.name.toLowerCase().endsWith('.xlsx'))
      return fail(415, 'FILE_TYPE_NOT_ALLOWED', 'Upload an .xlsx file');
    const preview = await previewMasterImport(kind, await file.arrayBuffer(), file.name, user.id);
    if (!preview) return invalidFields([{ path: 'file', code: 'validation.uploadTemplate' }]);
    return ok(preview);
  }),

  http.post(`${API}/imports/:kind/commit`, async ({ request, params }) => {
    await latency();
    const kind = kindOf(params.kind);
    if (!kind) return fail(404, 'NOT_FOUND', 'Not found');
    const user = requirePermission(request, MASTER_IMPORT_PERMISSION[kind]);
    if (user instanceof Response) return user;
    const key = request.headers.get('Idempotency-Key');
    if (key && db().idempotency[key]) return ok(db().idempotency[key]);
    const parsed = masterImportCommitSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const upload = pending.get(parsed.data.importId);
    if (!upload || upload.kind !== kind || upload.userId !== user.id)
      return fail(404, 'NOT_FOUND', 'Upload expired; upload the file again');
    // Check each row again just before applying it: earlier rows may have added codes.
    const counts = { created: 0, updated: 0, skipped: 0, failed: 0 };
    const seen = new Set<string>();
    for (const r of upload.rows) {
      const row = KINDS[kind].analyse(r.values, seen);
      if (row.action === 'ERROR') counts.failed += 1;
      else if (row.action === 'SKIP' || !row.apply) counts.skipped += 1;
      else {
        row.apply(user);
        if (row.action === 'CREATE') counts.created += 1;
        else counts.updated += 1;
      }
    }
    pending.delete(parsed.data.importId);
    audit(user, 'masters.upload', 'import', parsed.data.importId, null, { kind, ...counts });
    if (key) db().idempotency[key] = counts;
    persist();
    return ok(counts);
  }),
];

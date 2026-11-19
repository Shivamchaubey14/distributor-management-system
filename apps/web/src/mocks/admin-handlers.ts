/**
 * Mock admin endpoints: masters, categories, products, prices with the Excel
 * import, and the admin dashboard. Inputs are validated with the shared
 * contracts; rules follow REQUIREMENTS.md FR-ADM-03..06 and decision D-06.
 */
import { http, HttpResponse } from 'msw';
import type { z } from 'zod';
import {
  categoryInputSchema,
  crateTypeInputSchema,
  deliveryCycleInputSchema,
  documentTypeInputSchema,
  nonDeliveryDateInputSchema,
  priceImportCommitSchema,
  priceInputSchema,
  productInputSchema,
  productStatusSchema,
  statusChangeSchema,
  routeInputSchema,
  uomInputSchema,
  type Permission,
  type Price,
  type PriceImportPreview,
  type PriceImportRow,
  type Product,
} from '@dms/contracts';
import {
  addDays,
  businessDateOf,
  fromPaise,
  istInstant,
  PRICE_SCOPES,
  toPaise,
  type PriceScope,
} from '@dms/domain';
import type { StoredPrice } from './catalogue-data';
import {
  API,
  fail,
  invalid,
  invalidFields,
  latency,
  ok,
  page,
  readJson,
  requirePermission,
} from './respond';
import { orderTotals } from './orders-data';
import { pendingCrateVerifications } from './crates-handlers';
import { sweepOrders } from './orders-handlers';
import { audit, db, nextId, persist } from './store';

type State = ReturnType<typeof db>;
type MasterKey =
  'routes' | 'deliveryCycles' | 'uom' | 'crateTypes' | 'documentTypes' | 'categories';

interface MasterConfig {
  path: string;
  key: MasterKey;
  schema: z.ZodType<Record<string, unknown>>;
  view: Permission;
  manage: Permission;
}

const MASTERS: MasterConfig[] = [
  {
    path: '/masters/routes',
    key: 'routes',
    schema: routeInputSchema,
    view: 'masters.view',
    manage: 'masters.manage',
  },
  {
    path: '/masters/delivery-cycles',
    key: 'deliveryCycles',
    schema: deliveryCycleInputSchema,
    view: 'masters.view',
    manage: 'masters.manage',
  },
  {
    path: '/masters/uom',
    key: 'uom',
    schema: uomInputSchema,
    view: 'masters.view',
    manage: 'masters.manage',
  },
  {
    path: '/masters/crate-types',
    key: 'crateTypes',
    schema: crateTypeInputSchema,
    view: 'masters.view',
    manage: 'masters.manage',
  },
  {
    path: '/masters/document-types',
    key: 'documentTypes',
    schema: documentTypeInputSchema,
    view: 'masters.view',
    manage: 'masters.manage',
  },
  {
    path: '/categories',
    key: 'categories',
    schema: categoryInputSchema,
    view: 'products.view',
    manage: 'categories.manage',
  },
];

interface MasterRow {
  id: number;
  code: string;
  sortOrder?: number;
  isActive: boolean;
  updatedAt: string;
}

function rowsOf(key: MasterKey): MasterRow[] {
  return db()[key] as unknown as MasterRow[];
}

function decorateMaster(key: MasterKey, row: MasterRow) {
  if (key === 'categories') {
    return { ...row, productCount: db().products.filter((p) => p.categoryId === row.id).length };
  }
  if (key === 'routes') {
    return {
      ...row,
      distributorCount: db().distributors.filter((d) => d.routeIds.includes(row.id)).length,
    };
  }
  return row;
}

const duplicate = (path: string) =>
  fail(409, 'DUPLICATE', 'Already exists', { fields: [{ path, code: 'validation.duplicate' }] });

/** References a master row must point at; none at present. */
function referenceError(_key: MasterKey, _input: Record<string, unknown>) {
  return null;
}

function masterHandlers(cfg: MasterConfig) {
  const url = `${API}${cfg.path}`;
  return [
    http.get(url, async ({ request }) => {
      await latency();
      const user = requirePermission(request, cfg.view);
      if (user instanceof Response) return user;
      const rows = [...rowsOf(cfg.key)].sort(
        (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.code.localeCompare(b.code),
      );
      return ok(rows.map((r) => decorateMaster(cfg.key, r)));
    }),

    http.post(url, async ({ request }) => {
      await latency();
      const user = requirePermission(request, cfg.manage);
      if (user instanceof Response) return user;
      const parsed = cfg.schema.safeParse(await readJson(request));
      if (!parsed.success) return invalid(parsed.error);
      const rows = rowsOf(cfg.key);
      const input = parsed.data as { code: string };
      if (rows.some((r) => r.code === input.code)) return duplicate('code');
      const badRef = referenceError(cfg.key, parsed.data);
      if (badRef) return invalidFields([badRef]);
      const row = {
        ...normaliseNulls(parsed.data),
        id: nextId(rows),
        updatedAt: new Date().toISOString(),
        deletedAt: null,
        ...(cfg.key === 'crateTypes' ? { imageUrl: null } : {}),
      } as unknown as MasterRow;
      rows.push(row);
      audit(user, `${cfg.key}.create`, cfg.key, row.id, null, parsed.data);
      persist();
      return ok(decorateMaster(cfg.key, row), 201);
    }),

    http.patch(`${url}/:id`, async ({ request, params }) => {
      await latency();
      const user = requirePermission(request, cfg.manage);
      if (user instanceof Response) return user;
      const rows = rowsOf(cfg.key);
      const row = rows.find((r) => r.id === Number(params.id));
      if (!row) return fail(404, 'NOT_FOUND', 'Not found');
      const parsed = cfg.schema.safeParse(await readJson(request));
      if (!parsed.success) return invalid(parsed.error);
      const input = parsed.data as { code: string };
      if (rows.some((r) => r.code === input.code && r.id !== row.id)) return duplicate('code');
      const badRef = referenceError(cfg.key, parsed.data);
      if (badRef) return invalidFields([badRef]);
      const before = { ...row } as Record<string, unknown>;
      Object.assign(row, normaliseNulls(parsed.data), { updatedAt: new Date().toISOString() });
      audit(user, `${cfg.key}.update`, cfg.key, row.id, before, parsed.data);
      persist();
      return ok(decorateMaster(cfg.key, row));
    }),

    http.patch(`${url}/:id/status`, async ({ request, params }) => {
      await latency();
      const user = requirePermission(request, cfg.manage);
      if (user instanceof Response) return user;
      const row = rowsOf(cfg.key).find((r) => r.id === Number(params.id));
      if (!row) return fail(404, 'NOT_FOUND', 'Not found');
      const parsed = statusChangeSchema.safeParse(await readJson(request));
      if (!parsed.success) return invalid(parsed.error);
      const wasActive = row.isActive;
      row.isActive = parsed.data.isActive;
      row.updatedAt = new Date().toISOString();
      audit(user, `${cfg.key}.status`, cfg.key, row.id, { isActive: wasActive }, parsed.data);
      persist();
      return ok(decorateMaster(cfg.key, row));
    }),
  ];
}

/** Optional text arrives as undefined or ""; the API stores null. */
export function normaliseNulls<T extends Record<string, unknown>>(input: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) out[k] = v === undefined || v === '' ? null : v;
  return out as T;
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

const MAX_IMAGES = 5;
/** NFR-SEC-07: product images up to 2 MB. */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp'];

function currentBasePrice(state: State, productId: number, at = new Date()): string | null {
  return effectiveRow(state, productId, 'BASE', null, at)?.price ?? null;
}

function effectiveRow(
  state: State,
  productId: number,
  scope: PriceScope,
  scopeRefId: number | null,
  at: Date,
): StoredPrice | null {
  const t = at.getTime();
  return (
    state.prices
      .filter(
        (r) =>
          r.productId === productId &&
          r.scope === scope &&
          r.scopeRefId === scopeRefId &&
          Date.parse(r.effectiveFrom) <= t &&
          (r.effectiveTo === null || t < Date.parse(r.effectiveTo)),
      )
      .sort((a, b) => Date.parse(b.effectiveFrom) - Date.parse(a.effectiveFrom))[0] ?? null
  );
}

function decorateProduct(product: Product): Product {
  const state = db();
  return {
    ...product,
    categoryName: state.categories.find((c) => c.id === product.categoryId)?.nameEn ?? '',
    uomCode: state.uom.find((u) => u.id === product.uomId)?.code ?? '',
    basePrice: currentBasePrice(state, product.id),
  };
}

/** A new product row from validated input (the form and the masters upload). */
export function newProduct(input: z.output<typeof productInputSchema>): Product {
  const product: Product = {
    ...input,
    id: nextId(db().products),
    categoryName: '',
    uomCode: '',
    crateTypeId: input.crateTypeId ?? null,
    unitsPerCrate: input.unitsPerCrate ?? null,
    litresPerCrate: input.litresPerCrate ?? null,
    hsnCode: input.hsnCode ?? null,
    descriptionEn: input.descriptionEn ?? null,
    descriptionHi: input.descriptionHi ?? null,
    nameHi: input.nameHi ?? null,
    unavailableReasonEn: input.unavailableReasonEn ?? null,
    unavailableReasonHi: input.unavailableReasonHi ?? null,
    images: [],
    basePrice: null,
    version: 1,
    updatedAt: new Date().toISOString(),
  };
  return product;
}

export function productReferenceErrors(input: {
  categoryId: number;
  uomId: number;
  crateTypeId?: number | null;
}) {
  const state = db();
  const fields = [];
  if (!state.categories.some((c) => c.id === input.categoryId))
    fields.push({ path: 'categoryId', code: 'validation.required' });
  if (!state.uom.some((u) => u.id === input.uomId))
    fields.push({ path: 'uomId', code: 'validation.required' });
  if (input.crateTypeId != null && !state.crateTypes.some((c) => c.id === input.crateTypeId))
    fields.push({ path: 'crateTypeId', code: 'validation.required' });
  return fields;
}

const PRODUCT_SORTS: Record<string, (p: Product) => string | number> = {
  sortOrder: (p) => p.sortOrder,
  sku: (p) => p.sku,
  nameEn: (p) => p.nameEn.toLowerCase(),
  updatedAt: (p) => p.updatedAt,
};

function applySort<T>(
  rows: T[],
  sort: string | null,
  keys: Record<string, (r: T) => string | number>,
) {
  const [field, dir] = (sort ?? '').split(':');
  const key = field ? keys[field] : undefined;
  if (!key) return rows;
  const factor = dir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    return (x < y ? -1 : x > y ? 1 : 0) * factor;
  });
}

function matchesText(q: string | null, ...values: (string | null)[]): boolean {
  if (!q || q.trim().length < 2) return true;
  const needle = q.trim().toLowerCase();
  return values.some((v) => v?.toLowerCase().includes(needle));
}

function pageParams(url: URL) {
  const pageNo = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize')) || 20));
  return { pageNo, pageSize };
}

async function toDataUrl(file: File): Promise<string> {
  // Downscale in the browser so the mock's localStorage copy stays small.
  if (typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
      const canvas = new OffscreenCanvas(
        Math.round(bitmap.width * scale),
        Math.round(bitmap.height * scale),
      );
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 });
      return await blobToDataUrl(blob);
    } catch {
      // Fall through to the original bytes.
    }
  }
  return blobToDataUrl(file);
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`;
}

const productHandlers = [
  http.get(`${API}/products`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'products.view');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const q = url.searchParams.get('q');
    const categoryId = Number(url.searchParams.get('categoryId')) || null;
    const isActive = url.searchParams.get('isActive');
    const isAvailable = url.searchParams.get('isAvailable');
    let rows = db().products.filter(
      (p) =>
        matchesText(q, p.sku, p.nameEn, p.nameHi) &&
        (categoryId === null || p.categoryId === categoryId) &&
        (isActive === null || String(p.isActive) === isActive) &&
        (isAvailable === null || String(p.isAvailable) === isAvailable),
    );
    rows = applySort(rows, url.searchParams.get('sort') ?? 'sortOrder:asc', PRODUCT_SORTS);
    const { pageNo, pageSize } = pageParams(url);
    return page(rows.map(decorateProduct), pageNo, pageSize);
  }),

  http.get(`${API}/products/:id`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'products.view');
    if (user instanceof Response) return user;
    const product = db().products.find((p) => p.id === Number(params.id));
    if (!product) return fail(404, 'NOT_FOUND', 'Not found');
    return ok(decorateProduct(product));
  }),

  http.post(`${API}/products`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'products.manage');
    if (user instanceof Response) return user;
    const parsed = productInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const input = normaliseNulls(parsed.data);
    const refErrors = productReferenceErrors(input);
    if (refErrors.length) return invalidFields(refErrors);
    if (db().products.some((p) => p.sku === input.sku)) return duplicate('sku');
    const product = newProduct(input);
    db().products.push(product);
    audit(user, 'product.create', 'product', product.id, null, {
      sku: product.sku,
      nameEn: product.nameEn,
    });
    persist();
    return ok(decorateProduct(product), 201);
  }),

  http.patch(`${API}/products/:id`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'products.manage');
    if (user instanceof Response) return user;
    const product = db().products.find((p) => p.id === Number(params.id));
    if (!product) return fail(404, 'NOT_FOUND', 'Not found');
    const body = (await readJson(request)) as { version?: unknown };
    if (body.version !== product.version)
      return fail(409, 'VERSION_CONFLICT', 'Changed by someone else');
    const parsed = productInputSchema.safeParse(body);
    if (!parsed.success) return invalid(parsed.error);
    const input = normaliseNulls(parsed.data);
    const refErrors = productReferenceErrors(input);
    if (refErrors.length) return invalidFields(refErrors);
    if (db().products.some((p) => p.sku === input.sku && p.id !== product.id))
      return duplicate('sku');
    const before = {
      sku: product.sku,
      nameEn: product.nameEn,
      minOrderQty: product.minOrderQty,
      orderMultiple: product.orderMultiple,
    };
    Object.assign(product, input, {
      version: product.version + 1,
      updatedAt: new Date().toISOString(),
    });
    audit(user, 'product.update', 'product', product.id, before, {
      sku: product.sku,
      nameEn: product.nameEn,
      minOrderQty: product.minOrderQty,
      orderMultiple: product.orderMultiple,
    });
    persist();
    return ok(decorateProduct(product));
  }),

  http.patch(`${API}/products/:id/status`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'products.manage');
    if (user instanceof Response) return user;
    const product = db().products.find((p) => p.id === Number(params.id));
    if (!product) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = productStatusSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const s = parsed.data;
    audit(
      user,
      'product.status',
      'product',
      product.id,
      {
        isActive: product.isActive,
        isAvailable: product.isAvailable,
      },
      s,
    );
    if (s.isActive !== undefined) product.isActive = s.isActive;
    if (s.isAvailable !== undefined) {
      product.isAvailable = s.isAvailable;
      product.unavailableReasonEn = s.isAvailable ? null : (s.unavailableReasonEn ?? null);
      product.unavailableReasonHi = s.isAvailable ? null : (s.unavailableReasonHi ?? null);
    }
    product.version += 1;
    product.updatedAt = new Date().toISOString();
    persist();
    return ok(decorateProduct(product));
  }),

  http.post(`${API}/products/:id/images`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'products.manage');
    if (user instanceof Response) return user;
    const product = db().products.find((p) => p.id === Number(params.id));
    if (!product) return fail(404, 'NOT_FOUND', 'Not found');
    if (product.images.length >= MAX_IMAGES)
      return invalidFields([
        { path: 'images', code: 'validation.maxImages', params: { max: MAX_IMAGES } },
      ]);
    const form = await request.formData();
    const entry = form.get('file');
    if (!entry || typeof entry === 'string') return fail(400, 'VALIDATION_FAILED', 'File required');
    const file = entry as File;
    if (file.size > MAX_IMAGE_BYTES) return fail(413, 'FILE_TOO_LARGE', 'File too large');
    if (!IMAGE_MIME.includes(file.type))
      return fail(415, 'FILE_TYPE_NOT_ALLOWED', 'Type not allowed');
    const src = await toDataUrl(file);
    const image = {
      id: nextId(db().products.flatMap((p) => p.images)),
      thumbUrl: src,
      mediumUrl: src,
      largeUrl: src,
      isPrimary: product.images.length === 0,
    };
    product.images.push(image);
    product.version += 1;
    product.updatedAt = new Date().toISOString();
    persist();
    return ok(image, 201);
  }),

  http.patch(`${API}/products/:id/images/:imageId`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'products.manage');
    if (user instanceof Response) return user;
    const product = db().products.find((p) => p.id === Number(params.id));
    const image = product?.images.find((i) => i.id === Number(params.imageId));
    if (!product || !image) return fail(404, 'NOT_FOUND', 'Not found');
    for (const i of product.images) i.isPrimary = i.id === image.id;
    product.version += 1;
    persist();
    return ok(image);
  }),

  http.delete(`${API}/products/:id/images/:imageId`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'products.manage');
    if (user instanceof Response) return user;
    const product = db().products.find((p) => p.id === Number(params.id));
    if (!product) return fail(404, 'NOT_FOUND', 'Not found');
    const removed = product.images.find((i) => i.id === Number(params.imageId));
    if (!removed) return fail(404, 'NOT_FOUND', 'Not found');
    product.images = product.images.filter((i) => i !== removed);
    if (removed.isPrimary && product.images[0]) product.images[0].isPrimary = true;
    product.version += 1;
    persist();
    return ok(undefined);
  }),
];

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------

function packLabel(product: Product): string {
  const uom = db().uom.find((u) => u.id === product.uomId)?.code ?? '';
  return `${product.packSize} ${uom}`.trim();
}

function decoratePrice(row: StoredPrice): Price {
  const product = db().products.find((p) => p.id === row.productId);
  return {
    ...row,
    productSku: product?.sku ?? '',
    productNameEn: product?.nameEn ?? '',
    productNameHi: product?.nameHi ?? null,
    productPack: product ? packLabel(product) : '',
  };
}

function scopeLabel(scope: PriceScope, refId: number | null): string | null | undefined {
  if (scope === 'BASE') return null;
  if (scope === 'ROUTE') return db().routes.find((t) => t.id === refId)?.code;
  const d = db().distributors.find((x) => x.id === refId && x.status === 'ACTIVE');
  return d?.code ?? undefined;
}

/** Midnight IST today: prices cannot start in the past (history is read-only, FR-ADM-05). */
function startOfTodayIst(): number {
  return istInstant(businessDateOf(new Date()), '00:00').getTime();
}

/**
 * Adds an effective-dated row and re-chains its series so each row ends where
 * the next one starts. Returns false when a row already starts at that moment.
 */
function addPriceRow(row: Omit<StoredPrice, 'id'>): StoredPrice | null {
  const state = db();
  const series = state.prices.filter(
    (r) =>
      r.productId === row.productId && r.scope === row.scope && r.scopeRefId === row.scopeRefId,
  );
  if (series.some((r) => Date.parse(r.effectiveFrom) === Date.parse(row.effectiveFrom)))
    return null;
  const created: StoredPrice = { ...row, id: nextId(state.prices) };
  state.prices.push(created);
  const chain = [...series, created].sort(
    (a, b) => Date.parse(a.effectiveFrom) - Date.parse(b.effectiveFrom),
  );
  chain.forEach((r, i) => {
    r.effectiveTo = chain[i + 1]?.effectiveFrom ?? null;
  });
  return created;
}

const PRICE_SORTS: Record<string, (p: Price) => string | number> = {
  effectiveFrom: (p) => p.effectiveFrom,
  sku: (p) => p.productSku,
  price: (p) => toPaise(p.price),
};

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const TEMPLATE_HEADERS = ['SKU', 'Product', 'Scope', 'Scope code', 'Price', 'MRP', 'GST %'];

function changePercent(oldPrice: string | null, newPrice: string): string | null {
  if (!oldPrice) return null;
  const before = toPaise(oldPrice);
  if (before === 0) return null;
  return (((toPaise(newPrice) - before) / before) * 100).toFixed(1);
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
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

function parseMoneyCell(text: string): string | null {
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(text)) return null;
  return Number(text).toFixed(2);
}

/**
 * Validates an uploaded price sheet against the masters and stores the valid
 * rows for commit. Returns null when the file is not the price template.
 * Exported so UI tests can drive it without a multipart request.
 */
export async function buildPriceImportPreview(
  buffer: ArrayBuffer,
  at: Date,
  createdBy: string,
): Promise<PriceImportPreview | null> {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    return null;
  }
  const sheet = workbook.worksheets[0];
  const header = sheet ? (sheet.getRow(1).values as unknown[]).slice(1).map(cellText) : [];
  const col = (name: string) => header.findIndex((h) => h.toLowerCase() === name.toLowerCase());
  const idx = {
    sku: col('SKU'),
    scope: col('Scope'),
    code: col('Scope code'),
    price: col('Price'),
    mrp: col('MRP'),
    tax: col('GST %'),
  };
  if (!sheet || idx.sku < 0 || idx.scope < 0 || idx.price < 0) return null;

  const state = db();
  const seen = new Set<string>();
  const rows: PriceImportRow[] = [];
  const valid: Omit<StoredPrice, 'id'>[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const values = (row.values as unknown[]).slice(1);
    const get = (i: number) => (i < 0 ? '' : cellText(values[i]));
    const sku = get(idx.sku).toUpperCase();
    if (!sku && !get(idx.price)) return; // blank line
    const errors: string[] = [];
    const product = state.products.find((p) => p.sku === sku);
    if (!product) errors.push('import.errors.unknownSku');
    const scopeText = (get(idx.scope) || 'BASE').toUpperCase();
    const scope = (PRICE_SCOPES as readonly string[]).includes(scopeText)
      ? (scopeText as PriceScope)
      : null;
    if (!scope) errors.push('import.errors.scope');
    const code = get(idx.code).toUpperCase() || null;
    let refId: number | null = null;
    if (scope === 'BASE' && code) errors.push('import.errors.codeForBase');
    if (scope === 'ROUTE') {
      refId = state.routes.find((t) => t.code === code)?.id ?? null;
      if (refId === null) errors.push('import.errors.unknownRoute');
    }
    if (scope === 'DISTRIBUTOR') {
      refId = state.distributors.find((d) => d.code === code && d.status === 'ACTIVE')?.id ?? null;
      if (refId === null) errors.push('import.errors.unknownDistributor');
    }
    const newPrice = parseMoneyCell(get(idx.price));
    if (!newPrice || newPrice === '0.00') errors.push('import.errors.price');
    const mrpText = get(idx.mrp);
    const mrp = mrpText ? parseMoneyCell(mrpText) : null;
    if (mrpText && !mrp) errors.push('import.errors.mrp');
    const taxText = get(idx.tax) || '0';
    if (!/^\d{1,2}(\.\d{1,2})?$/.test(taxText)) errors.push('import.errors.tax');
    const key = `${sku}|${scope}|${code ?? ''}`;
    if (seen.has(key)) errors.push('import.errors.duplicateRow');
    seen.add(key);

    const old = product && scope ? effectiveRow(state, product.id, scope, refId, at) : null;
    rows.push({
      rowNumber,
      sku,
      productName: product ? `${product.nameEn} ${packLabel(product)}` : null,
      scope: scope ?? 'BASE',
      scopeCode: code,
      oldPrice: old?.price ?? null,
      newPrice: newPrice ?? '0.00',
      changePercent: newPrice ? changePercent(old?.price ?? null, newPrice) : null,
      errors,
    });
    if (errors.length === 0 && product && scope && newPrice) {
      valid.push({
        productId: product.id,
        scope,
        scopeRefId: refId,
        scopeLabel: code,
        price: newPrice,
        mrp,
        // The sheet carries the distributor price; retail and purchase prices carry over.
        retailPrice: old?.retailPrice ?? null,
        purchasePrice: old?.purchasePrice ?? null,
        taxRate: String(Number(taxText)),
        effectiveFrom: at.toISOString(),
        effectiveTo: null,
        createdBy,
        createdAt: '',
      });
    }
  });

  const importId = crypto.randomUUID();
  state.priceImports[importId] = valid;
  persist();
  return {
    importId,
    effectiveFrom: at.toISOString(),
    rows,
    validCount: valid.length,
    errorCount: rows.length - valid.length,
  };
}

const priceHandlers = [
  http.get(`${API}/distributors/lookup`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'distributors.view');
    if (user instanceof Response) return user;
    return ok(
      db()
        .distributors.filter((d) => d.status === 'ACTIVE' && d.code)
        .map((d) => ({ id: d.id, code: d.code!, firmName: d.firmName }))
        .sort((a, b) => a.code.localeCompare(b.code)),
    );
  }),

  http.get(`${API}/prices`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'prices.view');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const productId = Number(url.searchParams.get('productId')) || null;
    const scope = url.searchParams.get('scope');
    const at = url.searchParams.get('at');
    const atMs = at ? Date.parse(at) : null;
    const q = url.searchParams.get('q');
    let rows = db()
      .prices.filter(
        (r) =>
          (productId === null || r.productId === productId) &&
          (!scope || r.scope === scope) &&
          (atMs === null ||
            (Date.parse(r.effectiveFrom) <= atMs &&
              (r.effectiveTo === null || atMs < Date.parse(r.effectiveTo)))),
      )
      .map(decoratePrice)
      .filter((r) => matchesText(q, r.productSku, r.productNameEn, r.productNameHi, r.scopeLabel));
    rows = applySort(
      rows,
      url.searchParams.get('sort') ?? (atMs === null ? 'effectiveFrom:desc' : 'sku:asc'),
      PRICE_SORTS,
    );
    const { pageNo, pageSize } = pageParams(url);
    return page(rows, pageNo, pageSize);
  }),

  http.post(`${API}/prices`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'prices.manage');
    if (user instanceof Response) return user;
    const parsed = priceInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const input = parsed.data;
    if (!db().products.some((p) => p.id === input.productId))
      return invalidFields([{ path: 'productId', code: 'validation.required' }]);
    const label = scopeLabel(input.scope, input.scopeRefId);
    if (label === undefined)
      return invalidFields([{ path: 'scopeRefId', code: 'validation.priceScopeRef' }]);
    const effectiveFrom = new Date(input.effectiveFrom);
    if (effectiveFrom.getTime() < startOfTodayIst())
      return invalidFields([{ path: 'effectiveFrom', code: 'validation.pastDate' }]);
    const created = addPriceRow({
      productId: input.productId,
      scope: input.scope,
      scopeRefId: input.scopeRefId,
      scopeLabel: label,
      price: input.price,
      mrp: input.mrp ?? null,
      retailPrice: input.retailPrice ?? null,
      purchasePrice: input.purchasePrice ?? null,
      taxRate: input.taxRate,
      effectiveFrom: effectiveFrom.toISOString(),
      effectiveTo: null,
      createdBy: user.fullName,
      createdAt: new Date().toISOString(),
    });
    if (!created) return duplicate('effectiveFrom');
    audit(user, 'price.create', 'price', created.id, null, {
      productId: created.productId,
      scope: created.scope,
      scopeRefId: created.scopeRefId,
      price: created.price,
      effectiveFrom: created.effectiveFrom,
    });
    persist();
    return ok(decoratePrice(created), 201);
  }),

  http.get(`${API}/prices/import/template`, async ({ request }) => {
    const user = requirePermission(request, 'prices.manage');
    if (user instanceof Response) return user;
    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Prices');
    sheet.addRow(TEMPLATE_HEADERS).font = { bold: true };
    for (const product of db().products.filter((p) => p.isActive)) {
      const base = currentBasePrice(db(), product.id);
      const current = effectiveRow(db(), product.id, 'BASE', null, new Date());
      sheet.addRow([
        product.sku,
        `${product.nameEn} ${packLabel(product)}`,
        'BASE',
        '',
        base ? Number(base) : null,
        current?.mrp ? Number(current.mrp) : null,
        current ? Number(current.taxRate) : null,
      ]);
    }
    sheet.columns.forEach((col, i) => (col.width = [16, 32, 12, 12, 10, 10, 8][i]));
    const buffer = await workbook.xlsx.writeBuffer();
    return new HttpResponse(buffer as ArrayBuffer, {
      headers: {
        'Content-Type': XLSX_MIME,
        'Content-Disposition': 'attachment; filename="price-import-template.xlsx"',
      },
    });
  }),

  http.post(`${API}/prices/import/preview`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'prices.manage');
    if (user instanceof Response) return user;
    const form = await request.formData();
    const entry = form.get('file');
    const effectiveFromRaw = String(form.get('effectiveFrom') ?? '');
    if (!entry || typeof entry === 'string')
      return invalidFields([{ path: 'file', code: 'validation.required' }]);
    const file = entry as File;
    if (file.size > 5 * 1024 * 1024) return fail(413, 'FILE_TOO_LARGE', 'File too large');
    if (file.type !== XLSX_MIME && !file.name.toLowerCase().endsWith('.xlsx'))
      return fail(415, 'FILE_TYPE_NOT_ALLOWED', 'Upload an .xlsx file');
    const effectiveMs = Date.parse(effectiveFromRaw);
    if (Number.isNaN(effectiveMs))
      return invalidFields([{ path: 'effectiveFrom', code: 'validation.date' }]);
    if (effectiveMs < startOfTodayIst())
      return invalidFields([{ path: 'effectiveFrom', code: 'validation.pastDate' }]);

    const preview = await buildPriceImportPreview(
      await file.arrayBuffer(),
      new Date(effectiveMs),
      user.fullName,
    );
    if (!preview) return invalidFields([{ path: 'file', code: 'validation.importTemplate' }]);
    return ok(preview);
  }),

  http.post(`${API}/prices/import/commit`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'prices.manage');
    if (user instanceof Response) return user;
    const key = request.headers.get('Idempotency-Key');
    if (key && db().idempotency[key]) return ok(db().idempotency[key]);
    const parsed = priceImportCommitSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const pending = db().priceImports[parsed.data.importId];
    if (!pending) return fail(404, 'NOT_FOUND', 'Import expired; upload the file again');
    let created = 0;
    const now = new Date().toISOString();
    for (const row of pending) {
      // A row starting at the same moment as an existing one replaces nothing; it is skipped.
      if (addPriceRow({ ...row, createdAt: now })) created += 1;
    }
    delete db().priceImports[parsed.data.importId];
    audit(user, 'price.import', 'price', parsed.data.importId, null, {
      created,
      effectiveFrom: pending[0]?.effectiveFrom ?? null,
    });
    const body = { created };
    if (key) db().idempotency[key] = body;
    persist();
    return ok(body);
  }),
];

// ---------------------------------------------------------------------------
// Non-delivery dates
// ---------------------------------------------------------------------------

const nonDeliveryHandlers = [
  http.get(`${API}/masters/non-delivery-dates`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'masters.view');
    if (user instanceof Response) return user;
    return ok([...db().nonDeliveryDates].sort((a, b) => a.date.localeCompare(b.date)));
  }),

  http.post(`${API}/masters/non-delivery-dates`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'masters.manage');
    if (user instanceof Response) return user;
    const parsed = nonDeliveryDateInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const input = parsed.data;
    const state = db();
    if (
      input.deliveryCycleId !== null &&
      !state.deliveryCycles.some((c) => c.id === input.deliveryCycleId)
    )
      return invalidFields([{ path: 'deliveryCycleId', code: 'validation.required' }]);
    if (input.routeId !== null && !state.routes.some((t) => t.id === input.routeId))
      return invalidFields([{ path: 'routeId', code: 'validation.required' }]);
    if (
      state.nonDeliveryDates.some(
        (d) =>
          d.date === input.date &&
          d.deliveryCycleId === input.deliveryCycleId &&
          d.routeId === input.routeId,
      )
    )
      return duplicate('date');
    const row = {
      id: nextId(state.nonDeliveryDates),
      date: input.date,
      deliveryCycleId: input.deliveryCycleId,
      routeId: input.routeId,
      reasonEn: input.reasonEn,
      reasonHi: input.reasonHi || null,
    };
    state.nonDeliveryDates.push(row);
    persist();
    return ok(row, 201);
  }),

  http.delete(`${API}/masters/non-delivery-dates/:id`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'masters.manage');
    if (user instanceof Response) return user;
    const before = db().nonDeliveryDates.length;
    db().nonDeliveryDates = db().nonDeliveryDates.filter((d) => d.id !== Number(params.id));
    if (db().nonDeliveryDates.length === before) return fail(404, 'NOT_FOUND', 'Not found');
    persist();
    return ok(undefined);
  }),
];

// ---------------------------------------------------------------------------
// Admin dashboard (FR-DASH-07, FR-DASH-08), computed from the orders.
// ---------------------------------------------------------------------------

/** Orders that count as placed demand: not drafts, not cancelled or rejected. */
const PLACED: readonly string[] = [
  'SUBMITTED',
  'CONFIRMED',
  'PROCESSING',
  'DISPATCHED',
  'DELIVERED',
];

const dashboardHandlers = [
  http.get(`${API}/dashboard/admin`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'dashboard.admin.view');
    if (user instanceof Response) return user;
    sweepOrders();
    const url = new URL(request.url);
    const date = url.searchParams.get('date') ?? businessDateOf(new Date());
    const cycle = url.searchParams.get('cycle') || null;
    const state = db();
    const hindi = request.headers.get('Accept-Language') === 'hi';
    // Staff with assigned routes see only those (USER_ROLES.md §2).
    const scoped = (routeId: number) =>
      user.routeIds.length === 0 || user.routeIds.includes(routeId);
    const orders = state.orders.filter((o) => scoped(o.routeId));
    const slotOrders = orders.filter(
      (o) => o.deliveryDate === date && (!cycle || o.cycleCode === cycle),
    );
    const placed = slotOrders.filter((o) => PLACED.includes(o.status));
    const value = (list: typeof orders) =>
      list.reduce((sum, o) => sum + toPaise(orderTotals(o.lines).grandTotal), 0);

    const active = state.distributors.filter((d) => d.status === 'ACTIVE');
    const cycles = state.deliveryCycles.filter((c) => c.isActive && (!cycle || c.code === cycle));
    const expected = active.reduce(
      (n, d) => n + d.routeIds.filter(scoped).length * cycles.length,
      0,
    );

    const demand = new Map<number, number>();
    for (const o of placed)
      for (const l of o.lines) demand.set(l.productId, (demand.get(l.productId) ?? 0) + l.quantity);
    const demandByProduct = [...demand.entries()]
      .map(([productId, quantity]) => {
        const p = state.products.find((x) => x.id === productId)!;
        // Server-rendered text follows Accept-Language (API_SPECIFICATION.md §1).
        return {
          productId,
          name: `${hindi && p.nameHi ? p.nameHi : p.nameEn} ${packLabel(p)}`,
          quantity,
        };
      })
      .sort((a, b) => b.quantity - a.quantity);

    const windowStart = addDays(date, -29);
    const inWindow = orders.filter(
      (o) =>
        o.deliveryDate >= windowStart &&
        o.deliveryDate <= date &&
        PLACED.includes(o.status) &&
        (!cycle || o.cycleCode === cycle),
    );
    const trend = Array.from({ length: 30 }, (_, i) => {
      const day = addDays(windowStart, i);
      const list = inWindow.filter((o) => o.deliveryDate === day);
      return { date: day, orders: list.length, value: fromPaise(value(list)) };
    });
    const byDistributor = active
      .map((d) => ({
        id: d.id,
        name: d.firmName,
        value: fromPaise(value(inWindow.filter((o) => o.distributorId === d.id))),
      }))
      .filter((d) => toPaise(d.value) > 0)
      .sort((a, b) => toPaise(b.value) - toPaise(a.value));

    const statuses = [
      'DRAFT',
      'SUBMITTED',
      'CONFIRMED',
      'PROCESSING',
      'DISPATCHED',
      'DELIVERED',
      'CANCELLED',
      'REJECTED',
    ] as const;
    return ok({
      date,
      cycleCode: cycle,
      distributors: {
        total: state.distributors.length,
        active: active.length,
        pendingApproval: state.distributors.filter((d) => d.status === 'PENDING_APPROVAL').length,
      },
      retailers: {
        total: state.retailers.filter((r) => scoped(r.routeId)).length,
        active: state.retailers.filter((r) => scoped(r.routeId) && r.status === 'ACTIVE').length,
      },
      ordersByStatus: statuses.map((status) => ({
        status,
        count: slotOrders.filter((o) => o.status === status).length,
      })),
      orderValue: fromPaise(value(placed)),
      notYetOrdered: Math.max(0, expected - placed.length),
      pendingCrateVerifications: pendingCrateVerifications(user),
      demandByProduct,
      trend,
      topDistributors: byDistributor.slice(0, 10),
      bottomDistributors: [...byDistributor].reverse().slice(0, 10),
    });
  }),
];

export const adminHandlers = [
  ...MASTERS.flatMap(masterHandlers),
  ...nonDeliveryHandlers,
  ...productHandlers,
  ...priceHandlers,
  ...dashboardHandlers,
];

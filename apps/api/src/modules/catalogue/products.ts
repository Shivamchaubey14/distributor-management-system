/**
 * Products, prices and the catalogue (API_SPECIFICATION §2 "Catalogue and
 * products"; FR-ADM-04, FR-ADM-05, D-06), as the demo behaves:
 * - products: list with search, category, active and available filters and
 *   sort; details; add; change (with `version`, so two people cannot
 *   overwrite each other: 409 VERSION_CONFLICT); active / available with a
 *   reason;
 * - prices: the history (or the list in force at a moment), a new price
 *   (never back-dated: history is read-only), and the Excel import with a
 *   preview and an idempotent "Apply";
 * - the catalogue: what a distributor may order on one of its routes, at
 *   its own prices, with the price-list version.
 * Product photos are milestone 3.4b.
 */
import type { RequestHandler, Router } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import {
  catalogueQuerySchema,
  priceImportCommitSchema,
  priceInputSchema,
  priceListQuerySchema,
  productInputSchema,
  productListQuerySchema,
  productStatusSchema,
  type PriceImportRow,
} from '@dms/contracts';
import { businessDateOf, istInstant, PRICE_SCOPES, toPaise, type PriceScope } from '@dms/domain';
import { z } from 'zod';
import { audit, requestOrigin } from '../../core/audit';
import type { Db } from '../../core/db';
import { AppError, conflict, forbidden, invalidFields, notFound } from '../../core/http/errors';
import { created, ok, page } from '../../core/http/respond';
import { defineRoutes, type RouteDeclaration } from '../../core/http/routes';
import { idempotent } from '../../core/idempotency';
import type { Kv } from '../../core/kv';
import type { FileStore } from '../../core/storage';
import { Prisma } from '../../generated/prisma/client';
import { principalOf } from '../auth/middleware';
import { deleteProductImageFiles, MAX_IMAGES, processProductImage } from './images';
import { nulls } from './masters';
import {
  addPriceRow,
  effectiveRow,
  moneyOf,
  packOf,
  priceListVersion,
  resolvedPrices,
  taxOf,
} from './pricing';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const IMPORT_TTL_SECONDS = 60 * 60;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

const productInclude = {
  category: true,
  uom: true,
  images: { orderBy: { sortOrder: 'asc' } },
} as const;
type ProductRow = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

const duplicate = (path: string) =>
  conflict('DUPLICATE', 'Already exists', { fields: [{ path, code: 'validation.duplicate' }] });

/** Midnight IST today: prices cannot start in the past (FR-ADM-05). */
const startOfTodayIst = () => istInstant(businessDateOf(new Date()), '00:00').getTime();

function imagesOf(files: FileStore, p: ProductRow) {
  return p.images.map((i) => {
    const v = (i.variants ?? {}) as Record<string, string>;
    return {
      id: i.id,
      thumbUrl: files.url(v['128'] ?? i.storageKey),
      mediumUrl: files.url(v['384'] ?? i.storageKey),
      largeUrl: files.url(v['768'] ?? i.storageKey),
      isPrimary: i.isPrimary,
    };
  });
}

/** A product's stored fields from the form's values (also used by the masters upload). */
export const productData = (v: z.output<typeof productInputSchema>) => {
  const d = nulls(v as unknown as Record<string, unknown>) as unknown as z.output<
    typeof productInputSchema
  >;
  return {
    sku: d.sku,
    categoryId: d.categoryId,
    nameEn: d.nameEn,
    nameHi: d.nameHi ?? null,
    descriptionEn: d.descriptionEn ?? null,
    descriptionHi: d.descriptionHi ?? null,
    packSize: new Prisma.Decimal(d.packSize),
    uomId: d.uomId,
    packType: d.packType,
    hsnCode: d.hsnCode ?? null,
    crateTypeId: d.crateTypeId ?? null,
    unitsPerCrate: d.unitsPerCrate ?? null,
    litresPerCrate: d.litresPerCrate == null ? null : new Prisma.Decimal(d.litresPerCrate),
    minOrderQty: d.minOrderQty,
    orderMultiple: d.orderMultiple,
    sortOrder: d.sortOrder,
    isActive: d.isActive,
    isAvailable: d.isAvailable,
    unavailableReasonEn: d.isAvailable ? null : (d.unavailableReasonEn ?? null),
    unavailableReasonHi: d.isAvailable ? null : (d.unavailableReasonHi ?? null),
  };
};

export function catalogueRoutes(db: Db, kv: Kv, files: FileStore, authenticate: RequestHandler) {
  const products = defineRoutes('/products', authenticate);
  const prices = defineRoutes('/prices', authenticate);
  const catalogue = defineRoutes('/catalogue', authenticate);
  const lookup = defineRoutes('/distributors/lookup', authenticate);

  async function toProduct(p: ProductRow) {
    const base = await effectiveRow(db, p.id, 'BASE', null);
    return {
      id: p.id,
      sku: p.sku,
      categoryId: p.categoryId,
      categoryName: p.category.nameEn,
      nameEn: p.nameEn,
      nameHi: p.nameHi,
      descriptionEn: p.descriptionEn,
      descriptionHi: p.descriptionHi,
      packSize: packOf(p.packSize),
      uomId: p.uomId,
      uomCode: p.uom.code,
      packType: p.packType,
      hsnCode: p.hsnCode,
      crateTypeId: p.crateTypeId,
      unitsPerCrate: p.unitsPerCrate,
      litresPerCrate: p.litresPerCrate == null ? null : Number(p.litresPerCrate),
      minOrderQty: p.minOrderQty,
      orderMultiple: p.orderMultiple,
      isActive: p.isActive,
      isAvailable: p.isAvailable,
      unavailableReasonEn: p.unavailableReasonEn,
      unavailableReasonHi: p.unavailableReasonHi,
      sortOrder: p.sortOrder,
      images: imagesOf(files, p),
      basePrice: moneyOf(base?.price),
      version: p.version,
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  const loadProduct = async (raw: unknown) => {
    const id = Number(raw);
    const p = Number.isInteger(id)
      ? await db.product.findFirst({ where: { id, deletedAt: null }, include: productInclude })
      : null;
    if (!p) throw notFound();
    return p;
  };

  async function checkReferences(input: {
    categoryId: number;
    uomId: number;
    crateTypeId?: number | null;
  }) {
    const fields: { path: string; code: string }[] = [];
    if (!(await db.productCategory.findUnique({ where: { id: input.categoryId } })))
      fields.push({ path: 'categoryId', code: 'validation.required' });
    if (!(await db.unitOfMeasure.findUnique({ where: { id: input.uomId } })))
      fields.push({ path: 'uomId', code: 'validation.required' });
    if (
      input.crateTypeId != null &&
      !(await db.crateType.findUnique({ where: { id: input.crateTypeId } }))
    )
      fields.push({ path: 'crateTypeId', code: 'validation.required' });
    if (fields.length) throw invalidFields(fields);
  }

  // Products -------------------------------------------------------------------
  const PRODUCT_SORTS: Record<string, keyof Prisma.ProductOrderByWithRelationInput> = {
    sortOrder: 'sortOrder',
    sku: 'sku',
    nameEn: 'nameEn',
    updatedAt: 'updatedAt',
  };

  products.get('/', ['products.view'], async (req, res) => {
    const q = productListQuerySchema.parse(req.query);
    const where: Prisma.ProductWhereInput = {
      deletedAt: null,
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.isActive ? { isActive: q.isActive === 'true' } : {}),
      ...(q.isAvailable ? { isAvailable: q.isAvailable === 'true' } : {}),
      ...(q.q
        ? {
            OR: [
              { sku: { contains: q.q } },
              { nameEn: { contains: q.q } },
              { nameHi: { contains: q.q } },
            ],
          }
        : {}),
    };
    const [field, dir] = (q.sort ?? 'sortOrder:asc').split(':');
    const key = PRODUCT_SORTS[field ?? ''] ?? 'sortOrder';
    const [rows, total] = await Promise.all([
      db.product.findMany({
        where,
        include: productInclude,
        orderBy: [{ [key]: dir === 'desc' ? 'desc' : 'asc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      db.product.count({ where }),
    ]);
    page(res, await Promise.all(rows.map(toProduct)), {
      page: q.page,
      pageSize: q.pageSize,
      total,
    });
  });

  products.get('/:id', ['products.view'], async (req, res) => {
    ok(res, await toProduct(await loadProduct(req.params.id)));
  });

  products.post('/', ['products.manage'], async (req, res) => {
    const actor = principalOf(req);
    const v = productInputSchema.parse(req.body);
    await checkReferences(v);
    if (await db.product.findUnique({ where: { sku: v.sku } })) throw duplicate('sku');
    const p = await db.product.create({ data: productData(v), include: productInclude });
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'product.create',
        entityType: 'product',
        entityId: p.id,
        after: { sku: p.sku, nameEn: p.nameEn },
      },
      requestOrigin(req),
    );
    created(res, await toProduct(p));
  });

  products.patch('/:id', ['products.manage'], async (req, res) => {
    const actor = principalOf(req);
    const p = await loadProduct(req.params.id);
    const { version } = z.object({ version: z.number().int() }).parse(req.body);
    if (version !== p.version) throw conflict('VERSION_CONFLICT', 'Changed by someone else');
    const v = productInputSchema.parse(req.body);
    await checkReferences(v);
    const clash = await db.product.findUnique({ where: { sku: v.sku } });
    if (clash && clash.id !== p.id) throw duplicate('sku');
    // Only the version this edit started from may be replaced (two saves at once: one wins).
    const done = await db.product.updateMany({
      where: { id: p.id, version: p.version },
      data: { ...productData(v), version: { increment: 1 } },
    });
    if (done.count !== 1) throw conflict('VERSION_CONFLICT', 'Changed by someone else');
    const updated = await loadProduct(String(p.id));
    const pick = (x: ProductRow) => ({
      sku: x.sku,
      nameEn: x.nameEn,
      minOrderQty: x.minOrderQty,
      orderMultiple: x.orderMultiple,
    });
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'product.update',
        entityType: 'product',
        entityId: p.id,
        before: pick(p),
        after: pick(updated),
      },
      requestOrigin(req),
    );
    ok(res, await toProduct(updated));
  });

  products.patch('/:id/status', ['products.manage'], async (req, res) => {
    const actor = principalOf(req);
    const p = await loadProduct(req.params.id);
    const s = productStatusSchema.parse(req.body);
    const updated = await db.product.update({
      where: { id: p.id },
      data: {
        ...(s.isActive !== undefined ? { isActive: s.isActive } : {}),
        ...(s.isAvailable !== undefined
          ? {
              isAvailable: s.isAvailable,
              unavailableReasonEn: s.isAvailable ? null : (s.unavailableReasonEn ?? null),
              unavailableReasonHi: s.isAvailable ? null : (s.unavailableReasonHi ?? null),
            }
          : {}),
        version: { increment: 1 },
      },
      include: productInclude,
    });
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'product.status',
        entityType: 'product',
        entityId: p.id,
        before: { isActive: p.isActive, isAvailable: p.isAvailable },
        after: s,
      },
      requestOrigin(req),
    );
    ok(res, await toProduct(updated));
  });

  // Photos (ADR-16) ----------------------------------------------------------
  const photoUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 2 * 1024 * 1024 + 1, files: 1 },
  });
  const toImage = (i: Prisma.ProductImageGetPayload<object>) => {
    const v = (i.variants ?? {}) as Record<string, string>;
    return {
      id: i.id,
      thumbUrl: files.url(v['128'] ?? i.storageKey),
      mediumUrl: files.url(v['384'] ?? i.storageKey),
      largeUrl: files.url(v['768'] ?? i.storageKey),
      isPrimary: i.isPrimary,
    };
  };
  const loadImage = async (productId: number, raw: unknown) => {
    const id = Number(raw);
    const image = Number.isInteger(id)
      ? await db.productImage.findFirst({ where: { id, productId } })
      : null;
    if (!image) throw notFound();
    return image;
  };

  products.post(
    '/:id/images',
    ['products.manage'],
    (req, res, next) =>
      photoUpload.single('file')(req, res, (err: unknown) =>
        next(
          err && (err as { code?: string }).code === 'LIMIT_FILE_SIZE'
            ? new AppError(413, 'FILE_TOO_LARGE', 'Photos can be up to 2 MB')
            : err,
        ),
      ),
    async (req, res) => {
      const actor = principalOf(req);
      const p = await loadProduct(req.params.id);
      if (p.images.length >= MAX_IMAGES)
        throw invalidFields([
          { path: 'images', code: 'validation.maxImages', params: { max: MAX_IMAGES } },
        ]);
      if (!req.file) throw invalidFields([{ path: 'file', code: 'validation.required' }]);
      const processed = await processProductImage(files, p.id, req.file.buffer);
      const image = await db.$transaction(async (tx) => {
        const made = await tx.productImage.create({
          data: {
            productId: p.id,
            storageKey: processed.storageKey,
            variants: processed.variants,
            // The first photo is the main one.
            isPrimary: p.images.length === 0,
            sortOrder: (p.images.at(-1)?.sortOrder ?? -1) + 1,
          },
        });
        await tx.product.update({ where: { id: p.id }, data: { version: { increment: 1 } } });
        return made;
      });
      await audit(
        db,
        {
          actorUserId: actor.userId,
          actorName: actor.fullName,
          action: 'product.image_add',
          entityType: 'product',
          entityId: p.id,
          after: { imageId: image.id },
        },
        requestOrigin(req),
      );
      created(res, toImage(image));
    },
  );

  products.patch('/:id/images/:imageId', ['products.manage'], async (req, res) => {
    const actor = principalOf(req);
    const p = await loadProduct(req.params.id);
    const image = await loadImage(p.id, req.params.imageId);
    z.object({ isPrimary: z.literal(true) }).parse(req.body);
    await db.$transaction([
      db.productImage.updateMany({ where: { productId: p.id }, data: { isPrimary: false } }),
      db.productImage.update({ where: { id: image.id }, data: { isPrimary: true } }),
      db.product.update({ where: { id: p.id }, data: { version: { increment: 1 } } }),
    ]);
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'product.image_primary',
        entityType: 'product',
        entityId: p.id,
        after: { imageId: image.id },
      },
      requestOrigin(req),
    );
    ok(res, toImage({ ...image, isPrimary: true }));
  });

  products.delete('/:id/images/:imageId', ['products.manage'], async (req, res) => {
    const actor = principalOf(req);
    const p = await loadProduct(req.params.id);
    const image = await loadImage(p.id, req.params.imageId);
    await db.$transaction(async (tx) => {
      await tx.productImage.delete({ where: { id: image.id } });
      // Removing the main photo makes the next one the main photo.
      if (image.isPrimary) {
        const next = await tx.productImage.findFirst({
          where: { productId: p.id },
          orderBy: { sortOrder: 'asc' },
        });
        if (next)
          await tx.productImage.update({ where: { id: next.id }, data: { isPrimary: true } });
      }
      await tx.product.update({ where: { id: p.id }, data: { version: { increment: 1 } } });
    });
    await deleteProductImageFiles(files, image);
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'product.image_delete',
        entityType: 'product',
        entityId: p.id,
        before: { imageId: image.id },
      },
      requestOrigin(req),
    );
    ok(res, undefined);
  });

  // Distributors to price for (the price form's picker) -------------------------
  lookup.get('/', ['distributors.view'], async (_req, res) => {
    const rows = await db.distributor.findMany({
      where: { status: 'ACTIVE', code: { not: null }, deletedAt: null },
      orderBy: { code: 'asc' },
      select: { id: true, code: true, firmName: true },
    });
    ok(res, rows);
  });

  // Prices -----------------------------------------------------------------------
  const priceInclude = {
    product: { include: { uom: true } },
    createdBy: { select: { fullName: true } },
  } as const;
  type PriceWithProduct = Prisma.ProductPriceGetPayload<{ include: typeof priceInclude }>;

  async function scopeLabels(rows: { scope: PriceScope; scopeRefId: number | null }[]) {
    const routeIds = rows.filter((r) => r.scope === 'ROUTE').map((r) => r.scopeRefId!);
    const distIds = rows.filter((r) => r.scope === 'DISTRIBUTOR').map((r) => r.scopeRefId!);
    const [routes, dists] = await Promise.all([
      routeIds.length ? db.route.findMany({ where: { id: { in: routeIds } } }) : [],
      distIds.length ? db.distributor.findMany({ where: { id: { in: distIds } } }) : [],
    ]);
    return (scope: PriceScope, ref: number | null) =>
      scope === 'ROUTE'
        ? (routes.find((r) => r.id === ref)?.code ?? null)
        : scope === 'DISTRIBUTOR'
          ? (dists.find((d) => d.id === ref)?.code ?? null)
          : null;
  }

  const toPrice = (r: PriceWithProduct, label: string | null) => ({
    id: r.id,
    productId: r.productId,
    productSku: r.product.sku,
    productNameEn: r.product.nameEn,
    productNameHi: r.product.nameHi,
    productPack: `${packOf(r.product.packSize)} ${r.product.uom.code}`.trim(),
    scope: r.scope,
    scopeRefId: r.scopeRefId,
    scopeLabel: label,
    price: r.price.toFixed(2),
    mrp: moneyOf(r.mrp),
    retailPrice: moneyOf(r.retailPrice),
    purchasePrice: moneyOf(r.purchasePrice),
    taxRate: taxOf(r.taxRate),
    effectiveFrom: r.effectiveFrom.toISOString(),
    effectiveTo: r.effectiveTo?.toISOString() ?? null,
    createdBy: r.createdBy?.fullName ?? '',
    createdAt: r.createdAt.toISOString(),
  });

  prices.get('/', ['prices.view'], async (req, res) => {
    const q = priceListQuerySchema.parse(req.query);
    const at = q.at ? new Date(q.at) : null;
    const where: Prisma.ProductPriceWhereInput = {
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.scope ? { scope: q.scope } : {}),
      ...(at
        ? { effectiveFrom: { lte: at }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }] }
        : {}),
      ...(q.q
        ? {
            product: {
              OR: [
                { sku: { contains: q.q } },
                { nameEn: { contains: q.q } },
                { nameHi: { contains: q.q } },
              ],
            },
          }
        : {}),
    };
    const [field, dir] = (q.sort ?? (at ? 'sku:asc' : 'effectiveFrom:desc')).split(':');
    const d = dir === 'desc' ? 'desc' : 'asc';
    const orderBy: Prisma.ProductPriceOrderByWithRelationInput =
      field === 'sku'
        ? { product: { sku: d } }
        : field === 'price'
          ? { price: d }
          : { effectiveFrom: d };
    const [rows, total] = await Promise.all([
      db.productPrice.findMany({
        where,
        include: priceInclude,
        orderBy: [orderBy, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      db.productPrice.count({ where }),
    ]);
    const label = await scopeLabels(rows);
    page(
      res,
      rows.map((r) => toPrice(r, label(r.scope, r.scopeRefId))),
      { page: q.page, pageSize: q.pageSize, total },
    );
  });

  /** The level's target exists: a route, or an active distributor. */
  async function checkScope(scope: PriceScope, ref: number | null) {
    const exists =
      scope === 'BASE'
        ? true
        : scope === 'ROUTE'
          ? !!(await db.route.findUnique({ where: { id: ref! } }))
          : !!(await db.distributor.findFirst({ where: { id: ref!, status: 'ACTIVE' } }));
    if (!exists) throw invalidFields([{ path: 'scopeRefId', code: 'validation.priceScopeRef' }]);
  }

  prices.post('/', ['prices.manage'], async (req, res) => {
    const actor = principalOf(req);
    const v = priceInputSchema.parse(req.body);
    if (!(await db.product.findFirst({ where: { id: v.productId, deletedAt: null } })))
      throw invalidFields([{ path: 'productId', code: 'validation.required' }]);
    await checkScope(v.scope, v.scopeRefId);
    const effectiveFrom = new Date(v.effectiveFrom);
    if (effectiveFrom.getTime() < startOfTodayIst())
      throw invalidFields([{ path: 'effectiveFrom', code: 'validation.pastDate' }]);
    const row = await db.$transaction((tx) =>
      addPriceRow(tx, {
        productId: v.productId,
        scope: v.scope,
        scopeRefId: v.scopeRefId,
        price: new Prisma.Decimal(v.price),
        mrp: v.mrp ? new Prisma.Decimal(v.mrp) : null,
        retailPrice: v.retailPrice ? new Prisma.Decimal(v.retailPrice) : null,
        purchasePrice: v.purchasePrice ? new Prisma.Decimal(v.purchasePrice) : null,
        taxRate: new Prisma.Decimal(v.taxRate),
        effectiveFrom,
        createdById: actor.userId,
      }),
    );
    if (!row) throw duplicate('effectiveFrom');
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'price.create',
        entityType: 'price',
        entityId: row.id,
        after: {
          productId: row.productId,
          scope: row.scope,
          scopeRefId: row.scopeRefId,
          price: row.price.toFixed(2),
          effectiveFrom: row.effectiveFrom.toISOString(),
        },
      },
      requestOrigin(req),
    );
    const full = await db.productPrice.findUniqueOrThrow({
      where: { id: row.id },
      include: priceInclude,
    });
    created(res, toPrice(full, (await scopeLabels([full]))(full.scope, full.scopeRefId)));
  });

  // Price import: preview, then apply ---------------------------------------------
  interface PendingRow {
    productId: number;
    scope: PriceScope;
    scopeRefId: number | null;
    price: string;
    mrp: string | null;
    retailPrice: string | null;
    purchasePrice: string | null;
    taxRate: string;
    effectiveFrom: string;
  }

  /** The price sheet to fill in: every active product with its current base price (as the demo). */
  prices.get('/import/template', ['prices.manage'], async (_req, res) => {
    const { default: ExcelJS } = await import('exceljs');
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Prices');
    sheet.addRow(['SKU', 'Product', 'Scope', 'Scope code', 'Price', 'MRP', 'GST %']).font = {
      bold: true,
    };
    const list = await db.product.findMany({
      where: { isActive: true, deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      include: { uom: true },
    });
    for (const p of list) {
      const current = await effectiveRow(db, p.id, 'BASE', null);
      sheet.addRow([
        p.sku,
        `${p.nameEn} ${packOf(p.packSize)} ${p.uom.code}`.trim(),
        'BASE',
        '',
        current ? Number(current.price) : null,
        current?.mrp ? Number(current.mrp) : null,
        current ? Number(current.taxRate) : null,
      ]);
    }
    sheet.columns.forEach((c, i) => (c.width = [16, 32, 12, 12, 10, 10, 8][i]));
    res
      .status(200)
      .set({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="price-import-template.xlsx"',
      })
      .send(Buffer.from(await book.xlsx.writeBuffer()));
  });

  prices.post('/import/preview', ['prices.manage'], upload.single('file'), async (req, res) => {
    const actor = principalOf(req);
    const file = req.file;
    if (!file) throw invalidFields([{ path: 'file', code: 'validation.required' }]);
    if (file.mimetype !== XLSX_MIME && !file.originalname.toLowerCase().endsWith('.xlsx'))
      throw new AppError(415, 'FILE_TYPE_NOT_ALLOWED', 'Upload an .xlsx file');
    const effectiveMs = Date.parse(String(req.body?.effectiveFrom ?? ''));
    if (Number.isNaN(effectiveMs))
      throw invalidFields([{ path: 'effectiveFrom', code: 'validation.date' }]);
    if (effectiveMs < startOfTodayIst())
      throw invalidFields([{ path: 'effectiveFrom', code: 'validation.pastDate' }]);
    const at = new Date(effectiveMs);
    const { rows, valid } = await readPriceSheet(db, file.buffer, at);
    if (!rows) throw invalidFields([{ path: 'file', code: 'validation.importTemplate' }]);
    const importId = randomUUID();
    await kv.set(`price-import:${actor.userId}:${importId}`, valid, IMPORT_TTL_SECONDS);
    ok(res, {
      importId,
      effectiveFrom: at.toISOString(),
      rows,
      validCount: valid.length,
      errorCount: rows.length - valid.length,
    });
  });

  prices.post('/import/commit', ['prices.manage'], async (req, res) => {
    const actor = principalOf(req);
    await idempotent(db, req, res, actor.userId, { required: false }, async () => {
      const { importId } = priceImportCommitSchema.parse(req.body);
      const key = `price-import:${actor.userId}:${importId}`;
      const pending = await kv.get<PendingRow[]>(key);
      if (!pending) throw notFound('Import expired; upload the file again');
      let added = 0;
      await db.$transaction(async (tx) => {
        for (const r of pending) {
          // A row starting at the same moment as an existing one is skipped.
          const row = await addPriceRow(tx, {
            productId: r.productId,
            scope: r.scope,
            scopeRefId: r.scopeRefId,
            price: new Prisma.Decimal(r.price),
            mrp: r.mrp ? new Prisma.Decimal(r.mrp) : null,
            retailPrice: r.retailPrice ? new Prisma.Decimal(r.retailPrice) : null,
            purchasePrice: r.purchasePrice ? new Prisma.Decimal(r.purchasePrice) : null,
            taxRate: new Prisma.Decimal(r.taxRate),
            effectiveFrom: new Date(r.effectiveFrom),
            createdById: actor.userId,
          });
          if (row) added += 1;
        }
      });
      await kv.del(key);
      await audit(
        db,
        {
          actorUserId: actor.userId,
          actorName: actor.fullName,
          action: 'price.import',
          entityType: 'price',
          entityId: importId,
          after: { created: added, effectiveFrom: pending[0]?.effectiveFrom ?? null },
        },
        requestOrigin(req),
      );
      return { status: 200, data: { created: added } };
    });
  });

  // The catalogue a distributor orders from (D-06, FR-ORD-06) ---------------------
  catalogue.get('/', ['products.view'], async (req, res) => {
    const p = principalOf(req);
    const d = p.distributor;
    if (p.userType !== 'DISTRIBUTOR' || !d) throw forbidden('For distributors');
    const { routeId: asked } = catalogueQuerySchema.parse(req.query);
    const routeId = asked ?? d.primaryRoute?.id ?? null;
    const assigned = routeId
      ? await db.distributorRoute.findUnique({
          where: { distributorId_routeId: { distributorId: d.id, routeId } },
        })
      : null;
    if (!routeId || !assigned) throw new AppError(422, 'ROUTE_NOT_ASSIGNED', 'Not your route');
    ok(res, await catalogueFor(db, files, d.id, routeId));
  });

  const all = [products, prices, catalogue, lookup];
  return {
    routers: [
      { base: '/products', router: products.router },
      { base: '/prices', router: prices.router },
      { base: '/catalogue', router: catalogue.router },
      { base: '/distributors/lookup', router: lookup.router },
    ] as { base: string; router: Router }[],
    routes: all.flatMap((r) => r.routes) as RouteDeclaration[],
  };
}

/** A distributor's catalogue on a route, now (also used by staff changing an order, DEC-062). */
export async function catalogueFor(
  db: Db,
  files: FileStore,
  distributorId: number,
  routeId: number,
) {
  const now = new Date();
  const [rows, priced, version] = await Promise.all([
    db.product.findMany({
      where: { isActive: true, deletedAt: null },
      include: { uom: true, images: { orderBy: { sortOrder: 'asc' } } },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    }),
    resolvedPrices(db, distributorId, routeId, now),
    priceListVersion(db, now),
  ]);
  const items = rows.flatMap((p) => {
    const price = priced.get(p.id);
    // A product without a price cannot be ordered, so it is not shown.
    if (!price) return [];
    const image = p.images.find((i) => i.isPrimary) ?? p.images[0];
    const v = (image?.variants ?? {}) as Record<string, string>;
    return [
      {
        productId: p.id,
        sku: p.sku,
        categoryId: p.categoryId,
        nameEn: p.nameEn,
        nameHi: p.nameHi,
        packLabel: `${packOf(p.packSize)} ${p.uom.code} · ${p.packType}`,
        packLabelHi: null,
        imageUrl: image ? files.url(v['384'] ?? image.storageKey) : null,
        price: price.price.toFixed(2),
        mrp: moneyOf(price.mrp),
        retailPrice: moneyOf(price.retailPrice),
        minOrderQty: p.minOrderQty,
        orderMultiple: p.orderMultiple,
        unitsPerCrate: p.crateTypeId ? p.unitsPerCrate : null,
        isAvailable: p.isAvailable,
        unavailableReasonEn: p.unavailableReasonEn,
        unavailableReasonHi: p.unavailableReasonHi,
        sortOrder: p.sortOrder,
      },
    ];
  });
  return { priceListVersion: version, routeId, generatedAt: now.toISOString(), items };
}

// ---------------------------------------------------------------------------
// The price sheet (the template the demo hands out: SKU, Product, Scope,
// Scope code, Price, MRP, GST %)
// ---------------------------------------------------------------------------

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

const moneyCell = (text: string) =>
  /^\d{1,9}(\.\d{1,2})?$/.test(text) ? Number(text).toFixed(2) : null;

function changePercent(oldPrice: string | null, newPrice: string): string | null {
  if (!oldPrice) return null;
  const before = toPaise(oldPrice);
  return before === 0 ? null : (((toPaise(newPrice) - before) / before) * 100).toFixed(1);
}

/**
 * Check every row against the masters. Returns null rows when the file is not
 * the price template; valid rows are the ones "Apply" will add.
 */
export async function readPriceSheet(db: Db, buffer: Buffer, at: Date) {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    return { rows: null, valid: [] };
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
  if (!sheet || idx.sku < 0 || idx.scope < 0 || idx.price < 0) return { rows: null, valid: [] };

  const [products, routes, distributors, uoms] = await Promise.all([
    db.product.findMany({ where: { deletedAt: null } }),
    db.route.findMany(),
    db.distributor.findMany({ where: { status: 'ACTIVE', code: { not: null } } }),
    db.unitOfMeasure.findMany(),
  ]);
  const lines: { rowNumber: number; values: unknown[] }[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber > 1) lines.push({ rowNumber, values: (row.values as unknown[]).slice(1) });
  });

  const seen = new Set<string>();
  const rows: PriceImportRow[] = [];
  const valid: {
    productId: number;
    scope: PriceScope;
    scopeRefId: number | null;
    price: string;
    mrp: string | null;
    retailPrice: string | null;
    purchasePrice: string | null;
    taxRate: string;
    effectiveFrom: string;
  }[] = [];
  for (const { rowNumber, values } of lines) {
    const get = (i: number) => (i < 0 ? '' : cellText(values[i]));
    const sku = get(idx.sku).toUpperCase();
    if (!sku && !get(idx.price)) continue; // a blank line
    const errors: string[] = [];
    const product = products.find((p) => p.sku === sku);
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
      refId = routes.find((r) => r.code === code)?.id ?? null;
      if (refId === null) errors.push('import.errors.unknownRoute');
    }
    if (scope === 'DISTRIBUTOR') {
      refId = distributors.find((d) => d.code === code)?.id ?? null;
      if (refId === null) errors.push('import.errors.unknownDistributor');
    }
    const newPrice = moneyCell(get(idx.price));
    if (!newPrice || newPrice === '0.00') errors.push('import.errors.price');
    const mrpText = get(idx.mrp);
    const mrp = mrpText ? moneyCell(mrpText) : null;
    if (mrpText && !mrp) errors.push('import.errors.mrp');
    const taxText = get(idx.tax) || '0';
    if (!/^\d{1,2}(\.\d{1,2})?$/.test(taxText)) errors.push('import.errors.tax');
    const key = `${sku}|${scope}|${code ?? ''}`;
    if (seen.has(key)) errors.push('import.errors.duplicateRow');
    seen.add(key);

    const old = product && scope ? await effectiveRow(db, product.id, scope, refId, at) : null;
    const uom = product ? (uoms.find((u) => u.id === product.uomId)?.code ?? '') : '';
    rows.push({
      rowNumber,
      sku,
      productName: product ? `${product.nameEn} ${packOf(product.packSize)} ${uom}`.trim() : null,
      scope: scope ?? 'BASE',
      scopeCode: code,
      oldPrice: moneyOf(old?.price),
      newPrice: newPrice ?? '0.00',
      changePercent: newPrice ? changePercent(moneyOf(old?.price), newPrice) : null,
      errors,
    });
    if (!errors.length && product && scope && newPrice)
      valid.push({
        productId: product.id,
        scope,
        scopeRefId: refId,
        price: newPrice,
        mrp,
        // The sheet carries the distributor price; retail and purchase prices carry over.
        retailPrice: moneyOf(old?.retailPrice),
        purchasePrice: moneyOf(old?.purchasePrice),
        taxRate: String(Number(taxText)),
        effectiveFrom: at.toISOString(),
      });
  }
  return { rows, valid };
}

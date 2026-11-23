/**
 * Masters, products, prices and the catalogue against MySQL (milestone 3.4a):
 * FR-ADM-03..05, D-06 (price levels), FR-ORD-06 (price-list version).
 */
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import ExcelJS from 'exceljs';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDb } from '../../../test/reset';
import { createApp } from '../../app';
import type { Env } from '../../config/env';
import { createDb, type Db } from '../../core/db';
import { memoryRateStore } from '../../core/rate-limit';
import { Prisma } from '../../generated/prisma/client';
import { buildAuthDeps } from '../auth/deps';
import { noPrincipalCache } from '../auth/principal-cache';
import { startSession } from '../auth/sessions';

const url = process.env.TEST_DATABASE_URL;
const HOUR = 3_600_000;

describe.skipIf(!url)('masters, products, prices and the catalogue', () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let admin = '';
  let distributor = '';
  let ops = '';
  const filesDir = mkdtempSync(path.join(tmpdir(), 'dms-files-'));
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    db = createDb(url!, 3);
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    const env = {
      NODE_ENV: 'test',
      CORS_ORIGINS: [],
      JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
      JWT_KEY_ID: 't',
      FILES_DIR: filesDir,
      FILES_PUBLIC_URL: 'http://files.test/api/v1/files',
    } as unknown as Env;
    const logger = pino({ level: 'silent' });
    const auth = await buildAuthDeps(
      env,
      db,
      logger,
      memoryRateStore(),
      { sendOtp: async () => {} },
      noPrincipalCache,
    );
    app = createApp({ env, logger, auth });

    // A clean catalogue, then fixtures.
    await resetDb(db);
    await db.route.createMany({
      data: [
        { id: 1, code: 'AYD-01', nameEn: 'Ayodhya - 01', sortOrder: 1 },
        { id: 2, code: 'LKO-01', nameEn: 'Lucknow - 01', sortOrder: 2 },
      ],
    });
    await db.deliveryCycle.create({
      data: {
        id: 1,
        code: 'AM',
        nameEn: 'Morning',
        cutoffTime: '15:30',
        activeWeekdays: [0, 1, 2, 3, 4, 5, 6],
      },
    });
    await db.unitOfMeasure.createMany({
      data: [
        { id: 1, code: 'ML', nameEn: 'Millilitre' },
        { id: 2, code: 'L', nameEn: 'Litre' },
      ],
    });
    await db.crateType.create({ data: { id: 1, code: 'MILK', nameEn: 'Milk crate' } });
    await db.productCategory.create({
      data: { id: 1, code: 'MILK', nameEn: 'Milk', sortOrder: 1 },
    });
    const product = (id: number, sku: string, nameEn: string, sortOrder: number) => ({
      id,
      sku,
      categoryId: 1,
      nameEn,
      nameHi: 'दूध',
      packSize: new Prisma.Decimal(500),
      uomId: 1,
      packType: 'Pouch',
      crateTypeId: 1,
      unitsPerCrate: 28,
      sortOrder,
    });
    await db.product.createMany({
      data: [
        product(1, 'FCM-500', 'Full Cream Milk', 1),
        product(2, 'TM-500', 'Toned Milk', 2),
        product(3, 'NEW-1', 'No price yet', 3),
      ],
    });
    const past = new Date(Date.now() - 30 * 24 * HOUR);
    await db.productPrice.createMany({
      data: [
        {
          productId: 1,
          scope: 'BASE',
          price: new Prisma.Decimal('36.20'),
          mrp: new Prisma.Decimal('38'),
          taxRate: new Prisma.Decimal(0),
          effectiveFrom: past,
          createdAt: past,
        },
        {
          productId: 2,
          scope: 'BASE',
          price: new Prisma.Decimal('30.00'),
          taxRate: new Prisma.Decimal(0),
          effectiveFrom: past,
          createdAt: past,
        },
        // Lucknow - 01 pays more for full cream; distributor 1 has its own toned milk price.
        {
          productId: 1,
          scope: 'ROUTE',
          scopeRefId: 2,
          price: new Prisma.Decimal('36.70'),
          taxRate: new Prisma.Decimal(0),
          effectiveFrom: past,
          createdAt: past,
        },
        {
          productId: 2,
          scope: 'DISTRIBUTOR',
          scopeRefId: 1,
          price: new Prisma.Decimal('29.50'),
          taxRate: new Prisma.Decimal(0),
          effectiveFrom: past,
          createdAt: past,
        },
      ],
    });
    await db.distributor.create({
      data: {
        id: 1,
        code: 'SD10001',
        firmName: 'Govind Kumar Traders',
        ownerName: 'Govind',
        mobile: '+919800000500',
        addressLine1: 'Road',
        city: 'Ayodhya',
        district: 'Ayodhya',
        state: 'Uttar Pradesh',
        pincode: '224001',
        status: 'ACTIVE',
        primaryRouteId: 1,
        routes: { create: [{ routeId: 1 }, { routeId: 2 }] },
      },
    });
    const role = async (code: string) => (await db.role.findUniqueOrThrow({ where: { code } })).id;
    const login = async (data: Prisma.UserUncheckedCreateInput, code: string) => {
      const u = await db.user.create({
        data: { ...data, roles: { create: { roleId: await role(code) } } },
      });
      const s = await startSession(
        db,
        auth.keys,
        u,
        { deviceUid: `cat-${u.id}`, platform: 'WEB' },
        { ip: null, userAgent: null, requestId: 't' },
        'test',
      );
      return s.accessToken;
    };
    admin = await login(
      { userType: 'STAFF', fullName: 'Admin', mobile: '+919800000501', email: 'a@t.in' },
      'ADMIN',
    );
    ops = await login(
      { userType: 'STAFF', fullName: 'Ops', mobile: '+919800000502', email: 'o@t.in' },
      'OPS_STAFF',
    );
    distributor = await login(
      { userType: 'DISTRIBUTOR', distributorId: 1, fullName: 'Govind', mobile: '+919800000500' },
      'DISTRIBUTOR',
    );
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  describe('masters', () => {
    it('lists routes with counts and refuses a duplicate code', async () => {
      const list = await request(app).get('/api/v1/masters/routes').set(as(admin));
      expect(list.status).toBe(200);
      expect(list.body.data.map((r: { code: string }) => r.code)).toEqual(['AYD-01', 'LKO-01']);
      expect(list.body.data[0]).toMatchObject({
        distributorCount: 1,
        isActive: true,
        nameHi: null,
      });
      const dup = await request(app)
        .post('/api/v1/masters/routes')
        .set(as(admin))
        .send({ code: 'AYD-01', nameEn: 'Again' });
      expect(dup.status).toBe(409);
      expect(dup.body.error.details.fields[0].path).toBe('code');
    });

    it('adds, changes and switches off a route; empty text is stored as nothing', async () => {
      const made = await request(app)
        .post('/api/v1/masters/routes')
        .set(as(admin))
        .send({ code: 'FZB-01', nameEn: 'Faizabad - 01', nameHi: '', depotName: '' });
      expect(made.status).toBe(201);
      expect(made.body.data).toMatchObject({
        code: 'FZB-01',
        nameHi: null,
        depotName: null,
        distributorCount: 0,
      });
      const id = made.body.data.id;
      const edited = await request(app)
        .patch(`/api/v1/masters/routes/${id}`)
        .set(as(admin))
        .send({ code: 'FZB-01', nameEn: 'Faizabad - 01', nameHi: 'फैज़ाबाद - 01', sortOrder: 3 });
      expect(edited.body.data).toMatchObject({ nameHi: 'फैज़ाबाद - 01', sortOrder: 3 });
      const off = await request(app)
        .patch(`/api/v1/masters/routes/${id}/status`)
        .set(as(admin))
        .send({ isActive: false });
      expect(off.body.data.isActive).toBe(false);
      expect(
        await db.auditLog.count({ where: { entityType: 'routes', entityId: String(id) } }),
      ).toBe(3);
    });

    it('keeps the delivery cycle weekdays and categories with product counts', async () => {
      const cycles = await request(app).get('/api/v1/masters/delivery-cycles').set(as(admin));
      expect(cycles.body.data[0]).toMatchObject({
        code: 'AM',
        cutoffTime: '15:30',
        activeWeekdays: [0, 1, 2, 3, 4, 5, 6],
      });
      const cats = await request(app).get('/api/v1/categories').set(as(ops));
      expect(cats.body.data[0]).toMatchObject({ code: 'MILK', productCount: 3 });
    });

    it('adds a holiday once and removes it', async () => {
      const body = { date: '2026-12-25', deliveryCycleId: null, routeId: 1, reasonEn: 'Christmas' };
      const made = await request(app)
        .post('/api/v1/masters/non-delivery-dates')
        .set(as(admin))
        .send(body);
      expect(made.status).toBe(201);
      expect(made.body.data).toMatchObject({ date: '2026-12-25', routeId: 1, reasonHi: null });
      expect(
        (await request(app).post('/api/v1/masters/non-delivery-dates').set(as(admin)).send(body))
          .status,
      ).toBe(409);
      const bad = await request(app)
        .post('/api/v1/masters/non-delivery-dates')
        .set(as(admin))
        .send({ ...body, date: '2026-12-26', routeId: 999 });
      expect(bad.body.error.details.fields[0].path).toBe('routeId');
      expect(
        (
          await request(app)
            .delete(`/api/v1/masters/non-delivery-dates/${made.body.data.id}`)
            .set(as(admin))
        ).status,
      ).toBe(200);
    });
  });

  describe('products', () => {
    const input = {
      sku: 'PNR-200',
      categoryId: 1,
      nameEn: 'Paneer',
      nameHi: 'पनीर',
      packSize: '200',
      uomId: 1,
      packType: 'Pack',
      crateTypeId: 1,
      unitsPerCrate: 30,
      litresPerCrate: 6,
    };

    it('adds a product, refuses a duplicate SKU and unknown masters', async () => {
      const made = await request(app).post('/api/v1/products').set(as(admin)).send(input);
      expect(made.status).toBe(201);
      expect(made.body.data).toMatchObject({
        sku: 'PNR-200',
        categoryName: 'Milk',
        uomCode: 'ML',
        packSize: '200',
        litresPerCrate: 6,
        minOrderQty: 1,
        version: 1,
        basePrice: null,
        images: [],
      });
      expect((await request(app).post('/api/v1/products').set(as(admin)).send(input)).status).toBe(
        409,
      );
      const bad = await request(app)
        .post('/api/v1/products')
        .set(as(admin))
        .send({ ...input, sku: 'X-1', uomId: 99 });
      expect(bad.body.error.details.fields[0].path).toBe('uomId');
    });

    it('refuses a change made from an old version (VERSION_CONFLICT)', async () => {
      const p = await db.product.findUniqueOrThrow({ where: { sku: 'PNR-200' } });
      const first = await request(app)
        .patch(`/api/v1/products/${p.id}`)
        .set(as(admin))
        .send({ ...input, minOrderQty: 2, version: 1 });
      expect(first.body.data).toMatchObject({ minOrderQty: 2, version: 2 });
      const stale = await request(app)
        .patch(`/api/v1/products/${p.id}`)
        .set(as(admin))
        .send({ ...input, minOrderQty: 3, version: 1 });
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    });

    it('marks a product unavailable with a reason, and finds products by search and filters', async () => {
      const off = await request(app)
        .patch('/api/v1/products/2/status')
        .set(as(admin))
        .send({ isAvailable: false, unavailableReasonEn: 'Plant maintenance' });
      expect(off.body.data).toMatchObject({
        isAvailable: false,
        unavailableReasonEn: 'Plant maintenance',
      });
      const list = await request(app)
        .get('/api/v1/products')
        .query({ q: 'milk', isAvailable: 'true' })
        .set(as(ops));
      expect(list.body.data.map((p: { sku: string }) => p.sku)).toEqual(['FCM-500']);
      expect(list.body.data[0].basePrice).toBe('36.20');
      const sorted = await request(app)
        .get('/api/v1/products')
        .query({ sort: 'sku:desc', pageSize: 2 })
        .set(as(ops));
      expect(sorted.body.meta).toMatchObject({ page: 1, pageSize: 2, total: 4 });
      expect(sorted.body.data[0].sku).toBe('TM-500');
    });
  });

  describe('prices', () => {
    it('starts a new price that ends the one before; history is read-only', async () => {
      const from = new Date(Date.now() + 2 * HOUR).toISOString();
      const made = await request(app).post('/api/v1/prices').set(as(admin)).send({
        productId: 1,
        scope: 'BASE',
        scopeRefId: null,
        price: '37.00',
        mrp: '39.00',
        taxRate: '0',
        effectiveFrom: from,
      });
      expect(made.status).toBe(201);
      expect(made.body.data).toMatchObject({
        productSku: 'FCM-500',
        productPack: '500 ML',
        price: '37.00',
        taxRate: '0',
        createdBy: 'Admin',
        effectiveTo: null,
      });
      const old = await db.productPrice.findFirstOrThrow({
        where: { productId: 1, scope: 'BASE', price: new Prisma.Decimal('36.20') },
      });
      expect(old.effectiveTo?.toISOString()).toBe(from);
      const pastDate = await request(app).post('/api/v1/prices').set(as(admin)).send({
        productId: 1,
        scope: 'BASE',
        scopeRefId: null,
        price: '1.00',
        taxRate: '0',
        effectiveFrom: '2020-01-01T00:00:00.000Z',
      });
      expect(pastDate.body.error.details.fields[0]).toEqual({
        path: 'effectiveFrom',
        code: 'validation.pastDate',
      });
      const again = await request(app).post('/api/v1/prices').set(as(admin)).send({
        productId: 1,
        scope: 'BASE',
        scopeRefId: null,
        price: '38.00',
        taxRate: '0',
        effectiveFrom: from,
      });
      expect(again.status).toBe(409);
      const noRoute = await request(app).post('/api/v1/prices').set(as(admin)).send({
        productId: 1,
        scope: 'ROUTE',
        scopeRefId: 999,
        price: '38.00',
        taxRate: '0',
        effectiveFrom: from,
      });
      expect(noRoute.body.error.details.fields[0].code).toBe('validation.priceScopeRef');
    });

    it('lists the prices in force now, with route and distributor codes', async () => {
      const now = await request(app)
        .get('/api/v1/prices')
        .query({ at: new Date().toISOString(), pageSize: 50 })
        .set(as(ops));
      expect(now.status).toBe(200);
      const labels = now.body.data.map(
        (p: { productSku: string; scope: string; scopeLabel: string | null; price: string }) =>
          `${p.productSku} ${p.scope} ${p.scopeLabel ?? '-'} ${p.price}`,
      );
      expect(labels).toEqual(
        expect.arrayContaining([
          'FCM-500 BASE - 36.20',
          'FCM-500 ROUTE LKO-01 36.70',
          'TM-500 DISTRIBUTOR SD10001 29.50',
        ]),
      );
      expect(labels).not.toContain('FCM-500 BASE - 37.00');
    });
  });

  describe('price import', () => {
    async function sheet(rows: (string | number)[][]) {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Prices');
      ws.addRow(['SKU', 'Product', 'Scope', 'Scope code', 'Price', 'MRP', 'GST %']);
      for (const r of rows) ws.addRow(r);
      return Buffer.from(await wb.xlsx.writeBuffer());
    }
    const preview = async (file: Buffer, effectiveFrom: string) =>
      request(app)
        .post('/api/v1/prices/import/preview')
        .set(as(admin))
        .field('effectiveFrom', effectiveFrom)
        .attach('file', file, {
          filename: 'prices.xlsx',
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        });

    it('previews a sheet with row errors, applies the valid rows once', async () => {
      const from = new Date(Date.now() + 26 * HOUR).toISOString();
      const file = await sheet([
        ['TM-500', 'Toned Milk 500 ML', 'BASE', '', 31, 33, 0],
        ['TM-500', 'Toned Milk 500 ML', 'ROUTE', 'LKO-01', 31.5, '', 0],
        ['NOPE-1', '', 'BASE', '', 10, '', 0],
        ['FCM-500', '', 'DISTRIBUTOR', 'SD99999', 10, '', 0],
        ['FCM-500', '', 'BASE', '', 0, '', 0],
      ]);
      const pre = await preview(file, from);
      expect(pre.status).toBe(200);
      expect(pre.body.data).toMatchObject({ validCount: 2, errorCount: 3 });
      expect(pre.body.data.rows[0]).toMatchObject({
        sku: 'TM-500',
        oldPrice: '30.00',
        newPrice: '31.00',
        changePercent: '3.3',
        errors: [],
      });
      expect(pre.body.data.rows[2].errors).toEqual(['import.errors.unknownSku']);
      expect(pre.body.data.rows[3].errors).toEqual(['import.errors.unknownDistributor']);
      expect(pre.body.data.rows[4].errors).toEqual(['import.errors.price']);
      const key = randomUUID();
      const commit = () =>
        request(app)
          .post('/api/v1/prices/import/commit')
          .set(as(admin))
          .set('Idempotency-Key', key)
          .send({ importId: pre.body.data.importId });
      const first = await commit();
      expect(first.body.data).toEqual({ created: 2 });
      // The same key replays the first answer; nothing is added twice.
      const repeat = await commit();
      expect(repeat.body.data).toEqual({ created: 2 });
      expect(
        await db.productPrice.count({ where: { productId: 2, effectiveFrom: new Date(from) } }),
      ).toBe(2);
      // The same key for a different request is refused.
      const reused = await request(app)
        .post('/api/v1/prices/import/commit')
        .set(as(admin))
        .set('Idempotency-Key', key)
        .send({ importId: 'something-else' });
      expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    it('refuses a file that is not the price sheet, and a past start', async () => {
      const wb = new ExcelJS.Workbook();
      wb.addWorksheet('x').addRow(['Hello']);
      const bad = await preview(
        Buffer.from(await wb.xlsx.writeBuffer()),
        new Date(Date.now() + HOUR).toISOString(),
      );
      expect(bad.body.error.details.fields[0].code).toBe('validation.importTemplate');
      const past = await preview(await sheet([]), '2020-01-01T00:00:00.000Z');
      expect(past.body.error.details.fields[0].code).toBe('validation.pastDate');
    });
  });

  describe('product photos (ADR-16)', () => {
    const png = (w: number, h: number) =>
      sharp({ create: { width: w, height: h, channels: 3, background: '#f97316' } })
        .png()
        .toBuffer();
    const upload = (id: number, file: Buffer, filename = 'photo.png') =>
      request(app)
        .post(`/api/v1/products/${id}/images`)
        .set(as(admin))
        .attach('file', file, { filename });

    it('stores WebP at 128, 384 and 768 px, serves them, and makes the first one the main photo', async () => {
      const res = await upload(1, await png(1200, 900));
      expect(res.status).toBe(201);
      expect(res.body.data.isPrimary).toBe(true);
      expect(res.body.data.largeUrl).toMatch(
        /^http:\/\/files\.test\/api\/v1\/files\/products\/1\/.+-768\.webp$/,
      );
      const key = res.body.data.thumbUrl.replace('http://files.test/api/v1/files/', '');
      const meta = await sharp(path.join(filesDir, key)).metadata();
      expect(meta).toMatchObject({ format: 'webp', width: 128 });
      const served = await request(app).get(`/api/v1/files/${key}`);
      expect(served.status).toBe(200);
      expect(served.headers['cross-origin-resource-policy']).toBe('cross-origin');
      const second = await upload(1, await png(300, 300));
      expect(second.body.data.isPrimary).toBe(false);
      const product = await request(app).get('/api/v1/products/1').set(as(ops));
      expect(product.body.data.images).toHaveLength(2);
    });

    it('refuses a file that is not a photo, one over 2 MB, and a sixth photo', async () => {
      const fake = await upload(1, Buffer.from('not really a picture'), 'fake.png');
      expect(fake.status).toBe(415);
      expect(fake.body.error.code).toBe('FILE_TYPE_NOT_ALLOWED');
      const big = await upload(1, Buffer.alloc(2 * 1024 * 1024 + 10, 1), 'big.png');
      expect(big.status).toBe(413);
      for (let i = 0; i < 3; i += 1) expect((await upload(1, await png(50, 50))).status).toBe(201);
      const sixth = await upload(1, await png(50, 50));
      expect(sixth.body.error.details.fields[0]).toMatchObject({
        path: 'images',
        code: 'validation.maxImages',
      });
    });

    it('chooses the main photo, and deleting it promotes the next and removes its files', async () => {
      const images = (await request(app).get('/api/v1/products/1').set(as(ops))).body.data.images;
      const main = images.find((i: { isPrimary: boolean }) => i.isPrimary);
      const other = images.find((i: { isPrimary: boolean }) => !i.isPrimary);
      const chosen = await request(app)
        .patch(`/api/v1/products/1/images/${other.id}`)
        .set(as(admin))
        .send({ isPrimary: true });
      expect(chosen.body.data.isPrimary).toBe(true);
      const file = path.join(
        filesDir,
        other.largeUrl.replace('http://files.test/api/v1/files/', ''),
      );
      expect(existsSync(file)).toBe(true);
      expect(
        (await request(app).delete(`/api/v1/products/1/images/${other.id}`).set(as(admin))).status,
      ).toBe(200);
      expect(existsSync(file)).toBe(false);
      const after = (await request(app).get('/api/v1/products/1').set(as(ops))).body.data.images;
      expect(after).toHaveLength(4);
      expect(after.filter((i: { isPrimary: boolean }) => i.isPrimary)).toHaveLength(1);
      expect(after.some((i: { id: number }) => i.id === main.id)).toBe(true);
      // The catalogue shows the main photo at the medium size.
      const cat = await request(app).get('/api/v1/catalogue').set(as(distributor));
      const fcm = cat.body.data.items.find((i: { sku: string }) => i.sku === 'FCM-500');
      expect(fcm.imageUrl).toMatch(/-384\.webp$/);
    });
  });

  describe('the catalogue (D-06)', () => {
    it('gives the distributor its own prices: distributor, then route, then base', async () => {
      const ayd = await request(app).get('/api/v1/catalogue').set(as(distributor));
      expect(ayd.status).toBe(200);
      expect(ayd.body.data.routeId).toBe(1);
      const price = (r: request.Response, sku: string) =>
        r.body.data.items.find((i: { sku: string }) => i.sku === sku)?.price;
      expect(price(ayd, 'FCM-500')).toBe('36.20');
      expect(price(ayd, 'TM-500')).toBe('29.50');
      // A product without a price cannot be ordered, so it is not listed.
      expect(price(ayd, 'NEW-1')).toBeUndefined();
      const tm = ayd.body.data.items.find((i: { sku: string }) => i.sku === 'TM-500');
      expect(tm).toMatchObject({
        isAvailable: false,
        unavailableReasonEn: 'Plant maintenance',
        packLabel: '500 ML · Pouch',
        unitsPerCrate: 28,
      });
      const lko = await request(app)
        .get('/api/v1/catalogue')
        .query({ routeId: 2 })
        .set(as(distributor));
      expect(price(lko, 'FCM-500')).toBe('36.70');
      expect(price(lko, 'TM-500')).toBe('29.50');
    });

    it('moves the price-list version when a price comes into force', async () => {
      const before = (await request(app).get('/api/v1/catalogue').set(as(distributor))).body.data
        .priceListVersion;
      await db.productPrice.create({
        data: {
          productId: 1,
          scope: 'DISTRIBUTOR',
          scopeRefId: 1,
          price: new Prisma.Decimal('35.00'),
          taxRate: new Prisma.Decimal(0),
          effectiveFrom: new Date(Date.now() - 1000),
        },
      });
      const after = await request(app).get('/api/v1/catalogue').set(as(distributor));
      expect(after.body.data.priceListVersion).toBeGreaterThan(before);
      expect(after.body.data.items.find((i: { sku: string }) => i.sku === 'FCM-500').price).toBe(
        '35.00',
      );
    });

    it('refuses a route the distributor does not serve, and staff', async () => {
      const other = await request(app)
        .get('/api/v1/catalogue')
        .query({ routeId: 999 })
        .set(as(distributor));
      expect(other.status).toBe(422);
      expect(other.body.error.code).toBe('ROUTE_NOT_ASSIGNED');
      expect((await request(app).get('/api/v1/catalogue').set(as(ops))).status).toBe(403);
    });
  });
});

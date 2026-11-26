/**
 * The last pieces the web app needs from the API (milestone 3.10): goods
 * received (draft, post, cancel, numbering, crate totals) and stock
 * corrections, the staff Home, the masters upload (template, preview,
 * apply, checked again), and the price sheet template.
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { businessDateOf } from '@dms/domain';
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
import type { AuthDeps } from '../auth/routes';
import { startSession } from '../auth/sessions';

const url = process.env.TEST_DATABASE_URL;
const silent = pino({ level: 'silent' });

async function sheet(rows: (string | number | null)[][]) {
  const book = new ExcelJS.Workbook();
  const s = book.addWorksheet('Upload');
  for (const r of rows) s.addRow(r);
  return Buffer.from(await book.xlsx.writeBuffer());
}

const binary = (res: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe.skipIf(!url)('go-live pieces', () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let auth: AuthDeps;
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const today = businessDateOf(new Date());

  async function sessionFor(name: string, data: Prisma.UserUncheckedCreateInput, role: string) {
    const roleId = (await db.role.findUniqueOrThrow({ where: { code: role } })).id;
    const u = await db.user.create({ data: { ...data, roles: { create: { roleId } } } });
    const s = await startSession(
      db,
      auth.keys,
      u,
      { deviceUid: `gl-${u.id}`, platform: 'WEB' },
      { ip: null, userAgent: null, requestId: 't' },
      'test',
    );
    tokens[name] = s.accessToken;
  }

  beforeAll(async () => {
    db = createDb(url!, 3);
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    const env = {
      NODE_ENV: 'test',
      CORS_ORIGINS: [],
      JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
      JWT_KEY_ID: 't',
      FILES_DIR: mkdtempSync(path.join(tmpdir(), 'dms-gl-')),
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 12).toString('base64'),
    } as unknown as Env;
    auth = await buildAuthDeps(
      env,
      db,
      silent,
      memoryRateStore(),
      { sendOtp: async () => {} },
      noPrincipalCache,
    );
    app = createApp({ env, logger: silent, auth });
    await resetDb(db);
    await db.route.create({ data: { id: 1, code: 'AYD-01', nameEn: 'Ayodhya - 01' } });
    await db.deliveryCycle.create({
      data: {
        id: 1,
        code: 'AM',
        nameEn: 'Morning',
        cutoffTime: '15:30',
        activeWeekdays: [0, 1, 2, 3, 4, 5, 6],
      },
    });
    await db.unitOfMeasure.create({ data: { id: 1, code: 'ML', nameEn: 'Millilitre' } });
    await db.productCategory.createMany({
      data: [
        { id: 1, code: 'MILK', nameEn: 'Milk' },
        { id: 2, code: 'CURD', nameEn: 'Curd' },
      ],
    });
    await db.crateType.create({ data: { id: 1, code: 'MILK', nameEn: 'Milk crate' } });
    await db.product.create({
      data: {
        id: 1,
        sku: 'FCM-500',
        nameEn: 'Full Cream Milk',
        categoryId: 1,
        packSize: new Prisma.Decimal(500),
        uomId: 1,
        packType: 'Pouch',
        crateTypeId: 1,
        unitsPerCrate: 28,
      },
    });
    await db.product.create({
      data: {
        id: 2,
        sku: 'CURD-200',
        nameEn: 'Curd',
        categoryId: 2,
        packSize: new Prisma.Decimal(200),
        uomId: 1,
        packType: 'Cup',
        unitsPerCrate: 40,
      },
    });
    await db.productPrice.create({
      data: {
        productId: 1,
        scope: 'BASE',
        price: new Prisma.Decimal('36.20'),
        mrp: new Prisma.Decimal('38'),
        taxRate: new Prisma.Decimal(0),
        effectiveFrom: new Date(Date.now() - 86_400_000),
      },
    });
    await db.distributor.create({
      data: {
        id: 1,
        code: 'SD10001',
        firmName: 'Govind Kumar Traders',
        ownerName: 'Govind',
        mobile: '+919800005001',
        addressLine1: 'Main road',
        city: 'Ayodhya',
        district: 'Ayodhya',
        state: 'Uttar Pradesh',
        pincode: '224001',
        status: 'ACTIVE',
        primaryRouteId: 1,
        routes: { create: [{ routeId: 1 }] },
      },
    });
    await db.order.create({
      data: {
        orderNumber: 'AM000000-000001',
        distributorId: 1,
        routeId: 1,
        deliveryCycleId: 1,
        deliveryDate: new Date(`${today}T00:00:00Z`),
        status: 'CONFIRMED',
        priceListVersion: 1,
        source: 'WEB',
        items: {
          create: [
            {
              productId: 1,
              quantity: 56,
              skuSnapshot: 'FCM-500',
              nameEnSnapshot: 'Full Cream Milk',
              packLabelSnapshot: '500 ML',
              unitPrice: new Prisma.Decimal('36.20'),
              lineTotal: new Prisma.Decimal('2027.20'),
            },
          ],
        },
      },
    });
    await sessionFor(
      'admin',
      { userType: 'STAFF', fullName: 'Admin', mobile: '+919800005010', email: 'admin@gl.in' },
      'ADMIN',
    );
    await sessionFor(
      'dispatcher',
      { userType: 'STAFF', fullName: 'Dispatcher', mobile: '+919800005011', email: 'd@gl.in' },
      'DISPATCHER',
    );
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it('records goods received: draft, post, cancel, numbered by financial year', async () => {
    const expected = (
      await request(app)
        .get(`/api/v1/grns/expected?date=${today}`)
        .set(as('dispatcher'))
        .expect(200)
    ).body.data;
    expect(expected).toEqual([{ productId: 1, pieces: 56, crates: 2 }]);
    const body = {
      stockDate: today,
      receivedAt: new Date().toISOString(),
      supplierName: 'Mother Dairy',
      transporterName: 'Shiv Transport',
      vehicleNo: 'up 32 mn 1280',
      lines: [
        { productId: 1, crates: 2, pieces: 3 },
        { productId: 2, crates: 1, pieces: 0 },
        { productId: null, name: '', crates: 1 },
      ],
      returns: [],
      emptyCratesSent: 0,
      post: false,
    };
    await request(app).post('/api/v1/grns').set(as('dispatcher')).send(body).expect(400);
    const draft = (
      await request(app)
        .post('/api/v1/grns')
        .set(as('dispatcher'))
        .send({ ...body, lines: body.lines.slice(0, 2) })
        .expect(201)
    ).body.data;
    expect(draft).toMatchObject({
      status: 'DRAFT',
      vehicleNo: 'UP32MN1280',
      totals: { milkCrates: 2, productCrates: 1, netCrates: 3 },
    });
    expect(draft.grnNumber).toMatch(/^GRN\/\d{2}-\d{2}\/0001$/);
    expect(draft.lines[0]).toMatchObject({ totalPieces: 59, isMilk: true });
    const posted = (
      await request(app)
        .put(`/api/v1/grns/${draft.id}`)
        .set(as('dispatcher'))
        .send({ ...body, lines: body.lines.slice(0, 1), post: true })
        .expect(200)
    ).body.data;
    expect(posted).toMatchObject({ status: 'POSTED', postedBy: 'Dispatcher' });
    await request(app)
      .put(`/api/v1/grns/${draft.id}`)
      .set(as('dispatcher'))
      .send({ ...body, lines: body.lines.slice(0, 1), post: true })
      .expect(422);
    const stock = (
      await request(app).get(`/api/v1/stock?date=${today}`).set(as('dispatcher')).expect(200)
    ).body.data;
    expect(stock.rows.find((r: { sku: string }) => r.sku === 'FCM-500')).toMatchObject({
      received: 59,
    });
    const cancelled = (
      await request(app)
        .post(`/api/v1/grns/${draft.id}/cancel`)
        .set(as('admin'))
        .send({ reason: 'Entered twice' })
        .expect(200)
    ).body.data;
    expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelReason: 'Entered twice' });
  });

  it('corrects stock with a reason', async () => {
    await request(app)
      .post('/api/v1/stock/adjust')
      .set(as('dispatcher'))
      .send({ date: today, productId: 1, pieces: 5, reason: 'Count' })
      .expect(403);
    const row = (
      await request(app)
        .post('/api/v1/stock/adjust')
        .set(as('admin'))
        .send({ date: today, productId: 1, pieces: 10, reason: 'Opening stock' })
        .expect(201)
    ).body.data;
    expect(row).toMatchObject({ productId: 1, pieces: 10, by: 'Admin' });
    const stock = (
      await request(app).get(`/api/v1/stock?date=${today}`).set(as('admin')).expect(200)
    ).body.data;
    expect(stock.rows.find((r: { sku: string }) => r.sku === 'FCM-500')).toMatchObject({
      adjusted: 10,
    });
  });

  it('builds the staff Home', async () => {
    const home = (
      await request(app).get(`/api/v1/dashboard/admin?date=${today}`).set(as('admin')).expect(200)
    ).body.data;
    expect(home).toMatchObject({
      date: today,
      orderValue: '2027.20',
      notYetOrdered: 0,
      distributors: { active: 1 },
    });
    expect(
      home.ordersByStatus.find((s: { status: string }) => s.status === 'CONFIRMED').count,
    ).toBe(1);
    expect(home.demandByProduct).toEqual([
      { productId: 1, name: 'Full Cream Milk 500 ML', quantity: 56 },
    ]);
    expect(home.trend).toHaveLength(30);
  });

  it('uploads masters: preview, then apply, checked again', async () => {
    const template = await request(app)
      .get('/api/v1/imports/routes/template')
      .set(as('admin'))
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    expect((template.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const file = await sheet([
      ['Code *', 'Name (English) *', 'Name (Hindi)', 'Active'],
      ['AYD-01', 'Ayodhya - 01', '', 'Yes'],
      ['LKO-01', 'Lucknow - 01', 'लखनऊ - 01', 'Yes'],
      ['LKO-01', 'Lucknow again', '', 'Yes'],
      ['BAD', 'Bad flag', '', 'maybe'],
    ]);
    const preview = (
      await request(app)
        .post('/api/v1/imports/routes/preview')
        .set(as('admin'))
        .attach('file', file, 'routes.xlsx')
        .expect(200)
    ).body.data;
    expect(preview.counts).toEqual({ create: 1, update: 0, skip: 1, error: 2 });
    expect(preview.rows.map((r: { action: string }) => r.action)).toEqual([
      'SKIP',
      'CREATE',
      'ERROR',
      'ERROR',
    ]);
    const counts = (
      await request(app)
        .post('/api/v1/imports/routes/commit')
        .set(as('admin'))
        .send({ importId: preview.importId })
        .expect(200)
    ).body.data;
    expect(counts).toEqual({ created: 1, updated: 0, skipped: 1, failed: 2 });
    expect(await db.route.findFirst({ where: { code: 'LKO-01' } })).toMatchObject({
      nameHi: 'लखनऊ - 01',
    });
    await request(app)
      .post('/api/v1/imports/routes/commit')
      .set(as('admin'))
      .send({ importId: preview.importId })
      .expect(404);
    await request(app)
      .post('/api/v1/imports/routes/preview')
      .set(as('dispatcher'))
      .attach('file', file, 'routes.xlsx')
      .expect(403);
  });

  it('uploads shops and opening crate balances', async () => {
    const shops = await sheet([
      ['Distributor code or mobile *', 'Shop name *', 'Mobile *', 'Route code'],
      ['SD10001', 'Sharma Kirana', '9800005101', ''],
      ['SD99999', 'Nobody', '9800005102', ''],
    ]);
    const p1 = (
      await request(app)
        .post('/api/v1/imports/retailers/preview')
        .set(as('admin'))
        .attach('file', shops, 'shops.xlsx')
        .expect(200)
    ).body.data;
    expect(p1.counts).toMatchObject({ create: 1, error: 1 });
    await request(app)
      .post('/api/v1/imports/retailers/commit')
      .set(as('admin'))
      .send({ importId: p1.importId })
      .expect(200);
    const shop = await db.retailer.findFirstOrThrow({ where: { shopName: 'Sharma Kirana' } });
    expect(shop.code).toMatch(/^R1\d{4}$/);
    const balances = await sheet([
      ['Distributor code or mobile *', 'Retailer code', 'Crate type code *', 'Balance *'],
      ['SD10001', shop.code, 'MILK', 7],
      ['SD10001', '', 'MILK', 20],
    ]);
    const p2 = (
      await request(app)
        .post('/api/v1/imports/crateBalances/preview')
        .set(as('admin'))
        .attach('file', balances, 'crates.xlsx')
        .expect(200)
    ).body.data;
    expect(p2.rows.map((r: { label: string }) => r.label)).toEqual([
      `Sharma Kirana (${shop.code}) · Milk crate: 0 → 7`,
      'Govind Kumar Traders (SD10001) · Milk crate: 0 → 20',
    ]);
    await request(app)
      .post('/api/v1/imports/crateBalances/commit')
      .set(as('admin'))
      .send({ importId: p2.importId })
      .expect(200);
    const held = await db.crateBalance.findMany({ orderBy: { partyType: 'asc' } });
    expect(Object.fromEntries(held.map((b) => [b.partyType, b.balance]))).toEqual({ RETAILER: 7, DISTRIBUTOR: 20 });
  });

  it('gives the price sheet template with current base prices', async () => {
    const res = await request(app)
      .get('/api/v1/prices/import/template')
      .set(as('admin'))
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(res.body as unknown as ArrayBuffer);
    const rows = book.worksheets[0]!.getSheetValues().slice(1) as unknown[][];
    expect(rows[0]!.slice(1)).toEqual([
      'SKU',
      'Product',
      'Scope',
      'Scope code',
      'Price',
      'MRP',
      'GST %',
    ]);
    expect(rows[1]!.slice(1, 6)).toEqual([
      'FCM-500',
      'Full Cream Milk 500 ML',
      'BASE',
      '',
      36.2,
    ]);
  });
});

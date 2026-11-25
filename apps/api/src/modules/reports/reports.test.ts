/**
 * Reports and exports against MySQL (milestone 3.9): the demo's report
 * calculations on real rows (daily orders, product-wise, cancellations with
 * reasons, delivery and short supply, crate balances with age), what a
 * distributor may run, Excel and PDF files, expiry, and large exports made by
 * the worker.
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { addDays, businessDateOf } from '@dms/domain';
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
import { relayOutbox } from '../notifications/outbox';
import { buildExport } from './routes';

const url = process.env.TEST_DATABASE_URL;
const silent = pino({ level: 'silent' });

describe.skipIf(!url)('reports and exports', () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let auth: AuthDeps;
  const filesDir = mkdtempSync(path.join(tmpdir(), 'dms-rpt-'));
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const today = businessDateOf(new Date());
  const yesterday = addDays(today, -1);
  const range = `dateFrom=${addDays(today, -3)}&dateTo=${today}`;
  const day = (d: string) => new Date(`${d}T00:00:00Z`);

  async function sessionFor(name: string, data: Prisma.UserUncheckedCreateInput, role: string) {
    const roleId = (await db.role.findUniqueOrThrow({ where: { code: role } })).id;
    const u = await db.user.create({ data: { ...data, roles: { create: { roleId } } } });
    const s = await startSession(
      db,
      auth.keys,
      u,
      { deviceUid: `rpt-${u.id}`, platform: 'WEB' },
      { ip: null, userAgent: null, requestId: 't' },
      'test',
    );
    tokens[name] = s.accessToken;
  }

  const line = (
    productId: number,
    quantity: number,
    price: string,
    extra: Partial<Prisma.OrderItemCreateWithoutOrderInput> = {},
  ) => ({
    productId,
    quantity,
    skuSnapshot: `P${productId}`,
    nameEnSnapshot: `P${productId}`,
    packLabelSnapshot: '500 ML',
    unitPrice: new Prisma.Decimal(price),
    lineTotal: new Prisma.Decimal((quantity * Number(price)).toFixed(2)),
    ...extra,
  });

  beforeAll(async () => {
    db = createDb(url!, 3);
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    const env = {
      NODE_ENV: 'test',
      CORS_ORIGINS: [],
      JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
      JWT_KEY_ID: 't',
      FILES_DIR: filesDir,
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 11).toString('base64'),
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
    await db.route.createMany({
      data: [
        { id: 1, code: 'AYD-01', nameEn: 'Ayodhya - 01', nameHi: 'अयोध्या - 01' },
        { id: 2, code: 'LKO-01', nameEn: 'Lucknow - 01' },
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
    await db.unitOfMeasure.create({ data: { id: 1, code: 'ML', nameEn: 'Millilitre' } });
    await db.productCategory.create({ data: { id: 1, code: 'MILK', nameEn: 'Milk' } });
    await db.crateType.create({ data: { id: 1, code: 'MILK', nameEn: 'Milk crate' } });
    for (const [id, nameEn] of [
      [1, 'Full Cream Milk'],
      [2, 'Toned Milk'],
    ] as const)
      await db.product.create({
        data: {
          id,
          sku: `P${id}`,
          nameEn,
          categoryId: 1,
          packSize: new Prisma.Decimal(500),
          uomId: 1,
          packType: 'Pouch',
          unitsPerCrate: 28,
        },
      });
    const base = {
      ownerName: 'Owner',
      addressLine1: 'Main road',
      city: 'Ayodhya',
      district: 'Ayodhya',
      state: 'Uttar Pradesh',
      pincode: '224001',
      status: 'ACTIVE' as const,
    };
    await db.distributor.create({
      data: {
        ...base,
        id: 1,
        code: 'SD10001',
        firmName: 'Govind Kumar Traders',
        mobile: '+919800004001',
        primaryRouteId: 1,
        routes: { create: [{ routeId: 1 }] },
      },
    });
    await db.distributor.create({
      data: {
        ...base,
        id: 2,
        code: 'SD10002',
        firmName: 'Shiv Shakti Dairy',
        mobile: '+919800004002',
        primaryRouteId: 2,
        routes: { create: [{ routeId: 2 }] },
      },
    });
    await db.retailer.create({
      data: {
        id: 1,
        code: 'R10001',
        shopName: 'Sharma Kirana',
        distributorId: 1,
        routeId: 1,
        mobile: '+919800004101',
      },
    });
    const o = { routeId: 1, deliveryCycleId: 1, priceListVersion: 1, source: 'WEB' as const };
    // Govind: delivered yesterday, 10 FCM ordered at 36.20 and 2 short; 20 TM at 30.
    await db.order.create({
      data: {
        ...o,
        distributorId: 1,
        orderNumber: 'AM000000-000001',
        deliveryDate: day(yesterday),
        status: 'DELIVERED',
        items: {
          create: [
            line(1, 10, '36.20', { deliveredQuantity: 8 }),
            line(2, 20, '30.00', { deliveredQuantity: 20 }),
          ],
        },
      },
    });
    // Shiv: confirmed today, 5 TM; and a cancelled order with its reason.
    await db.order.create({
      data: {
        ...o,
        routeId: 2,
        distributorId: 2,
        orderNumber: 'AM000000-000002',
        deliveryDate: day(today),
        status: 'CONFIRMED',
        items: { create: [line(2, 5, '30.00')] },
      },
    });
    await db.order.create({
      data: {
        ...o,
        routeId: 2,
        distributorId: 2,
        orderNumber: 'AM000000-000003',
        deliveryDate: day(today),
        status: 'CANCELLED',
        cancelReason: 'Shop closed for a wedding',
        items: { create: [line(1, 4, '36.20')] },
      },
    });
    // Crates: 6 left at the shop three days ago, 2 returned yesterday.
    await db.crateTransaction.create({
      data: {
        txnNumber: 'CI000000-000001',
        distributorId: 1,
        retailerId: 1,
        txnType: 'RETAILER_ISSUE',
        txnDate: day(addDays(today, -3)),
        createdByName: 'Govind',
        items: { create: [{ crateTypeId: 1, quantity: 6 }] },
      },
    });
    await db.crateTransaction.create({
      data: {
        txnNumber: 'CR000000-000001',
        distributorId: 1,
        retailerId: 1,
        txnType: 'RETAILER_RETURN',
        txnDate: day(yesterday),
        createdByName: 'Govind',
        items: { create: [{ crateTypeId: 1, quantity: 2 }] },
      },
    });
    await sessionFor(
      'admin',
      { userType: 'STAFF', fullName: 'Admin', mobile: '+919800004010', email: 'admin@rpt.in' },
      'ADMIN',
    );
    await sessionFor(
      'govind',
      { userType: 'DISTRIBUTOR', distributorId: 1, fullName: 'Govind', mobile: '+919800004001' },
      'DISTRIBUTOR',
    );
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  const report = (code: string, who = 'admin', q = range) =>
    request(app).get(`/api/v1/reports/${code}?${q}`).set(as(who));
  const summary = (body: { data: { summary: { key: string; value: unknown }[] } }) =>
    Object.fromEntries(body.data.summary.map((s) => [s.key, s.value]));

  it('reports daily orders, products and cancellations from the real rows', async () => {
    const daily = (await report('daily-orders').expect(200)).body;
    expect(summary(daily)).toMatchObject({
      orders: 3,
      placedValue: '1112.00',
      distributorsOrdered: 2,
      cancelledOrRejected: 1,
    });
    expect(daily.data.rows.map((r: { orderNumber: string }) => r.orderNumber)).toEqual([
      'AM000000-000001',
      'AM000000-000002',
      'AM000000-000003',
    ]);
    const products = (await report('product-wise').expect(200)).body.data.rows;
    expect(
      products.map((r: { sku: string; units: number; value: string }) => [r.sku, r.units, r.value]),
    ).toEqual([
      ['P2', 25, '750.00'],
      ['P1', 10, '362.00'],
    ]);
    const cancelled = (await report('cancelled-orders').expect(200)).body.data.rows;
    expect(cancelled).toEqual([
      expect.objectContaining({
        orderNumber: 'AM000000-000003',
        reason: 'Shop closed for a wedding',
        value: '144.80',
      }),
    ]);
  });

  it('shows short supply and crate balances with their age', async () => {
    const dl = (await report('delivery').expect(200)).body;
    expect(dl.data.rows[0]).toMatchObject({
      orderNumber: 'AM000000-000001',
      units: 30,
      deliveredUnits: 28,
      shortUnits: 2,
    });
    const crates = (await report('crate-balances').expect(200)).body.data.rows;
    expect(crates[0]).toMatchObject({
      party: 'RETAILER',
      partyName: 'Sharma Kirana',
      balance: 4,
      daysOutstanding: 3,
    });
  });

  it('lets a distributor run only their own reports on their own data', async () => {
    await report('route-wise', 'govind').expect(404);
    const mine = (await report('daily-orders', 'govind').expect(200)).body.data.rows;
    expect(mine.map((r: { orderNumber: string }) => r.orderNumber)).toEqual(['AM000000-000001']);
    await report('daily-orders', 'admin', `dateFrom=${today}&dateTo=${yesterday}`).expect(400);
  });

  it('exports Excel and PDF, kept for 24 hours', async () => {
    const xlsx = (
      await request(app)
        .post('/api/v1/reports/daily-orders/exports')
        .set(as('admin'))
        .send({ format: 'XLSX', filters: { dateFrom: addDays(today, -3), dateTo: today } })
        .expect(201)
    ).body.data;
    expect(xlsx).toMatchObject({
      status: 'DONE',
      rowCount: 3,
      downloadUrl: `/reports/exports/${xlsx.id}/file`,
    });
    const file = await request(app)
      .get(`/api/v1${xlsx.downloadUrl}`)
      .set(as('admin'))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(file.headers['content-type']).toContain('spreadsheetml');
    expect((file.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const pdf = (
      await request(app)
        .post('/api/v1/reports/product-wise/exports')
        .set(as('admin'))
        .send({ format: 'PDF', filters: { dateFrom: addDays(today, -3), dateTo: today } })
        .expect(201)
    ).body.data;
    const pdfFile = await request(app)
      .get(`/api/v1${pdf.downloadUrl}`)
      .set(as('admin'))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect((pdfFile.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    // Only the person who asked can see it; after 24 hours it is gone.
    await request(app).get(`/api/v1/reports/exports/${xlsx.id}`).set(as('govind')).expect(404);
    await db.exportJob.update({
      where: { id: xlsx.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(
      (
        await request(app)
          .get(`/api/v1/reports/exports/${xlsx.id}/file`)
          .set(as('admin'))
          .expect(410)
      ).body.error.code,
    ).toBe('EXPORT_EXPIRED');
    const list = (await request(app).get('/api/v1/reports/exports').set(as('admin')).expect(200))
      .body.data;
    expect(list.map((j: { id: number }) => j.id)).toEqual([pdf.id, xlsx.id]);
  });

  it('has the worker make large exports and tell the person', async () => {
    const admin = await db.user.findFirstOrThrow({ where: { email: 'admin@rpt.in' } });
    const job = await db.exportJob.create({
      data: {
        requestedById: admin.id,
        reportCode: 'route-wise',
        format: 'XLSX',
        params: {
          filters: { dateFrom: addDays(today, -3), dateTo: today },
          lang: 'hi',
          scope: { distributorId: null, routeIds: [] },
        },
      },
    });
    await db.outboxEvent.create({
      data: {
        eventType: 'report.export',
        aggregateType: 'export',
        aggregateId: String(job.id),
        payload: { jobId: job.id },
      },
    });
    const push = {
      async send() {
        return { invalidTokens: [] };
      },
    };
    await relayOutbox(db, push, silent, 50, {
      'report.export': (p) => buildExport(db, filesDir, (p as { jobId: number }).jobId, true),
    });
    expect(await db.exportJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({
      status: 'DONE',
      rowCount: 2,
    });
    expect(
      await db.notification.count({ where: { type: 'report.export_ready', userId: admin.id } }),
    ).toBe(1);
  });
});

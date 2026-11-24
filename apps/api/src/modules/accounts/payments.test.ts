/**
 * Paying (DEC-043, DEC-051, DEC-060, DEC-061) and the distributor's Home
 * against MySQL: payment requests and their receipts, a paid order confirmed
 * at once, credit used only when the distributor chooses, staff asking for a
 * balance, requests expiring, and the dashboard's cards and payments due.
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

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('paying and the distributor Home', () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let auth: AuthDeps;
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const today = businessDateOf(new Date());
  const ids: Record<string, number> = {};

  async function sessionFor(data: Prisma.UserUncheckedCreateInput, role: string) {
    const roleId = (await db.role.findUniqueOrThrow({ where: { code: role } })).id;
    const u = await db.user.create({ data: { ...data, roles: { create: { roleId } } } });
    const s = await startSession(
      db,
      auth.keys,
      u,
      { deviceUid: `pay-${u.id}`, platform: 'WEB' },
      { ip: null, userAgent: null, requestId: 't' },
      'test',
    );
    return s.accessToken;
  }

  /** A submitted order of `quantity` toned milk at ₹30, `days` from today. */
  async function submitted(
    name: string,
    number: string,
    days: number,
    quantity: number,
    distributorId = 1,
  ) {
    const o = await db.order.create({
      data: {
        orderNumber: number,
        distributorId,
        routeId: 1,
        deliveryCycleId: 1,
        deliveryDate: new Date(`${addDays(today, days)}T00:00:00Z`),
        status: 'SUBMITTED',
        priceListVersion: 1,
        source: 'WEB',
        revision: 1,
        submittedAt: new Date(),
        grandTotal: new Prisma.Decimal((quantity * 30).toFixed(2)),
        items: {
          create: [
            {
              productId: 1,
              quantity,
              skuSnapshot: 'TM-500',
              nameEnSnapshot: 'Toned Milk',
              packLabelSnapshot: '500 ML',
              unitPrice: new Prisma.Decimal('30.00'),
              lineTotal: new Prisma.Decimal((quantity * 30).toFixed(2)),
            },
          ],
        },
      },
    });
    ids[name] = o.id;
    return o;
  }

  beforeAll(async () => {
    db = createDb(url!, 3);
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    const env = {
      NODE_ENV: 'test',
      CORS_ORIGINS: [],
      JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
      JWT_KEY_ID: 't',
      FILES_DIR: mkdtempSync(path.join(tmpdir(), 'dms-pay-')),
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 8).toString('base64'),
    } as unknown as Env;
    const logger = pino({ level: 'silent' });
    auth = await buildAuthDeps(
      env,
      db,
      logger,
      memoryRateStore(),
      { sendOtp: async () => {} },
      noPrincipalCache,
    );
    app = createApp({ env, logger, auth });
    await resetDb(db);
    await db.route.create({ data: { id: 1, code: 'AYD-01', nameEn: 'Ayodhya - 01' } });
    await db.deliveryCycle.create({
      data: {
        id: 1,
        code: 'AM',
        nameEn: 'Morning',
        cutoffTime: '23:59',
        activeWeekdays: [0, 1, 2, 3, 4, 5, 6],
      },
    });
    await db.unitOfMeasure.create({ data: { id: 1, code: 'ML', nameEn: 'Millilitre' } });
    await db.productCategory.create({ data: { id: 1, code: 'MILK', nameEn: 'Milk' } });
    await db.product.create({
      data: {
        id: 1,
        sku: 'TM-500',
        nameEn: 'Toned Milk',
        categoryId: 1,
        packSize: new Prisma.Decimal(500),
        uomId: 1,
        packType: 'Pouch',
        unitsPerCrate: 28,
      },
    });
    const base = {
      ownerName: 'Govind Kumar',
      addressLine1: 'Main road',
      city: 'Ayodhya',
      district: 'Ayodhya',
      state: 'Uttar Pradesh',
      pincode: '224001',
      status: 'ACTIVE' as const,
      primaryRouteId: 1,
    };
    await db.distributor.create({
      data: {
        ...base,
        id: 1,
        code: 'SD10001',
        firmName: 'Govind Kumar Traders',
        mobile: '+919800001001',
        routes: { create: [{ routeId: 1 }] },
      },
    });
    await db.distributor.create({
      data: {
        ...base,
        id: 2,
        code: 'SD10002',
        firmName: 'Shiv Shakti Dairy',
        mobile: '+919800001002',
        routes: { create: [{ routeId: 1 }] },
      },
    });
    await submitted('first', 'AM000000-000001', 1, 10); // ₹300
    tokens.govind = await sessionFor(
      { userType: 'DISTRIBUTOR', distributorId: 1, fullName: 'Govind', mobile: '+919800001001' },
      'DISTRIBUTOR',
    );
    tokens.shiv = await sessionFor(
      { userType: 'DISTRIBUTOR', distributorId: 2, fullName: 'Shiv', mobile: '+919800001002' },
      'DISTRIBUTOR',
    );
    tokens.ops = await sessionFor(
      { userType: 'STAFF', fullName: 'Ops', mobile: '+919800001010', email: 'ops@pay.in' },
      'OPS_STAFF',
    );
    tokens.admin = await sessionFor(
      { userType: 'STAFF', fullName: 'Admin', mobile: '+919800001011', email: 'admin@pay.in' },
      'ADMIN',
    );
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it('shows what is left to pay on an order', async () => {
    const res = await request(app)
      .get(`/api/v1/payments/options/${ids.first}`)
      .set(as('govind'))
      .expect(200);
    expect(res.body.data).toMatchObject({
      due: '300.00',
      balance: '300.00',
      creditAvailable: '0.00',
      orderNumber: 'AM000000-000001',
    });
    await request(app).get(`/api/v1/payments/options/${ids.first}`).set(as('shiv')).expect(404);
  });

  it('pays an order by UPI: the request, the receipt, the order confirmed', async () => {
    const made = await request(app)
      .post('/api/v1/payments/intents')
      .set(as('govind'))
      .send({ orderId: ids.first })
      .expect(201);
    const intent = made.body.data;
    expect(intent).toMatchObject({
      status: 'PENDING',
      amount: '300.00',
      reference: 'AM000000-000001',
      paid: null,
      creditUsed: '0.00',
    });
    expect(Date.parse(intent.expiresAt) - Date.now()).toBeGreaterThan(14 * 60_000);
    // Only the distributor it is for, or staff on its routes, may see it.
    await request(app).get(`/api/v1/payments/intents/${intent.id}`).set(as('shiv')).expect(404);
    await request(app).get(`/api/v1/payments/intents/${intent.id}`).set(as('ops')).expect(200);

    const paid = (
      await request(app)
        .post(`/api/v1/payments/intents/${intent.id}/simulate`)
        .set(as('govind'))
        .expect(200)
    ).body.data;
    expect(paid.status).toBe('PAID');
    expect(paid.paid.utr).toMatch(/^\d{12}$/);
    const o = await db.order.findUniqueOrThrow({
      where: { id: ids.first },
      include: { history: true },
    });
    expect(o.status).toBe('CONFIRMED');
    expect(o.history.at(-1)).toMatchObject({ event: 'PAID_CONFIRMED' });
    const payment = await db.payment.findFirstOrThrow({ where: { intentId: intent.id } });
    expect(payment).toMatchObject({
      orderId: ids.first,
      mode: 'UPI',
      recordedByName: 'UPI (automatic)',
    });
    expect(await db.notification.count({ where: { type: 'order.paid_confirmed' } })).toBe(1);

    await request(app)
      .post(`/api/v1/payments/intents/${intent.id}/simulate`)
      .set(as('govind'))
      .expect(409);
    const nothing = await request(app)
      .post('/api/v1/payments/intents')
      .set(as('govind'))
      .send({ orderId: ids.first })
      .expect(409);
    expect(nothing.body.error.code).toBe('NOTHING_TO_PAY');
  });

  it('uses credit only when the distributor chooses (DEC-061)', async () => {
    // A cash payment recorded by staff is credit on the account.
    await request(app)
      .post('/api/v1/accounts/1/payments')
      .set(as('admin'))
      .send({ amount: '500.00', date: today, mode: 'CASH' })
      .expect(201);
    await submitted('second', 'AM000000-000002', 2, 10); // ₹300
    const before = (
      await request(app).get(`/api/v1/payments/options/${ids.second}`).set(as('govind')).expect(200)
    ).body.data;
    expect(before).toMatchObject({ balance: '300.00', creditAvailable: '500.00' });
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.second } })).status).toBe(
      'SUBMITTED',
    );
    // Credit covers it: a QR for the rest is refused, credit alone pays it.
    const covered = await request(app)
      .post('/api/v1/payments/intents')
      .set(as('govind'))
      .send({ orderId: ids.second, useCredit: true })
      .expect(409);
    expect(covered.body.error.code).toBe('COVERED_BY_CREDIT');
    const after = (
      await request(app)
        .post('/api/v1/payments/credit')
        .set(as('govind'))
        .send({ orderId: ids.second })
        .expect(200)
    ).body.data;
    expect(after).toMatchObject({
      balance: '0.00',
      fromCredit: '300.00',
      creditAvailable: '200.00',
    });
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.second } })).status).toBe(
      'CONFIRMED',
    );

    // Credit short of the order: the QR is for the rest, and the credit is taken when it is paid.
    await submitted('third', 'AM000000-000003', 3, 20); // ₹600
    const part = (
      await request(app)
        .post('/api/v1/payments/intents')
        .set(as('govind'))
        .send({ orderId: ids.third, useCredit: true })
        .expect(201)
    ).body.data;
    expect(part).toMatchObject({ amount: '400.00', creditUsed: '200.00' });
    await request(app)
      .post(`/api/v1/payments/intents/${part.id}/simulate`)
      .set(as('govind'))
      .expect(200);
    const third = (
      await request(app).get(`/api/v1/payments/options/${ids.third}`).set(as('govind')).expect(200)
    ).body.data;
    expect(third).toMatchObject({ balance: '0.00', fromCredit: '200.00', creditAvailable: '0.00' });
    expect((await db.order.findUniqueOrThrow({ where: { id: ids.third } })).status).toBe(
      'CONFIRMED',
    );
    const none = await request(app)
      .post('/api/v1/payments/credit')
      .set(as('govind'))
      .send({ orderId: ids.third })
      .expect(409);
    expect(none.body.error.code).toBe('NOTHING_TO_PAY');
  });

  it('lets staff ask for an order balance, and requests expire', async () => {
    await submitted('fourth', 'AM000000-000004', 4, 5); // ₹150
    await request(app)
      .post(`/api/v1/orders/${ids.fourth}/payment-request`)
      .set(as('ops'))
      .expect(403);
    const asked = (
      await request(app)
        .post(`/api/v1/orders/${ids.fourth}/payment-request`)
        .set(as('admin'))
        .expect(201)
    ).body.data;
    expect(asked).toMatchObject({
      amount: '150.00',
      requestedBy: 'Admin',
      breakdown: { due: '150.00', paidForOrder: '0.00', fromCredit: '0.00' },
    });
    expect(await db.notification.count({ where: { type: 'account.balance_requested' } })).toBe(1);
    await db.paymentIntent.update({
      where: { id: asked.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = (
      await request(app).get(`/api/v1/payments/intents/${asked.id}`).set(as('govind')).expect(200)
    ).body.data;
    expect(expired.status).toBe('EXPIRED');
    await request(app)
      .post(`/api/v1/payments/intents/${asked.id}/simulate`)
      .set(as('govind'))
      .expect(409);
  });

  it('builds the Home: cycle card, payments due and credit', async () => {
    const home = (
      await request(app).get('/api/v1/dashboard/distributor').set(as('govind')).expect(200)
    ).body.data;
    expect(home.today).toBe(today);
    expect(home.cycles).toHaveLength(1);
    // Tomorrow's order was paid by UPI, so it is placed and confirmed.
    expect(home.cycles[0]).toMatchObject({
      cycleCode: 'AM',
      deliveryDate: addDays(today, 1),
      state: 'CONFIRMED',
      expected: 1,
      submitted: 1,
      awaitingPayment: false,
    });
    expect(home.paymentsDue).toEqual([
      expect.objectContaining({
        orderNumber: 'AM000000-000004',
        status: 'SUBMITTED',
        balance: '150.00',
      }),
    ]);
    expect(home.creditAvailable).toBe('0.00');
    expect(home.recentOrders.length).toBeGreaterThan(0);
    await request(app).get('/api/v1/dashboard/distributor').set(as('ops')).expect(403);
  });
});

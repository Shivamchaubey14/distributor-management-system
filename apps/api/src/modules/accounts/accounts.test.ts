/**
 * Accounts, stock, crates and the product-wise report against MySQL: the
 * statement (bills and short-supply credits from delivered orders, payments,
 * the running balance), recording a payment that confirms an order it pays in
 * full (DEC-051), the stock register, crate balances, and who may see what.
 */
import { generateKeyPairSync, randomUUID } from 'node:crypto';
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

describe.skipIf(!url)('accounts, stock, crates and reports', () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let auth: AuthDeps;
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const today = businessDateOf(new Date());
  const yesterday = addDays(today, -1);
  const day = (d: string) => new Date(`${d}T00:00:00Z`);
  let submittedId = 0;
  const KEY = randomUUID();

  async function sessionFor(data: Prisma.UserUncheckedCreateInput, role: string) {
    const roleId = (await db.role.findUniqueOrThrow({ where: { code: role } })).id;
    const u = await db.user.create({ data: { ...data, roles: { create: { roleId } } } });
    const s = await startSession(
      db,
      auth.keys,
      u,
      { deviceUid: `acc-${u.id}`, platform: 'WEB' },
      { ip: null, userAgent: null, requestId: 't' },
      'test',
    );
    return s.accessToken;
  }

  const line = (
    productId: number,
    quantity: number,
    price: string,
    extra: Partial<Prisma.OrderItemCreateWithoutOrderInput> = {},
  ) => ({
    productId,
    quantity,
    skuSnapshot: productId === 1 ? 'FCM-500' : 'TM-500',
    nameEnSnapshot: productId === 1 ? 'Full Cream Milk' : 'Toned Milk',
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
      FILES_DIR: mkdtempSync(path.join(tmpdir(), 'dms-acc-')),
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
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
    await db.crateType.create({ data: { id: 1, code: 'MILK', nameEn: 'Milk crate' } });
    await db.productCategory.create({ data: { id: 1, code: 'MILK', nameEn: 'Milk' } });
    for (const [id, sku, nameEn] of [
      [1, 'FCM-500', 'Full Cream Milk'],
      [2, 'TM-500', 'Toned Milk'],
    ] as const)
      await db.product.create({
        data: {
          id,
          sku,
          nameEn,
          categoryId: 1,
          packSize: new Prisma.Decimal(500),
          uomId: 1,
          packType: 'Pouch',
          crateTypeId: 1,
          unitsPerCrate: 28,
          sortOrder: id,
        },
      });
    await db.distributor.create({
      data: {
        id: 1,
        code: 'SD10001',
        firmName: 'Govind Kumar Traders',
        ownerName: 'Govind',
        mobile: '+919800000901',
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
    const base = {
      distributorId: 1,
      routeId: 1,
      deliveryCycleId: 1,
      priceListVersion: 1,
      source: 'WEB' as const,
      revision: 1,
    };
    // Delivered yesterday: 10 ordered at ₹36.20, 8 delivered (2 short), and 30 toned milk at ₹30.
    await db.order.create({
      data: {
        ...base,
        orderNumber: 'AM000000-000001',
        deliveryDate: day(yesterday),
        status: 'DELIVERED',
        items: {
          create: [
            line(1, 10, '36.20', { dispatchedQuantity: 8, deliveredQuantity: 8 }),
            line(2, 30, '30.00', { deliveredQuantity: 30 }),
          ],
        },
      },
    });
    // Submitted for today, ₹300, unpaid.
    submittedId = (
      await db.order.create({
        data: {
          ...base,
          orderNumber: 'AM000000-000002',
          deliveryDate: day(addDays(today, 1)),
          status: 'SUBMITTED',
          items: { create: [line(2, 10, '30.00')] },
        },
      })
    ).id;
    await db.payment.create({
      data: {
        distributorId: 1,
        paymentDate: day(yesterday),
        amount: new Prisma.Decimal('500.00'),
        mode: 'CASH',
        recordedByName: 'Ops',
      },
    });
    await db.crateBalance.create({
      data: { partyType: 'DISTRIBUTOR', partyId: 1, crateTypeId: 1, balance: 12 },
    });
    tokens.ops = await sessionFor(
      { userType: 'STAFF', fullName: 'Ops', mobile: '+919800000910', email: 'ops@acc.in' },
      'OPS_STAFF',
    );
    tokens.admin = await sessionFor(
      { userType: 'STAFF', fullName: 'Admin', mobile: '+919800000911', email: 'admin@acc.in' },
      'ADMIN',
    );
    tokens.govind = await sessionFor(
      { userType: 'DISTRIBUTOR', distributorId: 1, fullName: 'Govind', mobile: '+919800000901' },
      'DISTRIBUTOR',
    );
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it('keeps the statement: bill, short-supply credit, payment and the running balance', async () => {
    const st = (await request(app).get('/api/v1/accounts/1').set(as('ops')).expect(200)).body.data;
    // Billed at what was ordered (362 + 900), credit for the 2 not delivered (72.40), paid 500.
    expect(st.summary).toMatchObject({
      billed: '1262.00',
      credit: '72.40',
      paid: '500.00',
      outstanding: '689.60',
      lastPaymentDate: yesterday,
    });
    expect(
      st.entries.map((e: { id: string; balance: string }) => [e.id.split('-')[0], e.balance]),
    ).toEqual([
      ['PAYMENT', '689.60'],
      ['CREDIT', '1189.60'],
      ['BILL', '1262.00'],
    ]);
    expect(st.entries[1].shortUnits).toBe(2);
    const mine = (await request(app).get('/api/v1/accounts/me').set(as('govind')).expect(200)).body
      .data;
    expect(mine.summary.outstanding).toBe('689.60');
  });

  it('lists accounts most owed first, with totals', async () => {
    const list = (await request(app).get('/api/v1/accounts?owing=true').set(as('ops')).expect(200))
      .body;
    expect(list.data).toHaveLength(1);
    expect(list.meta.total).toBe(1);
    const all = (await request(app).get('/api/v1/accounts/overview').set(as('ops')).expect(200))
      .body.data;
    expect(all).toMatchObject({ outstanding: '689.60', owingCount: 1 });
    // Staff lists are for staff; a distributor has its own statement.
    await request(app).get('/api/v1/accounts').set(as('govind')).expect(403);
  });

  it('records a payment as credit on the account (DEC-061)', async () => {
    // Ops may view accounts but not record payments.
    await request(app)
      .post('/api/v1/accounts/1/payments')
      .set(as('ops'))
      .send({ amount: '1.00', date: today, mode: 'CASH' })
      .expect(403);
    const future = await request(app)
      .post('/api/v1/accounts/1/payments')
      .set(as('admin'))
      .send({ amount: '1.00', date: addDays(today, 2), mode: 'CASH' })
      .expect(400);
    expect(future.body.error.code).toBe('VALIDATION_FAILED');
    const res = await request(app)
      .post('/api/v1/accounts/1/payments')
      .set(as('admin'))
      .set('Idempotency-Key', KEY)
      .send({ amount: '1000.00', date: today, mode: 'UPI', reference: 'UTR123' });
    expect(res.status).toBe(201);
    expect(res.body.data.summary.paid).toBe('1500.00');
    // DEC-061: a payment staff record is credit; it pays an order only when the distributor uses it.
    const o = await db.order.findUniqueOrThrow({ where: { id: submittedId } });
    expect(o.status).toBe('SUBMITTED');
    expect(res.body.data.summary.outstanding).toBe('-310.40');
    expect(await db.notification.count({ where: { type: 'account.payment' } })).toBe(1);
    // The same key again records nothing more.
    await request(app)
      .post('/api/v1/accounts/1/payments')
      .set(as('admin'))
      .set('Idempotency-Key', KEY)
      .send({ amount: '1000.00', date: today, mode: 'UPI', reference: 'UTR123' })
      .expect(201);
    expect(await db.payment.count()).toBe(2);
  });

  it('keeps the stock register from what was sent', async () => {
    const reg = (
      await request(app).get(`/api/v1/stock?date=${yesterday}`).set(as('ops')).expect(200)
    ).body.data;
    const fcm = reg.rows.find((r: { sku: string }) => r.sku === 'FCM-500');
    // The dispatcher sent 8 of the 10 ordered: 8 went out.
    expect(fcm).toMatchObject({ received: 0, sold: 8, closing: -8, pack: '500 ML' });
    expect(reg.grns).toEqual([]);
    expect((await request(app).get('/api/v1/grns').set(as('ops')).expect(200)).body.data).toEqual(
      [],
    );
  });

  it('shows crate balances and the product-wise report', async () => {
    const crates = (
      await request(app)
        .get('/api/v1/crates/balances?partyType=DISTRIBUTOR')
        .set(as('ops'))
        .expect(200)
    ).body.data;
    expect(crates[0]).toMatchObject({
      partyName: 'Govind Kumar Traders',
      total: 12,
      balances: [{ crateTypeName: 'Milk crate', balance: 12 }],
    });
    const rep = (
      await request(app)
        .get(`/api/v1/reports/product-wise?dateFrom=${yesterday}&dateTo=${addDays(today, 1)}`)
        .set(as('ops'))
        .expect(200)
    ).body.data;
    expect(
      rep.rows.map((r: { sku: string; units: number; value: string }) => [r.sku, r.units, r.value]),
    ).toEqual([
      ['TM-500', 40, '1200.00'],
      ['FCM-500', 10, '362.00'],
    ]);
    expect(rep.summary.find((x: { key: string }) => x.key === 'value').value).toBe('1562.00');
  });

  it("takes the receiver's signature on a GRN, locked once posted (DEC-075)", async () => {
    tokens.dispatcher = await sessionFor(
      { userType: 'STAFF', fullName: 'Dispatcher', mobile: '+919800000912', email: 'd@acc.in' },
      'DISPATCHER',
    );
    const sig = 'M10 10 L200 120 L400 60';
    const body = {
      stockDate: today,
      receivedAt: new Date().toISOString(),
      supplierName: 'Mother Dairy',
      transporterName: 'Ramu',
      vehicleNo: 'UP42AB1234',
      lines: [{ productId: 1, crates: 2 }],
      returns: [],
      post: true,
    };
    // Signed while recording: who recorded it, now.
    const signed = (
      await request(app)
        .post('/api/v1/grns')
        .set(as('dispatcher'))
        .send({ ...body, receiverSignature: sig })
        .expect(201)
    ).body.data;
    expect(signed).toMatchObject({ receiverSignature: sig, receiverSignedBy: 'Dispatcher' });
    expect(signed.receiverSignedAt).not.toBeNull();
    // A path that isn't one is refused.
    await request(app)
      .post('/api/v1/grns')
      .set(as('dispatcher'))
      .send({ ...body, receiverSignature: '<script>' })
      .expect(400);

    // Saved without one: signed afterwards; then only an administrator signs again.
    const plain = (
      await request(app).post('/api/v1/grns').set(as('dispatcher')).send(body).expect(201)
    ).body.data;
    expect(plain.receiverSignature).toBeNull();
    const after = (
      await request(app)
        .put(`/api/v1/grns/${plain.id}/signature`)
        .set(as('dispatcher'))
        .send({ signature: sig })
        .expect(200)
    ).body.data;
    expect(after).toMatchObject({ receiverSignature: sig, receiverSignedBy: 'Dispatcher' });
    const locked = await request(app)
      .put(`/api/v1/grns/${plain.id}/signature`)
      .set(as('dispatcher'))
      .send({ signature: 'M1 1 L50 50 L90 20' })
      .expect(409);
    expect(locked.body.error.code).toBe('SIGNATURE_LOCKED');
    await request(app)
      .put(`/api/v1/grns/${plain.id}/signature`)
      .set(as('admin'))
      .send({ signature: 'M1 1 L50 50 L90 20' })
      .expect(200);
    expect(
      await db.auditLog.count({
        where: { action: 'grn.receiver_signed', entityId: plain.grnNumber },
      }),
    ).toBe(2);
    // Not on a cancelled GRN; and a distributor never signs one.
    await request(app)
      .post(`/api/v1/grns/${plain.id}/cancel`)
      .set(as('admin'))
      .send({ reason: 'Entered twice' })
      .expect(200);
    await request(app)
      .put(`/api/v1/grns/${plain.id}/signature`)
      .set(as('admin'))
      .send({ signature: sig })
      .expect(422);
    await request(app)
      .put(`/api/v1/grns/${signed.id}/signature`)
      .set(as('govind'))
      .send({ signature: sig })
      .expect(403);
  });
});

/**
 * Crates against MySQL (milestone 3.7): a distributor's issues and returns
 * with shops (dates, inactive shops, offline duplicates), cancelling the same
 * day, staff verification (a corrected count needs a reason), dairy movements
 * (one issue per order), adjustments with a reason, the ledger and day view,
 * and balances that always match the ledger (including the reconciliation).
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
import type { Prisma } from '../../generated/prisma/client';
import { buildAuthDeps } from '../auth/deps';
import { noPrincipalCache } from '../auth/principal-cache';
import type { AuthDeps } from '../auth/routes';
import { startSession } from '../auth/sessions';
import { reconcileCrates } from './routes';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('crates', () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let auth: AuthDeps;
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const today = businessDateOf(new Date());
  const balance = async (partyType: 'RETAILER' | 'DISTRIBUTOR', partyId: number) =>
    (
      await db.crateBalance.findUnique({
        where: { partyType_partyId_crateTypeId: { partyType, partyId, crateTypeId: 1 } },
      })
    )?.balance ?? 0;

  async function sessionFor(data: Prisma.UserUncheckedCreateInput, role: string) {
    const roleId = (await db.role.findUniqueOrThrow({ where: { code: role } })).id;
    const u = await db.user.create({ data: { ...data, roles: { create: { roleId } } } });
    const s = await startSession(
      db,
      auth.keys,
      u,
      { deviceUid: `crt-${u.id}`, platform: 'WEB' },
      { ip: null, userAgent: null, requestId: 't' },
      'test',
    );
    return s.accessToken;
  }

  beforeAll(async () => {
    db = createDb(url!, 3);
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    const env = {
      NODE_ENV: 'test',
      CORS_ORIGINS: [],
      JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
      JWT_KEY_ID: 't',
      FILES_DIR: mkdtempSync(path.join(tmpdir(), 'dms-crt-')),
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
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
    await db.appSetting.upsert({
      where: { key: 'crates' },
      create: { key: 'crates', value: { backdateDays: 3, verificationRequired: true } },
      update: { value: { backdateDays: 3, verificationRequired: true } },
    });
    await db.route.createMany({
      data: [
        { id: 1, code: 'AYD-01', nameEn: 'Ayodhya - 01' },
        { id: 2, code: 'LKO-01', nameEn: 'Lucknow - 01' },
      ],
    });
    await db.crateType.createMany({
      data: [
        { id: 1, code: 'MILK', nameEn: 'Milk crate' },
        { id: 2, code: 'OLD', nameEn: 'Old crate', isActive: false },
      ],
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
        mobile: '+919800002001',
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
        mobile: '+919800002002',
        primaryRouteId: 2,
        routes: { create: [{ routeId: 2 }] },
      },
    });
    const shop = {
      distributorId: 1,
      routeId: 1,
      ownerName: 'Shop owner',
      address: 'Market',
      city: 'Ayodhya',
      pincode: '224001',
    };
    await db.retailer.createMany({
      data: [
        { ...shop, id: 1, code: 'R10001', shopName: 'Sharma Kirana', mobile: '+919800002101' },
        {
          ...shop,
          id: 2,
          code: 'R10002',
          shopName: 'Closed Store',
          mobile: '+919800002102',
          status: 'INACTIVE',
        },
      ],
    });
    tokens.govind = await sessionFor(
      { userType: 'DISTRIBUTOR', distributorId: 1, fullName: 'Govind', mobile: '+919800002001' },
      'DISTRIBUTOR',
    );
    tokens.shiv = await sessionFor(
      { userType: 'DISTRIBUTOR', distributorId: 2, fullName: 'Shiv', mobile: '+919800002002' },
      'DISTRIBUTOR',
    );
    tokens.ops = await sessionFor(
      { userType: 'STAFF', fullName: 'Ops', mobile: '+919800002010', email: 'ops@crt.in' },
      'OPS_STAFF',
    );
    tokens.admin = await sessionFor(
      { userType: 'STAFF', fullName: 'Admin', mobile: '+919800002011', email: 'admin@crt.in' },
      'ADMIN',
    );
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  const move = (kind: 'issues' | 'returns', body: Record<string, unknown>, who = 'govind') =>
    request(app)
      .post(`/api/v1/crates/${kind}`)
      .set(as(who))
      .send({ retailerId: 1, txnDate: today, items: [{ crateTypeId: 1, quantity: 10 }], ...body });

  let returnId = 0;

  it('records issues and returns with a shop, numbered, and keeps the balance', async () => {
    const issued = (await move('issues', {}).expect(201)).body.data;
    expect(issued.txnNumber).toMatch(new RegExp(`^CI${today.slice(2).replace(/-/g, '')}-000001$`));
    expect(await balance('RETAILER', 1)).toBe(10);
    const ref = randomUUID();
    const returned = (
      await move('returns', { items: [{ crateTypeId: 1, quantity: 4 }], clientRef: ref }).expect(
        201,
      )
    ).body.data;
    returnId = returned.id;
    expect(returned.canCancel).toBe(true);
    expect(await balance('RETAILER', 1)).toBe(6);
    // The phone sends it again after a lost connection: saved once.
    const again = (
      await move('returns', { items: [{ crateTypeId: 1, quantity: 4 }], clientRef: ref }).expect(
        201,
      )
    ).body.data;
    expect(again.id).toBe(returned.id);
    expect(await balance('RETAILER', 1)).toBe(6);
  });

  it('refuses what the rules do not allow', async () => {
    expect((await move('returns', { retailerId: 2 }).expect(422)).body.error.code).toBe(
      'RETAILER_INACTIVE',
    );
    await move('returns', { txnDate: addDays(today, 1) }).expect(400);
    expect(
      (await move('returns', { txnDate: addDays(today, -4) }).expect(422)).body.error.code,
    ).toBe('BACKDATE_LIMIT_EXCEEDED');
    await move('returns', {
      txnDate: addDays(today, -3),
      items: [{ crateTypeId: 1, quantity: 1 }],
    }).expect(201);
    await move('returns', { items: [{ crateTypeId: 2, quantity: 1 }] }).expect(400);
    // Another distributor's shop, and staff, cannot record shop movements.
    await move('returns', {}, 'shiv').expect(404);
    await move('returns', {}, 'ops').expect(403);
    expect(await balance('RETAILER', 1)).toBe(5);
  });

  it('lets the distributor cancel its own return the same day', async () => {
    const res = await request(app)
      .post(`/api/v1/crates/transactions/${returnId}/cancel`)
      .set(as('govind'))
      .expect(200);
    expect(res.body.data.status).toBe('CANCELLED');
    expect(await balance('RETAILER', 1)).toBe(9);
    await request(app)
      .post(`/api/v1/crates/transactions/${returnId}/cancel`)
      .set(as('govind'))
      .expect(409);
  });

  it('has staff verify returns; a corrected count needs a reason', async () => {
    const r = (await move('returns', { items: [{ crateTypeId: 1, quantity: 3 }] }).expect(201)).body
      .data;
    expect(await balance('RETAILER', 1)).toBe(6);
    const url2 = `/api/v1/crates/transactions/${r.id}/verify`;
    await request(app)
      .post(url2)
      .set(as('ops'))
      .send({ decision: 'VERIFIED', items: [{ crateTypeId: 1, verifiedQuantity: 2 }] })
      .expect(400);
    const done = (
      await request(app)
        .post(url2)
        .set(as('ops'))
        .send({
          decision: 'VERIFIED',
          items: [{ crateTypeId: 1, verifiedQuantity: 2 }],
          remarks: 'One was not ours',
        })
        .expect(200)
    ).body.data;
    expect(done).toMatchObject({
      status: 'VERIFIED',
      totalQuantity: 2,
      verificationRemarks: 'One was not ours',
    });
    expect(await balance('RETAILER', 1)).toBe(7);
    expect(await db.notification.count({ where: { type: 'crates.verified' } })).toBe(1);
    await request(app)
      .post(url2)
      .set(as('ops'))
      .send({ decision: 'REJECTED', remarks: 'x' })
      .expect(409);
  });

  it('records dairy movements, one issue per order, and adjustments with a reason', async () => {
    await db.deliveryCycle.create({
      data: {
        id: 1,
        code: 'AM',
        nameEn: 'Morning',
        cutoffTime: '23:59',
        activeWeekdays: [0, 1, 2, 3, 4, 5, 6],
      },
    });
    const o = await db.order.create({
      data: {
        orderNumber: 'AM000000-000001',
        distributorId: 1,
        routeId: 1,
        deliveryCycleId: 1,
        deliveryDate: new Date(`${today}T00:00:00Z`),
        status: 'DISPATCHED',
        priceListVersion: 1,
        source: 'WEB',
      },
    });
    const dairy = (body: Record<string, unknown>) =>
      request(app)
        .post('/api/v1/crates/dairy-movements')
        .set(as('ops'))
        .send({
          type: 'DAIRY_ISSUE',
          distributorId: 1,
          txnDate: today,
          items: [{ crateTypeId: 1, quantity: 20 }],
          ...body,
        });
    const issued = (await dairy({ orderId: o.id }).expect(201)).body.data;
    expect(issued.orderNumber).toBe('AM000000-000001');
    expect((await dairy({ orderId: o.id }).expect(409)).body.error.code).toBe('DUPLICATE');
    await dairy({ type: 'DAIRY_RETURN', items: [{ crateTypeId: 1, quantity: 5 }] }).expect(201);
    expect(await balance('DISTRIBUTOR', 1)).toBe(15);
    const adj = {
      partyType: 'DISTRIBUTOR',
      partyId: 1,
      txnDate: today,
      items: [{ crateTypeId: 1, delta: -3 }],
    };
    await request(app)
      .post('/api/v1/crates/adjustments')
      .set(as('ops'))
      .send({ ...adj, reason: 'Count' })
      .expect(403);
    await request(app).post('/api/v1/crates/adjustments').set(as('admin')).send(adj).expect(400);
    const a = (
      await request(app)
        .post('/api/v1/crates/adjustments')
        .set(as('admin'))
        .send({ ...adj, reason: 'Physical count at the depot' })
        .expect(201)
    ).body.data;
    expect(a.txnNumber).toMatch(/^CA/);
    expect(await balance('DISTRIBUTOR', 1)).toBe(12);
  });

  it('shows the ledger, the day view and balances to the right people', async () => {
    const mine = (
      await request(app)
        .get('/api/v1/crates/transactions?pageSize=100')
        .set(as('govind'))
        .expect(200)
    ).body;
    expect(mine.data.every((t: { distributor: { id: number } }) => t.distributor.id === 1)).toBe(
      true,
    );
    expect(
      (await request(app).get('/api/v1/crates/transactions').set(as('shiv')).expect(200)).body.data,
    ).toEqual([]);
    const daily = (
      await request(app)
        .get(`/api/v1/crates/daily?dateFrom=${addDays(today, -3)}&dateTo=${today}`)
        .set(as('govind'))
        .expect(200)
    ).body.data;
    expect(daily.days[0]).toMatchObject({ date: today, withYou: 12, withRetailers: 7 });
    const shops = (
      await request(app)
        .get('/api/v1/crates/balances?partyType=RETAILER')
        .set(as('govind'))
        .expect(200)
    ).body.data;
    expect(shops.find((s: { partyId: number }) => s.partyId === 1)).toMatchObject({
      total: 7,
      balances: [{ crateTypeName: 'Milk crate', balance: 7 }],
    });
  });

  it('reconciles balances with the ledger', async () => {
    await db.crateBalance.update({
      where: {
        partyType_partyId_crateTypeId: { partyType: 'RETAILER', partyId: 1, crateTypeId: 1 },
      },
      data: { balance: 999 },
    });
    expect(await reconcileCrates(db)).toBe(1);
    expect(await balance('RETAILER', 1)).toBe(7);
    expect(await reconcileCrates(db)).toBe(0);
  });
});

import { randomUUID } from 'node:crypto';
/**
 * Orders against MySQL (milestone 3.6a): ordering windows and slots, the
 * distributor's order (place, change, submit a draft, cancel, delete, accept
 * delivery), the cutoff sweep, staff actions (single and bulk, on behalf,
 * scope), dispatch quantities, the demand sheet and kept-open windows.
 *
 * The cycle's cutoff is 23:59 IST the day before delivery, so tomorrow is open
 * whenever the suite runs (except in the last minute of the day).
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { addDays, businessDateOf, istInstant } from '@dms/domain';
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
import { sweepOrders } from './service';
import { loadOrdering } from './windows';

const url = process.env.TEST_DATABASE_URL;
const DAY = 24 * 60 * 60 * 1000;

describe.skipIf(!url)('orders', () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let auth: AuthDeps;
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const today = businessDateOf(new Date());
  const tomorrow = addDays(today, 1);
  let version = 0;

  async function sessionFor(
    data: Prisma.UserUncheckedCreateInput,
    role: string,
    routeIds: number[] = [],
  ) {
    const roleId = (await db.role.findUniqueOrThrow({ where: { code: role } })).id;
    const u = await db.user.create({
      data: {
        ...data,
        roles: { create: { roleId } },
        routeScopes: { create: routeIds.map((routeId) => ({ routeId })) },
      },
    });
    const s = await startSession(
      db,
      auth.keys,
      u,
      { deviceUid: `o-${u.id}`, platform: 'WEB' },
      { ip: null, userAgent: null, requestId: 't' },
      'test',
    );
    return s.accessToken;
  }

  /** An order written straight to the database (for dates whose window has closed). */
  async function placed(
    distributorId: number,
    routeId: number,
    deliveryDate: string,
    status: 'DRAFT' | 'SUBMITTED' | 'CONFIRMED',
    lines: [number, number][] = [[1, 10]],
    orderNumber: string | null = null,
  ) {
    const price = (id: number) => (id === 1 ? '36.20' : '30.00');
    const total = lines.reduce((s, [id, q]) => s + q * Number(price(id)), 0).toFixed(2);
    return db.order.create({
      data: {
        orderNumber: status === 'DRAFT' ? null : orderNumber,
        distributorId,
        routeId,
        deliveryCycleId: 1,
        deliveryDate: new Date(`${deliveryDate}T00:00:00Z`),
        status,
        priceListVersion: version,
        source: 'WEB',
        revision: 1,
        totalQuantity: lines.reduce((s, [, q]) => s + q, 0),
        subtotal: new Prisma.Decimal(total),
        grandTotal: new Prisma.Decimal(total),
        submittedAt: status === 'DRAFT' ? null : new Date(),
        items: {
          create: lines.map(([productId, quantity]) => ({
            productId,
            quantity,
            skuSnapshot: productId === 1 ? 'FCM-500' : 'TM-500',
            nameEnSnapshot: productId === 1 ? 'Full Cream Milk' : 'Toned Milk',
            packLabelSnapshot: '500 ML',
            unitPrice: new Prisma.Decimal(price(productId)),
            lineTotal: new Prisma.Decimal((quantity * Number(price(productId))).toFixed(2)),
          })),
        },
      },
    });
  }

  beforeAll(async () => {
    db = createDb(url!, 3);
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    const env = {
      NODE_ENV: 'test',
      CORS_ORIGINS: [],
      JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
      JWT_KEY_ID: 't',
      FILES_DIR: mkdtempSync(path.join(tmpdir(), 'dms-orders-')),
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'),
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
        cutoffTime: '23:59',
        activeWeekdays: [0, 1, 2, 3, 4, 5, 6],
      },
    });
    await db.unitOfMeasure.create({ data: { id: 1, code: 'ML', nameEn: 'Millilitre' } });
    await db.crateType.create({ data: { id: 1, code: 'MILK', nameEn: 'Milk crate' } });
    await db.productCategory.create({
      data: { id: 1, code: 'MILK', nameEn: 'Milk', sortOrder: 1 },
    });
    const product = (id: number, sku: string, nameEn: string, orderMultiple = 1) => ({
      id,
      sku,
      categoryId: 1,
      nameEn,
      packSize: new Prisma.Decimal(500),
      uomId: 1,
      packType: 'Pouch',
      crateTypeId: 1,
      unitsPerCrate: 28,
      orderMultiple,
      sortOrder: id,
    });
    await db.product.createMany({
      data: [product(1, 'FCM-500', 'Full Cream Milk'), product(2, 'TM-500', 'Toned Milk', 2)],
    });
    const past = new Date(Date.now() - 30 * DAY);
    await db.productPrice.createMany({
      data: [
        {
          productId: 1,
          scope: 'BASE',
          price: new Prisma.Decimal('36.20'),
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
      ],
    });
    version = Math.floor(past.getTime() / 1000);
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
        mobile: '+919800000701',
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
        mobile: '+919800000702',
        primaryRouteId: 2,
        routes: { create: [{ routeId: 2 }] },
      },
    });
    tokens.govind = await sessionFor(
      { userType: 'DISTRIBUTOR', distributorId: 1, fullName: 'Govind', mobile: '+919800000701' },
      'DISTRIBUTOR',
    );
    tokens.shiv = await sessionFor(
      { userType: 'DISTRIBUTOR', distributorId: 2, fullName: 'Shiv', mobile: '+919800000702' },
      'DISTRIBUTOR',
    );
    tokens.ops = await sessionFor(
      { userType: 'STAFF', fullName: 'Ops', mobile: '+919800000710', email: 'ops@o.in' },
      'OPS_STAFF',
    );
    tokens.opsLko = await sessionFor(
      { userType: 'STAFF', fullName: 'Ops LKO', mobile: '+919800000711', email: 'lko@o.in' },
      'OPS_STAFF',
      [2],
    );
    tokens.dispatcher = await sessionFor(
      { userType: 'STAFF', fullName: 'Dispatcher', mobile: '+919800000712', email: 'd@o.in' },
      'DISPATCHER',
    );
    tokens.admin = await sessionFor(
      { userType: 'STAFF', fullName: 'Admin', mobile: '+919800000713', email: 'a@o.in' },
      'ADMIN',
    );
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  const order = (who: string, body: Record<string, unknown>) =>
    request(app)
      .post('/api/v1/orders')
      .set(as(who))
      .send({
        deliveryCycle: 'AM',
        deliveryDate: tomorrow,
        routeId: 1,
        priceListVersion: version,
        lines: [
          { productId: 1, quantity: 10 },
          { productId: 2, quantity: 4 },
        ],
        ...body,
      });

  let firstId = 0;

  describe('the distributor', () => {
    it('sees tomorrow open in the slots', async () => {
      const res = await request(app).get('/api/v1/orders/slots').set(as('govind')).expect(200);
      expect(
        res.body.data.cycles[0].dates.map((d: { deliveryDate: string }) => d.deliveryDate),
      ).toEqual([tomorrow]);
      expect(res.body.data.routes).toEqual([
        { id: 1, code: 'AYD-01', name: 'Ayodhya - 01', isPrimary: true },
      ]);
    });

    it('is told why an order cannot be placed', async () => {
      expect((await order('govind', { routeId: 2 }).expect(422)).body.error.code).toBe(
        'ROUTE_NOT_ASSIGNED',
      );
      expect((await order('govind', { deliveryDate: today }).expect(422)).body.error.code).toBe(
        'CUTOFF_PASSED',
      );
      expect(
        (await order('govind', { deliveryDate: addDays(today, 3) }).expect(422)).body.error.code,
      ).toBe('DELIVERY_DATE_NOT_ALLOWED');
      const rule = await order('govind', { lines: [{ productId: 2, quantity: 3 }] }).expect(422);
      expect(rule.body.error.code).toBe('QUANTITY_RULE_VIOLATION');
      expect(await db.order.count()).toBe(0);
    });

    it('places an order, priced by the server and numbered; a replay creates it once', async () => {
      // The phone sends a queued order with its outbox id as the key (DEC-068).
      const key = randomUUID();
      const res = await order('govind', {}).set('Idempotency-Key', key).expect(201);
      const o = res.body.data;
      firstId = o.id;
      const replay = await order('govind', {}).set('Idempotency-Key', key);
      expect(replay.status).toBe(201);
      expect(replay.body.data.id).toBe(o.id);
      expect(
        await db.order.count({
          where: {
            distributorId: o.distributor.id,
            deliveryDate: new Date(`${tomorrow}T00:00:00Z`),
          },
        }),
      ).toBe(1);
      expect(o.status).toBe('SUBMITTED');
      expect(o.orderNumber).toMatch(
        new RegExp(`^AM${tomorrow.replace(/-/g, '').slice(2)}-\\d{6}$`),
      );
      expect(o.grandTotal).toBe('482.00');
      expect(o.lines.map((l: { unitPrice: string }) => l.unitPrice)).toEqual(['36.20', '30.00']);
      expect(o.allowedActions).toEqual(expect.arrayContaining(['MODIFY', 'CANCEL']));
      expect(o.history).toHaveLength(1);
      expect(await db.notification.count({ where: { type: 'order.submitted' } })).toBe(1);
    });

    it('holds one order per slot', async () => {
      const res = await order('govind', {}).expect(409);
      expect(res.body.error.code).toBe('ORDER_SLOT_TAKEN');
    });

    it('changes the order before the cutoff as a new revision', async () => {
      const o = (await request(app).get(`/api/v1/orders/${firstId}`).set(as('govind')).expect(200))
        .body.data;
      const res = await request(app)
        .put(`/api/v1/orders/${firstId}`)
        .set(as('govind'))
        .send({
          version: o.version,
          priceListVersion: version,
          lines: [{ productId: 1, quantity: 12 }],
        })
        .expect(200);
      expect(res.body.data.revision).toBe(2);
      expect(res.body.data.grandTotal).toBe('434.40');
      expect(res.body.data.history.at(-1).diff).toEqual({ '1': [10, 12], '2': [4, 0] });
      // An old version is refused.
      const stale = await request(app)
        .put(`/api/v1/orders/${firstId}`)
        .set(as('govind'))
        .send({
          version: o.version,
          priceListVersion: version,
          lines: [{ productId: 1, quantity: 5 }],
        })
        .expect(409);
      expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    });

    it('cannot see another distributor’s order', async () => {
      await request(app).get(`/api/v1/orders/${firstId}`).set(as('shiv')).expect(404);
      const list = await request(app).get('/api/v1/orders').set(as('shiv')).expect(200);
      expect(list.body.data).toEqual([]);
    });

    it('cancels before the cutoff, then saves, submits and deletes drafts', async () => {
      const cancelled = await request(app)
        .post(`/api/v1/orders/${firstId}/cancel`)
        .set(as('govind'))
        .send({})
        .expect(200);
      expect(cancelled.body.data.status).toBe('CANCELLED');
      const draft = (await order('govind', { asDraft: true }).expect(201)).body.data;
      expect(draft.status).toBe('DRAFT');
      expect(draft.orderNumber).toBeNull();
      const submitted = await request(app)
        .post(`/api/v1/orders/${draft.id}/submit`)
        .set(as('govind'))
        .send({ priceListVersion: version })
        .expect(200);
      expect(submitted.body.data.status).toBe('SUBMITTED');
      expect(submitted.body.data.orderNumber).not.toBeNull();
      await request(app).delete(`/api/v1/orders/${draft.id}`).set(as('govind')).expect(409);
      await request(app)
        .post(`/api/v1/orders/${draft.id}/cancel`)
        .set(as('govind'))
        .send({})
        .expect(200);
      const second = (await order('govind', { asDraft: true }).expect(201)).body.data;
      await request(app).delete(`/api/v1/orders/${second.id}`).set(as('govind')).expect(200);
      expect(await db.order.count({ where: { id: second.id } })).toBe(0);
    });
  });

  describe('the cutoff', () => {
    it('confirms submitted orders and expires drafts once the window closes', async () => {
      const submitted = await placed(2, 2, today, 'SUBMITTED', [[1, 10]], 'AM000000-900001');
      const draft = await placed(1, 1, today, 'DRAFT');
      await sweepOrders(db, await loadOrdering(db), true);
      const after = await db.order.findUniqueOrThrow({
        where: { id: submitted.id },
        include: { history: true },
      });
      expect(after.status).toBe('CONFIRMED');
      expect(after.history.at(-1)).toMatchObject({
        fromStatus: 'SUBMITTED',
        toStatus: 'CONFIRMED',
        actorType: 'SYSTEM',
      });
      expect(await db.order.count({ where: { id: draft.id } })).toBe(0);
    });
  });

  describe('staff', () => {
    let confirmed = 0;

    it('see orders on their routes only, never drafts', async () => {
      await placed(1, 1, addDays(today, 2), 'DRAFT');
      const all = (await request(app).get('/api/v1/orders').set(as('ops')).expect(200)).body.data;
      expect(all.every((o: { status: string }) => o.status !== 'DRAFT')).toBe(true);
      const lko = (await request(app).get('/api/v1/orders').set(as('opsLko')).expect(200)).body
        .data;
      expect(lko.every((o: { route: { id: number } }) => o.route.id === 2)).toBe(true);
      const ayd = all.find((o: { route: { id: number } }) => o.route.id === 1);
      await request(app).get(`/api/v1/orders/${ayd.id}`).set(as('opsLko')).expect(404);
      confirmed = (await db.order.findFirstOrThrow({ where: { status: 'CONFIRMED' } })).id;
    });

    it('confirm with the permission (staff need not wait for the cutoff)', async () => {
      const open = await placed(1, 1, tomorrow, 'SUBMITTED', [[1, 10]], 'AM000000-900003');
      await request(app)
        .post(`/api/v1/orders/${open.id}/transitions`)
        .set(as('dispatcher'))
        .send({ action: 'CONFIRM' })
        .expect(403);
      const done = await request(app)
        .post(`/api/v1/orders/${open.id}/transitions`)
        .set(as('ops'))
        .send({ action: 'CONFIRM' })
        .expect(200);
      expect(done.body.data.status).toBe('CONFIRMED');
      const again = await request(app)
        .post(`/api/v1/orders/${open.id}/transitions`)
        .set(as('ops'))
        .send({ action: 'CONFIRM' })
        .expect(409);
      expect(again.body.error.code).toBe('INVALID_STATUS_TRANSITION');
    });

    it('change dispatch quantities with a reason and send the order', async () => {
      const sheet = (
        await request(app)
          .get(`/api/v1/dispatch?date=${today}&cycle=AM`)
          .set(as('dispatcher'))
          .expect(200)
      ).body.data;
      const row = sheet.orders.find((o: { orderId: number }) => o.orderId === confirmed);
      expect(row.lines[0].quantity).toBe(10);
      const noReason = await request(app)
        .put(`/api/v1/orders/${confirmed}/dispatch`)
        .set(as('dispatcher'))
        .send({
          version: row.version,
          lines: [{ lineId: row.lines[0].lineId, dispatchedQuantity: 8 }],
        })
        .expect(400);
      expect(noReason.body.error.code).toBe('VALIDATION_FAILED');
      const sent = await request(app)
        .put(`/api/v1/orders/${confirmed}/dispatch`)
        .set(as('dispatcher'))
        .send({
          version: row.version,
          lines: [{ lineId: row.lines[0].lineId, dispatchedQuantity: 8 }],
          reason: 'Short stock',
          markDispatched: true,
        })
        .expect(200);
      expect(sent.body.data.status).toBe('DISPATCHED');
      expect(sent.body.data.lines[0].dispatchedQuantity).toBe(8);
      expect(sent.body.data.shortSupplyCredit).toBe('72.40');
      expect(await db.notification.count({ where: { type: 'order.dispatch_changed' } })).toBe(1);
    });

    it('load the order onto vehicles, one numbered dispatch slip each (DEC-071)', async () => {
      // Vehicles are loaded before the order is marked dispatched (DEC-073 locks it after).
      await db.order.update({ where: { id: confirmed }, data: { status: 'PROCESSING' } });
      const row = (
        await request(app)
          .get(`/api/v1/dispatch?date=${today}&cycle=AM`)
          .set(as('dispatcher'))
          .expect(200)
      ).body.data.orders.find((o: { orderId: number }) => o.orderId === confirmed);
      const line = row.lines[0];
      const sent = line.dispatchedQuantity ?? line.quantity;
      const url = `/api/v1/orders/${confirmed}/dispatch-slips`;
      const first = await request(app)
        .post(url)
        .set(as('dispatcher'))
        .send({
          transporterName: ' Ram Transport ',
          vehicleNo: 'up 32 mn 1280',
          lines: [{ lineId: line.lineId, quantity: 3 }],
        })
        .expect(201);
      expect(first.body.data).toMatchObject({
        transporterName: 'Ram Transport',
        vehicleNo: 'UP32MN1280',
        status: 'ISSUED',
        issuedBy: 'Dispatcher',
      });
      expect(first.body.data.slipNumber).toMatch(/^DS\/\d{2}-\d{2}\/0001$/);
      expect(first.body.data.lines).toMatchObject([{ lineId: line.lineId, quantity: 3 }]);

      // Nothing more than is left to load; nothing at all is refused too.
      const tooMany = await request(app)
        .post(url)
        .set(as('dispatcher'))
        .send({
          transporterName: 'Shyam',
          vehicleNo: 'UP32AB4411',
          lines: [{ lineId: line.lineId, quantity: sent - 2 }],
        })
        .expect(400);
      expect(tooMany.body.error.fields ?? tooMany.body.error.details).toBeDefined();
      expect(JSON.stringify(tooMany.body)).toContain('validation.slipExceeds');
      const empty = await request(app)
        .post(url)
        .set(as('dispatcher'))
        .send({
          transporterName: 'Shyam',
          vehicleNo: 'UP32AB4411',
          lines: [{ lineId: line.lineId, quantity: 0 }],
        })
        .expect(400);
      expect(JSON.stringify(empty.body)).toContain('validation.slipEmpty');
      const second = await request(app)
        .post(url)
        .set(as('dispatcher'))
        .send({
          transporterName: 'Shyam',
          vehicleNo: 'UP32AB4411',
          lines: [{ lineId: line.lineId, quantity: sent - 3 }],
        })
        .expect(201);
      expect(second.body.data.slipNumber).toMatch(/\/0002$/);

      // What is on slips cannot be taken off the load from the dispatch screen.
      const below = await request(app)
        .put(`/api/v1/orders/${confirmed}/dispatch`)
        .set(as('dispatcher'))
        .send({
          version: row.version,
          lines: [{ lineId: line.lineId, dispatchedQuantity: 1 }],
          reason: 'Short',
        })
        .expect(400);
      expect(JSON.stringify(below.body)).toContain('validation.belowSlips');

      // The distributor sees both vehicles on the order.
      const owner = (await db.order.findUniqueOrThrow({ where: { id: confirmed } })).distributorId;
      const who = owner === 1 ? 'govind' : 'shiv';
      const mine = (await request(app).get(`/api/v1/orders/${confirmed}`).set(as(who)).expect(200))
        .body.data;
      expect(mine.dispatchSlips.map((x: { vehicleNo: string }) => x.vehicleNo)).toEqual([
        'UP32MN1280',
        'UP32AB4411',
      ]);
      expect(mine.dispatchSlips[0].lines[0]).not.toHaveProperty('unitPrice');
      expect(await db.notification.count({ where: { type: 'order.dispatch_slip' } })).toBe(2);

      // DEC-072: the driver signs the second vehicle's slip on the dispatcher's phone.
      const sign = `${url}/${second.body.data.id}/signature`;
      const signature = 'M10 150 L40 60 L80 140 L120 50 M200 100 L300 110';
      await request(app)
        .put(sign)
        .set(as('dispatcher'))
        .send({ signature: '<svg onload=x>' })
        .expect(400);
      await request(app).put(sign).set(as(who)).send({ signature }).expect(403);
      const signed = await request(app)
        .put(sign)
        .set(as('dispatcher'))
        .send({ signature })
        .expect(200);
      expect(signed.body.data).toMatchObject({ driverSignature: signature });
      expect(signed.body.data.driverSignedAt).toEqual(expect.any(String));
      // The distributor's copy carries it, for the PDF.
      const theirs = (
        await request(app).get(`/api/v1/orders/${confirmed}`).set(as(who)).expect(200)
      ).body.data.dispatchSlips.find((x: { id: number }) => x.id === second.body.data.id);
      expect(theirs.driverSignature).toBe(signature);

      // A cancelled slip (with a reason) is gone for the distributor; its pieces can be loaded again.
      await request(app)
        .post(`${url}/${first.body.data.id}/cancel`)
        .set(as('dispatcher'))
        .send({})
        .expect(400);
      const cancelled = await request(app)
        .post(`${url}/${first.body.data.id}/cancel`)
        .set(as('dispatcher'))
        .send({ reason: 'Loaded on the wrong vehicle' })
        .expect(200);
      expect(cancelled.body.data).toMatchObject({ status: 'CANCELLED', cancelledBy: 'Dispatcher' });
      // A cancelled slip can no longer be signed.
      await request(app)
        .put(`${url}/${first.body.data.id}/signature`)
        .set(as('dispatcher'))
        .send({ signature })
        .expect(409);
      const after = (await request(app).get(`/api/v1/orders/${confirmed}`).set(as(who)).expect(200))
        .body.data;
      expect(after.dispatchSlips).toHaveLength(1);
      // Staff still see it, marked cancelled.
      const staff = (
        await request(app).get(`/api/v1/orders/${confirmed}`).set(as('ops')).expect(200)
      ).body.data;
      expect(staff.dispatchSlips.map((x: { status: string }) => x.status)).toEqual([
        'CANCELLED',
        'ISSUED',
      ]);
      // A distributor cannot issue slips.
      await request(app)
        .post(url)
        .set(as(who))
        .send({
          transporterName: 'X',
          vehicleNo: 'UP32AB4411',
          lines: [{ lineId: line.lineId, quantity: 1 }],
        })
        .expect(403);
    });

    it('lock a dispatched order for the dispatcher; an administrator can still change it (DEC-073)', async () => {
      const url = `/api/v1/orders/${confirmed}/dispatch-slips`;
      const before = (
        await request(app).get(`/api/v1/orders/${confirmed}`).set(as('dispatcher')).expect(200)
      ).body.data;
      const slip = before.dispatchSlips.find((x: { status: string }) => x.status === 'ISSUED');
      const line = before.lines[0];
      const signature = 'M20 120 L60 40 L100 130 L160 60';
      // The dispatcher signs before marking it dispatched; the driver has signed already.
      await request(app)
        .put(`${url}/${slip.id}/signature`)
        .set(as('dispatcher'))
        .send({ signature, signer: 'DISPATCHER' })
        .expect(200)
        .expect((r) =>
          expect(r.body.data).toMatchObject({
            dispatcherSignature: signature,
            dispatcherSignedBy: 'Dispatcher',
            driverSignature: expect.any(String),
          }),
        );
      await request(app)
        .put(`/api/v1/orders/${confirmed}/dispatch`)
        .set(as('dispatcher'))
        .send({
          version: before.version,
          lines: [
            { lineId: line.id, dispatchedQuantity: line.dispatchedQuantity ?? line.quantity },
          ],
          reason: 'Short stock',
          markDispatched: true,
        })
        .expect(200);
      const after = (
        await request(app).get(`/api/v1/orders/${confirmed}`).set(as('dispatcher')).expect(200)
      ).body.data;
      expect(after.status).toBe('DISPATCHED');

      // Now nothing loaded or signed changes for the dispatcher.
      const locked = (r: request.Response) => expect(r.body.error.code).toBe('DISPATCH_LOCKED');
      await request(app)
        .put(`/api/v1/orders/${confirmed}/dispatch`)
        .set(as('dispatcher'))
        .send({
          version: after.version,
          lines: [
            { lineId: line.id, dispatchedQuantity: (line.dispatchedQuantity ?? line.quantity) + 1 },
          ],
          reason: 'More',
        })
        .expect(409)
        .expect(locked);
      await request(app)
        .post(url)
        .set(as('dispatcher'))
        .send({
          transporterName: 'X',
          vehicleNo: 'UP32AB4411',
          lines: [{ lineId: line.id, quantity: 1 }],
        })
        .expect(409)
        .expect(locked);
      await request(app)
        .post(`${url}/${slip.id}/cancel`)
        .set(as('dispatcher'))
        .send({ reason: 'Wrong vehicle' })
        .expect(409)
        .expect(locked);
      for (const signer of ['DRIVER', 'DISPATCHER'])
        await request(app)
          .put(`${url}/${slip.id}/signature`)
          .set(as('dispatcher'))
          .send({ signature, signer })
          .expect(409)
          .expect(locked);

      // An administrator still can.
      await request(app)
        .put(`${url}/${slip.id}/signature`)
        .set(as('admin'))
        .send({ signature: 'M10 10 L590 190', signer: 'DRIVER' })
        .expect(200);
      expect(
        (await db.auditLog.count({ where: { action: 'order.dispatch_slip_signed' } })) >= 3,
      ).toBe(true);
    });

    it('show the demand sheet at what is sent', async () => {
      const sheet = (
        await request(app)
          .get(`/api/v1/orders/demand-sheet?date=${today}&cycle=AM`)
          .set(as('ops'))
          .expect(200)
      ).body.data;
      expect(sheet.distributors).toHaveLength(1);
      expect(sheet.distributors[0].lines).toEqual([
        { productId: 1, quantity: 8, orderedQuantity: 10 },
      ]);
      expect(sheet.routes[0].lines[0]).toMatchObject({ productId: 1, quantity: 8 });
      expect(sheet.products[0].crateValue).toBe('1013.60');
    });

    it('the distributor accepts the delivery at what was sent', async () => {
      const res = await request(app)
        .post(`/api/v1/orders/${confirmed}/accept`)
        .set(as('shiv'))
        .expect(200);
      expect(res.body.data.status).toBe('DELIVERED');
      expect(res.body.data.acceptance).toMatchObject({ acceptedBy: 'Shiv', byStaff: false });
      expect(res.body.data.lines[0].deliveredQuantity).toBe(8);
      expect(res.body.data.billedTotal).toBe('289.60');
      await request(app).post(`/api/v1/orders/${confirmed}/accept`).set(as('shiv')).expect(409);
    });

    it('confirm in bulk, skipping what cannot move', async () => {
      const a = await placed(1, 1, addDays(today, -1), 'SUBMITTED', [[1, 5]], 'AM000000-900002');
      await sweepOrders(db, await loadOrdering(db), true); // yesterday's window closed: confirmed
      const res = await request(app)
        .post('/api/v1/orders/transitions/bulk')
        .set(as('ops'))
        .send({ action: 'START_PROCESSING', orderIds: [a.id, confirmed, 999999] })
        .expect(200);
      expect(res.body.data.updated).toEqual([a.id]);
      expect(res.body.data.skipped).toEqual([
        { id: confirmed, code: 'INVALID_STATUS_TRANSITION' },
        { id: 999999, code: 'NOT_FOUND' },
      ]);
    });

    it('a delivered order waiting for acceptance holds back new orders', async () => {
      const a = await db.order.findFirstOrThrow({ where: { status: 'PROCESSING' } });
      await request(app)
        .post(`/api/v1/orders/${a.id}/transitions`)
        .set(as('ops'))
        .send({ action: 'DISPATCH' })
        .expect(200);
      await request(app)
        .post(`/api/v1/orders/${a.id}/transitions`)
        .set(as('ops'))
        .send({ action: 'DELIVER' })
        .expect(200);
      await db.order.updateMany({
        where: { distributorId: 1, deliveryDate: new Date(`${tomorrow}T00:00:00Z`) },
        data: { status: 'CANCELLED' },
      });
      const blocked = await order('govind', {}).expect(409);
      expect(blocked.body.error.code).toBe('DELIVERY_NOT_ACCEPTED');
      const accepted = await request(app)
        .post(`/api/v1/orders/${a.id}/accept-on-behalf`)
        .set(as('ops'))
        .send({ reason: 'Phone not working' })
        .expect(200);
      expect(accepted.body.data.acceptance).toMatchObject({
        byStaff: true,
        acceptedBy: 'Ops',
        reason: 'Phone not working',
      });
      await order('govind', {}).expect(201);
    });

    it('place an order on a distributor’s behalf with a reason', async () => {
      const body = {
        distributorId: 2,
        deliveryCycle: 'AM',
        deliveryDate: tomorrow,
        routeId: 2,
        priceListVersion: version,
        lines: [{ productId: 1, quantity: 6 }],
      };
      await request(app).post('/api/v1/orders/on-behalf').set(as('ops')).send(body).expect(400);
      const res = await request(app)
        .post('/api/v1/orders/on-behalf')
        .set(as('ops'))
        .send({ ...body, reason: 'Called in' })
        .expect(201);
      expect(res.body.data).toMatchObject({
        source: 'ADMIN',
        status: 'SUBMITTED',
        overrideReason: 'Called in',
      });
      await request(app)
        .post('/api/v1/orders/on-behalf')
        .set(as('dispatcher'))
        .send({ ...body, reason: 'x' })
        .expect(403);
    });
  });

  describe('kept-open windows', () => {
    it('keep ordering open for one distributor, then close it', async () => {
      const until = new Date(istInstant(tomorrow, '00:00').getTime() - 20_000).toISOString();
      const bad = await request(app)
        .post('/api/v1/order-windows')
        .set(as('ops'))
        .send({
          distributorId: 1,
          deliveryDate: tomorrow,
          until: new Date(Date.now() - 60_000).toISOString(),
          reason: 'Late',
        })
        .expect(400);
      expect(bad.body.error.code).toBe('VALIDATION_FAILED');
      const made = await request(app)
        .post('/api/v1/order-windows')
        .set(as('ops'))
        .send({ distributorId: 1, deliveryDate: tomorrow, until, reason: 'Truck late' })
        .expect(201);
      const board = (
        await request(app)
          .get(`/api/v1/order-windows?deliveryDate=${tomorrow}`)
          .set(as('ops'))
          .expect(200)
      ).body.data;
      expect(board.distributors.find((d: { id: number }) => d.id === 1).extension.id).toBe(
        made.body.data.id,
      );
      expect(await db.notification.count({ where: { type: 'order.window_opened' } })).toBe(1);
      const closed = await request(app)
        .post(`/api/v1/order-windows/${made.body.data.id}/revoke`)
        .set(as('ops'))
        .expect(200);
      expect(closed.body.data.revokedAt).not.toBeNull();
      await request(app)
        .post(`/api/v1/order-windows/${made.body.data.id}/revoke`)
        .set(as('ops'))
        .expect(422);
    });

    it('a confirmed, paid order can be changed while kept open; the extra is owed (DEC-069)', async () => {
      // Shiv's order for tomorrow (an earlier test may have placed it), confirmed and paid in full
      // (DEC-051: nothing left to change).
      const day = new Date(`${tomorrow}T00:00:00Z`);
      const had = await db.order.findFirst({
        where: {
          distributorId: 2,
          deliveryDate: day,
          status: { notIn: ['CANCELLED', 'REJECTED'] },
        },
      });
      const o = had
        ? await db.order.update({ where: { id: had.id }, data: { status: 'CONFIRMED' } })
        : await placed(2, 2, tomorrow, 'CONFIRMED', [[1, 10]], 'AM999999-000001');
      const view = async () =>
        (await request(app).get(`/api/v1/orders/${o.id}`).set(as('shiv')).expect(200)).body.data;
      const intent = (
        await request(app)
          .post('/api/v1/payments/intents')
          .set(as('shiv'))
          .send({ orderId: o.id })
          .expect(201)
      ).body.data;
      await request(app)
        .post(`/api/v1/payments/intents/${intent.id}/simulate`)
        .set(as('shiv'))
        .expect(200);
      let d = await view();
      expect(d.payment.status).toBe('PAID');
      expect(d.allowedActions).not.toContain('MODIFY');
      const change = (v: number) =>
        request(app)
          .put(`/api/v1/orders/${o.id}`)
          .set(as('shiv'))
          .send({
            version: v,
            priceListVersion: version,
            lines: [{ productId: 1, quantity: 200 }],
          });
      expect((await change(d.version)).status).toBeGreaterThanOrEqual(400);

      // The area needs more: the dairy keeps ordering open for Shiv.
      const until = new Date(istInstant(tomorrow, '00:00').getTime() - 20_000).toISOString();
      await request(app)
        .post('/api/v1/order-windows')
        .set(as('ops'))
        .send({ distributorId: 2, deliveryDate: tomorrow, until, reason: 'More demand' })
        .expect(201);
      d = await view();
      expect(d.allowedActions).toContain('MODIFY');

      const res = await change(d.version).expect(200);
      expect(res.body.data.status).toBe('CONFIRMED');
      expect(res.body.data.revision).toBe(d.revision + 1);
      expect(res.body.data.lines[0].quantity).toBe(200);
      // Only the extra is left to pay (the new total less what was paid); the distributor is told.
      const pay = res.body.data.payment;
      expect(pay.status).toBe('PART_PAID');
      expect(Number(pay.paid)).toBeCloseTo(Number(d.payment.paid), 2);
      expect(Number(pay.due) - Number(pay.paid)).toBeCloseTo(
        Number(res.body.data.grandTotal) - Number(d.grandTotal),
        2,
      );
      expect(await db.notification.count({ where: { type: 'account.balance_due' } })).toBe(1);
    });
  });

  describe('prices', () => {
    it('refuses an order made against old prices, listing what changed', async () => {
      await db.productPrice.create({
        data: {
          productId: 1,
          scope: 'BASE',
          price: new Prisma.Decimal('37.00'),
          taxRate: new Prisma.Decimal(0),
          effectiveFrom: new Date(Date.now() - 1000),
        },
      });
      await db.order.updateMany({
        where: { distributorId: 2, deliveryDate: new Date(`${tomorrow}T00:00:00Z`) },
        data: { status: 'CANCELLED' },
      });
      const res = await order('shiv', { routeId: 2 }).expect(409);
      expect(res.body.error.code).toBe('PRICE_CHANGED');
      expect(res.body.error.details.changes).toEqual([
        { productId: 1, oldPrice: '36.20', newPrice: '37.00' },
      ]);
    });
  });
});

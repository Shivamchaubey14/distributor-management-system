/**
 * Notifications against MySQL (milestone 3.8): the inbox (one's own only,
 * unread first, mark read), announcements to all / routes / distributors, and
 * the outbox relay sending to phones in each person's language, forgetting
 * dead tokens, and retrying when the push service fails.
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDb } from '../../../test/reset';
import { createApp } from '../../app';
import type { Env } from '../../config/env';
import { createDb, type Db } from '../../core/db';
import { notify } from '../../core/notify';
import type { PushMessage, PushSender } from '../../core/push';
import { memoryRateStore } from '../../core/rate-limit';
import type { Prisma } from '../../generated/prisma/client';
import { buildAuthDeps } from '../auth/deps';
import { noPrincipalCache } from '../auth/principal-cache';
import type { AuthDeps } from '../auth/routes';
import { startSession } from '../auth/sessions';
import { relayOutbox } from './outbox';

const url = process.env.TEST_DATABASE_URL;
const silent = pino({ level: 'silent' });

describe.skipIf(!url)('notifications', () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let auth: AuthDeps;
  const tokens: Record<string, string> = {};
  const users: Record<string, number> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  async function sessionFor(name: string, data: Prisma.UserUncheckedCreateInput, role: string) {
    const roleId = (await db.role.findUniqueOrThrow({ where: { code: role } })).id;
    const u = await db.user.create({ data: { ...data, roles: { create: { roleId } } } });
    users[name] = u.id;
    const s = await startSession(
      db,
      auth.keys,
      u,
      { deviceUid: `ntf-${u.id}`, platform: 'ANDROID' },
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
      FILES_DIR: mkdtempSync(path.join(tmpdir(), 'dms-ntf-')),
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 10).toString('base64'),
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
        { id: 1, code: 'AYD-01', nameEn: 'Ayodhya - 01' },
        { id: 2, code: 'LKO-01', nameEn: 'Lucknow - 01' },
      ],
    });
    const base = {
      ownerName: 'Owner',
      addressLine1: 'Main road',
      city: 'Ayodhya',
      district: 'Ayodhya',
      state: 'Uttar Pradesh',
      pincode: '224001',
    };
    await db.distributor.create({
      data: {
        ...base,
        id: 1,
        code: 'SD10001',
        firmName: 'Govind Kumar Traders',
        mobile: '+919800003001',
        status: 'ACTIVE',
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
        mobile: '+919800003002',
        status: 'ACTIVE',
        primaryRouteId: 2,
        routes: { create: [{ routeId: 2 }] },
      },
    });
    await db.distributor.create({
      data: {
        ...base,
        id: 3,
        code: 'SD10003',
        firmName: 'Suspended Agency',
        mobile: '+919800003003',
        status: 'SUSPENDED',
        primaryRouteId: 1,
        routes: { create: [{ routeId: 1 }] },
      },
    });
    await sessionFor(
      'govind',
      {
        userType: 'DISTRIBUTOR',
        distributorId: 1,
        fullName: 'Govind',
        mobile: '+919800003001',
        preferredLanguage: 'hi',
      },
      'DISTRIBUTOR',
    );
    await sessionFor(
      'shiv',
      { userType: 'DISTRIBUTOR', distributorId: 2, fullName: 'Shiv', mobile: '+919800003002' },
      'DISTRIBUTOR',
    );
    await sessionFor(
      'suspended',
      { userType: 'DISTRIBUTOR', distributorId: 3, fullName: 'Suspended', mobile: '+919800003003' },
      'DISTRIBUTOR',
    );
    await sessionFor(
      'admin',
      { userType: 'STAFF', fullName: 'Admin', mobile: '+919800003010', email: 'admin@ntf.in' },
      'ADMIN',
    );
    await sessionFor(
      'ops',
      { userType: 'STAFF', fullName: 'Ops', mobile: '+919800003011', email: 'ops@ntf.in' },
      'OPS_STAFF',
    );
    // Phones: Govind's in Hindi, Shiv's in English.
    await db.userDevice.updateMany({
      where: { userId: users.govind },
      data: { pushToken: 'ExponentPushToken[govind]' },
    });
    await db.userDevice.updateMany({
      where: { userId: users.shiv },
      data: { pushToken: 'ExponentPushToken[shiv]' },
    });
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it('keeps an inbox per person, unread first, and marks it read', async () => {
    const text = (n: number) => ({
      titleEn: `T${n}`,
      titleHi: `शी${n}`,
      bodyEn: `B${n}`,
      bodyHi: `मु${n}`,
    });
    await notify(db, [users.govind!], 'order.confirmed', text(1), 'order', 1);
    await notify(db, [users.govind!], 'order.dispatched', text(2), 'order', 1);
    await notify(db, [users.shiv!], 'order.confirmed', text(3), 'order', 2);
    expect(
      (await request(app).get('/api/v1/notifications/unread-count').set(as('govind')).expect(200))
        .body.data,
    ).toEqual({ count: 2 });
    const list = (await request(app).get('/api/v1/notifications').set(as('govind')).expect(200))
      .body;
    expect(list.data.map((n: { titleEn: string }) => n.titleEn)).toEqual(['T2', 'T1']);
    await request(app)
      .post(`/api/v1/notifications/${list.data[1].id}/read`)
      .set(as('govind'))
      .expect(200);
    const again = (await request(app).get('/api/v1/notifications').set(as('govind')).expect(200))
      .body.data;
    // Unread first: T2 (unread), then T1 (read).
    expect(
      again.map((n: { titleEn: string; readAt: string | null }) => [n.titleEn, !!n.readAt]),
    ).toEqual([
      ['T2', false],
      ['T1', true],
    ]);
    // Someone else's notification is not found.
    await request(app)
      .post(`/api/v1/notifications/${list.data[0].id}/read`)
      .set(as('shiv'))
      .expect(404);
    await request(app).post('/api/v1/notifications/read-all').set(as('govind')).expect(200);
    expect(
      (await request(app).get('/api/v1/notifications/unread-count').set(as('govind')).expect(200))
        .body.data.count,
    ).toBe(0);
    expect(
      (await request(app).get('/api/v1/notifications?unread=true').set(as('shiv')).expect(200)).body
        .data,
    ).toHaveLength(1);
  });

  it('sends each notification to phones once, in each person’s language', async () => {
    const sent: PushMessage[] = [];
    const push: PushSender = {
      async send(m) {
        sent.push(...m);
        return { invalidTokens: [] };
      },
    };
    expect(await relayOutbox(db, push, silent)).toBe(3);
    expect(
      sent.find((m) => m.to.includes('govind') && m.data?.type === 'order.dispatched'),
    ).toMatchObject({ title: 'शी2', body: 'मु2' });
    expect(sent.find((m) => m.to.includes('shiv'))).toMatchObject({
      title: 'T3',
      body: 'B3',
      data: { entityType: 'order', entityId: '2', url: '/orders/2' },
    });
    expect(await relayOutbox(db, push, silent)).toBe(0);
    expect(await db.outboxEvent.count({ where: { status: 'PROCESSED' } })).toBe(3);
  });

  it('forgets tokens Expo no longer knows, and retries when it cannot be reached', async () => {
    await notify(
      db,
      [users.shiv!],
      'x',
      { titleEn: 'Dead', titleHi: null as never, bodyEn: 'b', bodyHi: null as never },
      null,
      null,
    );
    const dead: PushSender = {
      async send(m) {
        return { invalidTokens: m.map((x) => x.to) };
      },
    };
    await relayOutbox(db, dead, silent);
    expect(
      (await db.userDevice.findFirstOrThrow({ where: { userId: users.shiv } })).pushToken,
    ).toBeNull();

    await notify(
      db,
      [users.govind!],
      'y',
      { titleEn: 'Retry', titleHi: 'फिर', bodyEn: 'b', bodyHi: 'ब' },
      null,
      null,
    );
    const down: PushSender = {
      async send() {
        throw new Error('Expo push answered 503');
      },
    };
    expect(await relayOutbox(db, down, silent)).toBe(0);
    const e = await db.outboxEvent.findFirstOrThrow({ where: { status: 'PENDING' } });
    expect(e).toMatchObject({ attempts: 1, lastError: 'Expo push answered 503' });
    // Not tried again until its wait is over.
    expect(e.availableAt.getTime()).toBeGreaterThan(Date.now() + 30_000);
    expect(await relayOutbox(db, down, silent)).toBe(0);
    expect((await db.outboxEvent.findUniqueOrThrow({ where: { id: e.id } })).attempts).toBe(1);
  });

  it('sends announcements to all, some routes or some distributors', async () => {
    const send = (target: unknown, who = 'admin') =>
      request(app).post('/api/v1/announcements').set(as(who)).send({
        titleEn: 'Holiday',
        titleHi: 'छुट्टी',
        bodyEn: 'No delivery on Sunday.',
        bodyHi: 'रविवार को डिलीवरी नहीं।',
        target,
      });
    await send({ kind: 'ALL' }, 'ops').expect(403);
    const all = (await send({ kind: 'ALL' }).expect(201)).body.data;
    // Active distributors only: not the suspended one.
    expect(all).toMatchObject({
      targetKind: 'ALL',
      recipientCount: 2,
      targetNames: [],
      sentByName: 'Admin',
    });
    const route = (await send({ kind: 'ROUTES', routeIds: [2] }).expect(201)).body.data;
    expect(route).toMatchObject({ recipientCount: 1, targetNames: ['Lucknow - 01'] });
    const one = (await send({ kind: 'DISTRIBUTORS', distributorIds: [1] }).expect(201)).body.data;
    expect(one).toMatchObject({ recipientCount: 1, targetNames: ['Govind Kumar Traders'] });
    expect(
      await db.notification.count({ where: { type: 'announcement', userId: users.govind } }),
    ).toBe(2);
    expect(
      await db.notification.count({ where: { type: 'announcement', userId: users.suspended } }),
    ).toBe(0);
    const history = (await request(app).get('/api/v1/announcements').set(as('admin')).expect(200))
      .body.data;
    expect(history.map((a: { targetKind: string }) => a.targetKind)).toEqual([
      'DISTRIBUTORS',
      'ROUTES',
      'ALL',
    ]);
  });
});

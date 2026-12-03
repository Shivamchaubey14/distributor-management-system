/**
 * Monitoring against MySQL (DEC-070): who may see it, every part checked, an
 * incident opened and announced when a part goes down and closed when it
 * recovers, errors grouped like issues, the worker noticing the API down.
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
import type { PushMessage, PushSender } from '../../core/push';
import { memoryRateStore } from '../../core/rate-limit';
import type { Prisma } from '../../generated/prisma/client';
import { buildAuthDeps } from '../auth/deps';
import { noPrincipalCache } from '../auth/principal-cache';
import type { AuthDeps } from '../auth/routes';
import { startSession } from '../auth/sessions';
import { fingerprintOf } from './errors';
import type { Monitor } from './monitor';
import { workerMonitoring } from './watch-api';

const url = process.env.TEST_DATABASE_URL;
const silent = pino({ level: 'silent' });

describe.skipIf(!url)('monitoring', () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let auth: AuthDeps;
  let monitor: Monitor;
  const sent: PushMessage[] = [];
  const push: PushSender = {
    send: async (m) => {
      sent.push(...m);
      return { invalidTokens: [] };
    },
  };
  /** The AI service as the test wants it: up, model not loaded, or down. */
  let ai: 'up' | 'noModel' | 'down' = 'up';
  const aiFetch = (async () => {
    if (ai === 'down') throw new Error('connect ECONNREFUSED 127.0.0.1:8100');
    return new Response(
      JSON.stringify({ status: 'ok', model: 'qwen3:1.7b', modelReady: ai === 'up' }),
      {
        status: 200,
      },
    );
  }) as typeof fetch;
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  async function staff(name: string, role: string, mobile: string) {
    const roleId = (await db.role.findUniqueOrThrow({ where: { code: role } })).id;
    const u = await db.user.create({
      data: {
        userType: 'STAFF',
        fullName: name,
        mobile,
        email: `${name}@example.test`,
        roles: { create: { roleId } },
      } as Prisma.UserUncheckedCreateInput,
    });
    await db.userDevice.create({
      data: {
        userId: u.id,
        deviceUid: `mon-${u.id}`,
        platform: 'ANDROID',
        pushToken: `ExponentPushToken[${name}]`,
      },
    });
    const s = await startSession(
      db,
      auth.keys,
      u,
      { deviceUid: `mon-${u.id}`, platform: 'ANDROID' },
      { ip: null, userAgent: null, requestId: 't' },
      'test',
    );
    tokens[name] = s.accessToken;
    return u.id;
  }

  beforeAll(async () => {
    db = createDb(url!, 3);
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    const env = {
      NODE_ENV: 'test',
      CORS_ORIGINS: [],
      JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
      JWT_KEY_ID: 't',
      FILES_DIR: mkdtempSync(path.join(tmpdir(), 'dms-mon-')),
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
    app = createApp({
      env,
      logger: silent,
      auth,
      assistant: { serviceUrl: 'http://ai.test', serviceToken: 'x'.repeat(32), fetch: aiFetch },
      // Checks are run by hand here: no quick re-check timer.
      monitoring: { push, pushProvider: 'console', smsProvider: 'console', confirmMs: 3_600_000 },
    });
    monitor = app.locals.monitor as Monitor;
    await resetDb(db);
    await staff('admin', 'ADMIN', '+919800001001');
    await staff('ops', 'OPS_STAFF', '+919800001002');
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it('is for people with monitoring.view; every part is checked', async () => {
    await request(app).get('/api/v1/monitoring').set(as('ops')).expect(403);
    const o = (await request(app).get('/api/v1/monitoring').set(as('admin')).expect(200)).body.data;
    const status = Object.fromEntries(
      o.components.map((c: { key: string; status: string }) => [c.key, c.status]),
    );
    expect(Object.keys(status)).toEqual([
      'api',
      'database',
      'redis',
      'worker',
      'outbox',
      'ai',
      'payments',
      'push',
      'sms',
      'storage',
      'pdf',
    ]);
    expect(status).toMatchObject({
      api: 'UP',
      database: 'UP',
      redis: 'NOT_CONFIGURED', // no Redis in this test: never an alert outside production
      ai: 'UP',
      payments: 'UP', // the development stand-in
      sms: 'NOT_CONFIGURED', // Q-18
      storage: 'UP',
      worker: 'DOWN', // no worker has run in this test
    });
  });

  it('a part going down opens an incident and tells the watchers at once; recovery closes it', async () => {
    sent.length = 0;
    ai = 'down';
    // One bad check is not an incident yet (a single slow answer); the second confirms it.
    await monitor.checkNow();
    expect(await db.systemIncident.count({ where: { component: 'ai' } })).toBe(0);
    expect(sent.some((m) => m.title.includes('AI assistant'))).toBe(false);
    await monitor.checkNow();
    const open = await db.systemIncident.findFirstOrThrow({
      where: { component: 'ai', resolvedAt: null },
    });
    expect(open.status).toBe('DOWN');
    expect(open.message).toContain('ECONNREFUSED');
    // The admin (monitoring.view) is told in the inbox and on the phone; operations staff are not.
    const inbox = await db.notification.findMany({ where: { type: 'monitoring.incident' } });
    expect(inbox.map((n) => n.titleEn)).toContain('The AI assistant is down');
    expect(sent.map((m) => m.to)).toContain('ExponentPushToken[admin]');
    expect(sent.map((m) => m.to)).not.toContain('ExponentPushToken[ops]');

    // Still down: no second alert. Then only the model missing: degraded, a new incident.
    const before = sent.length;
    await monitor.checkNow();
    expect(sent.length - before).toBe(0);
    ai = 'noModel';
    await monitor.checkNow();
    expect(
      (await db.systemIncident.findFirstOrThrow({ where: { component: 'ai', resolvedAt: null } }))
        .status,
    ).toBe('DEGRADED');

    // Back up: closed and announced.
    ai = 'up';
    await monitor.checkNow();
    expect(await db.systemIncident.count({ where: { component: 'ai', resolvedAt: null } })).toBe(0);
    expect(
      (await db.notification.findMany({ where: { type: 'monitoring.recovered' } })).map(
        (n) => n.titleEn,
      ),
    ).toContain('The AI assistant is working again');
  });

  it('the worker counts as up while its heartbeat is fresh', async () => {
    await db.systemHeartbeat.upsert({
      where: { name: 'worker' },
      create: { name: 'worker', beatAt: new Date() },
      update: { beatAt: new Date() },
    });
    const now = await monitor.checkNow();
    expect(now.find((c) => c.key === 'worker')?.status).toBe('UP');
    expect(
      await db.systemIncident.count({ where: { component: 'worker', resolvedAt: null } }),
    ).toBe(0);
  });

  it('errors are grouped like issues, announced once, resolved and reopened', async () => {
    const err = {
      source: 'WEB',
      message: 'Cannot read properties of undefined (reading "lines") at order 1234',
      location: '/app/orders/1234',
    };
    await request(app).post('/api/v1/monitoring/client-errors').send(err).expect(204);
    await request(app)
      .post('/api/v1/monitoring/client-errors')
      .send({ ...err, message: err.message.replace('1234', '987'), location: '/app/orders/987' })
      .expect(204);
    const issues = await db.systemError.findMany();
    expect(issues).toHaveLength(1); // ids in the message and the page do not split it
    expect(issues[0]!.count).toBe(2);
    expect(await db.notification.count({ where: { type: 'monitoring.error' } })).toBe(1);

    const o = (await request(app).get('/api/v1/monitoring').set(as('admin')).expect(200)).body.data;
    expect(o.errors[0]).toMatchObject({ source: 'WEB', count: 2 });
    expect(o.errorsLastHour).toBe(1);

    await request(app)
      .post(`/api/v1/monitoring/errors/${issues[0]!.id}/resolve`)
      .set(as('admin'))
      .expect(200);
    await request(app).post('/api/v1/monitoring/client-errors').send(err).expect(204);
    const again = await db.systemError.findUniqueOrThrow({ where: { id: issues[0]!.id } });
    expect(again.resolvedAt).toBeNull();
    expect(again.count).toBe(3);
  });

  it('fingerprints keep different errors apart', () => {
    const a = fingerprintOf({ source: 'API', message: 'Timeout', location: 'GET /orders' });
    expect(a).toBe(fingerprintOf({ source: 'API', message: 'Timeout', location: 'GET /orders' }));
    expect(a).not.toBe(
      fingerprintOf({ source: 'API', message: 'Timeout', location: 'GET /crates' }),
    );
    expect(a).not.toBe(
      fingerprintOf({ source: 'WEB', message: 'Timeout', location: 'GET /orders' }),
    );
  });

  it('the worker notices the API down after two failed checks, and says when it is back', async () => {
    sent.length = 0;
    let apiUp = false;
    const w = workerMonitoring({
      db,
      push,
      logger: silent,
      apiHealthUrl: 'http://api.test/health/ready',
      fetch: (async () => {
        if (!apiUp) throw new Error('connect ECONNREFUSED 127.0.0.1:4000');
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
      beatEveryMs: 3_600_000,
      watchEveryMs: 3_600_000,
    });
    await w.watchNow();
    expect(await db.systemIncident.count({ where: { component: 'api', resolvedAt: null } })).toBe(
      0,
    );
    await w.watchNow();
    expect(await db.systemIncident.count({ where: { component: 'api', resolvedAt: null } })).toBe(
      1,
    );
    expect(sent.some((m) => m.title === 'The API is down')).toBe(true);
    apiUp = true;
    await w.watchNow();
    expect(await db.systemIncident.count({ where: { component: 'api', resolvedAt: null } })).toBe(
      0,
    );
    expect(sent.some((m) => m.title === 'The API is working again')).toBe(true);
    w.stop();
  });

  it('a client may not flood the error endpoint', async () => {
    let last = 204;
    for (let i = 0; i < 35 && last !== 429; i++)
      last = (
        await request(app)
          .post('/api/v1/monitoring/client-errors')
          .send({ source: 'MOBILE', message: `flood ${i}` })
      ).status;
    expect(last).toBe(429);
  });
});

/**
 * Roles and permissions on the API (milestone 3.3):
 * - every route declares who may call it, and nothing is mounted undeclared;
 * - the permission matrix: every built-in role against every protected
 *   endpoint (403 exactly when the role lacks the permission);
 * - the administration rules (users, roles, settings, audit log).
 */
import { generateKeyPairSync } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYSTEM_ROLE_PERMISSIONS, type Permission } from '@dms/contracts';
import { resetDb } from '../../../test/reset';
import { createApp } from '../../app';
import type { Env } from '../../config/env';
import { createDb, type Db } from '../../core/db';
import type { RouteDeclaration } from '../../core/http/routes';
import { memoryRateStore } from '../../core/rate-limit';
import { buildAuthDeps } from '../auth/deps';
import { noPrincipalCache } from '../auth/principal-cache';
import type { AuthDeps } from '../auth/routes';
import { startSession } from '../auth/sessions';

const url = process.env.TEST_DATABASE_URL;
/** Routes for distributors only (their own catalogue): staff get 403 whatever their permissions. */
/** Endpoints for one kind of user only: others are refused even with the permission. */
const DISTRIBUTOR_ONLY = new Set([
  'GET /catalogue',
  'GET /orders/slots',
  'POST /orders',
  'GET /orders/:id/repeat-cart',
  'POST /orders/:id/submit',
  'POST /orders/:id/accept',
  'POST /orders/:id/cancel',
  'DELETE /orders/:id',
  'GET /accounts/me',
  'POST /payments/intents',
  'GET /payments/options/:orderId',
  'POST /payments/credit',
  'GET /dashboard/distributor',
  'POST /crates/returns',
  'POST /crates/issues',
]);
const STAFF_ONLY = new Set([
  'GET /orders/demand-sheet',
  'GET /orders/:id/catalogue',
  'POST /orders/on-behalf',
  'POST /orders/:id/accept-on-behalf',
  'PUT /orders/:id/delivered-quantities',
  'GET /accounts/overview',
  'GET /accounts',
  'GET /accounts/:id',
  'POST /orders/:id/payment-request',
]);

/** A request to a declared route, with its :id filled in. */
function call(app: ReturnType<typeof createApp>, r: RouteDeclaration, id: string) {
  const agent = request(app);
  return agent[r.method](`/api/v1${r.path.replace(/:id/g, id)}`);
}

/** Live streams (DEC-070) stay open: open one, read its status, hang up. */
const STREAMS = new Set(['POST /monitoring/stream']);
async function streamStatus(app: ReturnType<typeof createApp>, r: RouteDeclaration, token: string) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const stop = new AbortController();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1${r.path}`, {
      method: r.method.toUpperCase(),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: stop.signal,
    });
    return res.status;
  } finally {
    stop.abort();
    server.closeAllConnections();
    server.close();
  }
}

async function build(db: Db) {
  const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
  const env = {
    NODE_ENV: 'test',
    CORS_ORIGINS: [],
    JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
    JWT_KEY_ID: 'test-1',
  } as unknown as Env;
  const logger = pino({ level: 'silent' });
  const sms = { sendOtp: async () => {} };
  const auth = await buildAuthDeps(env, db, logger, memoryRateStore(), sms, noPrincipalCache);
  return { app: createApp({ env, logger, auth }), auth };
}

describe('every route declares who may call it', () => {
  it('has a declaration for each mounted route, and refuses callers without a token', async () => {
    // No database query happens here: unauthenticated calls stop at the guard.
    const db = createDb('mysql://u:p@127.0.0.1:1/none', 1);
    const { app } = await build(db);
    const routes = app.locals.routes as RouteDeclaration[];
    expect(routes.length).toBeGreaterThan(20);
    for (const r of routes)
      expect(r.access === 'public' || r.access === 'signed-in' || r.access.length > 0).toBe(true);
    for (const r of routes.filter((x) => x.access !== 'public')) {
      const res = await call(app, r, '1').send({});
      expect(res.status, `${r.method.toUpperCase()} ${r.path}`).toBe(401);
    }
    await db.$disconnect();
  });
});

describe.skipIf(!url)('permissions on the API (USER_ROLES.md, the permission matrix)', () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let auth: AuthDeps;
  const tokens = new Map<string, string>();
  const ids = new Map<string, number>();

  async function sessionFor(userId: number) {
    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    const s = await startSession(
      db,
      auth.keys,
      user,
      { deviceUid: `matrix-${userId}`, platform: 'WEB' },
      { ip: '127.0.0.1', userAgent: 'test', requestId: 'test' },
      'test',
    );
    return s.accessToken;
  }

  beforeAll(async () => {
    db = createDb(url!, 3);
    ({ app, auth } = await build(db));
    await resetDb(db);
    await db.route.create({ data: { id: 1, code: 'AYD-01', nameEn: 'Ayodhya - 01' } });
    // Settings as the seed leaves them (another suite may have changed the code limits).
    await db.appSetting.update({
      where: { key: 'otp' },
      data: {
        value: { ttlSeconds: 300, resendAfterSeconds: 30, maxSendsPerHour: 5, maxAttempts: 5 },
      },
    });
    await db.distributor.create({
      data: {
        id: 1,
        code: 'SD10001',
        firmName: 'Test Traders',
        ownerName: 'Owner',
        mobile: '+919800000100',
        addressLine1: 'Road',
        city: 'Ayodhya',
        district: 'Ayodhya',
        state: 'Uttar Pradesh',
        pincode: '224001',
        status: 'ACTIVE',
      },
    });
    let n = 0;
    for (const code of Object.keys(SYSTEM_ROLE_PERMISSIONS)) {
      n += 1;
      const role = await db.role.findUniqueOrThrow({ where: { code } });
      const u = await db.user.create({
        data: {
          userType: code === 'DISTRIBUTOR' ? 'DISTRIBUTOR' : 'STAFF',
          distributorId: code === 'DISTRIBUTOR' ? 1 : null,
          fullName: `${code} user`,
          mobile: `+9198000002${String(n).padStart(2, '0')}`,
          email: code === 'DISTRIBUTOR' ? null : `${code.toLowerCase()}@test.in`,
          roles: { create: { roleId: role.id } },
        },
      });
      ids.set(code, u.id);
      tokens.set(code, await sessionFor(u.id));
    }
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it('allows each endpoint exactly to the roles with its permission', async () => {
    const routes = (app.locals.routes as RouteDeclaration[]).filter(
      (r): r is RouteDeclaration & { access: readonly Permission[] } => Array.isArray(r.access),
    );
    const checked: string[] = [];
    for (const r of routes)
      for (const [role, token] of tokens) {
        const allowed = r.access.every((p) =>
          (
            SYSTEM_ROLE_PERMISSIONS[
              role as keyof typeof SYSTEM_ROLE_PERMISSIONS
            ] as readonly string[]
          ).includes(p),
        );
        // A missing id, so an allowed call changes nothing (404 or 400), never 403.
        const key = `${r.method.toUpperCase()} ${r.path}`;
        const res = STREAMS.has(key)
          ? { status: await streamStatus(app, r, token) }
          : await call(app, r, '999999').set('Authorization', `Bearer ${token}`).send({});
        const label = `${role} ${r.method.toUpperCase()} ${r.path} → ${res.status}`;
        const wrongKind =
          (DISTRIBUTOR_ONLY.has(key) && role !== 'DISTRIBUTOR') ||
          (STAFF_ONLY.has(key) && role === 'DISTRIBUTOR');
        if (allowed && wrongKind) {
          expect(res.status, label).toBe(403);
          checked.push(label);
          continue;
        }
        if (allowed) expect(res.status, label).not.toBe(403);
        else expect(res.status, label).toBe(403);
        checked.push(label);
      }
    expect(checked.length).toBeGreaterThanOrEqual(routes.length * 6);
    // About a thousand requests: give it time on a slow machine.
  }, 180_000);

  it('narrows an admin to the sidebar pages chosen for them (DEC-063)', async () => {
    const ops = ids.get('OPS_STAFF')!;
    await db.user.update({ where: { id: ops }, data: { pageAccess: ['dashboard'] } });
    const me = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokens.get('OPS_STAFF')}`);
    expect(me.body.data.pages).toEqual(['dashboard']);
    expect(me.body.data.permissions).not.toContain('orders.view');
    await db.user.update({ where: { id: ops }, data: { pageAccess: undefined } });
    await db.$executeRaw`UPDATE users SET page_access = NULL WHERE id = ${ops}`;
  });

  describe('administration', () => {
    const as = (role: string) => ({ Authorization: `Bearer ${tokens.get(role)}` });
    const roleId = async (code: string) =>
      (await db.role.findUniqueOrThrow({ where: { code } })).id;
    const newUser = async (overrides: Record<string, unknown> = {}) => ({
      fullName: 'New Staff',
      mobile: '9800000301',
      email: 'new.staff@test.in',
      roleIds: [await roleId('OPS_STAFF')],
      routeIds: [1],
      twoFactorEnabled: false,
      ...overrides,
    });

    it('creates a staff user, refuses a duplicate, and lists with filters', async () => {
      const created = await request(app)
        .post('/api/v1/users')
        .set(as('ADMIN'))
        .send(await newUser());
      expect(created.status).toBe(201);
      expect(created.body.data).toMatchObject({
        fullName: 'New Staff',
        mobile: '+919800000301',
        email: 'new.staff@test.in',
        status: 'ACTIVE',
        roles: [{ code: 'OPS_STAFF' }],
        routeIds: [1],
        pages: null,
      });
      const dup = await request(app)
        .post('/api/v1/users')
        .set(as('ADMIN'))
        .send(await newUser({ mobile: '9800000302', email: 'NEW.STAFF@test.in' }));
      expect(dup.status).toBe(409);
      expect(dup.body.error.details.fields[0]).toEqual({
        path: 'email',
        code: 'validation.duplicate',
      });
      const list = await request(app)
        .get('/api/v1/users')
        .query({ q: 'New St', status: 'ACTIVE', pageSize: 5 })
        .set(as('ADMIN'));
      expect(list.body.meta).toMatchObject({ page: 1, pageSize: 5, total: 1 });
      expect(list.body.data[0].email).toBe('new.staff@test.in');
      const audit = await db.auditLog.count({
        where: { action: 'user.create', entityId: String(created.body.data.id) },
      });
      expect(audit).toBe(1);
    });

    it('keeps Super Admins out of an Admin’s reach and prevents self lock-out', async () => {
      const superMaker = await request(app)
        .post('/api/v1/users')
        .set(as('ADMIN'))
        .send(
          await newUser({
            mobile: '9800000303',
            email: 's@test.in',
            roleIds: [await roleId('SUPER_ADMIN')],
          }),
        );
      expect(superMaker.status).toBe(403);
      const onSuper = await request(app)
        .patch(`/api/v1/users/${ids.get('SUPER_ADMIN')}/status`)
        .set(as('ADMIN'))
        .send({ status: 'INACTIVE' });
      expect(onSuper.status).toBe(403);
      const self = await request(app)
        .patch(`/api/v1/users/${ids.get('ADMIN')}`)
        .set(as('ADMIN'))
        .send(
          await newUser({
            fullName: 'ADMIN user',
            mobile: '9800000202',
            email: 'admin@test.in',
            roleIds: [await roleId('REPORTING')],
          }),
        );
      expect(self.status).toBe(400);
      expect(self.body.error.details.fields[0].code).toBe('validation.role.selfLockout');
      const ownPages = await request(app)
        .put(`/api/v1/users/${ids.get('ADMIN')}/pages`)
        .set(as('ADMIN'))
        .send({ pages: ['dashboard'] });
      expect(ownPages.body.error.details.fields[0].code).toBe('validation.pages.self');
    });

    it('deactivating a user ends their sessions at once', async () => {
      const target = ids.get('REPORTING')!;
      const before = await request(app).get('/api/v1/auth/me').set(as('REPORTING'));
      expect(before.status).toBe(200);
      const off = await request(app)
        .patch(`/api/v1/users/${target}/status`)
        .set(as('ADMIN'))
        .send({ status: 'INACTIVE' });
      expect(off.status).toBe(200);
      expect(off.body.data.status).toBe('INACTIVE');
      expect((await request(app).get('/api/v1/auth/me').set(as('REPORTING'))).status).toBe(401);
      await request(app)
        .patch(`/api/v1/users/${target}/status`)
        .set(as('ADMIN'))
        .send({ status: 'ACTIVE' });
      tokens.set('REPORTING', await sessionFor(target));
    });

    it('manages custom roles; built-in roles are read-only; a role in use stays', async () => {
      const made = await request(app)
        .post('/api/v1/roles')
        .set(as('SUPER_ADMIN'))
        .send({
          code: 'STOCK_CLERK',
          nameEn: 'Stock clerk',
          nameHi: 'स्टॉक क्लर्क',
          permissions: ['grn.view', 'stock.view'],
        });
      expect(made.status).toBe(201);
      expect(made.body.data).toMatchObject({
        code: 'STOCK_CLERK',
        isSystem: false,
        permissions: ['grn.view', 'stock.view'],
        userCount: 0,
      });
      const edit = await request(app)
        .patch(`/api/v1/roles/${made.body.data.id}`)
        .set(as('SUPER_ADMIN'))
        .send({
          code: 'STOCK_CLERK',
          nameEn: 'Stock clerk',
          nameHi: 'स्टॉक क्लर्क',
          permissions: ['grn.view', 'grn.create', 'stock.view'],
        });
      expect(edit.body.data.permissions).toEqual(['grn.view', 'grn.create', 'stock.view']);
      const system = await request(app)
        .patch(`/api/v1/roles/${await roleId('ADMIN')}`)
        .set(as('SUPER_ADMIN'))
        .send({ code: 'ADMIN', nameEn: 'X', nameHi: 'X', permissions: ['grn.view'] });
      expect(system.status).toBe(409);
      await db.userRole.create({
        data: { userId: ids.get('DISPATCHER')!, roleId: made.body.data.id },
      });
      const inUse = await request(app)
        .delete(`/api/v1/roles/${made.body.data.id}`)
        .set(as('SUPER_ADMIN'));
      expect(inUse.body.error.details).toEqual({ reason: 'ROLE_IN_USE' });
      await db.userRole.delete({
        where: { userId_roleId: { userId: ids.get('DISPATCHER')!, roleId: made.body.data.id } },
      });
      expect(
        (await request(app).delete(`/api/v1/roles/${made.body.data.id}`).set(as('SUPER_ADMIN')))
          .status,
      ).toBe(200);
      const perms = await request(app).get('/api/v1/permissions').set(as('SUPER_ADMIN'));
      expect(perms.body.data).toContainEqual({ code: 'assistant.use', module: 'assistant' });
    });

    it('reads and saves settings, and lists the audit log newest first', async () => {
      const got = await request(app).get('/api/v1/settings').set(as('SUPER_ADMIN'));
      expect(got.status).toBe(200);
      const next = { ...got.body.data, crates: { ...got.body.data.crates, backdateDays: 5 } };
      const saved = await request(app).put('/api/v1/settings').set(as('SUPER_ADMIN')).send(next);
      expect(saved.body.data.crates.backdateDays).toBe(5);
      const bad = await request(app)
        .put('/api/v1/settings')
        .set(as('SUPER_ADMIN'))
        .send({ ...next, otp: { ...next.otp, ttlSeconds: 5 } });
      expect(bad.status).toBe(400);
      const log = await request(app)
        .get('/api/v1/audit-logs')
        .query({ action: 'settings.' })
        .set(as('SUPER_ADMIN'));
      expect(log.body.data[0]).toMatchObject({ action: 'settings.update', entityType: 'settings' });
      expect(log.body.data[0].after.crates.backdateDays).toBe(5);
      // Put the setting back.
      await request(app).put('/api/v1/settings').set(as('SUPER_ADMIN')).send(got.body.data);
    });
  });
});

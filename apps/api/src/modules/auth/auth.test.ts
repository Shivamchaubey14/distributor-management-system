/**
 * Sign-in and sessions against a real MySQL test database (milestone 3.2):
 * FR-AUTH-01 to 11 and NFR-SEC-04, as REQUIREMENTS.md §… lists for tests.
 */
import { generateKeyPairSync } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '../../../test/reset';
import { createApp } from '../../app';
import type { Env } from '../../config/env';
import { createDb, type Db } from '../../core/db';
import { memoryRateStore } from '../../core/rate-limit';
import { buildAuthDeps } from './deps';
import type { SmsSender } from './otp';
import { noPrincipalCache } from './principal-cache';

const url = process.env.TEST_DATABASE_URL;
const PASSWORD = 'Test@123456';
const DISTRIBUTOR_MOBILE = '+919800000001';
const NEW_MOBILE = '+919800000099';
const STAFF = { email: 'ops.test@shwetdhara.test', mobile: '+919800000010' };
const STAFF_2FA = { email: 'super.test@shwetdhara.test', mobile: '+919800000011' };
const web = { deviceUid: 'web-test-device-1', platform: 'WEB' as const, deviceName: 'Edge' };
const phone = {
  deviceUid: 'phone-test-device-1',
  platform: 'ANDROID' as const,
  deviceName: 'Pixel',
};

describe.skipIf(!url)('sign-in and sessions (FR-AUTH, NFR-SEC-04)', () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  const sent: { mobile: string; code: string; purpose: string }[] = [];
  const sms: SmsSender = {
    async sendOtp(mobile, code, purpose) {
      sent.push({ mobile, code, purpose });
    },
  };
  const lastCode = (mobile: string) => [...sent].reverse().find((s) => s.mobile === mobile)!.code;
  const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

  async function build() {
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    const env = {
      NODE_ENV: 'test',
      CORS_ORIGINS: ['http://localhost:5173'],
      JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
      JWT_KEY_ID: 'test-1',
    } as unknown as Env;
    const logger = pino({ level: 'silent' });
    // A fresh rate store per test, so one test's limits do not leak into the next.
    const auth = await buildAuthDeps(env, db, logger, memoryRateStore(), sms, noPrincipalCache);
    app = createApp({ env, logger, auth });
  }

  beforeAll(async () => {
    db = createDb(url!, 3);
    // Fixtures (the system seed already ran: roles, permissions, settings).
    await resetDb(db);
    await db.appSetting.update({
      where: { key: 'otp' },
      data: {
        value: { ttlSeconds: 300, resendAfterSeconds: 0, maxSendsPerHour: 5, maxAttempts: 5 },
      },
    });
    const role = async (code: string) => (await db.role.findUniqueOrThrow({ where: { code } })).id;
    const passwordHash = await hash(PASSWORD);
    await db.distributor.create({
      data: {
        id: 1,
        code: 'SD10001',
        firmName: 'Test Traders',
        ownerName: 'Test Owner',
        mobile: DISTRIBUTOR_MOBILE,
        addressLine1: 'Main road',
        city: 'Ayodhya',
        district: 'Ayodhya',
        state: 'Uttar Pradesh',
        pincode: '224001',
        status: 'ACTIVE',
      },
    });
    await db.user.create({
      data: {
        id: 1,
        userType: 'DISTRIBUTOR',
        distributorId: 1,
        fullName: 'Test Owner',
        mobile: DISTRIBUTOR_MOBILE,
        roles: { create: { roleId: await role('DISTRIBUTOR') } },
      },
    });
    await db.user.create({
      data: {
        id: 2,
        userType: 'STAFF',
        fullName: 'Ops Tester',
        email: STAFF.email,
        mobile: STAFF.mobile,
        passwordHash,
        roles: { create: { roleId: await role('OPS_STAFF') } },
      },
    });
    await db.user.create({
      data: {
        id: 3,
        userType: 'STAFF',
        fullName: 'Super Tester',
        email: STAFF_2FA.email,
        mobile: STAFF_2FA.mobile,
        passwordHash,
        twoFactorEnabled: true,
        roles: { create: { roleId: await role('SUPER_ADMIN') } },
      },
    });
  });

  beforeEach(async () => {
    await db.user.updateMany({ data: { status: 'ACTIVE' } });
    await db.otpVerification.deleteMany();
    sent.length = 0;
    await build();
  });

  afterAll(async () => {
    // Back to the defaults (the resend wait of 0 s above is for testing only).
    await db?.appSetting.update({
      where: { key: 'otp' },
      data: {
        value: { ttlSeconds: 300, resendAfterSeconds: 30, maxSendsPerHour: 5, maxAttempts: 5 },
      },
    });
    await db?.$disconnect();
  });

  const login = (body: object) => request(app).post('/api/v1/auth/login').send(body);
  const me = (token: string) =>
    request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
  const cookieFrom = (res: request.Response) =>
    ([res.headers['set-cookie']].flat().find((c) => c?.startsWith('dms_rt=')) ?? '').split(';')[0]!;

  it('answers every OTP request the same, registered or not (FR-AUTH-03)', async () => {
    const a = await request(app).post('/api/v1/auth/otp/request').send({ mobile: '9800000001' });
    const b = await request(app).post('/api/v1/auth/otp/request').send({ mobile: '9800000099' });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body).toEqual(b.body);
    expect(a.body.data).toEqual({ resendAfterSeconds: 0, expiresInSeconds: 300 });
    // Stored hashed, never the code itself (FR-AUTH-02).
    const row = await db.otpVerification.findFirstOrThrow({
      where: { mobile: DISTRIBUTOR_MOBILE },
    });
    expect(row.codeHash).not.toContain(lastCode(DISTRIBUTOR_MOBILE));
  });

  it('limits OTP sends to 5 per number per hour (FR-AUTH-02)', async () => {
    for (let i = 0; i < 5; i += 1)
      expect(
        (await request(app).post('/api/v1/auth/otp/request').send({ mobile: '9800000001' })).status,
      ).toBe(200);
    const sixth = await request(app)
      .post('/api/v1/auth/otp/request')
      .send({ mobile: '9800000001' });
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe('OTP_SEND_LIMIT');
    expect(Number(sixth.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('allows 5 tries per code, then voids it', async () => {
    await request(app).post('/api/v1/auth/otp/request').send({ mobile: '9800000001' });
    const code = lastCode(DISTRIBUTOR_MOBILE);
    const verify = (c: string) =>
      request(app)
        .post('/api/v1/auth/otp/verify')
        .send({ mobile: '9800000001', code: c, device: phone });
    const first = await verify(wrong(code));
    expect(first.status).toBe(401);
    expect(first.body.error).toMatchObject({ code: 'OTP_INVALID', details: { attemptsLeft: 4 } });
    for (let i = 0; i < 3; i += 1) await verify(wrong(code));
    expect((await verify(wrong(code))).body.error.code).toBe('OTP_ATTEMPTS_EXCEEDED');
    // Even the right code no longer works.
    expect((await verify(code)).body.error.code).toBe('OTP_EXPIRED');
  });

  it('signs a distributor in on the phone, with the refresh token in the body', async () => {
    await request(app).post('/api/v1/auth/otp/request').send({ mobile: '9800000001' });
    const res = await request(app)
      .post('/api/v1/auth/otp/verify')
      .send({ mobile: '9800000001', code: lastCode(DISTRIBUTOR_MOBILE), device: phone });
    expect(res.status).toBe(200);
    expect(res.body.data.kind).toBe('session');
    expect(res.body.data.tokens.refreshToken).toEqual(expect.any(String));
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.body.data.principal).toMatchObject({
      userId: 1,
      userType: 'DISTRIBUTOR',
      distributor: { id: 1, code: 'SD10001', status: 'ACTIVE' },
    });
    expect(res.body.data.principal.permissions).toContain('orders.create');
    // The refresh token is stored only as a hash, bound to the device.
    const stored = await db.refreshToken.findFirstOrThrow({
      where: { userId: 1 },
      include: { device: true },
    });
    expect(stored.tokenHash).not.toBe(res.body.data.tokens.refreshToken);
    expect(stored.device?.deviceUid).toBe(phone.deviceUid);
    // The phone refreshes with the token in the body and gets a new one back.
    const next = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: res.body.data.tokens.refreshToken });
    expect(next.status).toBe(200);
    expect(next.body.data.refreshToken).toEqual(expect.any(String));
    expect(next.body.data.refreshToken).not.toBe(res.body.data.tokens.refreshToken);
  });

  it('gives a new number a registration token instead of a session', async () => {
    await request(app).post('/api/v1/auth/otp/request').send({ mobile: '9800000099' });
    const res = await request(app)
      .post('/api/v1/auth/otp/verify')
      .send({ mobile: '9800000099', code: lastCode(NEW_MOBILE), device: phone });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ kind: 'registration', registrationToken: expect.any(String) });
    // A registration token is not an access token.
    expect((await me(res.body.data.registrationToken)).status).toBe(401);
  });

  it('refuses a wrong password or an unknown login the same way', async () => {
    const bad = await login({ login: STAFF.email, password: 'Wrong@12345', device: web });
    const unknown = await login({
      login: 'nobody@shwetdhara.test',
      password: PASSWORD,
      device: web,
    });
    expect(bad.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(bad.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('signs staff in on the web with an httpOnly cookie; refresh rotates; reuse ends the session (FR-AUTH-05)', async () => {
    const started = new Date();
    const res = await login({ login: STAFF.email.toUpperCase(), password: PASSWORD, device: web });
    expect(res.status).toBe(200);
    expect(res.body.data.tokens.refreshToken).toBeUndefined();
    const setCookie = [res.headers['set-cookie']].flat().join(';');
    expect(setCookie).toMatch(/dms_rt=.+HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);
    expect(setCookie).toMatch(/Path=\/api\/v1\/auth/);
    const access = res.body.data.tokens.accessToken;
    const principal = (await me(access)).body.data;
    expect(principal).toMatchObject({ userId: 2, roles: ['OPS_STAFF'], routeIds: [] });
    expect(principal.permissions).toContain('orders.confirm');
    expect(principal.permissions).not.toContain('users.manage');

    const cookie = cookieFrom(res);
    // The cookie alone is not enough: the custom header is required (CSRF).
    expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie)).status).toBe(
      401,
    );
    const rotated = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'dms');
    expect(rotated.status).toBe(200);
    expect(rotated.body.data.accessToken).toEqual(expect.any(String));
    const newCookie = cookieFrom(rotated);
    expect(newCookie).not.toBe(cookie);

    // The spent cookie comes back: the whole session ends, the new token too.
    const reuse = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'dms');
    expect(reuse.status).toBe(401);
    const after = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', newCookie)
      .set('X-Requested-With', 'dms');
    expect(after.status).toBe(401);
    expect((await me(access)).status).toBe(401);
    // The audit log is append-only, so count only this test's entry.
    expect(
      await db.auditLog.count({
        where: { action: 'auth.refresh_reuse', entityId: '2', createdAt: { gte: started } },
      }),
    ).toBe(1);
  });

  it('asks for a code when two-factor is on, then signs in', async () => {
    const first = await login({ login: STAFF_2FA.mobile, password: PASSWORD, device: web });
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ kind: 'secondFactor', maskedMobile: '•••••00011' });
    const wrongCode = await request(app)
      .post('/api/v1/auth/login/2fa')
      .send({ challengeId: first.body.data.challengeId, code: wrong(lastCode(STAFF_2FA.mobile)) });
    expect(wrongCode.body.error.code).toBe('OTP_INVALID');
    const ok = await request(app)
      .post('/api/v1/auth/login/2fa')
      .send({ challengeId: first.body.data.challengeId, code: lastCode(STAFF_2FA.mobile) });
    expect(ok.status).toBe(200);
    expect(ok.body.data.principal.roles).toEqual(['SUPER_ADMIN']);
  });

  it('logout ends the session at once (FR-AUTH-10)', async () => {
    const res = await login({ login: STAFF.email, password: PASSWORD, device: web });
    const access = res.body.data.tokens.accessToken;
    expect((await me(access)).status).toBe(200);
    const out = await request(app).post('/api/v1/auth/logout').set('Cookie', cookieFrom(res));
    expect(out.status).toBe(200);
    expect([out.headers['set-cookie']].flat().join(';')).toMatch(/dms_rt=;/);
    expect((await me(access)).status).toBe(401);
  });

  it('keeps inactive accounts out and cuts off their sessions (FR-AUTH-11)', async () => {
    const res = await login({ login: STAFF.email, password: PASSWORD, device: web });
    const access = res.body.data.tokens.accessToken;
    await db.user.update({ where: { id: 2 }, data: { status: 'INACTIVE' } });
    expect((await me(access)).body.error.code).toBe('ACCOUNT_INACTIVE');
    const again = await login({ login: STAFF.email, password: PASSWORD, device: web });
    expect(again.status).toBe(403);
    expect(again.body.error.code).toBe('ACCOUNT_INACTIVE');
    const refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookieFrom(res))
      .set('X-Requested-With', 'dms');
    expect(refresh.body.error.code).toBe('ACCOUNT_INACTIVE');
  });

  it('limits sign-in attempts to 10 per 15 minutes (NFR-SEC-04)', async () => {
    for (let i = 0; i < 10; i += 1)
      await login({ login: STAFF.email, password: 'Wrong@12345', device: web });
    const eleventh = await login({ login: STAFF.email, password: PASSWORD, device: web });
    expect(eleventh.status).toBe(429);
    expect(eleventh.body.error.code).toBe('RATE_LIMITED');
    expect(Number(eleventh.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('resets a forgotten password by a code and ends old sessions (FR-AUTH-07)', async () => {
    const old = await login({ login: STAFF.email, password: PASSWORD, device: web });
    // The same answer for an unknown login.
    const unknown = await request(app)
      .post('/api/v1/auth/password/forgot')
      .send({ login: 'x@y.in' });
    const known = await request(app)
      .post('/api/v1/auth/password/forgot')
      .send({ login: STAFF.email });
    expect(unknown.body).toEqual(known.body);
    const reset = await request(app)
      .post('/api/v1/auth/password/reset')
      .send({
        login: STAFF.email,
        code: lastCode(STAFF.mobile),
        newPassword: 'NewPass12345',
        confirmPassword: 'NewPass12345',
      });
    expect(reset.status).toBe(200);
    expect((await me(old.body.data.tokens.accessToken)).status).toBe(401);
    expect(
      (await login({ login: STAFF.email, password: 'NewPass12345', device: web })).status,
    ).toBe(200);
    // Put the fixture back.
    await db.user.update({ where: { id: 2 }, data: { passwordHash: await hash(PASSWORD) } });
  });

  it('lists devices and revokes one (FR-AUTH-09)', async () => {
    const a = await login({ login: STAFF.email, password: PASSWORD, device: web });
    const b = await login({
      login: STAFF.email,
      password: PASSWORD,
      device: { ...web, deviceUid: 'web-test-device-2', deviceName: 'Laptop' },
    });
    const list = await request(app)
      .get('/api/v1/auth/devices')
      .set('Authorization', `Bearer ${a.body.data.tokens.accessToken}`);
    expect(list.status).toBe(200);
    const laptop = list.body.data.find((d: { deviceName: string }) => d.deviceName === 'Laptop');
    expect(list.body.data.find((d: { current: boolean }) => d.current).deviceName).toBe('Edge');
    const del = await request(app)
      .delete(`/api/v1/auth/devices/${laptop.id}`)
      .set('Authorization', `Bearer ${a.body.data.tokens.accessToken}`);
    expect(del.status).toBe(200);
    expect((await me(b.body.data.tokens.accessToken)).status).toBe(401);
    expect((await me(a.body.data.tokens.accessToken)).status).toBe(200);
  });

  it('serves the public configuration', async () => {
    const res = await request(app).get('/api/v1/config/public');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ languages: ['en', 'hi'], otp: { length: 6 } });
    expect(res.body.data.documentTypes.length).toBeGreaterThan(0);
  });
});

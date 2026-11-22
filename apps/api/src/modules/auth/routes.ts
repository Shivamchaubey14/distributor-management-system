/**
 * /auth and /config/public (API_SPECIFICATION §2, milestone 3.2), with the
 * behaviour the clients already rely on from the Phase 2 demo:
 * - distributors: OTP request (same answer for every number, FR-AUTH-03) and
 *   verify, which starts a session or, for a new number, returns a
 *   registration token;
 * - staff: email or mobile plus password, then a code to the mobile when
 *   two-factor is on; forgot / reset / change password;
 * - refresh with rotation, logout, the principal, preferences, devices.
 * The web keeps the refresh token in an httpOnly cookie (refresh needs the
 * X-Requested-With header); the phone gets it in the body.
 */
import { createHash } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { Router, type Request, type Response } from 'express';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  otpRequestSchema,
  otpVerifySchema,
  preferencesSchema,
  pushTokenSchema,
  refreshRequestSchema,
  resetPasswordSchema,
  staffLoginSchema,
  staffSecondFactorSchema,
  deviceInfoSchema,
  type DeviceInfo,
} from '@dms/contracts';
import { normaliseIndianMobile } from '@dms/domain';
import { audit, requestOrigin } from '../../core/audit';
import type { FieldKey } from '../../core/crypto';
import type { Db } from '../../core/db';
import type { Kv } from '../../core/kv';
import type { FileStore } from '../../core/storage';
import { AppError, invalidFields, notFound, unauthenticated } from '../../core/http/errors';
import { ok } from '../../core/http/respond';
import { defineRoutes, type RouteDeclaration } from '../../core/http/routes';
import { limit, type RateStore } from '../../core/rate-limit';
import { authenticate, principalOf } from './middleware';
import { otpPolicy, sendOtp, verifyOtp, type OtpDeps } from './otp';
import { loadPrincipal, publicPrincipal } from './principal';
import type { PrincipalCache } from './principal-cache';
import {
  revokeFamily,
  revokeUserSessions,
  rotate,
  startSession,
  type IssuedSession,
} from './sessions';
import { hashToken, REFRESH_TTL_MS, signPurpose, verifyPurpose, type TokenKeys } from './tokens';

export interface AuthDeps {
  db: Db;
  keys: TokenKeys;
  rates: RateStore;
  otp: OtpDeps;
  /** Uploaded files (product photos). */
  files: FileStore;
  /** Private files (distributor documents); never served directly. */
  privateFiles: FileStore;
  /** The key for bank account numbers (ADR-11); null when not configured. */
  fieldKey: FieldKey | null;
  /** The folder behind the local file store (served at /api/v1/files). */
  filesDir: string;
  /** Short-lived shared values (e.g. a price import waiting for Apply). */
  kv: Kv;
  /** The 60 s principal cache (USER_ROLES §6). */
  principals: PrincipalCache;
  /** Secure cookies (HTTPS); off for local http development. */
  cookieSecure: boolean;
}

export const REFRESH_COOKIE = 'dms_rt';
/** The cookie goes only to the auth endpoints (refresh and logout). */
const COOKIE_PATH = '/api/v1/auth';
const MINUTE = 60_000;

function cookieOf(req: Request, name: string): string | null {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** An argon2 hash of nothing in particular: checked when the login is unknown, so timing reveals nothing. */
let dummyHash: Promise<string> | null = null;
const dummy = () => (dummyHash ??= hash('not-a-real-password-0'));

/** Rate-limit keys never hold the raw login. */
const keyOf = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32);

export function authRouter(deps: AuthDeps): { router: Router; routes: RouteDeclaration[] } {
  const { db, keys, rates } = deps;
  const requireAuth = authenticate(db, keys, deps.principals);
  const router = defineRoutes('/auth', requireAuth);

  /** The session in the response: cookie for the web, body for the phone. */
  function sendSession(
    res: Response,
    s: IssuedSession,
    principal: unknown,
    { kind = true, web = s.platform === 'WEB' }: { kind?: boolean; web?: boolean } = {},
  ) {
    if (web)
      res.cookie(REFRESH_COOKIE, s.refreshToken, {
        httpOnly: true,
        secure: deps.cookieSecure,
        sameSite: 'strict',
        path: COOKIE_PATH,
        maxAge: REFRESH_TTL_MS,
      });
    const tokens = {
      accessToken: s.accessToken,
      accessTokenExpiresAt: s.accessTokenExpiresAt,
      ...(web ? {} : { refreshToken: s.refreshToken }),
    };
    ok(res, kind ? { kind: 'session', tokens, principal } : tokens);
  }

  async function sessionFor(
    req: Request,
    res: Response,
    userId: number,
    device: DeviceInfo,
    how: string,
  ) {
    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    const s = await startSession(db, keys, user, device, requestOrigin(req), how);
    const principal = await loadPrincipal(db, userId);
    sendSession(res, s, principal ? publicPrincipal(principal) : null);
  }

  // Public configuration --------------------------------------------------
  const config = defineRoutes('/config', requireAuth);
  config.get('/public', 'public', async (_req, res) => {
    const [support, app, types, policy] = await Promise.all([
      db.appSetting.findUnique({ where: { key: 'support' } }),
      db.appSetting.findUnique({ where: { key: 'app' } }),
      db.documentType.findMany({ where: { isActive: true }, orderBy: { id: 'asc' } }),
      otpPolicy(db),
    ]);
    const s = (support?.value ?? {}) as { phone?: string | null; email?: string | null };
    const a = (app?.value ?? {}) as { minAndroidVersion?: string; minIosVersion?: string };
    ok(res, {
      minAppVersion: { android: a.minAndroidVersion ?? '1.0.0', ios: a.minIosVersion ?? '1.0.0' },
      languages: ['en', 'hi'],
      support: { phone: s.phone ?? null, email: s.email ?? null },
      otp: { length: 6, resendAfterSeconds: policy.resendAfterSeconds },
      documentTypes: types.map(({ id, code, nameEn, nameHi, isMandatory, hasExpiry }) => ({
        id,
        code,
        nameEn,
        nameHi,
        isMandatory,
        hasExpiry,
      })),
    });
  });

  // Distributors: OTP --------------------------------------------------------
  router.post('/otp/request', 'public', async (req, res) => {
    const { mobile, purpose } = otpRequestSchema.parse(req.body);
    if (purpose !== 'LOGIN' && purpose !== 'REGISTER')
      throw invalidFields([{ path: 'purpose', code: 'validation.invalid' }]);
    // 20 per hour per address (NFR-SEC-04); 5 per number is counted by sendOtp.
    await limit(rates, `otp:ip:${req.ip}`, 20, 60 * MINUTE, 'OTP_SEND_LIMIT');
    const policy = await sendOtp(deps.otp, mobile, purpose, req.ip ?? null);
    // The same answer whether or not the number is registered (FR-AUTH-03).
    ok(res, { resendAfterSeconds: policy.resendAfterSeconds, expiresInSeconds: policy.ttlSeconds });
  });

  router.post('/otp/verify', 'public', async (req, res) => {
    const { mobile, code, purpose, device } = otpVerifySchema.parse(req.body);
    await limit(rates, `otp-verify:ip:${req.ip}`, 60, 15 * MINUTE);
    await verifyOtp(deps.otp, mobile, purpose, code);
    const user = await db.user.findFirst({
      where: { mobile, userType: 'DISTRIBUTOR', deletedAt: null },
      include: { distributor: true },
    });
    if (!user) {
      // A new number: the verified mobile may register (POST /registrations, milestone 3.5).
      const registrationToken = await signPurpose('register', { mobile }, 30 * MINUTE, keys);
      return ok(res, { kind: 'registration', registrationToken });
    }
    const d = user.distributor;
    if (user.status !== 'ACTIVE' || (d && (d.status === 'INACTIVE' || d.status === 'SUSPENDED')))
      throw new AppError(403, 'ACCOUNT_INACTIVE', 'Account inactive');
    await sessionFor(req, res, user.id, device, 'otp');
  });

  // Staff: password and second factor ----------------------------------------
  async function findStaff(login: string) {
    const l = login.trim().toLowerCase();
    const mobile = normaliseIndianMobile(l);
    return db.user.findFirst({
      where: {
        userType: 'STAFF',
        deletedAt: null,
        OR: [{ email: l }, ...(mobile ? [{ mobile }] : [])],
      },
    });
  }

  router.post('/login', 'public', async (req, res) => {
    const { login, password, device } = staffLoginSchema.parse(req.body);
    // 10 per 15 minutes per address and per account (NFR-SEC-04).
    await limit(rates, `login:ip:${req.ip}`, 10, 15 * MINUTE);
    await limit(rates, `login:acct:${keyOf(login.trim().toLowerCase())}`, 10, 15 * MINUTE);
    const user = await findStaff(login);
    const good = user?.passwordHash
      ? await verify(user.passwordHash, password)
      : (await verify(await dummy(), password), false);
    if (!user || !good) {
      if (user) {
        await db.user.update({
          where: { id: user.id },
          data: { failedLoginCount: { increment: 1 } },
        });
        await audit(
          db,
          {
            actorUserId: user.id,
            actorName: user.fullName,
            action: 'auth.login_failed',
            entityType: 'user',
            entityId: user.id,
          },
          requestOrigin(req),
        );
      }
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid login or password');
    }
    // FR-AUTH-11: inactive or locked accounts cannot obtain tokens.
    if (user.status !== 'ACTIVE') throw new AppError(403, 'ACCOUNT_INACTIVE', 'Account inactive');
    if (user.twoFactorEnabled) {
      await sendOtp(deps.otp, user.mobile, 'STAFF_2FA', req.ip ?? null);
      const challengeId = await signPurpose(
        'second-factor',
        { sub: user.id, device },
        10 * MINUTE,
        keys,
      );
      return ok(res, {
        kind: 'secondFactor',
        challengeId,
        maskedMobile: `•••••${user.mobile.slice(-5)}`,
      });
    }
    await sessionFor(req, res, user.id, device, 'password');
  });

  router.post('/login/2fa', 'public', async (req, res) => {
    const { challengeId, code } = staffSecondFactorSchema.parse(req.body);
    await limit(rates, `2fa:ip:${req.ip}`, 30, 15 * MINUTE);
    const challenge = await verifyPurpose(challengeId, 'second-factor', keys);
    const userId = Number(challenge?.sub);
    const device = deviceInfoSchema.safeParse(challenge?.device);
    if (!challenge || !Number.isInteger(userId) || !device.success)
      throw new AppError(401, 'OTP_EXPIRED', 'The sign-in has expired; start again');
    const user = await db.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== 'ACTIVE')
      throw new AppError(403, 'ACCOUNT_INACTIVE', 'Account inactive');
    await verifyOtp(deps.otp, user.mobile, 'STAFF_2FA', code);
    await sessionFor(req, res, user.id, device.data, 'password+otp');
  });

  router.post('/password/forgot', 'public', async (req, res) => {
    const { login } = forgotPasswordSchema.parse(req.body);
    await limit(rates, `forgot:ip:${req.ip}`, 10, 60 * MINUTE);
    const user = await findStaff(login);
    if (user && user.status === 'ACTIVE') {
      try {
        await sendOtp(deps.otp, user.mobile, 'RESET_PASSWORD', req.ip ?? null);
      } catch (e) {
        // Limits apply, but the answer must not reveal whether the account exists.
        if (!(e instanceof AppError && e.status === 429)) throw e;
      }
    }
    ok(res, { sent: true });
  });

  router.post('/password/reset', 'public', async (req, res) => {
    const { login, code, newPassword } = resetPasswordSchema.parse(req.body);
    await limit(rates, `reset:ip:${req.ip}`, 20, 60 * MINUTE);
    const user = await findStaff(login);
    if (!user) throw new AppError(401, 'OTP_INVALID', 'Incorrect code');
    await verifyOtp(deps.otp, user.mobile, 'RESET_PASSWORD', code);
    await db.user.update({
      where: { id: user.id },
      data: { passwordHash: await hash(newPassword), failedLoginCount: 0 },
    });
    await revokeUserSessions(db, user.id, 'PASSWORD_RESET');
    await audit(
      db,
      {
        actorUserId: user.id,
        actorName: user.fullName,
        action: 'auth.password_reset',
        entityType: 'user',
        entityId: user.id,
      },
      requestOrigin(req),
    );
    ok(res, undefined);
  });

  // Sessions -----------------------------------------------------------------
  router.post('/refresh', 'public', async (req, res) => {
    const body = refreshRequestSchema.parse(req.body ?? {});
    let token = body.refreshToken ?? null;
    if (!token) {
      token = cookieOf(req, REFRESH_COOKIE);
      // CSRF defence in depth for the cookie (ARCHITECTURE §6).
      if (token && !req.get('x-requested-with')) throw unauthenticated('Missing request header');
    }
    if (!token) throw unauthenticated('No session');
    await limit(rates, `refresh:ip:${req.ip}`, 120, 15 * MINUTE);
    const s = await rotate(db, keys, token, requestOrigin(req));
    // A token in the body (the phone) comes back in the body; the cookie (the web) in the cookie.
    sendSession(res, s, null, { kind: false, web: !body.refreshToken });
  });

  router.post('/logout', 'public', async (req, res) => {
    const body = refreshRequestSchema.safeParse(req.body ?? {});
    const token =
      (body.success ? body.data.refreshToken : undefined) ?? cookieOf(req, REFRESH_COOKIE);
    if (token) {
      const row = await db.refreshToken.findUnique({ where: { tokenHash: hashToken(token) } });
      if (row) {
        await revokeFamily(db, row.familyId, 'LOGOUT');
        await audit(
          db,
          {
            actorUserId: row.userId,
            action: 'auth.logout',
            entityType: 'user',
            entityId: row.userId,
          },
          requestOrigin(req),
        );
      }
    }
    res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
    ok(res, undefined);
  });

  // The signed-in user -------------------------------------------------------
  router.get('/me', 'signed-in', (req, res) => {
    ok(res, publicPrincipal(principalOf(req)));
  });

  router.patch('/me/preferences', 'signed-in', async (req, res) => {
    const prefs = preferencesSchema.parse(req.body);
    if (prefs.language)
      await db.user.update({
        where: { id: principalOf(req).userId },
        data: { preferredLanguage: prefs.language },
      });
    ok(res, undefined);
  });

  router.post('/password/change', 'signed-in', async (req, res) => {
    const p = principalOf(req);
    const input = changePasswordSchema.parse(req.body);
    const user = await db.user.findUniqueOrThrow({ where: { id: p.userId } });
    if (!user.passwordHash || !(await verify(user.passwordHash, input.currentPassword)))
      throw invalidFields([{ path: 'currentPassword', code: 'validation.password.current' }]);
    await db.user.update({
      where: { id: p.userId },
      data: { passwordHash: await hash(input.newPassword) },
    });
    // Other sessions end; this one continues.
    await db.refreshToken.updateMany({
      where: { userId: p.userId, revokedAt: null, NOT: { familyId: req.sessionId } },
      data: { revokedAt: new Date(), revokedReason: 'PASSWORD_CHANGED' },
    });
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'auth.password_change',
        entityType: 'user',
        entityId: p.userId,
      },
      requestOrigin(req),
    );
    ok(res, undefined);
  });

  // Devices (FR-AUTH-09) -----------------------------------------------------
  router.get('/devices', 'signed-in', async (req, res) => {
    const p = principalOf(req);
    const current = await db.refreshToken.findFirst({
      where: { familyId: req.sessionId },
      select: { deviceId: true },
    });
    const devices = await db.userDevice.findMany({
      where: { userId: p.userId, revokedAt: null },
      orderBy: { lastSeenAt: 'desc' },
    });
    ok(
      res,
      devices.map((d) => ({
        id: d.id,
        platform: d.platform,
        deviceName: d.deviceName,
        appVersion: d.appVersion,
        lastSeenAt: (d.lastSeenAt ?? d.createdAt).toISOString(),
        current: d.id === current?.deviceId,
      })),
    );
  });

  router.delete('/devices/:id', 'signed-in', async (req, res) => {
    const p = principalOf(req);
    const id = Number(req.params.id);
    const device = Number.isInteger(id)
      ? await db.userDevice.findFirst({ where: { id, userId: p.userId } })
      : null;
    if (!device) throw notFound();
    await db.$transaction([
      db.refreshToken.updateMany({
        where: { deviceId: device.id, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'DEVICE_REVOKED' },
      }),
      db.userDevice.update({
        where: { id: device.id },
        data: { revokedAt: new Date(), pushToken: null },
      }),
    ]);
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'auth.device_revoke',
        entityType: 'user_device',
        entityId: device.id,
      },
      requestOrigin(req),
    );
    ok(res, undefined);
  });

  router.post('/devices/push-token', 'signed-in', async (req, res) => {
    const { pushToken } = pushTokenSchema.parse(req.body);
    const current = await db.refreshToken.findFirst({
      where: { familyId: req.sessionId, deviceId: { not: null } },
      select: { deviceId: true },
    });
    if (!current?.deviceId) throw notFound('No device for this session');
    await db.userDevice.update({ where: { id: current.deviceId }, data: { pushToken } });
    ok(res, undefined);
  });

  const outer = Router();
  outer.use('/config', config.router);
  outer.use('/auth', router.router);
  return { router: outer, routes: [...config.routes, ...router.routes] };
}

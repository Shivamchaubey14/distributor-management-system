/**
 * Mock implementation of the auth and registration endpoints, validated with
 * the same Zod contracts the real API will use. Behaviour mirrors the spec:
 * OTP limits (FR-AUTH-02), no account enumeration (FR-AUTH-03), refresh-token
 * rotation with reuse detection (FR-AUTH-05) and idempotent registration.
 */
import { dispatchHandlers } from './dispatch-handlers';
import { dispatchSlipHandlers } from './dispatch-slips';
import { importHandlers } from './imports';
import { http } from 'msw';
import {
  otpRequestSchema,
  otpVerifySchema,
  registrationSchema,
  staffLoginSchema,
  staffSecondFactorSchema,
} from '@dms/contracts';
import { normaliseIndianMobile } from '@dms/domain';
import { adminHandlers } from './admin-handlers';
import { cratesHandlers } from './crates-handlers';
import { reportHandlers } from './reports';
import { accountHandlers } from './accounts-handlers';
import { assistantHandlers } from './assistant';
import { LIVE_ASSISTANT, liveAssistantHandlers } from './live-assistant';
import { notificationHandlers, notifyNewApplication } from './notifications';
import { distributorOrderHandlers } from './orders-handlers';
import { staffOrderHandlers } from './staff-orders-handlers';
import { windowHandlers } from './window-handlers';
import { grnHandlers } from './grn-handlers';
import { monitoringHandlers } from './monitoring-handlers';
import { partiesHandlers } from './parties-handlers';
import { DEMO_OTP } from './data';
import { API, fail, invalid, latency, ok, readJson, requireUser } from './respond';
import {
  db,
  distributorOf,
  issueSession,
  nextId,
  persist,
  principalFor,
  randomToken,
  revokeFamily,
} from './store';

const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/png'];

function sessionBody(userId: number) {
  const user = db().users.find((u) => u.id === userId)!;
  user.lastLoginAt = new Date().toISOString();
  return { kind: 'session' as const, tokens: issueSession(userId), principal: principalFor(user) };
}

export const handlers = [
  http.get(`${API}/config/public`, async () => {
    await latency();
    return ok({
      minAppVersion: { android: '1.0.0', ios: '1.0.0' },
      languages: ['en', 'hi'],
      support: { phone: db().settings.support.phone, email: db().settings.support.email },
      otp: { length: 6, resendAfterSeconds: db().settings.otp.resendAfterSeconds },
      documentTypes: db()
        .documentTypes.filter((t) => t.isActive)
        .map(({ id, code, nameEn, nameHi, isMandatory, hasExpiry }) => ({
          id,
          code,
          nameEn,
          nameHi,
          isMandatory,
          hasExpiry,
        })),
    });
  }),

  http.post(`${API}/auth/otp/request`, async ({ request }) => {
    await latency();
    const parsed = otpRequestSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const { mobile } = parsed.data;
    const now = Date.now();
    const entry = (db().otp[mobile] ??= { sends: [], attempts: 0 });
    entry.sends = entry.sends.filter((t) => now - t < 3_600_000);
    if (entry.sends.length >= db().settings.otp.maxSendsPerHour) {
      persist();
      return fail(429, 'OTP_SEND_LIMIT', 'Too many OTP requests');
    }
    entry.sends.push(now);
    entry.attempts = 0;
    persist();
    // Same response whether or not the number is registered (FR-AUTH-03).
    return ok({
      resendAfterSeconds: db().settings.otp.resendAfterSeconds,
      expiresInSeconds: db().settings.otp.ttlSeconds,
    });
  }),

  http.post(`${API}/auth/otp/verify`, async ({ request }) => {
    await latency();
    const parsed = otpVerifySchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const { mobile, code } = parsed.data;
    const entry = db().otp[mobile];
    if (!entry || entry.sends.length === 0) return fail(401, 'OTP_EXPIRED', 'Request a new code');
    if (entry.attempts >= db().settings.otp.maxAttempts)
      return fail(429, 'OTP_ATTEMPTS_EXCEEDED', 'Too many attempts');
    if (code !== DEMO_OTP) {
      entry.attempts += 1;
      persist();
      return entry.attempts >= db().settings.otp.maxAttempts
        ? fail(429, 'OTP_ATTEMPTS_EXCEEDED', 'Too many attempts')
        : fail(401, 'OTP_INVALID', 'Incorrect code', {
            attemptsLeft: db().settings.otp.maxAttempts - entry.attempts,
          });
    }
    delete db().otp[mobile];

    const user = db().users.find((u) => u.mobile === mobile && u.userType === 'DISTRIBUTOR');
    if (!user) {
      const registrationToken = randomToken();
      db().registrationTokens[registrationToken] = mobile;
      persist();
      return ok({ kind: 'registration', registrationToken });
    }
    const distributor = distributorOf(user);
    if (distributor && (distributor.status === 'INACTIVE' || distributor.status === 'SUSPENDED')) {
      persist();
      return fail(403, 'ACCOUNT_INACTIVE', 'Account inactive');
    }
    return ok(sessionBody(user.id));
  }),

  http.post(`${API}/auth/login`, async ({ request }) => {
    await latency();
    const parsed = staffLoginSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const login = parsed.data.login.toLowerCase();
    const mobile = normaliseIndianMobile(login);
    const user = db().users.find(
      (u) =>
        u.userType === 'STAFF' && (u.email === login || (mobile !== null && u.mobile === mobile)),
    );
    if (!user || user.password !== parsed.data.password) {
      return fail(401, 'INVALID_CREDENTIALS', 'Invalid login or password');
    }
    // FR-AUTH-11: inactive or locked accounts cannot obtain tokens.
    if (user.status && user.status !== 'ACTIVE') {
      return fail(403, 'ACCOUNT_INACTIVE', 'Account inactive');
    }
    if (user.twoFactor) {
      const challengeId = randomToken();
      db().challenges[challengeId] = user.id;
      persist();
      const masked = `•••••${user.mobile.slice(-5)}`;
      return ok({ kind: 'secondFactor', challengeId, maskedMobile: masked });
    }
    return ok(sessionBody(user.id));
  }),

  http.post(`${API}/auth/login/2fa`, async ({ request }) => {
    await latency();
    const parsed = staffSecondFactorSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const userId = db().challenges[parsed.data.challengeId];
    if (!userId) return fail(401, 'OTP_EXPIRED', 'Challenge expired');
    if (parsed.data.code !== DEMO_OTP) return fail(401, 'OTP_INVALID', 'Incorrect code');
    delete db().challenges[parsed.data.challengeId];
    return ok(sessionBody(userId));
  }),

  http.post(`${API}/auth/refresh`, async () => {
    await latency();
    const token = db().cookie;
    const entry = token ? db().refreshTokens[token] : undefined;
    if (!token || !entry) return fail(401, 'UNAUTHENTICATED', 'No session');
    if (entry.used) {
      // A rotated token was presented again: treat as theft (FR-AUTH-05).
      revokeFamily(entry.family);
      return fail(401, 'UNAUTHENTICATED', 'Session revoked');
    }
    entry.used = true;
    return ok(issueSession(entry.userId, entry.family));
  }),

  http.post(`${API}/auth/logout`, async () => {
    await latency();
    const token = db().cookie;
    const entry = token ? db().refreshTokens[token] : undefined;
    if (entry) revokeFamily(entry.family);
    db().cookie = null;
    persist();
    return ok(undefined);
  }),

  http.get(`${API}/auth/me`, async ({ request }) => {
    await latency();
    const user = requireUser(request);
    if (user instanceof Response) return user;
    return ok(principalFor(user));
  }),

  http.patch(`${API}/auth/me/preferences`, async ({ request }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const body = (await readJson(request)) as { language?: 'en' | 'hi' };
    if (body.language === 'en' || body.language === 'hi') user.language = body.language;
    persist();
    return ok(undefined);
  }),

  http.post(`${API}/registrations`, async ({ request }) => {
    await latency();
    const key = request.headers.get('Idempotency-Key');
    if (key && db().idempotency[key]) return ok(db().idempotency[key], 201);
    const parsed = registrationSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const mobile = db().registrationTokens[parsed.data.registrationToken];
    if (!mobile) return fail(401, 'UNAUTHENTICATED', 'Registration session expired');
    if (db().users.some((u) => u.mobile === mobile)) {
      return fail(409, 'DUPLICATE', 'This mobile number is already registered');
    }
    const d = parsed.data;
    const distributorId = Math.max(...db().distributors.map((x) => x.id)) + 1;
    const userId = Math.max(...db().users.map((x) => x.id)) + 1;
    const now = new Date().toISOString();
    db().distributors.push({
      id: distributorId,
      code: null,
      firmName: d.firmName,
      ownerName: d.ownerName,
      status: 'PENDING_APPROVAL',
      statusReason: null,
      routeIds: [],
      primaryRouteId: null,
      mobile,
      altMobile: d.altMobile ?? null,
      email: d.email ?? null,
      gstin: d.gstin ?? null,
      pan: d.pan ?? null,
      addressLine1: d.addressLine1,
      addressLine2: d.addressLine2 ?? null,
      locality: d.locality ?? null,
      city: d.city,
      district: d.district,
      state: d.state,
      pincode: d.pincode,
      latitude: null,
      longitude: null,
      approvedAt: null,
      createdAt: now,
      version: 1,
      submittedAt: now,
      documentsUploaded: 0,
    });
    db().users.push({
      id: userId,
      userType: 'DISTRIBUTOR',
      fullName: d.ownerName,
      mobile,
      email: d.email ?? null,
      password: null,
      twoFactor: false,
      roles: ['DISTRIBUTOR'],
      routeIds: [],
      language: 'en',
      distributorId,
    });
    delete db().registrationTokens[parsed.data.registrationToken];
    notifyNewApplication(distributorId, d.firmName, mobile);
    const session = sessionBody(userId);
    const body = {
      tokens: session.tokens,
      principal: session.principal,
      application: applicationOf(distributorId),
    };
    if (key) db().idempotency[key] = body;
    persist();
    return ok(body, 201);
  }),

  http.get(`${API}/registrations/me`, async ({ request }) => {
    await latency();
    const user = requireUser(request);
    if (user instanceof Response) return user;
    if (!user.distributorId) return fail(404, 'NOT_FOUND', 'No application');
    return ok(applicationOf(user.distributorId));
  }),

  http.post(`${API}/registrations/me/documents`, async ({ request }) => {
    await latency();
    const user = requireUser(request);
    if (user instanceof Response) return user;
    let form: FormData;
    try {
      form = await request.formData();
    } catch (error) {
      return fail(400, 'VALIDATION_FAILED', `Malformed multipart body: ${String(error)}`);
    }
    const entry = form.get('file');
    const typeId = Number(form.get('documentTypeId'));
    const type = db().documentTypes.find((t) => t.id === typeId && t.isActive);
    // Structural check: the File class differs between environments.
    if (!entry || typeof entry === 'string' || !type) {
      return fail(
        400,
        'VALIDATION_FAILED',
        `File and type required (received: ${[...form.keys()].join(', ') || 'nothing'})`,
      );
    }
    const file = entry as File;
    if (file.size > MAX_DOCUMENT_BYTES) return fail(413, 'FILE_TOO_LARGE', 'File too large');
    if (!ALLOWED_MIME.includes(file.type))
      return fail(415, 'FILE_TYPE_NOT_ALLOWED', 'Type not allowed');
    const distributor = distributorOf(user);
    const document = {
      id: nextId(db().documents),
      documentTypeId: type.id,
      documentTypeName: type.nameEn,
      documentNumberMasked: null,
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      expiryDate: (form.get('expiryDate') as string | null) || null,
      status: 'PENDING' as const,
      remarks: null,
      uploadedAt: new Date().toISOString(),
    };
    if (distributor) {
      distributor.documentsUploaded += 1;
      // A newer upload of the same type replaces the earlier one for review.
      for (const old of db().documents) {
        if (old.distributorId === distributor.id && old.documentTypeId === type.id)
          old.status = 'SUPERSEDED';
      }
      db().documents.push({ ...document, distributorId: distributor.id });
    }
    persist();
    return ok(document, 201);
  }),
  ...adminHandlers,
  ...partiesHandlers,
  // Staff order handlers first: they pass distributor requests through.
  ...windowHandlers,
  ...grnHandlers,
  ...staffOrderHandlers,
  ...distributorOrderHandlers,
  ...cratesHandlers,
  ...notificationHandlers,
  ...reportHandlers,
  ...accountHandlers,
  // Development switch: the real assistant (live-assistant.ts) answers before the demo rules.
  ...(LIVE_ASSISTANT ? liveAssistantHandlers : []),
  ...assistantHandlers,
  ...importHandlers,
  ...dispatchHandlers,
  ...dispatchSlipHandlers,
  ...monitoringHandlers,
];

function applicationOf(distributorId: number) {
  const d = db().distributors.find((x) => x.id === distributorId)!;
  return {
    id: d.id,
    status:
      d.status === 'ACTIVE' ? 'ACTIVE' : d.status === 'REJECTED' ? 'REJECTED' : 'PENDING_APPROVAL',
    firmName: d.firmName,
    ownerName: d.ownerName,
    submittedAt: d.submittedAt,
    rejectionReason: d.statusReason,
    documentsUploaded: d.documentsUploaded,
  };
}

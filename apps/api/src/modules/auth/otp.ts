/**
 * One-time codes (FR-AUTH-02): 6 digits, valid for the configured time (5
 * minutes), stored as an HMAC (never the code), a resend after 30 s, at most
 * 5 sends per number per hour and 5 tries per code, after which the code is
 * void. The limits come from Settings (app_settings "otp"), so admins can
 * tune them. Codes are sent through an SmsSender; until the provider is chosen
 * (Q-18) development prints them in the log.
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { Logger } from 'pino';
import type { OtpPurpose } from '@dms/domain';
import { AppError } from '../../core/http/errors';
import type { Db } from '../../core/db';

export interface OtpPolicy {
  ttlSeconds: number;
  resendAfterSeconds: number;
  maxSendsPerHour: number;
  maxAttempts: number;
}

const DEFAULT_POLICY: OtpPolicy = {
  ttlSeconds: 300,
  resendAfterSeconds: 30,
  maxSendsPerHour: 5,
  maxAttempts: 5,
};

export async function otpPolicy(db: Db): Promise<OtpPolicy> {
  const row = await db.appSetting.findUnique({ where: { key: 'otp' } });
  return { ...DEFAULT_POLICY, ...((row?.value as Partial<OtpPolicy> | null) ?? {}) };
}

export interface SmsSender {
  sendOtp(mobile: string, code: string, purpose: OtpPurpose): Promise<void>;
}

/** Development: the code goes to the API log instead of an SMS. */
export function consoleSms(logger: Logger): SmsSender {
  return {
    async sendOtp(mobile, code, purpose) {
      logger.info({ mobile, purpose }, `OTP for ${mobile} (${purpose}): ${code}`);
    },
  };
}

export interface OtpDeps {
  db: Db;
  sms: SmsSender;
  /** HMAC key for stored codes. */
  secret: Buffer;
  /** Development and tests: always this code. */
  fixedCode?: string;
}

const hmac = (secret: Buffer, mobile: string, purpose: string, code: string) =>
  createHmac('sha256', secret).update(`${mobile}|${purpose}|${code}`).digest('hex');

/**
 * Send a new code (any earlier one for the number and purpose stops working).
 * Throws 429 OTP_SEND_LIMIT past the hourly limit, or RATE_LIMITED inside the
 * resend wait.
 */
export async function sendOtp(
  deps: OtpDeps,
  mobile: string,
  purpose: OtpPurpose,
  ip: string | null,
): Promise<OtpPolicy> {
  const { db } = deps;
  const policy = await otpPolicy(db);
  const now = Date.now();
  const recent = await db.otpVerification.findMany({
    where: { mobile, purpose, createdAt: { gte: new Date(now - 3_600_000) } },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  if (recent.length >= policy.maxSendsPerHour) {
    const oldest = recent[recent.length - 1]!.createdAt.getTime();
    throw new AppError(429, 'OTP_SEND_LIMIT', 'Too many codes requested for this number', {
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + 3_600_000 - now) / 1000)),
    });
  }
  const last = recent[0]?.createdAt.getTime();
  if (last && now - last < policy.resendAfterSeconds * 1000)
    throw new AppError(429, 'RATE_LIMITED', 'Wait before asking for another code', {
      retryAfterSeconds: Math.ceil((last + policy.resendAfterSeconds * 1000 - now) / 1000),
    });
  const code = deps.fixedCode ?? String(randomInt(0, 1_000_000)).padStart(6, '0');
  await db.$transaction([
    db.otpVerification.updateMany({
      where: { mobile, purpose, consumedAt: null },
      data: { consumedAt: new Date(now) },
    }),
    db.otpVerification.create({
      data: {
        mobile,
        purpose,
        codeHash: hmac(deps.secret, mobile, purpose, code),
        expiresAt: new Date(now + policy.ttlSeconds * 1000),
        requestIp: ip,
      },
    }),
  ]);
  await deps.sms.sendOtp(mobile, code, purpose);
  return policy;
}

/**
 * Check a code. Throws OTP_EXPIRED (no live code), OTP_INVALID (wrong, with
 * attempts left) or OTP_ATTEMPTS_EXCEEDED (too many tries: the code is void).
 * A correct code is used up.
 */
export async function verifyOtp(
  deps: OtpDeps,
  mobile: string,
  purpose: OtpPurpose,
  code: string,
): Promise<void> {
  const { db } = deps;
  const policy = await otpPolicy(db);
  const row = await db.otpVerification.findFirst({
    where: { mobile, purpose, consumedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  if (!row || row.expiresAt.getTime() <= Date.now())
    throw new AppError(401, 'OTP_EXPIRED', 'The code has expired; ask for a new one');
  if (row.attempts >= policy.maxAttempts)
    throw new AppError(429, 'OTP_ATTEMPTS_EXCEEDED', 'Too many attempts; ask for a new code');
  const expected = Buffer.from(row.codeHash, 'hex');
  const given = Buffer.from(hmac(deps.secret, mobile, purpose, code), 'hex');
  if (expected.length === given.length && timingSafeEqual(expected, given)) {
    await db.otpVerification.update({ where: { id: row.id }, data: { consumedAt: new Date() } });
    return;
  }
  const attempts = row.attempts + 1;
  const spent = attempts >= policy.maxAttempts;
  await db.otpVerification.update({
    where: { id: row.id },
    data: { attempts, ...(spent ? { consumedAt: new Date() } : {}) },
  });
  if (spent)
    throw new AppError(429, 'OTP_ATTEMPTS_EXCEEDED', 'Too many attempts; ask for a new code');
  throw new AppError(401, 'OTP_INVALID', 'Incorrect code', {
    attemptsLeft: policy.maxAttempts - attempts,
  });
}

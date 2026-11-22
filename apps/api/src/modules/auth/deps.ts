/**
 * Builds the sign-in dependencies from the configuration: the token keys,
 * the rate-limit store (Redis, or memory for tests and Redis-less local
 * runs), the OTP sender and the key that hashes stored codes.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Logger } from 'pino';
import type { Env } from '../../config/env';
import { fieldKey } from '../../core/crypto';
import type { Db } from '../../core/db';
import { memoryKv, type Kv } from '../../core/kv';
import { memoryRateStore, type RateStore } from '../../core/rate-limit';
import { localFileStore, type FileStore } from '../../core/storage';
import { consoleSms, type SmsSender } from './otp';
import { memoryPrincipalCache, type PrincipalCache } from './principal-cache';
import type { AuthDeps } from './routes';
import { loadTokenKeys } from './tokens';

export async function buildAuthDeps(
  env: Env,
  db: Db,
  logger: Logger,
  rates: RateStore = memoryRateStore(),
  sms: SmsSender = consoleSms(logger),
  principals: PrincipalCache = memoryPrincipalCache(),
  kv: Kv = memoryKv(),
  files: FileStore = localFileStore(
    env.FILES_DIR ?? 'storage',
    env.FILES_PUBLIC_URL ?? `http://${env.HOST ?? '127.0.0.1'}:${env.PORT ?? 4000}/api/v1/files`,
  ),
): Promise<AuthDeps> {
  if (!env.JWT_PRIVATE_KEY) throw new Error('JWT_PRIVATE_KEY is not set (apps/api/.env)');
  const keys = await loadTokenKeys(env.JWT_PRIVATE_KEY, env.JWT_KEY_ID);
  return {
    db,
    keys,
    rates,
    principals,
    kv,
    files,
    filesDir: env.FILES_DIR ?? 'storage',
    // Private files live outside the served folder (only /files/products is served).
    privateFiles: localFileStore(path.join(env.FILES_DIR ?? 'storage', 'private'), 'private:'),
    fieldKey: env.DATA_ENCRYPTION_KEY ? fieldKey(env.DATA_ENCRYPTION_KEY) : null,
    otp: {
      db,
      sms,
      // Codes are hashed with a key derived from the signing key (never stored).
      secret: createHash('sha256').update('dms-otp|').update(env.JWT_PRIVATE_KEY).digest(),
      fixedCode: env.OTP_FIXED_CODE,
    },
    cookieSecure: env.COOKIE_SECURE ?? env.NODE_ENV === 'production',
  };
}

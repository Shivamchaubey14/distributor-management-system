/**
 * Rate limits (NFR-SEC-04): fixed windows counted in Redis, so every API
 * process shares them. An in-memory store stands in for tests and for local
 * runs without Redis.
 */
import type { Redis } from 'ioredis';
import type { ErrorCode } from '@dms/contracts';
import { AppError } from './http/errors';

export interface RateStore {
  /** Count one hit in the window; returns the count so far and ms until the window resets. */
  hit(key: string, windowMs: number): Promise<{ count: number; resetMs: number }>;
  /** Forget a key (e.g. a successful login clears its failures). */
  reset(key: string): Promise<void>;
}

export function redisRateStore(redis: Redis, prefix = 'dms:rl:'): RateStore {
  return {
    async hit(key, windowMs) {
      const k = prefix + key;
      const [[, count], [, ttl]] = (await redis.multi().incr(k).pttl(k).exec()) as [
        [null, number],
        [null, number],
      ];
      if (ttl < 0) {
        await redis.pexpire(k, windowMs);
        return { count, resetMs: windowMs };
      }
      return { count, resetMs: ttl };
    },
    async reset(key) {
      await redis.del(prefix + key);
    },
  };
}

export function memoryRateStore(now: () => number = Date.now): RateStore {
  const windows = new Map<string, { count: number; until: number }>();
  return {
    async hit(key, windowMs) {
      const t = now();
      const w = windows.get(key);
      if (!w || w.until <= t) {
        windows.set(key, { count: 1, until: t + windowMs });
        return { count: 1, resetMs: windowMs };
      }
      w.count += 1;
      return { count: w.count, resetMs: w.until - t };
    },
    async reset(key) {
      windows.delete(key);
    },
  };
}

/**
 * Count a hit and refuse it past `max` in the window: 429 with the seconds to
 * wait (sent as Retry-After by the error handler).
 */
export async function limit(
  store: RateStore,
  key: string,
  max: number,
  windowMs: number,
  code: ErrorCode = 'RATE_LIMITED',
): Promise<void> {
  const { count, resetMs } = await store.hit(key, windowMs);
  if (count > max)
    throw new AppError(429, code, 'Too many requests; try again later', {
      retryAfterSeconds: Math.max(1, Math.ceil(resetMs / 1000)),
    });
}

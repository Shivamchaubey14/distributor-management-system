/**
 * Short-lived values shared by every API process (Redis), e.g. a validated
 * price sheet waiting for "Apply". Memory stands in for tests and for local
 * runs without Redis.
 */
import type { Redis } from 'ioredis';

export interface Kv {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
}

export function redisKv(redis: Redis, prefix = 'dms:kv:'): Kv {
  return {
    async get<T>(key: string) {
      const raw = await redis.get(prefix + key);
      return raw ? (JSON.parse(raw) as T) : null;
    },
    async set(key, value, ttlSeconds) {
      await redis.set(prefix + key, JSON.stringify(value), 'EX', ttlSeconds);
    },
    async del(key) {
      await redis.del(prefix + key);
    },
  };
}

export function memoryKv(now: () => number = Date.now): Kv {
  const values = new Map<string, { raw: string; until: number }>();
  return {
    async get<T>(key: string) {
      const v = values.get(key);
      if (!v || v.until <= now()) return null;
      return JSON.parse(v.raw) as T;
    },
    async set(key, value, ttlSeconds) {
      values.set(key, { raw: JSON.stringify(value), until: now() + ttlSeconds * 1000 });
    },
    async del(key) {
      values.delete(key);
    },
  };
}

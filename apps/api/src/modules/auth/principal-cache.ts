/**
 * The principal is cached for 60 s (USER_ROLES.md §6), in Redis so every API
 * process shares it. A change to one user drops that user's entry; a change
 * to roles bumps a generation number, which drops every entry at once.
 */
import type { Redis } from 'ioredis';
import type { LoadedPrincipal } from './principal';

const TTL_SECONDS = 60;

export interface PrincipalCache {
  get(userId: number): Promise<LoadedPrincipal | null>;
  set(userId: number, p: LoadedPrincipal): Promise<void>;
  /** One user changed (roles, routes, pages, status). */
  drop(userId: number): Promise<void>;
  /** Roles changed: every cached principal may be out of date. */
  dropAll(): Promise<void>;
}

export function redisPrincipalCache(redis: Redis, prefix = 'dms:principal:'): PrincipalCache {
  const genKey = `${prefix}gen`;
  const key = async (userId: number) => `${prefix}${(await redis.get(genKey)) ?? '0'}:${userId}`;
  return {
    async get(userId) {
      const raw = await redis.get(await key(userId));
      return raw ? (JSON.parse(raw) as LoadedPrincipal) : null;
    },
    async set(userId, p) {
      await redis.set(await key(userId), JSON.stringify(p), 'EX', TTL_SECONDS);
    },
    async drop(userId) {
      await redis.del(await key(userId));
    },
    async dropAll() {
      await redis.incr(genKey);
    },
  };
}

export function memoryPrincipalCache(now: () => number = Date.now): PrincipalCache {
  const entries = new Map<number, { p: LoadedPrincipal; until: number }>();
  return {
    async get(userId) {
      const e = entries.get(userId);
      if (!e || e.until <= now()) return null;
      return e.p;
    },
    async set(userId, p) {
      entries.set(userId, { p, until: now() + TTL_SECONDS * 1000 });
    },
    async drop(userId) {
      entries.delete(userId);
    },
    async dropAll() {
      entries.clear();
    },
  };
}

/** No caching (tests that change data directly in the database). */
export const noPrincipalCache: PrincipalCache = {
  get: async () => null,
  set: async () => {},
  drop: async () => {},
  dropAll: async () => {},
};

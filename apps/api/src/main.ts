/**
 * Process entry point. One build, two roles (ARCHITECTURE §1): APP_ROLE=api
 * serves HTTP; APP_ROLE=worker runs the background jobs. Shuts down cleanly on
 * SIGINT / SIGTERM so in-flight requests finish.
 */
import { createApp } from './app';
import { loadEnv } from './config/env';
import { Redis } from 'ioredis';
import { createDb, databaseProbe } from './core/db';
import { memoryKv, redisKv } from './core/kv';
import { memoryRateStore, redisRateStore } from './core/rate-limit';
import { buildAuthDeps } from './modules/auth/deps';
import { consoleSms } from './modules/auth/otp';
import { memoryPrincipalCache, redisPrincipalCache } from './modules/auth/principal-cache';
import { createLogger } from './core/logger';
import { reconcileCrates } from './modules/crates/routes';
import { sweepOrders } from './modules/orders/service';
import { loadOrdering } from './modules/orders/windows';
import { businessDateOf } from '@dms/domain';
import { startWorker } from './worker';
import { closePdfRenderer } from './modules/reports/pdf';
import { consolePush, expoPush } from './core/push';
import type { Monitor } from './modules/monitoring/monitor';

const env = loadEnv();
const logger = createLogger(env);

if (env.APP_ROLE === 'worker') {
  await startWorker({ env, logger });
} else {
  // The database from milestone 3.1; readiness reports it once configured.
  const db = env.DATABASE_URL ? createDb(env.DATABASE_URL) : null;
  // Rate limits live in Redis so every API process shares them (NFR-SEC-04).
  const redis = env.REDIS_URL
    ? new Redis(env.REDIS_URL, { lazyConnect: false, maxRetriesPerRequest: 2 })
    : null;
  if (!redis) {
    if (env.NODE_ENV === 'production') throw new Error('REDIS_URL is required in production');
    logger.warn('REDIS_URL not set: rate limits are kept in memory (this process only)');
  }
  const auth = db
    ? await buildAuthDeps(
        env,
        db,
        logger,
        redis ? redisRateStore(redis) : memoryRateStore(),
        consoleSms(logger),
        redis ? redisPrincipalCache(redis) : memoryPrincipalCache(),
        redis ? redisKv(redis) : memoryKv(),
      )
    : undefined;
  const app = createApp({
    env,
    logger,
    probes: {
      ...(db ? { database: databaseProbe(db) } : {}),
      ...(redis ? { redis: async () => void (await redis.ping()) } : {}),
    },
    auth,
    assistant: { serviceUrl: env.AI_SERVICE_URL, serviceToken: env.AI_SERVICE_TOKEN },
    // DEC-070: alerts go straight to the watchers' phones (not through the outbox).
    monitoring: {
      push: env.PUSH_PROVIDER === 'expo' ? expoPush(env.EXPO_ACCESS_TOKEN) : consolePush(logger),
      pushProvider: env.PUSH_PROVIDER,
      smsProvider: env.SMS_PROVIDER,
    },
  });
  (app.locals.monitor as Monitor | undefined)?.start();
  // The cutoff job (FR-ORD-16): confirm submitted orders and expire drafts once their window closes.
  let reconciledOn = '';
  const sweep = db
    ? setInterval(() => {
        loadOrdering(db)
          .then((o) => sweepOrders(db, o, true))
          .catch((err: unknown) => logger.error({ err }, 'Order cutoff sweep failed'));
        // Nightly at 02:00 IST: crate balances rebuilt from the ledger (D-08).
        const ist = new Date(Date.now() + 330 * 60_000);
        const today = businessDateOf(new Date());
        if (ist.getUTCHours() === 2 && reconciledOn !== today) {
          reconciledOn = today;
          reconcileCrates(db)
            .then((n) => logger.info({ corrected: n }, 'Crate balances reconciled'))
            .catch((err: unknown) => logger.error({ err }, 'Crate reconciliation failed'));
        }
      }, 60_000)
    : null;
  sweep?.unref();
  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info(`API listening on http://${env.HOST}:${env.PORT}/api/v1`);
  });
  const stop = (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    if (sweep) clearInterval(sweep);
    server.close(() => {
      void Promise.allSettled([db?.$disconnect(), redis?.quit(), closePdfRenderer()]).finally(() =>
        process.exit(0),
      );
    });
    // Do not hang forever on a stuck connection.
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
}

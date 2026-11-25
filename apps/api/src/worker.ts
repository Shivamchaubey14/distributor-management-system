/**
 * The background worker (ADR-13), run with APP_ROLE=worker. It carries out
 * the outbox: notifications to phones (milestone 3.8) and large report
 * exports (3.9). The order cutoff sweep
 * and the nightly crate reconciliation run in the API process, which keeps
 * them working when no worker runs (development).
 */
import type { Logger } from 'pino';
import type { Env } from './config/env';
import { createDb } from './core/db';
import { consolePush, expoPush } from './core/push';
import { relayOutbox } from './modules/notifications/outbox';
import { buildExport } from './modules/reports/routes';
import { closePdfRenderer } from './modules/reports/pdf';
import { workerMonitoring } from './modules/monitoring/watch-api';

const EVERY_MS = 2_000;

export async function startWorker({ env, logger }: { env: Env; logger: Logger }): Promise<void> {
  if (!env.DATABASE_URL) {
    logger.warn('DATABASE_URL is not set: the worker has nothing to do');
    return;
  }
  const db = createDb(env.DATABASE_URL, 3);
  const push = env.PUSH_PROVIDER === 'expo' ? expoPush(env.EXPO_ACCESS_TOKEN) : consolePush(logger);
  // Large report exports (FR-RPT-11): made here, and the person is told when ready.
  const handlers = {
    'report.export': (p: unknown) =>
      buildExport(db, env.FILES_DIR ?? 'storage', (p as { jobId: number }).jobId, true),
  };
  logger.info({ push: env.PUSH_PROVIDER }, 'Worker started: relaying the outbox');
  // DEC-070: a heartbeat for the API's monitor, and a watch on the API itself.
  const watch = workerMonitoring({
    db,
    push,
    logger,
    apiHealthUrl:
      env.MONITOR_API_URL ??
      `http://${env.HOST === '0.0.0.0' ? '127.0.0.1' : env.HOST}:${env.PORT}/api/v1/health/ready`,
  });
  let stopping = false;
  let running: Promise<unknown> = Promise.resolve();
  const timer = setInterval(() => {
    if (stopping) return;
    running = running
      .then(() => relayOutbox(db, push, logger, 50, handlers))
      .catch((err: unknown) => {
        logger.error({ err }, 'Outbox relay failed');
        void watch.capture(err, 'outbox relay');
      });
  }, EVERY_MS);
  await new Promise<void>((resolve) => {
    process.once('SIGINT', () => resolve());
    process.once('SIGTERM', () => resolve());
  });
  stopping = true;
  clearInterval(timer);
  watch.stop();
  await running;
  await closePdfRenderer();
  await db.$disconnect();
  logger.info('Worker stopped');
}

/**
 * The worker's side of monitoring (DEC-070): a heartbeat the API reads (so a
 * stopped worker is noticed), and a watch on the API itself (so an API that
 * is down is noticed even though it cannot say so): after two failed checks in
 * a row an incident is opened and the watchers' phones are told directly; when
 * it answers again the incident is closed and they are told.
 */
import type { Logger } from 'pino';
import type { Db } from '../../core/db';
import type { PushSender } from '../../core/push';
import { alertWatchers } from './alerts';
import { recordError } from './errors';

export function workerMonitoring(opts: {
  db: Db;
  push: PushSender;
  logger: Logger;
  /** The API's health address (…/api/v1/health/ready). */
  apiHealthUrl: string;
  fetch?: typeof fetch;
  beatEveryMs?: number;
  watchEveryMs?: number;
}) {
  const { db, push, logger } = opts;
  const call = opts.fetch ?? fetch;
  let failures = 0;
  let openIncident: number | null = null;

  const beat = () =>
    db.systemHeartbeat
      .upsert({
        where: { name: 'worker' },
        create: { name: 'worker', beatAt: new Date() },
        update: { beatAt: new Date() },
      })
      .catch((err: unknown) => logger.error({ err }, 'heartbeat failed'));

  async function watch() {
    let ok = false;
    let detail = '';
    try {
      const res = await call(opts.apiHealthUrl, { signal: AbortSignal.timeout(5000) });
      ok = res.ok;
      detail = ok ? '' : `health answered ${res.status}`;
    } catch (err) {
      detail = String((err as Error)?.message ?? err).slice(0, 300);
    }
    if (ok) {
      failures = 0;
      if (openIncident !== null) {
        // The API's own monitor may have closed it (and said so) first: tell people once.
        const closed = await db.systemIncident
          .updateMany({
            where: { id: openIncident, resolvedAt: null },
            data: { resolvedAt: new Date() },
          })
          .catch(() => ({ count: 0 }));
        if (closed.count === 1)
          await alertWatchers(
            db,
            push,
            logger,
            'monitoring.recovered',
            {
              titleEn: 'The API is working again',
              titleHi: 'API फिर से चल रहा है',
              bodyEn: 'Back to normal.',
              bodyHi: 'सब सामान्य है।',
            },
            { type: 'incident', id: openIncident },
          );
        openIncident = null;
      }
      return;
    }
    failures += 1;
    // Two in a row: not a single slow answer.
    if (failures === 2 && openIncident === null) {
      logger.error({ detail }, 'monitoring: the API is down');
      const made = await db.systemIncident
        .create({ data: { component: 'api', status: 'DOWN', message: detail || 'no answer' } })
        .catch(() => null);
      openIncident = made?.id ?? -1;
      await alertWatchers(
        db,
        push,
        logger,
        'monitoring.incident',
        {
          titleEn: 'The API is down',
          titleHi: 'API बंद है',
          bodyEn: detail || 'The API does not answer.',
          bodyHi: `विवरण: ${detail || 'API जवाब नहीं दे रहा।'}`,
        },
        made ? { type: 'incident', id: made.id } : null,
      );
    }
  }

  void beat();
  const beats = setInterval(() => void beat(), opts.beatEveryMs ?? 10_000);
  const watches = setInterval(() => void watch(), opts.watchEveryMs ?? 15_000);
  return {
    /** For tests: one watch now. */
    watchNow: watch,
    /** A failure in the worker's own work, recorded for the dashboard. */
    capture: (err: unknown, where: string) =>
      recordError(db, {
        source: 'WORKER',
        message: String((err as Error)?.message ?? err),
        stack: (err as Error)?.stack ?? null,
        location: where,
      }).catch(() => undefined),
    stop() {
      clearInterval(beats);
      clearInterval(watches);
    },
  };
}

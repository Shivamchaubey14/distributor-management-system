/**
 * The monitoring API (DEC-070), for people with monitoring.view:
 *
 *   GET  /monitoring                     every part's health, incidents, recent errors
 *   POST /monitoring/stream              the same, live (Server-Sent Events): the picture every
 *                                        check, each incident and each new error as it happens
 *   POST /monitoring/check               check now
 *   POST /monitoring/errors/:id/resolve  mark an error resolved (it reopens if it comes back)
 *   POST /monitoring/client-errors       an error a web page or the phone app hit (anyone; limited)
 */
import type { RequestHandler } from 'express';
import { clientErrorSchema, monitoringEventSchema, type MonitoringEvent } from '@dms/contracts';
import type { Db } from '../../core/db';
import { notFound } from '../../core/http/errors';
import { ok } from '../../core/http/respond';
import { defineRoutes } from '../../core/http/routes';
import { limit, type RateStore } from '../../core/rate-limit';
import { issueDto } from './errors';
import type { Monitor } from './monitor';

export function monitoringRoutes(
  db: Db,
  monitor: Monitor,
  rates: RateStore,
  authenticate: RequestHandler,
) {
  const r = defineRoutes('/monitoring', authenticate);

  r.get('/', ['monitoring.view'], async (_req, res) => {
    ok(res, await monitor.overview());
  });

  r.post('/check', ['monitoring.view'], async (_req, res) => {
    await monitor.checkNow();
    ok(res, await monitor.overview());
  });

  r.post('/stream', ['monitoring.view'], async (req, res) => {
    res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      Connection: 'keep-alive',
    });
    res.flushHeaders();
    const send = (e: MonitoringEvent) => {
      if (monitoringEventSchema.safeParse(e).success) res.write(`data: ${JSON.stringify(e)}\n\n`);
    };
    send({ type: 'overview', overview: await monitor.overview() });
    const off = monitor.subscribe(send);
    // A comment line now and then keeps proxies from closing a quiet stream.
    const keepAlive = setInterval(() => res.write(': keep-alive\n\n'), 20_000);
    req.on('close', () => {
      off();
      clearInterval(keepAlive);
    });
  });

  r.post('/errors/:id/resolve', ['monitoring.view'], async (req, res) => {
    const id = Number(req.params.id) || 0;
    const found = await db.systemError.findUnique({ where: { id } });
    if (!found) throw notFound();
    ok(
      res,
      issueDto(await db.systemError.update({ where: { id }, data: { resolvedAt: new Date() } })),
    );
  });

  r.post('/client-errors', 'public', async (req, res) => {
    await limit(rates, `client-errors:${req.ip}`, 30, 60_000);
    const v = clientErrorSchema.parse(req.body);
    await monitor.captureError({
      source: v.source,
      message: v.message,
      stack: v.stack ?? null,
      location: v.location ?? null,
      requestId: String(req.id),
    });
    res.status(204).end();
  });

  return r;
}

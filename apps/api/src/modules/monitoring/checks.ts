/**
 * One check per part of the system (DEC-070). Each says UP, DEGRADED (working
 * with a problem), DOWN or NOT_CONFIGURED (not set up yet; never an alert),
 * with what it found. Thresholds are technical defaults, kept here in one place.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ComponentHealth, ComponentKey } from '@dms/contracts';
import type { Db } from '../../core/db';
import { pdfRendererState } from '../reports/pdf';

export const LIMITS = {
  /** Each check gives up after this long. */
  timeoutMs: 4000,
  /** The worker writes a heartbeat every few seconds. */
  workerLateSeconds: 60,
  workerDownSeconds: 180,
  /** Something waiting in the outbox this long means pushes and exports are late. */
  outboxLateSeconds: 120,
  outboxDownSeconds: 900,
  /** Slower than this, a dependency is degraded. */
  slowMs: 2000,
};

export interface CheckConfig {
  db: Db;
  redis?: () => Promise<void>;
  ai?: { url?: string; fetch?: typeof fetch };
  env: {
    NODE_ENV: string;
    PUSH_PROVIDER: string;
    SMS_PROVIDER: string;
  };
  filesDir: string;
  /** Payments: the development stand-in until ICICI Bank's API is connected. */
  paymentsProvider: 'stand-in' | 'none';
}

type Result = Omit<ComponentHealth, 'key' | 'checkedAt'>;
const up = (detail: string | null = null, figures: Record<string, number> = {}): Result => ({
  status: 'UP',
  latencyMs: null,
  detail,
  figures,
});

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = Date.now();
  const value = await Promise.race([
    fn(),
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error(`no answer within ${LIMITS.timeoutMs} ms`)),
        LIMITS.timeoutMs,
      ),
    ),
  ]);
  return { value, ms: Date.now() - start };
}

const message = (err: unknown) => String((err as Error)?.message ?? err).slice(0, 300);

const CHECKS: Record<ComponentKey, (c: CheckConfig) => Promise<Result>> = {
  api: async () => up(null, { uptimeSeconds: Math.round(process.uptime()) }),

  database: async (c) => {
    const { ms } = await timed(() => c.db.$queryRawUnsafe('SELECT 1'));
    return { ...up(), latencyMs: ms, status: ms > LIMITS.slowMs ? 'DEGRADED' : 'UP' };
  },

  redis: async (c) => {
    if (!c.redis)
      return {
        ...up('not configured: rate limits are kept in this process only'),
        status: c.env.NODE_ENV === 'production' ? 'DOWN' : 'NOT_CONFIGURED',
      };
    const { ms } = await timed(c.redis);
    return { ...up(), latencyMs: ms, status: ms > LIMITS.slowMs ? 'DEGRADED' : 'UP' };
  },

  worker: async (c) => {
    const beat = await c.db.systemHeartbeat.findUnique({ where: { name: 'worker' } });
    if (!beat)
      return { ...up('no heartbeat: the worker (APP_ROLE=worker) has not run'), status: 'DOWN' };
    const age = Math.round((Date.now() - beat.beatAt.getTime()) / 1000);
    const status =
      age > LIMITS.workerDownSeconds ? 'DOWN' : age > LIMITS.workerLateSeconds ? 'DEGRADED' : 'UP';
    return {
      ...up(status === 'UP' ? null : `last heartbeat ${age} s ago`, { secondsSinceHeartbeat: age }),
      status,
    };
  },

  outbox: async (c) => {
    const now = new Date();
    const hourAgo = new Date(now.getTime() - 3_600_000);
    // Waiting since it was due (a retry is due later, after its pause).
    const due = { status: 'PENDING' as const, availableAt: { lte: now } };
    const [waiting, oldest, failed] = await Promise.all([
      c.db.outboxEvent.count({ where: due }),
      c.db.outboxEvent.findFirst({ where: due, orderBy: { availableAt: 'asc' } }),
      c.db.outboxEvent.count({ where: { status: 'FAILED', createdAt: { gte: hourAgo } } }),
    ]);
    const age = oldest ? Math.round((now.getTime() - oldest.availableAt.getTime()) / 1000) : 0;
    const status =
      age > LIMITS.outboxDownSeconds
        ? 'DOWN'
        : age > LIMITS.outboxLateSeconds || failed > 0
          ? 'DEGRADED'
          : 'UP';
    const detail =
      status === 'UP'
        ? null
        : [
            age > LIMITS.outboxLateSeconds ? `oldest waiting ${age} s` : null,
            failed ? `${failed} failed in the last hour` : null,
          ]
            .filter(Boolean)
            .join('; ');
    return { ...up(detail, { waiting, oldestSeconds: age, failedLastHour: failed }), status };
  },

  ai: async (c) => {
    if (!c.ai?.url) return { ...up('AI_SERVICE_URL not set'), status: 'NOT_CONFIGURED' };
    const call = c.ai.fetch ?? fetch;
    const { value: res, ms } = await timed(() => call(`${c.ai!.url!.replace(/\/+$/, '')}/health`));
    if (!res.ok) return { ...up(`health answered ${res.status}`), latencyMs: ms, status: 'DOWN' };
    const body = (await res.json().catch(() => ({}))) as { modelReady?: boolean; model?: string };
    if (body.modelReady === false)
      return {
        ...up(`model ${body.model ?? ''} not ready: built-in rules still answer`.trim()),
        latencyMs: ms,
        status: 'DEGRADED',
      };
    return { ...up(body.model ? `model ${body.model}` : null), latencyMs: ms };
  },

  payments: async (c) => {
    const hourAgo = new Date(Date.now() - 3_600_000);
    // Errors raised while taking or settling payments (recorded by the error handler).
    const failed = await c.db.systemError.count({
      where: {
        location: { contains: '/payments' },
        lastSeenAt: { gte: hourAgo },
        resolvedAt: null,
      },
    });
    if (c.paymentsProvider === 'none')
      return { ...up('no payment provider connected (ICICI Bank API pending)'), status: 'DOWN' };
    return {
      ...up(
        c.paymentsProvider === 'stand-in'
          ? 'development stand-in (ICICI Bank API not connected yet)'
          : null,
        { errorsLastHour: failed },
      ),
      status: failed > 0 ? 'DEGRADED' : 'UP',
    };
  },

  push: async (c) => {
    const hourAgo = new Date(Date.now() - 3_600_000);
    const failed = await c.db.outboxEvent.count({
      where: { eventType: 'notification.push', status: 'FAILED', createdAt: { gte: hourAgo } },
    });
    const dev = c.env.PUSH_PROVIDER === 'console';
    return {
      ...up(dev ? 'console only (development): nothing reaches phones' : 'Expo', {
        failedLastHour: failed,
      }),
      status: failed > 0 ? 'DEGRADED' : 'UP',
    };
  },

  sms: async (c) =>
    c.env.SMS_PROVIDER === 'console'
      ? {
          ...up('no SMS provider yet (Q-18): codes are printed in the API log'),
          status: c.env.NODE_ENV === 'production' ? 'DOWN' : 'NOT_CONFIGURED',
        }
      : up(),

  storage: async (c) => {
    const dir = path.resolve(c.filesDir, 'private');
    const file = path.join(dir, `.monitor-${randomUUID()}`);
    const { ms } = await timed(async () => {
      await mkdir(dir, { recursive: true });
      await writeFile(file, 'ok');
      await unlink(file);
    });
    return { ...up(), latencyMs: ms };
  },

  pdf: async () => {
    const state = pdfRendererState();
    if (state === 'fallback')
      return {
        ...up(
          'no Chromium: report PDFs fall back to a plain English table (npx playwright install chromium)',
        ),
        status: 'DEGRADED',
      };
    return up(state === 'unknown' ? 'no PDF made since the API started' : 'Chromium');
  },
};

/** Run every check (in parallel); a check that throws is DOWN with what it said. */
export async function checkAll(c: CheckConfig): Promise<ComponentHealth[]> {
  const at = new Date().toISOString();
  return Promise.all(
    (Object.keys(CHECKS) as ComponentKey[]).map(async (key) => {
      try {
        return { key, checkedAt: at, ...(await CHECKS[key](c)) };
      } catch (err) {
        return {
          key,
          checkedAt: at,
          status: 'DOWN' as const,
          latencyMs: null,
          detail: message(err),
          figures: {},
        };
      }
    }),
  );
}

/**
 * Errors grouped like issues (as Sentry does): the same error from the same
 * place is one issue with a count, first and last seen, the latest request id
 * and stack. A new issue (or one that comes back after being resolved) is
 * announced; a burst of new issues sends at most a few alerts.
 */
import { createHash } from 'node:crypto';
import type { Db } from '../../core/db';

export type ErrorSource = 'API' | 'WORKER' | 'WEB' | 'MOBILE' | 'AI';

export interface CapturedError {
  source: ErrorSource;
  message: string;
  stack?: string | null;
  location?: string | null;
  requestId?: string | null;
}

/** Numbers, ids and quoted values vary between occurrences of the same error. */
const normalise = (s: string) =>
  s
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '#')
    .replace(/\b\d+\b/g, '#')
    .replace(/(['"`]).*?\1/g, '"…"')
    .trim();

/** The stack's first frame of our own code (not node_modules), for telling errors apart. */
const firstFrame = (stack?: string | null) =>
  (stack ?? '')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.startsWith('at ') && !l.includes('node_modules') && !l.includes('node:'))
    ?.replace(/:\d+:\d+\)?$/, '') ?? '';

export function fingerprintOf(e: CapturedError): string {
  return createHash('sha1')
    .update(
      [e.source, normalise(e.message), firstFrame(e.stack), normalise(e.location ?? '')].join('|'),
    )
    .digest('hex');
}

/**
 * Record an error; returns the issue and whether it should be announced
 * (new, or back after being resolved, and not announced in the last hour).
 */
export async function recordError(db: Db, e: CapturedError) {
  const fingerprint = fingerprintOf(e);
  const now = new Date();
  const data = {
    source: e.source,
    message: e.message.slice(0, 500),
    stack: e.stack?.slice(0, 8000) ?? null,
    location: e.location?.slice(0, 255) ?? null,
    lastRequestId: e.requestId?.slice(0, 64) ?? null,
  };
  const before = await db.systemError.findUnique({ where: { fingerprint } });
  const issue = await db.systemError.upsert({
    where: { fingerprint },
    create: { fingerprint, ...data },
    update: {
      ...data,
      count: { increment: 1 },
      lastSeenAt: now,
      // An error that comes back after being resolved is open again.
      resolvedAt: null,
    },
  });
  const isNew = !before || before.resolvedAt !== null;
  const quiet = before?.alertedAt && now.getTime() - before.alertedAt.getTime() < 3_600_000;
  const announce = isNew && !quiet;
  if (announce) await db.systemError.update({ where: { id: issue.id }, data: { alertedAt: now } });
  return { issue, announce };
}

export const issueDto = (i: Awaited<ReturnType<typeof recordError>>['issue']) => ({
  id: i.id,
  source: i.source as ErrorSource,
  message: i.message,
  stack: i.stack,
  location: i.location,
  count: i.count,
  firstSeenAt: i.firstSeenAt.toISOString(),
  lastSeenAt: i.lastSeenAt.toISOString(),
  lastRequestId: i.lastRequestId,
  resolvedAt: i.resolvedAt?.toISOString() ?? null,
});

/**
 * The outbox relay (ADR-13): the worker takes events written in the same
 * database step as the change that caused them, and carries them out.
 *
 * An event is claimed with a short lease (its available time moved two
 * minutes on), so two workers never take the same one and a worker that dies
 * mid-way lets it come back. A failure is retried with a growing wait (1, 2,
 * 4 … 60 minutes); after 8 tries it is FAILED and logged.
 */
import type { Logger } from 'pino';
import type { Db } from '../../core/db';
import type { PushMessage, PushSender } from '../../core/push';

const LEASE_MS = 2 * 60_000;
const MAX_ATTEMPTS = 8;

interface PushPayload {
  userIds: number[];
  type: string;
  titleEn: string;
  titleHi: string | null;
  bodyEn: string;
  bodyHi: string | null;
  entityType: string | null;
  entityId: string | null;
}

/**
 * The phone screen a tap opens (the app reads data.url; Expo Router paths,
 * where the (app) and (staff) groups do not appear).
 */
export function screenOf(
  userType: string,
  entityType: string | null,
  entityId: string | null,
): string {
  if (userType === 'STAFF')
    return entityType === 'order' && entityId
      ? `/staff-orders/${entityId}`
      : '/staff-notifications';
  if (entityType === 'order' && entityId) return `/orders/${entityId}`;
  if (entityType === 'account') return '/account';
  if (entityType === 'crate_txn') return '/crates';
  return '/notifications';
}

/** Send a notification to every phone of its recipients, in each one's language. */
async function sendPush(db: Db, push: PushSender, p: PushPayload) {
  const devices = await db.userDevice.findMany({
    where: { userId: { in: p.userIds }, pushToken: { not: null }, revokedAt: null },
    select: { pushToken: true, user: { select: { preferredLanguage: true, userType: true } } },
  });
  const messages: PushMessage[] = devices.map((d) => {
    const hi = d.user.preferredLanguage === 'hi';
    return {
      to: d.pushToken!,
      title: (hi && p.titleHi) || p.titleEn,
      body: (hi && p.bodyHi) || p.bodyEn,
      data: {
        type: p.type,
        entityType: p.entityType,
        entityId: p.entityId,
        url: screenOf(d.user.userType, p.entityType, p.entityId),
      },
    };
  });
  if (!messages.length) return 0;
  const { invalidTokens } = await push.send(messages);
  if (invalidTokens.length)
    await db.userDevice.updateMany({
      where: { pushToken: { in: invalidTokens } },
      data: { pushToken: null },
    });
  return messages.length;
}

/** Carry out the waiting events; returns how many were done. */
export async function relayOutbox(
  db: Db,
  push: PushSender,
  logger: Logger,
  batch = 50,
  /** More event types the worker carries out (e.g. report.export). */
  handlers: Record<string, (payload: unknown) => Promise<unknown>> = {},
): Promise<number> {
  const now = new Date();
  const due = await db.outboxEvent.findMany({
    where: { status: 'PENDING', availableAt: { lte: now } },
    orderBy: { id: 'asc' },
    take: batch,
  });
  let done = 0;
  for (const e of due) {
    // Claim it: only one worker moves the lease from the time it read.
    const claimed = await db.outboxEvent.updateMany({
      where: { id: e.id, status: 'PENDING', availableAt: e.availableAt },
      data: { availableAt: new Date(Date.now() + LEASE_MS) },
    });
    if (claimed.count !== 1) continue;
    try {
      if (e.eventType === 'notification.push')
        await sendPush(db, push, e.payload as unknown as PushPayload);
      else if (handlers[e.eventType]) await handlers[e.eventType]!(e.payload);
      else
        logger.warn(
          { id: e.id, eventType: e.eventType },
          'outbox event with no handler; marked done',
        );
      await db.outboxEvent.update({
        where: { id: e.id },
        data: { status: 'PROCESSED', processedAt: new Date(), lastError: null },
      });
      done += 1;
    } catch (err) {
      const attempts = e.attempts + 1;
      const failed = attempts >= MAX_ATTEMPTS;
      await db.outboxEvent.update({
        where: { id: e.id },
        data: {
          attempts,
          status: failed ? 'FAILED' : 'PENDING',
          lastError: String((err as Error)?.message ?? err).slice(0, 500),
          availableAt: new Date(Date.now() + Math.min(2 ** (attempts - 1), 60) * 60_000),
        },
      });
      logger[failed ? 'error' : 'warn'](
        { id: e.id, attempts, err },
        failed ? 'outbox event failed for good' : 'outbox event failed; will retry',
      );
    }
  }
  return done;
}

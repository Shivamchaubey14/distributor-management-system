/**
 * Alerts to the people who watch the system (monitoring.view): a row in their
 * inbox and a push straight to their phones. Not through the outbox: the
 * outbox and the worker that relays it may be what is down.
 */
import type { Logger } from 'pino';
import type { Db } from '../../core/db';
import type { PushSender } from '../../core/push';

export interface AlertText {
  titleEn: string;
  titleHi: string;
  bodyEn: string;
  bodyHi: string;
}

/** Active staff whose roles include monitoring.view. */
export async function watchers(db: Db) {
  return db.user.findMany({
    where: {
      userType: 'STAFF',
      status: 'ACTIVE',
      roles: {
        some: { role: { permissions: { some: { permission: { code: 'monitoring.view' } } } } },
      },
    },
    select: {
      id: true,
      preferredLanguage: true,
      devices: {
        where: { revokedAt: null, pushToken: { not: null } },
        select: { pushToken: true },
      },
    },
  });
}

export async function alertWatchers(
  db: Db,
  push: PushSender | undefined,
  logger: Logger,
  type: string,
  text: AlertText,
  entity: { type: string; id: string | number } | null,
) {
  try {
    const people = await watchers(db);
    if (!people.length) return;
    await db.notification.createMany({
      data: people.map((u) => ({
        userId: u.id,
        type,
        ...text,
        entityType: entity?.type ?? null,
        entityId: entity ? String(entity.id) : null,
      })),
    });
    const messages = people.flatMap((u) =>
      u.devices.map((d) => ({
        to: d.pushToken!,
        title: u.preferredLanguage === 'hi' ? text.titleHi : text.titleEn,
        body: u.preferredLanguage === 'hi' ? text.bodyHi : text.bodyEn,
        data: { url: '/staff-notifications', type },
      })),
    );
    if (push && messages.length) await push.send(messages);
  } catch (err) {
    // The database itself may be what is down: the live dashboard still shows it.
    logger.error({ err }, 'monitoring alert could not be delivered');
  }
}

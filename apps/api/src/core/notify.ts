/**
 * Notifications (FR-NTF, ADR-13; milestone 3.8). A notification is written
 * straight to the recipients' in-app inbox, in both languages, as the demo
 * wrote them; in the same database step an outbox event asks the worker to
 * send it to their phones (Expo push, in each person's own language). Pass a
 * transaction when the notification belongs to a change, so both are kept or
 * neither is.
 */
import type { Permission } from '@dms/contracts';
import type { Db } from './db';

type Tx = Pick<Db, 'notification' | 'user' | 'outboxEvent'>;

export interface NotificationText {
  titleEn: string;
  titleHi: string;
  bodyEn: string;
  bodyHi: string;
}

export async function notify(
  db: Tx,
  userIds: number[],
  type: string,
  text: NotificationText,
  entityType: string | null,
  entityId: string | number | null,
): Promise<void> {
  if (!userIds.length) return;
  const recipients = [...new Set(userIds)];
  await db.notification.createMany({
    data: recipients.map((userId) => ({
      userId,
      type,
      ...text,
      entityType,
      entityId: entityId === null ? null : String(entityId),
    })),
  });
  // The worker sends it to their phones (milestone 3.8).
  await db.outboxEvent.create({
    data: {
      eventType: 'notification.push',
      aggregateType: entityType ?? 'notification',
      aggregateId: entityId === null ? '-' : String(entityId),
      payload: {
        userIds: recipients,
        type,
        ...text,
        entityType,
        entityId: entityId === null ? null : String(entityId),
      },
    },
  });
}

/** The sign-in(s) of a distributor. */
export async function loginsOf(db: Tx, distributorId: number): Promise<number[]> {
  const rows = await db.user.findMany({
    where: { distributorId, deletedAt: null },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Active staff whose roles grant a permission. */
export async function staffWith(db: Tx, permission: Permission): Promise<number[]> {
  const rows = await db.user.findMany({
    where: {
      userType: 'STAFF',
      status: 'ACTIVE',
      deletedAt: null,
      roles: { some: { role: { permissions: { some: { permission: { code: permission } } } } } },
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/**
 * The audit log (ARCHITECTURE §6): who did what, from where. Written in the
 * same transaction as the change where there is one; append-only.
 */
import type { Request } from 'express';
import { Prisma } from '../generated/prisma/client';
import type { Db } from './db';

type Tx = Pick<Db, 'auditLog'>;

export interface AuditEntry {
  actorUserId?: number | null;
  actorName?: string | null;
  actorType?: 'USER' | 'SYSTEM';
  action: string;
  entityType: string;
  entityId: string | number;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

/** Where a request came from, for the audit log. */
export function requestOrigin(req: Request) {
  return {
    ip: req.ip ?? null,
    userAgent: req.get('user-agent')?.slice(0, 255) ?? null,
    requestId: String(req.id),
  };
}

export async function audit(
  db: Tx,
  entry: AuditEntry,
  origin?: ReturnType<typeof requestOrigin>,
): Promise<void> {
  await db.auditLog.create({
    data: {
      actorUserId: entry.actorUserId ?? null,
      actorName: entry.actorName ?? null,
      actorType: entry.actorType ?? 'USER',
      action: entry.action,
      entityType: entry.entityType,
      entityId: String(entry.entityId),
      before: (entry.before ?? Prisma.DbNull) as Prisma.InputJsonValue,
      after: (entry.after ?? Prisma.DbNull) as Prisma.InputJsonValue,
      ip: origin?.ip ?? null,
      userAgent: origin?.userAgent ?? null,
      requestId: origin?.requestId ?? null,
    },
  });
}

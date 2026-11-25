/**
 * The inbox and announcements (FR-NTF-01..05; milestone 3.8), as the demo has them.
 *
 *   GET  /notifications                 one's own, unread first then newest (?unread=true)
 *   GET  /notifications/unread-count
 *   POST /notifications/read-all
 *   POST /notifications/:id/read
 *   GET  /announcements                 what was sent, newest first (announcements.send)
 *   POST /announcements                 to all active distributors, some routes or some
 *                                       distributors; inbox and phones (announcements.send)
 */
import type { RequestHandler } from 'express';
import { announcementInputSchema, pageQuerySchema } from '@dms/contracts';
import { z } from 'zod';
import { audit, requestOrigin } from '../../core/audit';
import type { Db } from '../../core/db';
import { notFound } from '../../core/http/errors';
import { ok, page } from '../../core/http/respond';
import { defineRoutes } from '../../core/http/routes';
import { idempotent } from '../../core/idempotency';
import { notify } from '../../core/notify';
import type { Prisma } from '../../generated/prisma/client';
import { principalOf } from '../auth/middleware';

const toNotification = (n: Prisma.NotificationGetPayload<object>) => ({
  id: n.id,
  type: n.type,
  titleEn: n.titleEn,
  titleHi: n.titleHi,
  bodyEn: n.bodyEn,
  bodyHi: n.bodyHi,
  entityType: n.entityType,
  entityId: n.entityId,
  readAt: n.readAt?.toISOString() ?? null,
  createdAt: n.createdAt.toISOString(),
});

export function notificationRoutes(db: Db, authenticate: RequestHandler) {
  const inbox = defineRoutes('/notifications', authenticate);
  const news = defineRoutes('/announcements', authenticate);

  inbox.get('/unread-count', 'signed-in', async (req, res) => {
    ok(res, {
      count: await db.notification.count({
        where: { userId: principalOf(req).userId, readAt: null },
      }),
    });
  });

  inbox.get('/', 'signed-in', async (req, res) => {
    const q = pageQuerySchema
      .extend({ unread: z.enum(['true', 'false']).optional() })
      .parse(req.query);
    const where: Prisma.NotificationWhereInput = {
      userId: principalOf(req).userId,
      ...(q.unread === 'true' ? { readAt: null } : {}),
    };
    // FR-NTF-01: unread first, then newest first (MySQL sorts NULL first ascending).
    const [rows, total] = await Promise.all([
      db.notification.findMany({
        where,
        orderBy: [
          { readAt: { sort: 'asc', nulls: 'first' } },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      db.notification.count({ where }),
    ]);
    page(res, rows.map(toNotification), { page: q.page, pageSize: q.pageSize, total });
  });

  inbox.post('/read-all', 'signed-in', async (req, res) => {
    await db.notification.updateMany({
      where: { userId: principalOf(req).userId, readAt: null },
      data: { readAt: new Date() },
    });
    ok(res, undefined);
  });

  inbox.post('/:id/read', 'signed-in', async (req, res) => {
    const userId = principalOf(req).userId;
    const n = await db.notification.findFirst({
      where: { id: Number(req.params.id) || 0, userId },
    });
    if (!n) throw notFound();
    if (!n.readAt)
      await db.notification.update({ where: { id: n.id }, data: { readAt: new Date() } });
    ok(res, undefined);
  });

  /** Names of the routes or distributors an announcement went to. */
  async function targetNames(kind: string, ids: number[]) {
    if (kind === 'ROUTES')
      return (
        await db.route.findMany({ where: { id: { in: ids } }, select: { nameEn: true } })
      ).map((r) => r.nameEn);
    if (kind === 'DISTRIBUTORS')
      return (
        await db.distributor.findMany({ where: { id: { in: ids } }, select: { firmName: true } })
      ).map((d) => d.firmName);
    return [];
  }

  type AnnouncementRow = Prisma.AnnouncementGetPayload<{
    include: { createdBy: { select: { fullName: true } } };
  }>;
  const toAnnouncement = async (a: AnnouncementRow) => ({
    id: a.id,
    titleEn: a.titleEn,
    titleHi: a.titleHi,
    bodyEn: a.bodyEn,
    bodyHi: a.bodyHi,
    targetKind: a.targetKind,
    targetNames: await targetNames(a.targetKind, (a.targetIds as number[] | null) ?? []),
    recipientCount: a.recipientCount,
    sentByName: a.createdBy?.fullName ?? '',
    createdAt: a.createdAt.toISOString(),
  });

  news.get('/', ['announcements.send'], async (req, res) => {
    const q = pageQuerySchema.parse(req.query);
    const [rows, total] = await Promise.all([
      db.announcement.findMany({
        include: { createdBy: { select: { fullName: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      db.announcement.count(),
    ]);
    page(res, await Promise.all(rows.map(toAnnouncement)), {
      page: q.page,
      pageSize: q.pageSize,
      total,
    });
  });

  news.post('/', ['announcements.send'], async (req, res) => {
    const p = principalOf(req);
    await idempotent(db, req, res, p.userId, { required: false }, async () => {
      const v = announcementInputSchema.parse(req.body);
      const t = v.target;
      // Active distributors only, as the demo sends them.
      const chosen = await db.distributor.findMany({
        where: {
          status: 'ACTIVE',
          deletedAt: null,
          ...(t.kind === 'ROUTES' ? { routes: { some: { routeId: { in: t.routeIds } } } } : {}),
          ...(t.kind === 'DISTRIBUTORS' ? { id: { in: t.distributorIds } } : {}),
        },
        select: { id: true },
      });
      const targetIds =
        t.kind === 'ROUTES' ? t.routeIds : t.kind === 'DISTRIBUTORS' ? t.distributorIds : [];
      const logins = await db.user.findMany({
        where: { distributorId: { in: chosen.map((d) => d.id) }, deletedAt: null },
        select: { id: true },
      });
      const id = await db.$transaction(async (tx) => {
        const a = await tx.announcement.create({
          data: {
            titleEn: v.titleEn,
            titleHi: v.titleHi,
            bodyEn: v.bodyEn,
            bodyHi: v.bodyHi,
            targetKind: t.kind,
            targetIds: targetIds.length ? targetIds : undefined,
            recipientCount: chosen.length,
            publishedAt: new Date(),
            createdById: p.userId,
          },
        });
        await notify(
          tx,
          logins.map((u) => u.id),
          'announcement',
          { titleEn: v.titleEn, titleHi: v.titleHi, bodyEn: v.bodyEn, bodyHi: v.bodyHi },
          'announcement',
          a.id,
        );
        return a.id;
      });
      await audit(
        db,
        {
          actorUserId: p.userId,
          actorName: p.fullName,
          action: 'announcement.send',
          entityType: 'announcement',
          entityId: id,
          after: { titleEn: v.titleEn, target: t.kind, recipients: chosen.length },
        },
        requestOrigin(req),
      );
      const a = await db.announcement.findUniqueOrThrow({
        where: { id },
        include: { createdBy: { select: { fullName: true } } },
      });
      return { status: 201, data: await toAnnouncement(a) };
    });
  });

  return {
    routers: [
      { base: '/notifications', router: inbox.router },
      { base: '/announcements', router: news.router },
    ],
    routes: [...inbox.routes, ...news.routes],
  };
}

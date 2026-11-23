/**
 * Retailers (FR-RET-01..10; D-07), for distributors and staff, as the demo
 * behaves:
 * - a distributor sees and adds only its own retailers (the distributor id
 *   comes from the session, never the request); staff with routes see only
 *   those routes; anything else is 404;
 * - a retailer sits on one of its distributor's routes;
 * - a mobile is unique among the same distributor's active retailers
 *   (FR-RET-05); a retailer created offline carries a client reference, and
 *   sending it again returns the same retailer;
 * - changes check `version`; activating or deactivating needs a reason;
 *   moving a retailer to another distributor keeps a history.
 */
import type { Request, RequestHandler, Router } from 'express';
import {
  retailerAdminCreateSchema,
  retailerListQuerySchema,
  retailerReassignSchema,
  retailerLocationSchema,
  retailerStatusChangeSchema,
  retailerUpdateSchema,
} from '@dms/contracts';
import { audit, requestOrigin } from '../../core/audit';
import type { Db } from '../../core/db';
import { conflict, invalidFields, notFound } from '../../core/http/errors';
import { ok, page } from '../../core/http/respond';
import { defineRoutes, type RouteDeclaration } from '../../core/http/routes';
import { idempotent } from '../../core/idempotency';
import { nextNumber } from '../../core/numbers';
import { Scope } from '../../core/scope';
import type { Prisma } from '../../generated/prisma/client';
import { principalOf } from '../auth/middleware';

const include = {
  distributor: { select: { firmName: true } },
  route: { select: { nameEn: true } },
} as const;
type Row = Prisma.RetailerGetPayload<{ include: typeof include }>;
const num = (d: Prisma.Decimal | null) => (d == null ? null : Number(d));

export const toRetailer = (r: Row) => ({
  id: r.id,
  code: r.code,
  distributorId: r.distributorId,
  distributorName: r.distributor.firmName,
  shopName: r.shopName,
  ownerName: r.ownerName,
  mobile: r.mobile,
  altMobile: r.altMobile,
  address: r.address,
  locality: r.locality,
  city: r.city,
  pincode: r.pincode,
  routeId: r.routeId,
  routeName: r.route.nameEn,
  latitude: num(r.latitude),
  longitude: num(r.longitude),
  locationAccuracyM: num(r.locationAccuracyM),
  locationCapturedAt: r.locationCapturedAt?.toISOString() ?? null,
  status: r.status,
  statusReason: r.statusReason,
  version: r.version,
  updatedAt: r.updatedAt.toISOString(),
});

const duplicateMobile = (message = 'Mobile in use') =>
  conflict('DUPLICATE', message, { fields: [{ path: 'mobile', code: 'validation.duplicate' }] });

/** The next retailer code, R100nn (also used by the masters upload). */
export async function nextRetailerCode(tx: Prisma.TransactionClient): Promise<string> {
  const rows = await tx.retailer.findMany({
    where: { code: { startsWith: 'R' } },
    select: { code: true },
  });
  const floor = rows.reduce((m, x) => Math.max(m, Number(x.code.replace(/\D/g, '') || 0)), 10000);
  return `R${await nextNumber(tx, 'RET', 'ALL', floor)}`;
}

export function retailerRoutes(db: Db, authenticate: RequestHandler) {
  const r = defineRoutes('/retailers', authenticate);
  const scopeOf = (req: Request) => new Scope(principalOf(req));
  const actorOf = (req: Request) => {
    const p = principalOf(req);
    return { actorUserId: p.userId, actorName: p.fullName };
  };

  function listWhere(req: Request, withStatus: boolean): Prisma.RetailerWhereInput {
    const q = retailerListQuerySchema.parse(req.query);
    const digits = q.q?.replace(/\D/g, '') ?? '';
    return {
      deletedAt: null,
      ...scopeOf(req).where(),
      ...(q.routeId ? { routeId: q.routeId } : {}),
      ...(q.distributorId && !scopeOf(req).isDistributor ? { distributorId: q.distributorId } : {}),
      ...(withStatus && q.status ? { status: q.status } : {}),
      ...(withStatus && q.missingLocation
        ? { latitude: q.missingLocation === 'true' ? null : { not: null } }
        : {}),
      ...(q.updatedSince ? { updatedAt: { gt: new Date(q.updatedSince) } } : {}),
      ...(q.q
        ? {
            OR: [
              { shopName: { contains: q.q } },
              { ownerName: { contains: q.q } },
              { code: { contains: q.q } },
              ...(digits.length >= 4 ? [{ mobile: { contains: digits } }] : []),
            ],
          }
        : {}),
    };
  }

  async function load(req: Request) {
    const id = Number(req.params.id);
    const row = Number.isInteger(id)
      ? await db.retailer.findFirst({ where: { id, deletedAt: null }, include })
      : null;
    return scopeOf(req).check(row);
  }

  /** The route must be one of the (active) distributor's routes. */
  async function checkRoute(distributorId: number, routeId: number) {
    const d = await db.distributor.findFirst({
      where: { id: distributorId, status: 'ACTIVE', deletedAt: null },
    });
    if (!d) throw invalidFields([{ path: 'distributorId', code: 'validation.required' }]);
    const assigned = await db.distributorRoute.findUnique({
      where: { distributorId_routeId: { distributorId, routeId } },
    });
    if (!assigned) throw invalidFields([{ path: 'routeId', code: 'validation.required' }]);
  }

  /** FR-RET-05: a mobile is unique among the same distributor's active retailers. */
  const mobileClash = async (distributorId: number, mobile: string, exceptId?: number) =>
    !!(await db.retailer.findFirst({
      where: {
        distributorId,
        status: 'ACTIVE',
        mobile,
        deletedAt: null,
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
    }));

  r.get('/stats', ['retailers.view'], async (req, res) => {
    const where = listWhere(req, false);
    const [total, active, missingLocation] = await Promise.all([
      db.retailer.count({ where }),
      db.retailer.count({ where: { ...where, status: 'ACTIVE' } }),
      db.retailer.count({ where: { ...where, latitude: null } }),
    ]);
    ok(res, { total, active, inactive: total - active, missingLocation });
  });

  r.get('/', ['retailers.view'], async (req, res) => {
    const q = retailerListQuerySchema.parse(req.query);
    const where = listWhere(req, true);
    const [field, dir] = (q.sort ?? 'shopName:asc').split(':');
    const d = dir === 'desc' ? 'desc' : 'asc';
    const orderBy: Prisma.RetailerOrderByWithRelationInput =
      field === 'code' ? { code: d } : field === 'updatedAt' ? { updatedAt: d } : { shopName: d };
    const [rows, total] = await Promise.all([
      db.retailer.findMany({
        where,
        include,
        orderBy: [orderBy, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      db.retailer.count({ where }),
    ]);
    page(res, rows.map(toRetailer), { page: q.page, pageSize: q.pageSize, total });
  });

  r.get('/:id', ['retailers.view'], async (req, res) => {
    ok(res, toRetailer(await load(req)));
  });

  r.get('/:id/history', ['retailers.view'], async (req, res) => {
    const row = await load(req);
    const moves = await db.retailerReassignment.findMany({
      where: { retailerId: row.id },
      include: {
        fromDistributor: { select: { firmName: true } },
        toDistributor: { select: { firmName: true } },
        changedBy: { select: { fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    ok(
      res,
      moves.map((h) => ({
        id: h.id,
        fromDistributorName: h.fromDistributor.firmName,
        toDistributorName: h.toDistributor.firmName,
        reason: h.reason,
        byName: h.changedBy?.fullName ?? '',
        at: h.createdAt.toISOString(),
      })),
    );
  });

  r.post('/', ['retailers.create'], async (req, res) => {
    const scope = scopeOf(req);
    await idempotent(db, req, res, principalOf(req).userId, { required: false }, async () => {
      const raw = (req.body ?? {}) as Record<string, unknown>;
      // A distributor always adds to its own list (USER_ROLES.md §2).
      const v = retailerAdminCreateSchema.parse(
        scope.isDistributor ? { ...raw, distributorId: scope.distributorId } : raw,
      );
      // A record made offline and sent again is the same retailer.
      if (v.clientRef) {
        const same = await db.retailer.findFirst({
          where: { clientRef: v.clientRef, distributorId: v.distributorId },
          include,
        });
        if (same) return { status: 200, data: toRetailer(same) };
      }
      await checkRoute(v.distributorId, v.routeId);
      if (!scope.allows({ distributorId: v.distributorId, routeId: v.routeId })) throw notFound();
      if (await mobileClash(v.distributorId, v.mobile)) throw duplicateMobile();
      const made = await db.$transaction(async (tx) => {
        return tx.retailer.create({
          data: {
            distributorId: v.distributorId,
            code: await nextRetailerCode(tx),
            clientRef: v.clientRef ?? null,
            shopName: v.shopName,
            ownerName: v.ownerName ?? null,
            mobile: v.mobile,
            altMobile: v.altMobile ?? null,
            address: v.address ?? null,
            locality: v.locality ?? null,
            city: v.city ?? null,
            pincode: v.pincode ?? null,
            routeId: v.routeId,
          },
          include,
        });
      });
      await audit(
        db,
        {
          ...actorOf(req),
          action: 'retailer.create',
          entityType: 'retailer',
          entityId: made.id,
          after: { shopName: made.shopName, distributorId: made.distributorId },
        },
        requestOrigin(req),
      );
      return { status: 201, data: toRetailer(made) };
    });
  });

  r.patch('/:id', ['retailers.update'], async (req, res) => {
    const row = await load(req);
    const v = retailerUpdateSchema.parse(req.body);
    if (v.version !== row.version) throw conflict('VERSION_CONFLICT', 'Changed elsewhere');
    await checkRoute(row.distributorId, v.routeId);
    if (await mobileClash(row.distributorId, v.mobile, row.id)) throw duplicateMobile();
    const done = await db.retailer.updateMany({
      where: { id: row.id, version: row.version },
      data: {
        shopName: v.shopName,
        ownerName: v.ownerName ?? null,
        mobile: v.mobile,
        altMobile: v.altMobile ?? null,
        address: v.address ?? null,
        locality: v.locality ?? null,
        city: v.city ?? null,
        pincode: v.pincode ?? null,
        routeId: v.routeId,
        version: { increment: 1 },
      },
    });
    if (done.count !== 1) throw conflict('VERSION_CONFLICT', 'Changed elsewhere');
    const after = await db.retailer.findUniqueOrThrow({ where: { id: row.id }, include });
    await audit(
      db,
      {
        ...actorOf(req),
        action: 'retailer.update',
        entityType: 'retailer',
        entityId: row.id,
        before: { shopName: row.shopName, mobile: row.mobile, routeId: row.routeId },
        after: { shopName: after.shopName, mobile: after.mobile, routeId: after.routeId },
      },
      requestOrigin(req),
    );
    ok(res, toRetailer(after));
  });

  r.patch('/:id/status', ['retailers.status'], async (req, res) => {
    const row = await load(req);
    const v = retailerStatusChangeSchema.parse(req.body);
    // FR-RET-07: activate or deactivate "with a reason".
    if (!v.reason) throw invalidFields([{ path: 'reason', code: 'validation.required' }]);
    if (v.status === 'ACTIVE' && (await mobileClash(row.distributorId, row.mobile, row.id)))
      throw duplicateMobile('Another active retailer uses this mobile');
    const after = await db.retailer.update({
      where: { id: row.id },
      data: { status: v.status, statusReason: v.reason, version: { increment: 1 } },
      include,
    });
    await audit(
      db,
      {
        ...actorOf(req),
        action: `retailer.status.${v.status.toLowerCase()}`,
        entityType: 'retailer',
        entityId: row.id,
        before: { status: row.status },
        after: { status: after.status, reason: after.statusReason },
      },
      requestOrigin(req),
    );
    ok(res, toRetailer(after));
  });

  /** FR-RET-06: the shop's GPS location, captured on the phone with its accuracy and time. */
  r.put('/:id/location', ['retailers.update'], async (req, res) => {
    const row = await load(req);
    const v = retailerLocationSchema.parse(req.body);
    const after = await db.retailer.update({
      where: { id: row.id },
      data: {
        latitude: v.latitude,
        longitude: v.longitude,
        locationAccuracyM: v.accuracyM,
        locationCapturedAt: new Date(),
        locationCapturedBy: principalOf(req).userId,
        version: { increment: 1 },
      },
      include,
    });
    await audit(
      db,
      {
        ...actorOf(req),
        action: 'retailer.location',
        entityType: 'retailer',
        entityId: row.id,
        after: { latitude: v.latitude, longitude: v.longitude, accuracyM: v.accuracyM },
      },
      requestOrigin(req),
    );
    ok(res, toRetailer(after));
  });

  r.post('/:id/reassign', ['retailers.reassign'], async (req, res) => {
    const row = await load(req);
    const v = retailerReassignSchema.parse(req.body);
    if (v.distributorId === row.distributorId)
      throw invalidFields([{ path: 'distributorId', code: 'validation.sameDistributor' }]);
    await checkRoute(v.distributorId, v.routeId);
    if (row.status === 'ACTIVE' && (await mobileClash(v.distributorId, row.mobile)))
      throw duplicateMobile('The new distributor already has an active retailer with this mobile');
    const actor = principalOf(req);
    const after = await db.$transaction(async (tx) => {
      await tx.retailerReassignment.create({
        data: {
          retailerId: row.id,
          fromDistributorId: row.distributorId,
          toDistributorId: v.distributorId,
          reason: v.reason,
          changedById: actor.userId,
        },
      });
      return tx.retailer.update({
        where: { id: row.id },
        data: { distributorId: v.distributorId, routeId: v.routeId, version: { increment: 1 } },
        include,
      });
    });
    await audit(
      db,
      {
        ...actorOf(req),
        action: 'retailer.reassign',
        entityType: 'retailer',
        entityId: row.id,
        before: { distributorId: row.distributorId, routeId: row.routeId },
        after: { distributorId: after.distributorId, routeId: after.routeId, reason: v.reason },
      },
      requestOrigin(req),
    );
    ok(res, toRetailer(after));
  });

  return { router: r.router as Router, routes: r.routes as RouteDeclaration[] };
}

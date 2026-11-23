/**
 * Master lists (API_SPECIFICATION §2 Masters; FR-ADM-03): routes, delivery
 * cycles, units, crate types, document types and product categories, plus
 * non-delivery dates (holidays). Lists are small, so a list returns every
 * row, active or not, and screens filter. The rules are the demo's: codes are
 * unique; empty optional text is stored as NULL; a status change only
 * switches isActive; every change is audited.
 */
import type { RequestHandler, Router } from 'express';
import type { z } from 'zod';
import {
  categoryInputSchema,
  crateTypeInputSchema,
  deliveryCycleInputSchema,
  documentTypeInputSchema,
  nonDeliveryDateInputSchema,
  routeInputSchema,
  statusChangeSchema,
  uomInputSchema,
  type Permission,
} from '@dms/contracts';
import { audit, requestOrigin } from '../../core/audit';
import type { Db } from '../../core/db';
import { conflict, invalidFields, notFound } from '../../core/http/errors';
import { created, ok } from '../../core/http/respond';
import { defineRoutes, type RouteDeclaration } from '../../core/http/routes';
import { Prisma } from '../../generated/prisma/client';
import { principalOf } from '../auth/middleware';

/** Optional text arrives as undefined or ""; the database stores NULL. */
export function nulls<T extends Record<string, unknown>>(input: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) out[k] = v === undefined || v === '' ? null : v;
  return out as T;
}

const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
const money = (d: Prisma.Decimal | null | undefined) => (d == null ? null : d.toFixed(2));
const duplicate = (path: string) =>
  conflict('DUPLICATE', 'Already exists', { fields: [{ path, code: 'validation.duplicate' }] });

type Row = {
  id: number;
  code: string;
  isActive: boolean;
  updatedAt: Date;
  deletedAt?: Date | null;
};

interface MasterConfig {
  /** Path under /api/v1. */
  path: string;
  /** Entity name in the audit log (as the demo wrote it). */
  entity: string;
  input: z.ZodType<Record<string, unknown>>;
  view: Permission;
  manage: Permission;
  list(db: Db): Promise<Row[]>;
  find(db: Db, id: number): Promise<Row | null>;
  byCode(db: Db, code: string): Promise<Row | null>;
  create(db: Db, data: Record<string, unknown>): Promise<Row>;
  update(db: Db, id: number, data: Record<string, unknown>): Promise<Row>;
  toDto(db: Db, row: Row): Promise<Record<string, unknown>> | Record<string, unknown>;
}

const base = (r: Row & { nameEn: string; nameHi: string | null }) => ({
  id: r.id,
  code: r.code,
  nameEn: r.nameEn,
  nameHi: r.nameHi,
  isActive: r.isActive,
  updatedAt: r.updatedAt.toISOString(),
  deletedAt: iso(r.deletedAt),
});

/* eslint-disable @typescript-eslint/no-explicit-any -- each master maps to its own Prisma delegate */
function delegateConfig(
  key:
    'route' | 'deliveryCycle' | 'unitOfMeasure' | 'crateType' | 'documentType' | 'productCategory',
): Pick<MasterConfig, 'list' | 'find' | 'byCode' | 'create' | 'update'> {
  const d = (db: Db) => (db as any)[key];
  const order =
    key === 'route' || key === 'deliveryCycle' || key === 'productCategory'
      ? [{ sortOrder: 'asc' }, { code: 'asc' }]
      : [{ code: 'asc' }];
  return {
    list: (db) => d(db).findMany({ orderBy: order }),
    find: (db, id) => d(db).findUnique({ where: { id } }),
    byCode: (db, code) => d(db).findUnique({ where: { code } }),
    create: (db, data) => d(db).create({ data }),
    update: (db, id, data) => d(db).update({ where: { id }, data }),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** A crate type as the contracts describe it (also /crates/types). */
export const crateTypeDto = (c: Prisma.CrateTypeGetPayload<object>) => ({
  ...base(c),
  colourHex: c.colourHex,
  imageUrl: c.imageKey,
  capacityUnits: c.capacityUnits,
  depositValue: money(c.depositValue),
});

const MASTERS: MasterConfig[] = [
  {
    path: '/masters/routes',
    entity: 'routes',
    input: routeInputSchema,
    view: 'masters.view',
    manage: 'masters.manage',
    ...delegateConfig('route'),
    toDto: async (db, row) => {
      const r = row as unknown as Prisma.RouteGetPayload<object>;
      return {
        ...base(r),
        depotName: r.depotName,
        city: r.city,
        district: r.district,
        state: r.state,
        sortOrder: r.sortOrder,
        distributorCount: await db.distributorRoute.count({ where: { routeId: r.id } }),
      };
    },
  },
  {
    path: '/masters/delivery-cycles',
    entity: 'deliveryCycles',
    input: deliveryCycleInputSchema,
    view: 'masters.view',
    manage: 'masters.manage',
    ...delegateConfig('deliveryCycle'),
    toDto: (_db, row) => {
      const c = row as unknown as Prisma.DeliveryCycleGetPayload<object>;
      return {
        ...base(c),
        cutoffTime: c.cutoffTime,
        cutoffDayOffset: c.cutoffDayOffset,
        activeWeekdays: (c.activeWeekdays as number[]) ?? [],
        deliveryWindowLabel: c.deliveryWindowLabel,
        sortOrder: c.sortOrder,
      };
    },
  },
  {
    path: '/masters/uom',
    entity: 'uom',
    input: uomInputSchema,
    view: 'masters.view',
    manage: 'masters.manage',
    ...delegateConfig('unitOfMeasure'),
    toDto: (_db, row) => base(row as unknown as Prisma.UnitOfMeasureGetPayload<object>),
  },
  {
    path: '/masters/crate-types',
    entity: 'crateTypes',
    input: crateTypeInputSchema,
    view: 'masters.view',
    manage: 'masters.manage',
    ...delegateConfig('crateType'),
    toDto: (_db, row) => crateTypeDto(row as unknown as Prisma.CrateTypeGetPayload<object>),
  },
  {
    path: '/masters/document-types',
    entity: 'documentTypes',
    input: documentTypeInputSchema,
    view: 'masters.view',
    manage: 'masters.manage',
    ...delegateConfig('documentType'),
    toDto: (_db, row) => {
      const t = row as unknown as Prisma.DocumentTypeGetPayload<object>;
      return { ...base(t), isMandatory: t.isMandatory, hasExpiry: t.hasExpiry };
    },
  },
  {
    path: '/categories',
    entity: 'categories',
    input: categoryInputSchema,
    view: 'products.view',
    manage: 'categories.manage',
    ...delegateConfig('productCategory'),
    toDto: async (db, row) => {
      const c = row as unknown as Prisma.ProductCategoryGetPayload<object>;
      return {
        ...base(c),
        iconKey: c.iconKey,
        sortOrder: c.sortOrder,
        productCount: await db.product.count({ where: { categoryId: c.id, deletedAt: null } }),
      };
    },
  },
];

/** Input fields as database columns (a JSON weekday list, a money string as a decimal). */
function toData(entity: string, input: Record<string, unknown>): Record<string, unknown> {
  const data = nulls(input);
  if (entity === 'crateTypes' && 'depositValue' in data)
    data.depositValue =
      data.depositValue === null ? null : new Prisma.Decimal(String(data.depositValue));
  return data;
}

export function masterRoutes(db: Db, authenticate: RequestHandler) {
  const all: { base: string; router: Router; routes: RouteDeclaration[] }[] = [];

  for (const cfg of MASTERS) {
    const r = defineRoutes(cfg.path, authenticate);
    const load = async (raw: unknown) => {
      const id = Number(raw);
      const row = Number.isInteger(id) ? await cfg.find(db, id) : null;
      if (!row) throw notFound();
      return row;
    };

    r.get('/', [cfg.view], async (_req, res) => {
      const rows = await cfg.list(db);
      ok(res, await Promise.all(rows.map((row) => cfg.toDto(db, row))));
    });

    r.post('/', [cfg.manage], async (req, res) => {
      const actor = principalOf(req);
      const input = cfg.input.parse(req.body) as { code: string } & Record<string, unknown>;
      if (await cfg.byCode(db, input.code)) throw duplicate('code');
      const row = await cfg.create(db, toData(cfg.entity, input));
      await audit(
        db,
        {
          actorUserId: actor.userId,
          actorName: actor.fullName,
          action: `${cfg.entity}.create`,
          entityType: cfg.entity,
          entityId: row.id,
          after: input,
        },
        requestOrigin(req),
      );
      created(res, await cfg.toDto(db, row));
    });

    r.patch('/:id', [cfg.manage], async (req, res) => {
      const actor = principalOf(req);
      const row = await load(req.params.id);
      const input = cfg.input.parse(req.body) as { code: string } & Record<string, unknown>;
      const clash = await cfg.byCode(db, input.code);
      if (clash && clash.id !== row.id) throw duplicate('code');
      const updated = await cfg.update(db, row.id, toData(cfg.entity, input));
      await audit(
        db,
        {
          actorUserId: actor.userId,
          actorName: actor.fullName,
          action: `${cfg.entity}.update`,
          entityType: cfg.entity,
          entityId: row.id,
          before: await cfg.toDto(db, row),
          after: input,
        },
        requestOrigin(req),
      );
      ok(res, await cfg.toDto(db, updated));
    });

    r.patch('/:id/status', [cfg.manage], async (req, res) => {
      const actor = principalOf(req);
      const row = await load(req.params.id);
      const { isActive } = statusChangeSchema.parse(req.body);
      const updated = await cfg.update(db, row.id, { isActive });
      await audit(
        db,
        {
          actorUserId: actor.userId,
          actorName: actor.fullName,
          action: `${cfg.entity}.status`,
          entityType: cfg.entity,
          entityId: row.id,
          before: { isActive: row.isActive },
          after: { isActive },
        },
        requestOrigin(req),
      );
      ok(res, await cfg.toDto(db, updated));
    });

    all.push({ base: cfg.path, router: r.router, routes: r.routes });
  }

  // Non-delivery dates (holidays) --------------------------------------------
  const holidays = defineRoutes('/masters/non-delivery-dates', authenticate);
  const toHoliday = (h: Prisma.NonDeliveryDateGetPayload<object>) => ({
    id: h.id,
    date: h.date.toISOString().slice(0, 10),
    deliveryCycleId: h.deliveryCycleId,
    routeId: h.routeId,
    reasonEn: h.reasonEn,
    reasonHi: h.reasonHi,
  });

  holidays.get('/', ['masters.view'], async (_req, res) => {
    const rows = await db.nonDeliveryDate.findMany({ orderBy: [{ date: 'asc' }, { id: 'asc' }] });
    ok(res, rows.map(toHoliday));
  });

  holidays.post('/', ['masters.manage'], async (req, res) => {
    const actor = principalOf(req);
    const v = nonDeliveryDateInputSchema.parse(req.body);
    if (
      v.deliveryCycleId !== null &&
      !(await db.deliveryCycle.findUnique({ where: { id: v.deliveryCycleId } }))
    )
      throw invalidFields([{ path: 'deliveryCycleId', code: 'validation.required' }]);
    if (v.routeId !== null && !(await db.route.findUnique({ where: { id: v.routeId } })))
      throw invalidFields([{ path: 'routeId', code: 'validation.required' }]);
    const date = new Date(`${v.date}T00:00:00.000Z`);
    const clash = await db.nonDeliveryDate.findFirst({
      where: { date, deliveryCycleId: v.deliveryCycleId, routeId: v.routeId },
    });
    if (clash) throw duplicate('date');
    const row = await db.nonDeliveryDate.create({
      data: {
        date,
        deliveryCycleId: v.deliveryCycleId,
        routeId: v.routeId,
        reasonEn: v.reasonEn,
        reasonHi: v.reasonHi || null,
      },
    });
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'nonDeliveryDates.create',
        entityType: 'nonDeliveryDates',
        entityId: row.id,
        after: toHoliday(row),
      },
      requestOrigin(req),
    );
    created(res, toHoliday(row));
  });

  holidays.delete('/:id', ['masters.manage'], async (req, res) => {
    const actor = principalOf(req);
    const id = Number(req.params.id);
    const row = Number.isInteger(id)
      ? await db.nonDeliveryDate.findUnique({ where: { id } })
      : null;
    if (!row) throw notFound();
    await db.nonDeliveryDate.delete({ where: { id } });
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'nonDeliveryDates.delete',
        entityType: 'nonDeliveryDates',
        entityId: id,
        before: toHoliday(row),
      },
      requestOrigin(req),
    );
    ok(res, undefined);
  });
  all.push({
    base: '/masters/non-delivery-dates',
    router: holidays.router,
    routes: holidays.routes,
  });

  return all;
}

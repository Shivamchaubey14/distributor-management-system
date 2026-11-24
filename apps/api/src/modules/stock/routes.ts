/**
 * Goods received and the stock register (DEC-059), read side, as the demo
 * keeps them: the register adds up posted receipts and returns, what was sent
 * to distributors (dispatched or delivered orders, at what was sent) and staff
 * corrections, through the domain's stockRegister.
 *
 *   GET /stock?date=     the register for a business date (stock.view)
 *   GET /grns            goods received notes, newest first (grn.view)
 *   GET /grns/:id
 *
 *   POST /grns, PUT /grns/:id, POST /grns/:id/cancel   record, change a draft, cancel (grn.create / grn.cancel)
 *   GET  /grns/expected?date=   what was ordered, per product (the GRN's reference)
 *   POST /stock/adjust          a correction or opening balance with a reason (stock.adjust)
 */
import type { RequestHandler } from 'express';
import {
  grnCancelSchema,
  grnInputSchema,
  signGrnSchema,
  stockAdjustInputSchema,
} from '@dms/contracts';
import { businessDateOf, grnNumber, stockRegister, type StockMove } from '@dms/domain';
import { z } from 'zod';
import type { Db } from '../../core/db';
import { audit, requestOrigin } from '../../core/audit';
import { AppError, conflict, invalidFields, notFound } from '../../core/http/errors';
import { created, ok } from '../../core/http/respond';
import { defineRoutes } from '../../core/http/routes';
import { nextNumber } from '../../core/numbers';
import type { Prisma } from '../../generated/prisma/client';
import { principalOf } from '../auth/middleware';
import { packOf } from '../catalogue/pricing';
import { asDate, dateOf } from '../orders/service';

const grnInclude = {
  lines: { orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.GrnInclude;
type GrnRow = Prisma.GrnGetPayload<{ include: typeof grnInclude }>;

export function toGrn(g: GrnRow, names: Map<number, string>) {
  const lines = g.lines.filter((l) => l.kind === 'RECEIVED');
  const returns = g.lines.filter((l) => l.kind === 'RETURNED');
  return {
    id: g.id,
    grnNumber: g.grnNumber,
    status: g.status,
    stockDate: dateOf(g.stockDate),
    receivedAt: g.receivedAt.toISOString(),
    supplierName: g.supplierName,
    transporterName: g.transporterName,
    vehicleNo: g.vehicleNo,
    lines: lines.map((l) => ({
      productId: l.productId,
      name: l.name,
      crates: l.crates,
      pieces: l.pieces,
      isMilk: l.isMilk,
      totalPieces: l.totalPieces,
    })),
    returns: returns.map((l) => ({
      productId: l.productId,
      name: l.name,
      crates: l.crates,
      pieces: l.pieces,
      reason: l.reason ?? '',
      totalPieces: l.totalPieces,
    })),
    emptyCratesSent: g.emptyCratesSent,
    remarks: g.remarks,
    totals: {
      milkCrates: g.milkCrates,
      productCrates: g.productCrates,
      netCrates: g.netCrates,
      returnedCrates: g.returnedCrates,
    },
    createdBy: g.createdByName,
    createdAt: g.createdAt.toISOString(),
    postedBy: g.postedById ? (names.get(g.postedById) ?? null) : null,
    postedAt: g.postedAt?.toISOString() ?? null,
    cancelledBy: g.cancelledById ? (names.get(g.cancelledById) ?? null) : null,
    cancelledAt: g.cancelledAt?.toISOString() ?? null,
    cancelReason: g.cancelReason,
    receiverSignature: g.receiverSignature,
    receiverSignedAt: g.receiverSignedAt?.toISOString() ?? null,
    receiverSignedBy: g.receiverSignedBy,
  };
}

/** Every stock movement up to a date: posted receipts and returns, goods sent, corrections. */
async function stockMoves(db: Db, upTo: string): Promise<StockMove[]> {
  const end = asDate(upTo);
  const [grns, orders, adjustments] = await Promise.all([
    db.grn.findMany({
      where: { status: 'POSTED', stockDate: { lte: end } },
      include: { lines: true },
    }),
    db.order.findMany({
      where: { status: { in: ['DISPATCHED', 'DELIVERED'] }, deliveryDate: { lte: end } },
      include: { items: { select: { productId: true, quantity: true, dispatchedQuantity: true } } },
    }),
    db.stockAdjustment.findMany({ where: { stockDate: { lte: end } } }),
  ]);
  const moves: StockMove[] = [];
  for (const g of grns)
    for (const l of g.lines)
      if (l.productId !== null)
        moves.push({
          productId: l.productId,
          date: dateOf(g.stockDate) as never,
          kind: l.kind === 'RECEIVED' ? 'RECEIVED' : 'RETURNED',
          pieces: l.totalPieces,
        });
  for (const o of orders)
    for (const l of o.items)
      moves.push({
        productId: l.productId,
        date: dateOf(o.deliveryDate) as never,
        kind: 'SOLD',
        pieces: l.dispatchedQuantity ?? l.quantity,
      });
  for (const a of adjustments)
    moves.push({
      productId: a.productId,
      date: dateOf(a.stockDate) as never,
      kind: 'ADJUSTED',
      pieces: a.pieces,
    });
  return moves;
}

export async function stockOn(db: Db, date: string) {
  const [products, moves, grns] = await Promise.all([
    db.product.findMany({
      where: { isActive: true, deletedAt: null },
      orderBy: { sortOrder: 'asc' },
      include: { uom: true, category: true },
    }),
    stockMoves(db, date),
    db.grn.findMany({
      where: { status: 'POSTED', stockDate: asDate(date) },
      select: { id: true, grnNumber: true },
    }),
  ]);
  const rows = stockRegister(
    date as never,
    products.map((p) => p.id),
    moves,
  );
  return {
    date,
    rows: rows.map((r) => {
      const p = products.find((x) => x.id === r.productId)!;
      return {
        ...r,
        sku: p.sku,
        nameEn: p.nameEn,
        nameHi: p.nameHi,
        pack: `${packOf(p.packSize)} ${p.uom.code}`.trim(),
        categoryCode: p.category.code,
        unitsPerCrate: p.unitsPerCrate,
      };
    }),
    grns,
  };
}

export function stockRoutes(db: Db, authenticate: RequestHandler) {
  const stock = defineRoutes('/stock', authenticate);
  const grns = defineRoutes('/grns', authenticate);

  stock.get('/', ['stock.view'], async (req, res) => {
    const { date } = z
      .object({
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
      })
      .parse(req.query);
    ok(res, await stockOn(db, date ?? businessDateOf(new Date())));
  });

  const staffNames = async (rows: GrnRow[]) => {
    const ids = [
      ...new Set(
        rows.flatMap((g) => [g.postedById, g.cancelledById]).filter((x): x is number => !!x),
      ),
    ];
    const users = await db.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, fullName: true },
    });
    return new Map(users.map((u) => [u.id, u.fullName]));
  };

  grns.get('/', ['grn.view'], async (req, res) => {
    const q = z
      .object({
        from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        to: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        status: z.enum(['DRAFT', 'POSTED', 'CANCELLED']).optional(),
        q: z.string().trim().max(60).optional(),
      })
      .parse(req.query);
    const rows = await db.grn.findMany({
      where: {
        ...(q.from || q.to
          ? {
              stockDate: {
                ...(q.from ? { gte: asDate(q.from) } : {}),
                ...(q.to ? { lte: asDate(q.to) } : {}),
              },
            }
          : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.q
          ? {
              OR: [
                { grnNumber: { contains: q.q } },
                { transporterName: { contains: q.q } },
                { vehicleNo: { contains: q.q } },
              ],
            }
          : {}),
      },
      include: grnInclude,
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: 500,
    });
    const names = await staffNames(rows);
    ok(
      res,
      rows.map((g) => toGrn(g, names)),
    );
  });

  /** What distributors ordered for a delivery, per product: the reference for the GRN. */
  grns.get('/expected', ['grn.view'], async (req, res) => {
    const { date } = z
      .object({
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
      })
      .parse(req.query);
    const day = date ?? businessDateOf(new Date());
    const items = await db.orderItem.findMany({
      where: {
        order: { deliveryDate: asDate(day), status: { notIn: ['DRAFT', 'CANCELLED', 'REJECTED'] } },
      },
      select: {
        productId: true,
        quantity: true,
        dispatchedQuantity: true,
        product: { select: { unitsPerCrate: true } },
      },
    });
    const pieces = new Map<number, { n: number; per: number | null }>();
    for (const l of items) {
      const c = pieces.get(l.productId) ?? { n: 0, per: l.product.unitsPerCrate };
      c.n += l.dispatchedQuantity ?? l.quantity;
      pieces.set(l.productId, c);
    }
    ok(
      res,
      [...pieces.entries()].map(([productId, c]) => ({
        productId,
        pieces: c.n,
        crates: c.per ? Math.ceil(c.n / c.per) : 0,
      })),
    );
  });

  grns.get('/:id', ['grn.view'], async (req, res) => {
    const g = await db.grn.findUnique({
      where: { id: Number(req.params.id) || 0 },
      include: grnInclude,
    });
    if (!g) throw notFound();
    ok(res, toGrn(g, await staffNames([g])));
  });

  /** Lines with something on them, checked; a hand-written item needs its name (as the demo). */
  async function fromInput(v: z.infer<typeof grnInputSchema>) {
    const ids = [
      ...new Set(
        [...v.lines, ...v.returns].map((l) => l.productId).filter((x): x is number => x !== null),
      ),
    ];
    const products = await db.product.findMany({
      where: { id: { in: ids } },
      include: { uom: true, category: { select: { code: true } } },
    });
    const errors: { path: string; code: string }[] = [];
    const build = (
      input: (z.infer<typeof grnInputSchema>['lines'][number] & { reason?: string | null })[],
      kind: 'RECEIVED' | 'RETURNED',
      key: 'lines' | 'returns',
    ) => {
      const out: Prisma.GrnLineCreateWithoutGrnInput[] = [];
      input.forEach((l, i) => {
        const crates = l.crates ?? 0;
        const pieces = l.pieces ?? 0;
        if (crates === 0 && pieces === 0) return;
        if (l.productId === null) {
          const name = (l.name ?? '').trim();
          if (!name) errors.push({ path: `${key}.${i}.name`, code: 'validation.required' });
          out.push({
            kind,
            name,
            crates,
            pieces,
            isMilk: false,
            totalPieces: 0,
            reason: l.reason ?? null,
            sortOrder: i,
          });
          return;
        }
        const p = products.find((x) => x.id === l.productId);
        if (!p) {
          errors.push({ path: `${key}.${i}.productId`, code: 'validation.required' });
          return;
        }
        out.push({
          kind,
          product: { connect: { id: p.id } },
          name: `${p.nameEn} ${packOf(p.packSize)} ${p.uom.code}`.trim(),
          crates,
          pieces,
          isMilk: kind === 'RECEIVED' && p.category.code === 'MILK',
          totalPieces: crates * (p.unitsPerCrate ?? 1) + pieces,
          reason: kind === 'RETURNED' ? (l.reason ?? '') : null,
          sortOrder: i,
        });
      });
      return out;
    };
    const lines = build(v.lines, 'RECEIVED', 'lines');
    const returns = build(v.returns, 'RETURNED', 'returns');
    if (lines.length === 0) errors.push({ path: 'lines', code: 'validation.grnEmpty' });
    if (errors.length) throw invalidFields(errors);
    const milkCrates = lines.filter((l) => l.isMilk).reduce((n, l) => n + (l.crates ?? 0), 0);
    const productCrates = lines.filter((l) => !l.isMilk).reduce((n, l) => n + (l.crates ?? 0), 0);
    return {
      lines: [...lines, ...returns],
      totals: {
        milkCrates,
        productCrates,
        netCrates: milkCrates + productCrates,
        returnedCrates: returns.reduce((n, r) => n + (r.crates ?? 0), 0),
      },
    };
  }

  /** GRN/26-27/0001: by financial year, from a locked counter (starting above any number in use). */
  async function nextGrnNumber(tx: Prisma.TransactionClient, date: string) {
    const fy = grnNumber(date as never, 0).slice(4, 9);
    const last = await tx.grn.findFirst({
      where: { grnNumber: { startsWith: `GRN/${fy}/` } },
      orderBy: { grnNumber: 'desc' },
      select: { grnNumber: true },
    });
    const seq = await nextNumber(tx, 'GRN', fy, last ? Number(last.grnNumber.split('/')[2]) : 0);
    return grnNumber(date as never, seq);
  }

  /** DEC-075: the receiver's signature given with the GRN: who recorded it signed, now. */
  const receiverSign = (v: z.infer<typeof grnInputSchema>, name: string) =>
    v.receiverSignature
      ? {
          receiverSignature: v.receiverSignature,
          receiverSignedAt: new Date(),
          receiverSignedBy: name,
        }
      : {};

  const header = (v: z.infer<typeof grnInputSchema>) => ({
    stockDate: asDate(v.stockDate),
    receivedAt: new Date(v.receivedAt),
    supplierName: v.supplierName,
    transporterName: v.transporterName,
    vehicleNo: v.vehicleNo,
    emptyCratesSent: v.emptyCratesSent,
    remarks: v.remarks || null,
  });

  grns.post('/', ['grn.create'], async (req, res) => {
    const p = principalOf(req);
    const v = grnInputSchema.parse(req.body);
    const built = await fromInput(v);
    const g = await db.$transaction(async (tx) =>
      tx.grn.create({
        data: {
          grnNumber: await nextGrnNumber(tx, v.stockDate),
          status: v.post ? 'POSTED' : 'DRAFT',
          ...header(v),
          ...receiverSign(v, p.fullName),
          ...built.totals,
          createdById: p.userId,
          createdByName: p.fullName,
          ...(v.post ? { postedById: p.userId, postedAt: new Date() } : {}),
          lines: { create: built.lines },
        },
        include: grnInclude,
      }),
    );
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: v.post ? 'grn.post' : 'grn.create',
        entityType: 'grn',
        entityId: g.grnNumber,
        after: { netCrates: g.netCrates, returnedCrates: g.returnedCrates },
      },
      requestOrigin(req),
    );
    created(res, toGrn(g, await staffNames([g])));
  });

  grns.put('/:id', ['grn.create'], async (req, res) => {
    const p = principalOf(req);
    const g0 = await db.grn.findUnique({ where: { id: Number(req.params.id) || 0 } });
    if (!g0) throw notFound();
    if (g0.status !== 'DRAFT')
      throw new AppError(422, 'INVALID_STATUS_TRANSITION', 'Only drafts change');
    const v = grnInputSchema.parse(req.body);
    const built = await fromInput(v);
    const g = await db.$transaction(async (tx) => {
      const r = await tx.grn.updateMany({
        where: { id: g0.id, status: 'DRAFT' },
        data: {
          ...header(v),
          ...receiverSign(v, p.fullName),
          ...built.totals,
          status: v.post ? 'POSTED' : 'DRAFT',
          ...(v.post ? { postedById: p.userId, postedAt: new Date() } : {}),
        },
      });
      if (r.count !== 1) throw new AppError(422, 'INVALID_STATUS_TRANSITION', 'Only drafts change');
      await tx.grnLine.deleteMany({ where: { grnId: g0.id } });
      for (const line of built.lines)
        await tx.grnLine.create({ data: { ...line, grn: { connect: { id: g0.id } } } });
      return tx.grn.findUniqueOrThrow({ where: { id: g0.id }, include: grnInclude });
    });
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: v.post ? 'grn.post' : 'grn.update',
        entityType: 'grn',
        entityId: g.grnNumber,
        after: { netCrates: g.netCrates },
      },
      requestOrigin(req),
    );
    ok(res, toGrn(g, await staffNames([g])));
  });

  grns.post('/:id/cancel', ['grn.cancel'], async (req, res) => {
    const p = principalOf(req);
    const g0 = await db.grn.findUnique({ where: { id: Number(req.params.id) || 0 } });
    if (!g0) throw notFound();
    if (g0.status === 'CANCELLED')
      throw new AppError(422, 'INVALID_STATUS_TRANSITION', 'Already cancelled');
    const { reason } = grnCancelSchema.parse(req.body);
    const r = await db.grn.updateMany({
      where: { id: g0.id, status: { not: 'CANCELLED' } },
      data: {
        status: 'CANCELLED',
        cancelledById: p.userId,
        cancelledAt: new Date(),
        cancelReason: reason,
      },
    });
    if (r.count !== 1) throw new AppError(422, 'INVALID_STATUS_TRANSITION', 'Already cancelled');
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'grn.cancel',
        entityType: 'grn',
        entityId: g0.grnNumber,
        before: { status: g0.status },
        after: { status: 'CANCELLED', reason },
      },
      requestOrigin(req),
    );
    const g = await db.grn.findUniqueOrThrow({ where: { id: g0.id }, include: grnInclude });
    ok(res, toGrn(g, await staffNames([g])));
  });

  /**
   * DEC-075: the receiver signs a GRN already recorded (one saved without a
   * signature, or a draft). Not on a cancelled GRN. Once a posted GRN carries
   * the receiver's signature, only an administrator (grn.cancel) can replace it.
   */
  grns.put('/:id/signature', ['grn.create'], async (req, res) => {
    const p = principalOf(req);
    const g0 = await db.grn.findUnique({ where: { id: Number(req.params.id) || 0 } });
    if (!g0) throw notFound();
    if (g0.status === 'CANCELLED')
      throw new AppError(422, 'INVALID_STATUS_TRANSITION', 'Cancelled GRNs are not signed');
    const { signature } = signGrnSchema.parse(req.body);
    const had = g0.receiverSignature !== null;
    if (had && g0.status === 'POSTED' && !p.permissions.includes('grn.cancel'))
      throw conflict('SIGNATURE_LOCKED', 'Signed: only an administrator can sign again');
    await db.grn.update({
      where: { id: g0.id },
      data: {
        receiverSignature: signature,
        receiverSignedAt: new Date(),
        receiverSignedBy: p.fullName,
      },
    });
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'grn.receiver_signed',
        entityType: 'grn',
        entityId: g0.grnNumber,
        before: { signed: had },
        after: { signed: true, name: p.fullName },
      },
      requestOrigin(req),
    );
    const g = await db.grn.findUniqueOrThrow({ where: { id: g0.id }, include: grnInclude });
    ok(res, toGrn(g, await staffNames([g])));
  });

  stock.post('/adjust', ['stock.adjust'], async (req, res) => {
    const p = principalOf(req);
    const v = stockAdjustInputSchema.parse(req.body);
    if (!(await db.product.count({ where: { id: v.productId } })))
      throw invalidFields([{ path: 'productId', code: 'validation.required' }]);
    const row = await db.stockAdjustment.create({
      data: {
        stockDate: asDate(v.date),
        productId: v.productId,
        pieces: v.pieces,
        reason: v.reason,
        createdById: p.userId,
        createdByName: p.fullName,
      },
    });
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'stock.adjust',
        entityType: 'product',
        entityId: v.productId,
        after: { date: v.date, pieces: v.pieces, reason: v.reason },
      },
      requestOrigin(req),
    );
    created(res, {
      id: row.id,
      date: v.date,
      productId: v.productId,
      pieces: v.pieces,
      reason: v.reason,
      by: p.fullName,
      at: row.createdAt.toISOString(),
    });
  });

  return {
    routers: [
      { base: '/stock', router: stock.router },
      { base: '/grns', router: grns.router },
    ],
    routes: [...stock.routes, ...grns.routes],
  };
}

/**
 * Crates (FR-CRT-01..14, D-08, WORKFLOWS.md §3.3; milestone 3.7), as the demo
 * keeps them. A balance is always what the ledger says: every movement
 * recomputes the balances it touches from the transactions (the domain's
 * crateBalances) in the same database transaction, and a nightly
 * reconciliation rebuilds them all.
 *
 *   GET  /crates/types                         active crate types (crates.view)
 *   POST /crates/returns | /crates/issues      a distributor's movement with a shop (crates.create)
 *   POST /crates/dairy-movements               dairy ↔ distributor, by staff (crates.dairy)
 *   POST /crates/adjustments                   opening balance or correction, with a reason (crates.adjust)
 *   GET  /crates/transactions[/:id]            the ledger (crates.view)
 *   POST /crates/transactions/:id/cancel       the distributor's own return, same day (crates.cancel)
 *   POST /crates/transactions/:id/verify       verify or reject a submitted return (crates.verify)
 *   GET  /crates/daily                         day-by-day movement for a distributor (crates.view)
 *   GET  /crates/balances                      who holds how many (crates.view)
 */
import type { Request, RequestHandler } from 'express';
import {
  crateAdjustmentSchema,
  crateBalanceQuerySchema,
  crateDailyQuerySchema,
  crateTxnListQuerySchema,
  crateVerifySchema,
  dairyCrateTxnSchema,
  retailerCrateTxnSchema,
} from '@dms/contracts';
import {
  addDays,
  businessDateOf,
  crateBalances,
  dailyCrateMovements,
  type CratePartyType,
  type CrateTxnType,
} from '@dms/domain';
import { audit, requestOrigin } from '../../core/audit';
import type { Db } from '../../core/db';
import { AppError, conflict, forbidden, invalidFields, notFound } from '../../core/http/errors';
import { created, ok, page } from '../../core/http/respond';
import { defineRoutes } from '../../core/http/routes';
import { idempotent } from '../../core/idempotency';
import { loginsOf, notify } from '../../core/notify';
import { nextNumber } from '../../core/numbers';
import type { Prisma } from '../../generated/prisma/client';
import { principalOf } from '../auth/middleware';
import type { LoadedPrincipal } from '../auth/principal';
import { crateTypeDto } from '../catalogue/masters';
import { asDate, dateOf } from '../orders/service';

type Tx = Prisma.TransactionClient | Db;

export const TXN_PREFIX: Record<CrateTxnType, string> = {
  RETAILER_RETURN: 'CR',
  RETAILER_ISSUE: 'CI',
  DAIRY_ISSUE: 'DI',
  DAIRY_RETURN: 'DR',
  ADJUSTMENT: 'CA',
};

const txnInclude = {
  items: { orderBy: { crateTypeId: 'asc' } },
  distributor: { select: { id: true, code: true, firmName: true } },
  retailer: { select: { id: true, code: true, shopName: true } },
  order: { select: { orderNumber: true } },
} satisfies Prisma.CrateTransactionInclude;
type TxnRow = Prisma.CrateTransactionGetPayload<{ include: typeof txnInclude }>;

/** "CR261120-000004" (FR-CRT-05): the sequence runs per prefix and date. */
export async function nextTxnNumber(
  tx: Prisma.TransactionClient,
  type: CrateTxnType,
  date: string,
) {
  const prefix = `${TXN_PREFIX[type]}${date.slice(2).replace(/-/g, '')}`;
  // A series starts above any number already in use (the demo history has no counter row).
  const last = await tx.crateTransaction.findFirst({
    where: { txnNumber: { startsWith: `${prefix}-` } },
    orderBy: { txnNumber: 'desc' },
    select: { txnNumber: true },
  });
  const floor = last ? Number(last.txnNumber.split('-')[1]) : 0;
  const seq = await nextNumber(tx, `CRATE-${TXN_PREFIX[type]}`, prefix.slice(2), floor);
  return `${prefix}-${String(seq).padStart(6, '0')}`;
}

/** The transactions that make one party's balance (D-08). */
function ledgerWhere(party: CratePartyType, partyId: number): Prisma.CrateTransactionWhereInput {
  return party === 'RETAILER'
    ? {
        retailerId: partyId,
        OR: [
          { txnType: { in: ['RETAILER_ISSUE', 'RETAILER_RETURN'] } },
          { txnType: 'ADJUSTMENT', adjustmentParty: 'RETAILER' },
        ],
      }
    : {
        distributorId: partyId,
        OR: [
          { txnType: { in: ['DAIRY_ISSUE', 'DAIRY_RETURN'] } },
          { txnType: 'ADJUSTMENT', adjustmentParty: 'DISTRIBUTOR' },
        ],
      };
}

/** Recompute one party's kept balances from its ledger. */
export async function syncBalances(tx: Tx, party: CratePartyType, partyId: number) {
  const txns = await tx.crateTransaction.findMany({
    where: ledgerWhere(party, partyId),
    include: { items: true },
    orderBy: { id: 'asc' },
  });
  const map = crateBalances(
    party,
    txns.map((t) => ({
      txnType: t.txnType,
      status: t.status,
      adjustmentParty: t.adjustmentParty ?? undefined,
      items: t.items,
    })),
  );
  const existing = await tx.crateBalance.findMany({ where: { partyType: party, partyId } });
  const types = new Set([...map.keys(), ...existing.map((b) => b.crateTypeId)]);
  const lastTxnId = txns.at(-1)?.id ?? null;
  for (const crateTypeId of types) {
    const balance = map.get(crateTypeId) ?? 0;
    const was = existing.find((b) => b.crateTypeId === crateTypeId);
    if (was && was.balance === balance) continue;
    await tx.crateBalance.upsert({
      where: { partyType_partyId_crateTypeId: { partyType: party, partyId, crateTypeId } },
      create: { partyType: party, partyId, crateTypeId, balance, lastTxnId },
      update: { balance, lastTxnId },
    });
  }
}

/** The nightly reconciliation: every party's balances rebuilt from the ledger; returns how many were corrected. */
export async function reconcileCrates(db: Db): Promise<number> {
  const before = await db.crateBalance.findMany();
  const parties = await db.crateTransaction.findMany({
    select: { distributorId: true, retailerId: true, txnType: true, adjustmentParty: true },
    distinct: ['distributorId', 'retailerId', 'txnType', 'adjustmentParty'],
  });
  const keys = new Set<string>(before.map((b) => `${b.partyType}:${b.partyId}`));
  for (const p of parties) {
    const retailerSide =
      p.txnType === 'RETAILER_ISSUE' ||
      p.txnType === 'RETAILER_RETURN' ||
      (p.txnType === 'ADJUSTMENT' && p.adjustmentParty === 'RETAILER');
    keys.add(
      retailerSide && p.retailerId ? `RETAILER:${p.retailerId}` : `DISTRIBUTOR:${p.distributorId}`,
    );
  }
  for (const key of keys) {
    const [party, id] = key.split(':') as [CratePartyType, string];
    await syncBalances(db, party, Number(id));
  }
  const after = await db.crateBalance.findMany();
  return after.filter((a) => {
    const b = before.find(
      (x) =>
        x.partyType === a.partyType && x.partyId === a.partyId && x.crateTypeId === a.crateTypeId,
    );
    return !b || b.balance !== a.balance;
  }).length;
}

export function crateRoutes(db: Db, authenticate: RequestHandler) {
  const r = defineRoutes('/crates', authenticate);

  const isDistributor = (p: LoadedPrincipal) => p.userType === 'DISTRIBUTOR';
  /** May this user see this distributor's crates? (A distributor its own; staff their routes.) */
  async function canSee(p: LoadedPrincipal, distributorId: number) {
    if (isDistributor(p)) return p.distributor?.id === distributorId;
    if (!p.routeIds.length) return true;
    return (
      (await db.distributorRoute.count({ where: { distributorId, routeId: { in: p.routeIds } } })) >
      0
    );
  }
  function toTxn(t: TxnRow, p: LoadedPrincipal) {
    const today = businessDateOf(new Date());
    return {
      id: t.id,
      txnNumber: t.txnNumber,
      txnType: t.txnType,
      status: t.status,
      txnDate: dateOf(t.txnDate),
      distributor: { id: t.distributor.id, code: t.distributor.code, name: t.distributor.firmName },
      retailer: t.retailer
        ? { id: t.retailer.id, code: t.retailer.code, name: t.retailer.shopName }
        : null,
      orderNumber: t.order?.orderNumber ?? null,
      items: t.items.map((i) => ({
        crateTypeId: i.crateTypeId,
        crateTypeName: names.get(i.crateTypeId) ?? '',
        quantity: i.quantity,
        verifiedQuantity: i.verifiedQuantity,
      })),
      totalQuantity: t.items.reduce((n, i) => n + (i.verifiedQuantity ?? i.quantity), 0),
      notes: t.notes,
      verificationRemarks: t.verificationRemarks,
      createdByName: t.createdByName,
      createdAt: t.createdAt.toISOString(),
      // FR-CRT-08: the distributor's own return, still submitted, on the same day.
      canCancel:
        isDistributor(p) &&
        t.txnType === 'RETAILER_RETURN' &&
        t.status === 'SUBMITTED' &&
        t.createdById === p.userId &&
        businessDateOf(t.createdAt) === today,
    };
  }
  let names = new Map<number, string>();
  const loadNames = async () => {
    names = new Map(
      (await db.crateType.findMany({ select: { id: true, nameEn: true } })).map((c) => [
        c.id,
        c.nameEn,
      ]),
    );
  };
  async function typeErrors(items: { crateTypeId: number }[]) {
    const active = new Set(
      (
        await db.crateType.findMany({
          where: { isActive: true, deletedAt: null },
          select: { id: true },
        })
      ).map((c) => c.id),
    );
    return items.flatMap((it, i) =>
      active.has(it.crateTypeId)
        ? []
        : [{ path: `items.${i}.crateTypeId`, code: 'validation.required' }],
    );
  }
  const reload = async (id: number) => {
    await loadNames();
    return db.crateTransaction.findUniqueOrThrow({ where: { id }, include: txnInclude });
  };

  r.get('/types', ['crates.view'], async (_req, res) => {
    const types = await db.crateType.findMany({
      where: { isActive: true, deletedAt: null },
      orderBy: { id: 'asc' },
    });
    ok(res, types.map(crateTypeDto));
  });

  /** Retailer returns and issues by a distributor (FR-CRT-01..05). */
  const retailerMovement =
    (type: 'RETAILER_RETURN' | 'RETAILER_ISSUE') =>
    async (req: Request, res: Parameters<RequestHandler>[1]) => {
      const p = principalOf(req);
      if (!isDistributor(p) || !p.distributor)
        throw forbidden('Distributors record retailer movements');
      const distributorId = p.distributor.id;
      await idempotent(db, req, res, p.userId, { required: false }, async () => {
        const v = retailerCrateTxnSchema.parse(req.body);
        // Offline records come back with their client reference: never saved twice.
        if (v.clientRef) {
          const seen = await db.crateTransaction.findUnique({ where: { clientRef: v.clientRef } });
          if (seen) {
            if (seen.distributorId !== distributorId)
              throw conflict('DUPLICATE', 'Reference already used');
            return { status: 201, data: toTxn(await reload(seen.id), p) };
          }
        }
        const retailer = await db.retailer.findFirst({
          where: { id: v.retailerId, distributorId, deletedAt: null },
        });
        if (!retailer) throw notFound();
        // FR-RET-07: inactive retailers cannot be chosen for new crate movements.
        if (retailer.status !== 'ACTIVE')
          throw new AppError(422, 'RETAILER_INACTIVE', 'Retailer inactive');
        const settings = (await db.appSetting.findUnique({ where: { key: 'crates' } }))?.value as
          { backdateDays?: number } | undefined;
        const today = businessDateOf(new Date());
        const earliest = addDays(today, -(settings?.backdateDays ?? 3));
        if (v.txnDate > today)
          throw invalidFields([{ path: 'txnDate', code: 'validation.futureDate' }]);
        if (v.txnDate < earliest)
          throw new AppError(422, 'BACKDATE_LIMIT_EXCEEDED', 'Too far back', { earliest });
        const bad = await typeErrors(v.items);
        if (bad.length) throw invalidFields(bad);
        const id = await db.$transaction(async (tx) => {
          const t = await tx.crateTransaction.create({
            data: {
              txnNumber: await nextTxnNumber(tx, type, v.txnDate),
              clientRef: v.clientRef ?? null,
              distributorId,
              retailerId: retailer.id,
              txnType: type,
              txnDate: asDate(v.txnDate),
              notes: v.notes || null,
              createdById: p.userId,
              createdByName: p.fullName,
              items: {
                create: v.items.map((i) => ({ crateTypeId: i.crateTypeId, quantity: i.quantity })),
              },
            },
          });
          await syncBalances(tx, 'RETAILER', retailer.id);
          return t.id;
        });
        const t = await reload(id);
        await audit(
          db,
          {
            actorUserId: p.userId,
            actorName: p.fullName,
            action: `crates.${type.toLowerCase()}`,
            entityType: 'crate_txn',
            entityId: id,
            after: { txnNumber: t.txnNumber, retailerId: retailer.id, items: v.items },
          },
          requestOrigin(req),
        );
        return { status: 201, data: toTxn(t, p) };
      });
    };
  r.post('/returns', ['crates.create'], retailerMovement('RETAILER_RETURN'));
  r.post('/issues', ['crates.create'], retailerMovement('RETAILER_ISSUE'));

  r.post('/dairy-movements', ['crates.dairy'], async (req, res) => {
    const p = principalOf(req);
    await idempotent(db, req, res, p.userId, { required: false }, async () => {
      const v = dairyCrateTxnSchema.parse(req.body);
      const d = await db.distributor.findFirst({ where: { id: v.distributorId, deletedAt: null } });
      if (!d || !(await canSee(p, d.id))) throw notFound();
      if (v.orderId !== undefined) {
        const o = await db.order.findFirst({ where: { id: v.orderId, distributorId: d.id } });
        if (!o) throw invalidFields([{ path: 'orderId', code: 'validation.required' }]);
        // One dispatch record per order; corrections go through adjustments.
        if (
          v.type === 'DAIRY_ISSUE' &&
          (await db.crateTransaction.count({
            where: { orderId: o.id, txnType: 'DAIRY_ISSUE', status: { not: 'CANCELLED' } },
          }))
        )
          throw conflict('DUPLICATE', 'Crates already recorded for this order');
      }
      if (v.txnDate > businessDateOf(new Date()))
        throw invalidFields([{ path: 'txnDate', code: 'validation.futureDate' }]);
      const bad = await typeErrors(v.items);
      if (bad.length) throw invalidFields(bad);
      const id = await db.$transaction(async (tx) => {
        const t = await tx.crateTransaction.create({
          data: {
            txnNumber: await nextTxnNumber(tx, v.type, v.txnDate),
            distributorId: d.id,
            orderId: v.orderId ?? null,
            txnType: v.type,
            txnDate: asDate(v.txnDate),
            notes: v.notes || null,
            createdById: p.userId,
            createdByName: p.fullName,
            items: {
              create: v.items.map((i) => ({ crateTypeId: i.crateTypeId, quantity: i.quantity })),
            },
          },
        });
        await syncBalances(tx, 'DISTRIBUTOR', d.id);
        return t.id;
      });
      const t = await reload(id);
      await audit(
        db,
        {
          actorUserId: p.userId,
          actorName: p.fullName,
          action: `crates.${v.type.toLowerCase()}`,
          entityType: 'crate_txn',
          entityId: id,
          after: {
            txnNumber: t.txnNumber,
            distributorId: d.id,
            orderId: t.orderId,
            items: v.items,
          },
        },
        requestOrigin(req),
      );
      return { status: 201, data: toTxn(t, p) };
    });
  });

  r.post('/adjustments', ['crates.adjust'], async (req, res) => {
    const p = principalOf(req);
    const v = crateAdjustmentSchema.parse(req.body);
    const retailer =
      v.partyType === 'RETAILER'
        ? await db.retailer.findFirst({ where: { id: v.partyId, deletedAt: null } })
        : null;
    const distributorId = retailer ? retailer.distributorId : v.partyId;
    const d = await db.distributor.findFirst({ where: { id: distributorId, deletedAt: null } });
    if ((v.partyType === 'RETAILER' && !retailer) || !d || !(await canSee(p, distributorId)))
      throw notFound();
    const bad = await typeErrors(v.items);
    if (bad.length) throw invalidFields(bad);
    const id = await db.$transaction(async (tx) => {
      const t = await tx.crateTransaction.create({
        data: {
          txnNumber: await nextTxnNumber(tx, 'ADJUSTMENT', v.txnDate),
          distributorId,
          retailerId: retailer?.id ?? null,
          txnType: 'ADJUSTMENT',
          adjustmentParty: v.partyType,
          txnDate: asDate(v.txnDate),
          notes: v.reason,
          createdById: p.userId,
          createdByName: p.fullName,
          items: {
            create: v.items.map((i) => ({ crateTypeId: i.crateTypeId, quantity: i.delta })),
          },
        },
      });
      await syncBalances(
        tx,
        v.partyType,
        v.partyType === 'RETAILER' ? retailer!.id : distributorId,
      );
      return t.id;
    });
    // FR-CRT-13: adjustments need a reason and are audited.
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'crates.adjustment',
        entityType: 'crate_txn',
        entityId: id,
        after: { partyType: v.partyType, partyId: v.partyId, items: v.items, reason: v.reason },
      },
      requestOrigin(req),
    );
    created(res, toTxn(await reload(id), p));
  });

  r.get('/transactions', ['crates.view'], async (req, res) => {
    const p = principalOf(req);
    const q = crateTxnListQuerySchema.parse(req.query);
    const where: Prisma.CrateTransactionWhereInput = {
      ...(isDistributor(p)
        ? { distributorId: p.distributor?.id ?? -1 }
        : p.routeIds.length
          ? { distributor: { routes: { some: { routeId: { in: p.routeIds } } } } }
          : {}),
      ...(q.txnType ? { txnType: q.txnType } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.retailerId ? { retailerId: q.retailerId } : {}),
      ...(q.distributorId && !isDistributor(p) ? { distributorId: q.distributorId } : {}),
      ...(q.dateFrom || q.dateTo
        ? {
            txnDate: {
              ...(q.dateFrom ? { gte: asDate(q.dateFrom) } : {}),
              ...(q.dateTo ? { lte: asDate(q.dateTo) } : {}),
            },
          }
        : {}),
      ...(q.q && q.q.length >= 2 ? { txnNumber: { contains: q.q } } : {}),
    };
    const [rows, total] = await Promise.all([
      db.crateTransaction.findMany({
        where,
        include: txnInclude,
        orderBy: [{ txnDate: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      db.crateTransaction.count({ where }),
    ]);
    await loadNames();
    page(
      res,
      rows.map((t) => toTxn(t, p)),
      { page: q.page, pageSize: q.pageSize, total },
    );
  });

  const visible = async (req: Request) => {
    const p = principalOf(req);
    const t = await db.crateTransaction.findUnique({
      where: { id: Number(req.params.id) || 0 },
      include: txnInclude,
    });
    if (!t || !(await canSee(p, t.distributorId))) throw notFound();
    await loadNames();
    return { p, t };
  };

  r.get('/transactions/:id', ['crates.view'], async (req, res) => {
    const { p, t } = await visible(req);
    ok(res, toTxn(t, p));
  });

  r.post('/transactions/:id/cancel', ['crates.cancel'], async (req, res) => {
    const { p, t } = await visible(req);
    if (!toTxn(t, p).canCancel)
      throw conflict('INVALID_STATUS_TRANSITION', 'Only today’s submitted returns');
    await db.$transaction(async (tx) => {
      const r2 = await tx.crateTransaction.updateMany({
        where: { id: t.id, status: 'SUBMITTED' },
        data: { status: 'CANCELLED' },
      });
      if (r2.count !== 1) throw conflict('INVALID_STATUS_TRANSITION', 'Changed elsewhere');
      if (t.retailerId) await syncBalances(tx, 'RETAILER', t.retailerId);
    });
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'crates.cancel',
        entityType: 'crate_txn',
        entityId: t.id,
        before: { status: 'SUBMITTED' },
        after: { status: 'CANCELLED' },
      },
      requestOrigin(req),
    );
    ok(res, toTxn(await reload(t.id), p));
  });

  r.post('/transactions/:id/verify', ['crates.verify'], async (req, res) => {
    const { p, t } = await visible(req);
    if (t.txnType !== 'RETAILER_RETURN' || t.status !== 'SUBMITTED')
      throw conflict('INVALID_STATUS_TRANSITION', 'Only submitted returns are verified');
    const v = crateVerifySchema.parse(req.body);
    const corrected = (v.items ?? []).some(
      (c) => t.items.find((i) => i.crateTypeId === c.crateTypeId)?.quantity !== c.verifiedQuantity,
    );
    // FR-CRT-07: a rejection or a corrected quantity needs a reason.
    if ((v.decision === 'REJECTED' || corrected) && !v.remarks)
      throw invalidFields([{ path: 'remarks', code: 'validation.required' }]);
    await db.$transaction(async (tx) => {
      const r2 = await tx.crateTransaction.updateMany({
        where: { id: t.id, status: 'SUBMITTED' },
        data: {
          status: v.decision,
          verificationRemarks: v.remarks ?? null,
          verifiedById: p.userId,
          verifiedAt: new Date(),
        },
      });
      if (r2.count !== 1) throw conflict('INVALID_STATUS_TRANSITION', 'Changed elsewhere');
      if (v.decision === 'VERIFIED')
        for (const c of v.items ?? []) {
          const item = t.items.find((i) => i.crateTypeId === c.crateTypeId);
          if (item)
            await tx.crateTransactionItem.update({
              where: { id: item.id },
              data: { verifiedQuantity: c.verifiedQuantity },
            });
        }
      if (t.retailerId) await syncBalances(tx, 'RETAILER', t.retailerId);
    });
    const verified = v.decision === 'VERIFIED';
    const remarks = v.remarks ?? null;
    await notify(
      db,
      await loginsOf(db, t.distributorId),
      verified ? 'crates.verified' : 'crates.rejected',
      verified
        ? {
            titleEn: 'Crate return verified',
            titleHi: 'क्रेट वापसी सत्यापित',
            bodyEn: `Return ${t.txnNumber} was verified${remarks ? `: ${remarks}` : '.'}`,
            bodyHi: `वापसी ${t.txnNumber} सत्यापित हुई${remarks ? `: ${remarks}` : '।'}`,
          }
        : {
            titleEn: 'Crate return rejected',
            titleHi: 'क्रेट वापसी अस्वीकृत',
            bodyEn: `Return ${t.txnNumber} was rejected: ${remarks ?? ''}`,
            bodyHi: `वापसी ${t.txnNumber} अस्वीकृत हुई: ${remarks ?? ''}`,
          },
      'crate_txn',
      t.id,
    );
    const after = await reload(t.id);
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: `crates.${v.decision.toLowerCase()}`,
        entityType: 'crate_txn',
        entityId: t.id,
        before: {
          status: 'SUBMITTED',
          items: t.items.map((i) => ({ crateTypeId: i.crateTypeId, quantity: i.quantity })),
        },
        after: {
          status: after.status,
          items: after.items.map((i) => ({
            crateTypeId: i.crateTypeId,
            verifiedQuantity: i.verifiedQuantity,
          })),
          remarks,
        },
      },
      requestOrigin(req),
    );
    ok(res, toTxn(after, p));
  });

  r.get('/daily', ['crates.view'], async (req, res) => {
    const p = principalOf(req);
    const q = crateDailyQuerySchema.parse(req.query);
    const distributorId = isDistributor(p) ? (p.distributor?.id ?? -1) : (q.distributorId ?? null);
    if (distributorId === null)
      throw invalidFields([{ path: 'distributorId', code: 'validation.required' }]);
    if (!(await canSee(p, distributorId))) throw notFound();
    // A quarter at most keeps the day list readable.
    if (addDays(q.dateFrom, 92) < q.dateTo)
      throw invalidFields([{ path: 'dateTo', code: 'validation.dateRange' }]);
    const txns = await db.crateTransaction.findMany({
      where: { distributorId, txnDate: { lte: asDate(q.dateTo) } },
      include: { items: true },
    });
    ok(
      res,
      dailyCrateMovements(
        txns.map((t) => ({
          txnType: t.txnType,
          status: t.status,
          adjustmentParty: t.adjustmentParty ?? undefined,
          items: t.items,
          txnDate: dateOf(t.txnDate),
        })),
        q.dateFrom,
        q.dateTo,
        q.crateTypeId ?? null,
      ),
    );
  });

  r.get('/balances', ['crates.view'], async (req, res) => {
    const p = principalOf(req);
    const q = crateBalanceQuerySchema.parse(req.query);
    const own = isDistributor(p) ? (p.distributor?.id ?? -1) : null;
    const routes = !isDistributor(p) && p.routeIds.length ? p.routeIds : null;
    const needle = q.q && q.q.length >= 2 ? q.q : undefined;
    const parties =
      q.partyType === 'RETAILER'
        ? (
            await db.retailer.findMany({
              where: {
                deletedAt: null,
                ...(own !== null ? { distributorId: own } : {}),
                ...(routes ? { routeId: { in: routes } } : {}),
                ...(q.distributorId ? { distributorId: q.distributorId } : {}),
                ...(q.routeId ? { routeId: q.routeId } : {}),
                ...(q.retailerId ? { id: q.retailerId } : {}),
                ...(needle
                  ? { OR: [{ shopName: { contains: needle } }, { code: { contains: needle } }] }
                  : {}),
              },
              select: { id: true, code: true, shopName: true },
            })
          ).map((x) => ({ id: x.id, code: x.code as string | null, name: x.shopName }))
        : (
            await db.distributor.findMany({
              where: {
                deletedAt: null,
                status: { notIn: ['PENDING_APPROVAL', 'REJECTED'] },
                ...(own !== null ? { id: own } : {}),
                ...(routes ? { routes: { some: { routeId: { in: routes } } } } : {}),
                ...(q.distributorId ? { id: q.distributorId } : {}),
                ...(q.routeId ? { routes: { some: { routeId: q.routeId } } } : {}),
                ...(needle
                  ? { OR: [{ firmName: { contains: needle } }, { code: { contains: needle } }] }
                  : {}),
              },
              select: { id: true, code: true, firmName: true },
            })
          ).map((x) => ({ id: x.id, code: x.code, name: x.firmName }));
    const [balances, types] = await Promise.all([
      db.crateBalance.findMany({
        where: { partyType: q.partyType, partyId: { in: parties.map((x) => x.id) } },
      }),
      db.crateType.findMany({ select: { id: true, nameEn: true, isActive: true } }),
    ]);
    const rows = parties
      .map((x) => {
        const mine = balances.filter((b) => b.partyId === x.id);
        // Every active type is shown (0 when none are held), and any other type still held.
        const shown = types.filter(
          (t) => t.isActive || mine.some((b) => b.crateTypeId === t.id && b.balance !== 0),
        );
        return {
          partyType: q.partyType,
          partyId: x.id,
          partyCode: x.code,
          partyName: x.name,
          balances: shown.map((t) => ({
            crateTypeId: t.id,
            crateTypeName: t.nameEn,
            balance: mine.find((b) => b.crateTypeId === t.id)?.balance ?? 0,
          })),
          total: mine.reduce((n, b) => n + b.balance, 0),
          lastMovementAt: mine.length
            ? new Date(Math.max(...mine.map((b) => b.updatedAt.getTime()))).toISOString()
            : null,
        };
      })
      .sort((a, b) => b.total - a.total);
    page(res, rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize), {
      page: q.page,
      pageSize: q.pageSize,
      total: rows.length,
    });
  });

  return { router: r.router, routes: r.routes };
}

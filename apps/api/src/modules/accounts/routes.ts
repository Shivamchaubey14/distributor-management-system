/**
 * Distributor accounts (Q-29, Q-14 as answered 21 Nov 2026; milestone 3.6b,
 * read side and recording payments), as the demo keeps them: bills and
 * short-supply credits come from delivered orders (so a corrected delivered
 * quantity corrects the account), payments are stored. Outstanding is
 * billed − credit − paid; negative means paid ahead.
 *
 *   GET  /accounts/me          a distributor's own statement
 *   GET  /accounts/overview    totals across the accounts in scope (staff)
 *   GET  /accounts             one line per distributor, most owed first
 *   GET  /accounts/:id         a statement, newest entry first
 *   POST /accounts/:id/payments  record a payment; an order it pays in full
 *                                is confirmed at once (DEC-051)
 */
import type { Request, RequestHandler } from 'express';
import {
  accountListQuerySchema,
  paymentInputSchema,
  type AccountEntry,
  type AccountStatement,
  type AccountSummary,
} from '@dms/contracts';
import {
  businessDateOf,
  entryEffect,
  extraQuantity,
  extraSupplyCharge,
  fromPaise,
  outstandingOf,
  shortQuantity,
  shortSupplyCredit,
  toPaise,
  type AccountEntryKind,
} from '@dms/domain';
import { audit, requestOrigin } from '../../core/audit';
import type { Db } from '../../core/db';
import { forbidden, invalidFields, notFound } from '../../core/http/errors';
import { ok, page } from '../../core/http/respond';
import { defineRoutes } from '../../core/http/routes';
import { idempotent } from '../../core/idempotency';
import { loginsOf, notify } from '../../core/notify';
import type { Prisma } from '../../generated/prisma/client';
import { principalOf } from '../auth/middleware';
import type { LoadedPrincipal } from '../auth/principal';
import { rupees, orderText } from '../orders/messages';
import {
  asDate,
  dateOf,
  historyRow,
  lineOf,
  orderMessageOf,
  orderTotals,
  paymentStates,
  SYSTEM,
} from '../orders/service';

const KIND_ORDER: Record<AccountEntryKind, number> = { BILL: 0, CREDIT: 1, PAYMENT: 2 };
type Draft = Omit<AccountEntry, 'balance'> & { paise: number };
type Party = {
  id: number;
  code: string | null;
  firmName: string;
  primaryRoute: { id: number; code: string; nameEn: string } | null;
};

export const partySelect = {
  id: true,
  code: true,
  firmName: true,
  primaryRoute: { select: { id: true, code: true, nameEn: true } },
} as const;

/** Every entry of these distributors' accounts, oldest first, per distributor. */
async function draftsOf(db: Db, ids: number[]) {
  const [orders, payments] = await Promise.all([
    db.order.findMany({
      where: { distributorId: { in: ids }, status: 'DELIVERED' },
      include: { items: true },
    }),
    db.payment.findMany({ where: { distributorId: { in: ids } } }),
  ]);
  const out = new Map<number, Draft[]>(ids.map((id) => [id, []]));
  const blank = {
    mode: null,
    reference: null,
    note: null,
    recordedBy: null,
    shortUnits: null,
    extraUnits: null,
  };
  for (const o of orders) {
    const lines = o.items.map((i) => lineOf(i));
    const order = { id: o.id, orderNumber: o.orderNumber };
    const date = dateOf(o.deliveryDate);
    const list = out.get(o.distributorId)!;
    const billed = orderTotals(lines).grandPaise;
    list.push({
      ...blank,
      id: `BILL-${o.id}`,
      kind: 'BILL',
      date,
      amount: fromPaise(billed),
      paise: billed,
      order,
    });
    // DEC-048: units sent beyond the order are billed separately, at the order price.
    const extra = extraSupplyCharge(lines);
    if (extra > 0)
      list.push({
        ...blank,
        id: `EXTRA-${o.id}`,
        kind: 'BILL',
        date,
        amount: fromPaise(extra),
        paise: extra,
        order,
        extraUnits: lines.reduce((s, l) => s + extraQuantity(l), 0),
      });
    const credit = shortSupplyCredit(lines);
    if (credit > 0)
      list.push({
        ...blank,
        id: `CREDIT-${o.id}`,
        kind: 'CREDIT',
        date,
        amount: fromPaise(credit),
        paise: credit,
        order,
        shortUnits: lines.reduce((s, l) => s + shortQuantity(l), 0),
      });
  }
  for (const p of payments)
    out.get(p.distributorId)!.push({
      ...blank,
      id: `PAYMENT-${p.id}`,
      kind: 'PAYMENT',
      date: dateOf(p.paymentDate),
      amount: p.amount.toFixed(2),
      paise: toPaise(p.amount.toFixed(2)),
      order: null,
      mode: p.mode,
      reference: p.reference,
      note: p.note,
      recordedBy: p.recordedByName,
    });
  for (const list of out.values())
    list.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
        a.id.localeCompare(b.id, undefined, { numeric: true }),
    );
  return out;
}

function summaryOf(d: Party, drafts: Draft[]): AccountSummary {
  const sum = (kind: AccountEntryKind) =>
    drafts.filter((x) => x.kind === kind).reduce((s, x) => s + x.paise, 0);
  const totals = { billed: sum('BILL'), credit: sum('CREDIT'), paid: sum('PAYMENT') };
  const r = d.primaryRoute;
  return {
    distributor: { id: d.id, code: d.code ?? '', name: d.firmName },
    route: r ? { id: r.id, code: r.code, name: r.nameEn } : null,
    billed: fromPaise(totals.billed),
    credit: fromPaise(totals.credit),
    paid: fromPaise(totals.paid),
    outstanding: fromPaise(outstandingOf(totals)),
    lastPaymentDate: drafts.filter((x) => x.kind === 'PAYMENT').at(-1)?.date ?? null,
  };
}

export async function statementOf(db: Db, d: Party): Promise<AccountStatement> {
  const drafts = (await draftsOf(db, [d.id])).get(d.id)!;
  let balance = 0;
  const entries = drafts.map(({ paise, ...e }) => {
    balance += entryEffect(e.kind, paise);
    return { ...e, balance: fromPaise(balance) };
  });
  return { summary: summaryOf(d, drafts), entries: entries.reverse() };
}

/** Approved distributors (they have a code) on the staff member's routes. */
function accountsWhere(p: LoadedPrincipal): Prisma.DistributorWhereInput {
  return {
    code: { not: null },
    deletedAt: null,
    ...(p.routeIds.length ? { routes: { some: { routeId: { in: p.routeIds } } } } : {}),
  };
}

export async function summaries(
  db: Db,
  p: LoadedPrincipal,
  where: Prisma.DistributorWhereInput = {},
) {
  const parties = await db.distributor.findMany({
    where: { ...accountsWhere(p), ...where },
    select: partySelect,
  });
  const drafts = await draftsOf(
    db,
    parties.map((d) => d.id),
  );
  return parties.map((d) => summaryOf(d, drafts.get(d.id)!));
}

/**
 * Record a payment; a submitted order now paid in full is confirmed (DEC-051),
 * as the demo's recordPaymentAndConfirm.
 */
export async function recordPayment(db: Db, distributorId: number, write: () => Promise<unknown>) {
  const before = (await paymentStates(db, [distributorId])).get(distributorId)?.orders;
  await write();
  const after = (await paymentStates(db, [distributorId])).get(distributorId)?.orders;
  const waiting = await db.order.findMany({
    where: { distributorId, status: 'SUBMITTED' },
    include: { deliveryCycle: { select: { code: true } } },
  });
  for (const o of waiting) {
    const was = before?.get(o.id);
    const is = after?.get(o.id);
    if (!is || is.due <= 0 || is.status !== 'PAID' || was?.status === 'PAID') continue;
    const done = await db.$transaction(async (tx) => {
      const r = await tx.order.updateMany({
        where: { id: o.id, status: 'SUBMITTED' },
        data: { status: 'CONFIRMED', confirmedAt: new Date(), version: { increment: 1 } },
      });
      if (r.count === 1)
        await tx.orderStatusHistory.create({
          data: historyRow(o, 'SUBMITTED', 'CONFIRMED', SYSTEM, null, null, 'PAID_CONFIRMED'),
        });
      return r.count === 1;
    });
    if (done)
      await notify(
        db,
        await loginsOf(db, distributorId),
        'order.paid_confirmed',
        orderText('PAID_CONFIRMED', orderMessageOf(o)),
        'order',
        o.id,
      );
  }
}

export function accountRoutes(db: Db, authenticate: RequestHandler) {
  const r = defineRoutes('/accounts', authenticate);

  const staffOf = (req: Request) => {
    const p = principalOf(req);
    if (p.userType !== 'STAFF') throw forbidden('Staff only');
    return p;
  };
  const party = (p: LoadedPrincipal, id: number) =>
    db.distributor.findFirst({ where: { id, ...accountsWhere(p) }, select: partySelect });

  r.get('/me', ['accounts.view'], async (req, res) => {
    const p = principalOf(req);
    if (p.userType !== 'DISTRIBUTOR' || !p.distributor) throw forbidden('Distributors only');
    const d = await db.distributor.findUniqueOrThrow({
      where: { id: p.distributor.id },
      select: partySelect,
    });
    ok(res, await statementOf(db, d));
  });

  r.get('/overview', ['accounts.view'], async (req, res) => {
    const all = await summaries(db, staffOf(req));
    const total = (k: 'billed' | 'credit' | 'paid' | 'outstanding') =>
      fromPaise(all.reduce((s, a) => s + toPaise(a[k]), 0));
    ok(res, {
      billed: total('billed'),
      credit: total('credit'),
      paid: total('paid'),
      outstanding: total('outstanding'),
      owingCount: all.filter((a) => toPaise(a.outstanding) > 0).length,
      generatedAt: new Date().toISOString(),
    });
  });

  r.get('/', ['accounts.view'], async (req, res) => {
    const p = staffOf(req);
    const q = accountListQuerySchema.parse(req.query);
    const rows = (
      await summaries(db, p, {
        ...(q.q
          ? {
              OR: [
                { firmName: { contains: q.q } },
                { code: { contains: q.q } },
                { ownerName: { contains: q.q } },
              ],
            }
          : {}),
        ...(q.routeId ? { routes: { some: { routeId: q.routeId } } } : {}),
      })
    )
      .filter((a) => q.owing !== 'true' || toPaise(a.outstanding) > 0)
      .sort((a, b) => toPaise(b.outstanding) - toPaise(a.outstanding));
    page(res, rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize), {
      page: q.page,
      pageSize: q.pageSize,
      total: rows.length,
    });
  });

  r.get('/:id', ['accounts.view'], async (req, res) => {
    const d = await party(staffOf(req), Number(req.params.id) || 0);
    if (!d) throw notFound();
    ok(res, await statementOf(db, d));
  });

  r.post('/:id/payments', ['accounts.payments.record'], async (req, res) => {
    const p = staffOf(req);
    const d = await party(p, Number(req.params.id) || 0);
    if (!d) throw notFound();
    await idempotent(db, req, res, p.userId, { required: false }, async () => {
      const v = paymentInputSchema.parse(req.body);
      if (v.date > businessDateOf(new Date()))
        throw invalidFields([{ path: 'date', code: 'validation.futureDate' }]);
      await recordPayment(db, d.id, () =>
        db.payment.create({
          data: {
            distributorId: d.id,
            paymentDate: asDate(v.date),
            amount: v.amount,
            mode: v.mode,
            reference: v.reference || null,
            note: v.note || null,
            recordedById: p.userId,
            recordedByName: p.fullName,
          },
        }),
      );
      await audit(
        db,
        {
          actorUserId: p.userId,
          actorName: p.fullName,
          action: 'account.payment',
          entityType: 'distributor',
          entityId: d.id,
          after: { amount: v.amount, date: v.date, mode: v.mode, reference: v.reference || null },
        },
        requestOrigin(req),
      );
      await notify(
        db,
        await loginsOf(db, d.id),
        'account.payment',
        {
          titleEn: 'Payment received',
          titleHi: 'भुगतान प्राप्त हुआ',
          bodyEn: `We have recorded your payment of ${rupees(v.amount)} dated ${v.date}. Thank you.`,
          bodyHi: `${v.date} का आपका ${rupees(v.amount)} का भुगतान दर्ज कर लिया गया है। धन्यवाद।`,
        },
        'account',
        d.id,
      );
      return { status: 201, data: await statementOf(db, d) };
    });
  });

  return { router: r.router, routes: r.routes };
}

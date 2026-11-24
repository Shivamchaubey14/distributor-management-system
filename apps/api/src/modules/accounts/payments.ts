/**
 * Paying (DEC-043, DEC-051, DEC-060, DEC-061; milestone 3.6b), as the demo does:
 *
 *   POST /payments/intents              a distributor asks to pay an order (optionally
 *                                       using credit first) or the whole outstanding
 *   GET  /payments/intents/:id          the request and, once paid, its receipt
 *   GET  /payments/options/:orderId     what is left on an order and the credit to use
 *   POST /payments/credit               pay an order from credit alone
 *   POST /orders/:id/payment-request    staff ask for the balance of an order (DEC-060)
 *   POST /payments/intents/:id/simulate development only: what the payment provider's
 *                                       webhook will do when the money lands
 *
 * A request lives 15 minutes. A payment made for an order pays that order;
 * anything it does not need is credit, which pays an order only when the
 * distributor chooses to use it. An order paid in full is confirmed at once.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { createPaymentIntentSchema, useCreditSchema } from '@dms/contracts';
import { businessDateOf, fromPaise, toPaise } from '@dms/domain';
import { audit, requestOrigin } from '../../core/audit';
import type { Db } from '../../core/db';
import { AppError, conflict, forbidden, notFound } from '../../core/http/errors';
import { created, ok } from '../../core/http/respond';
import { defineRoutes } from '../../core/http/routes';
import { loginsOf, notify } from '../../core/notify';
import { Prisma } from '../../generated/prisma/client';
import { principalOf } from '../auth/middleware';
import type { LoadedPrincipal } from '../auth/principal';
import { rupees } from '../orders/messages';
import { asDate, paymentStates } from '../orders/service';
import { partySelect, recordPayment, statementOf } from './routes';

const INTENT_TTL_MS = 15 * 60_000;

type IntentRow = Prisma.PaymentIntentGetPayload<{
  include: {
    order: { select: { orderNumber: true } };
    distributor: { select: { code: true; id: true } };
    requestedBy: { select: { fullName: true } };
  };
}>;
const intentInclude = {
  order: { select: { orderNumber: true } },
  distributor: { select: { code: true, id: true } },
  requestedBy: { select: { fullName: true } },
} as const;

/** What the payer quotes: the order number, or the distributor's code. */
const quoteOf = (i: IntentRow) =>
  i.order?.orderNumber ?? i.distributor.code ?? String(i.distributor.id);

export function publicIntent(i: IntentRow) {
  return {
    id: i.id,
    orderId: i.orderId,
    orderNumber: i.order?.orderNumber ?? null,
    amount: i.amount.toFixed(2),
    reference: quoteOf(i),
    status: i.status,
    createdAt: i.createdAt.toISOString(),
    expiresAt: i.expiresAt.toISOString(),
    paid:
      i.status === 'PAID' && i.paidAt
        ? {
            at: i.paidAt.toISOString(),
            utr: i.utr ?? '',
            payerName: i.payerName ?? '',
            payerVpa: i.payerVpa ?? '',
            payeeName: i.payeeName ?? '',
          }
        : null,
    breakdown:
      i.dueAmount !== null
        ? {
            due: i.dueAmount.toFixed(2),
            paidForOrder: (i.paidForOrder ?? new Prisma.Decimal(0)).toFixed(2),
            fromCredit: (i.fromCredit ?? new Prisma.Decimal(0)).toFixed(2),
          }
        : null,
    requestedBy: i.requestedBy?.fullName ?? null,
    creditUsed: i.creditUsed.toFixed(2),
  };
}

/** DEC-060 / DEC-061: what is left to pay on one order and how it was worked out. */
async function orderBalance(db: Db, distributorId: number, orderId: number) {
  const states = (await paymentStates(db, [distributorId])).get(distributorId);
  const p = states?.orders.get(orderId);
  if (!p) return { amount: 0, breakdown: null, credit: states?.credit ?? 0 };
  return {
    amount: Math.max(0, p.due - p.paid),
    breakdown: { due: p.due, paidForOrder: p.paid - p.fromCredit, fromCredit: p.fromCredit },
    credit: states!.credit,
  };
}

async function options(
  db: Db,
  distributorId: number,
  o: { id: number; orderNumber: string | null },
) {
  const states = (await paymentStates(db, [distributorId])).get(distributorId);
  const p = states?.orders.get(o.id);
  const due = p?.due ?? 0;
  const paid = p?.paid ?? 0;
  return {
    orderId: o.id,
    orderNumber: o.orderNumber,
    due: fromPaise(due),
    paidForOrder: fromPaise(paid - (p?.fromCredit ?? 0)),
    fromCredit: fromPaise(p?.fromCredit ?? 0),
    balance: fromPaise(Math.max(0, due - paid)),
    creditAvailable: fromPaise(states?.credit ?? 0),
  };
}

/** DEC-061: use up to `amount` of the distributor's credit on an order (never more than there is). */
async function useCredit(
  db: Db | Prisma.TransactionClient,
  distributorId: number,
  orderId: number,
  amount: number,
  at: Date,
) {
  const credit = (await paymentStates(db, [distributorId])).get(distributorId)?.credit ?? 0;
  const take = Math.min(amount, credit);
  if (take <= 0) return 0;
  await db.creditApplication.create({
    data: {
      distributorId,
      orderId,
      appliedOn: asDate(businessDateOf(at)),
      amount: new Prisma.Decimal(fromPaise(take)),
    },
  });
  return take;
}

async function newIntent(
  db: Db,
  distributorId: number,
  order: { id: number; orderNumber: string | null } | null,
  base: string,
  amount: number,
  extra: {
    breakdown: { due: number; paidForOrder: number; fromCredit: number } | null;
    requestedById: number | null;
    creditUsed?: number;
  },
) {
  const row = await db.paymentIntent.create({
    data: {
      id: randomUUID(),
      distributorId,
      orderId: order?.id ?? null,
      amount: new Prisma.Decimal(fromPaise(amount)),
      // The UPI link's own reference (tr=…), unique per request; the payer quotes `base`.
      reference: `${base.replace(/[^A-Za-z0-9]/g, '').slice(0, 24)}${randomBytes(4).toString('hex').toUpperCase()}`,
      expiresAt: new Date(Date.now() + INTENT_TTL_MS),
      dueAmount: extra.breakdown ? new Prisma.Decimal(fromPaise(extra.breakdown.due)) : null,
      paidForOrder: extra.breakdown
        ? new Prisma.Decimal(fromPaise(extra.breakdown.paidForOrder))
        : null,
      fromCredit: extra.breakdown
        ? new Prisma.Decimal(fromPaise(extra.breakdown.fromCredit))
        : null,
      creditUsed: new Prisma.Decimal(fromPaise(extra.creditUsed ?? 0)),
      requestedById: extra.requestedById,
    },
    include: intentInclude,
  });
  return row;
}

export function paymentRoutes(db: Db, authenticate: RequestHandler, opts: { simulate: boolean }) {
  const pay = defineRoutes('/payments', authenticate);
  const orders = defineRoutes('/orders', authenticate);

  /** The signed-in distributor. */
  async function ownDistributor(req: Request) {
    const p = principalOf(req);
    if (p.userType !== 'DISTRIBUTOR' || !p.distributor) throw forbidden('Distributors only');
    return {
      p,
      d: await db.distributor.findUniqueOrThrow({
        where: { id: p.distributor.id },
        select: partySelect,
      }),
    };
  }
  const ownOrder = async (distributorId: number, id: number) => {
    const o = await db.order.findFirst({
      where: { id, distributorId },
      select: { id: true, orderNumber: true },
    });
    if (!o) throw notFound();
    return o;
  };
  /** A request the user may see: their own, or one of a distributor on the staff member's routes. */
  async function readableIntent(p: LoadedPrincipal, id: string) {
    const i = await db.paymentIntent.findUnique({ where: { id }, include: intentInclude });
    if (!i) throw notFound();
    if (p.userType === 'DISTRIBUTOR') {
      if (i.distributorId !== p.distributor?.id) throw notFound();
    } else {
      if (!p.permissions.includes('accounts.view')) throw forbidden();
      if (p.routeIds.length) {
        const inScope = await db.distributorRoute.count({
          where: { distributorId: i.distributorId, routeId: { in: p.routeIds } },
        });
        if (!inScope) throw notFound();
      }
    }
    // A request not paid in time expires.
    if (i.status === 'PENDING' && i.expiresAt.getTime() < Date.now()) {
      await db.paymentIntent.updateMany({
        where: { id: i.id, status: 'PENDING' },
        data: { status: 'EXPIRED' },
      });
      return { ...i, status: 'EXPIRED' as const };
    }
    return i;
  }

  pay.post('/intents', ['accounts.view'], async (req, res) => {
    const { d } = await ownDistributor(req);
    const v = createPaymentIntentSchema.parse(req.body ?? {});
    if (v.orderId) {
      const o = await ownOrder(d.id, v.orderId);
      const { amount, breakdown, credit } = await orderBalance(db, d.id, o.id);
      if (amount <= 0) throw conflict('NOTHING_TO_PAY', 'Nothing to pay');
      // DEC-061: with "Use my credit" ticked, credit goes first and the QR is for the rest.
      const fromCredit = v.useCredit ? Math.min(credit, amount) : 0;
      if (fromCredit >= amount)
        throw conflict('COVERED_BY_CREDIT', 'Your credit covers this order');
      const i = await newIntent(
        db,
        d.id,
        o,
        o.orderNumber ?? d.code ?? String(d.id),
        amount - fromCredit,
        {
          breakdown,
          requestedById: null,
          creditUsed: fromCredit,
        },
      );
      return created(res, publicIntent(i));
    }
    const amount = toPaise((await statementOf(db, d)).summary.outstanding);
    if (amount <= 0) throw conflict('NOTHING_TO_PAY', 'Nothing to pay');
    created(
      res,
      publicIntent(
        await newIntent(db, d.id, null, d.code ?? String(d.id), amount, {
          breakdown: null,
          requestedById: null,
        }),
      ),
    );
  });

  pay.get('/options/:orderId', ['accounts.view'], async (req, res) => {
    const { d } = await ownDistributor(req);
    ok(res, await options(db, d.id, await ownOrder(d.id, Number(req.params.orderId) || 0)));
  });

  pay.post('/credit', ['accounts.view'], async (req, res) => {
    const { p, d } = await ownDistributor(req);
    const { orderId } = useCreditSchema.parse(req.body);
    const o = await ownOrder(d.id, orderId);
    const { amount, credit } = await orderBalance(db, d.id, o.id);
    if (amount <= 0) throw conflict('NOTHING_TO_PAY', 'Nothing to pay');
    if (credit <= 0) throw conflict('NO_CREDIT', 'No credit to use');
    let used = 0;
    // Paid in full from credit confirms the order, as a payment does (DEC-051).
    await recordPayment(db, d.id, async () => {
      used = await useCredit(db, d.id, o.id, amount, new Date());
    });
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'account.credit_used',
        entityType: 'order',
        entityId: o.id,
        after: { amount: fromPaise(used) },
      },
      requestOrigin(req),
    );
    ok(res, await options(db, d.id, o));
  });

  pay.get('/intents/:id', 'signed-in', async (req, res) => {
    ok(res, publicIntent(await readableIntent(principalOf(req), String(req.params.id))));
  });

  orders.post('/:id/payment-request', ['accounts.payments.record'], async (req, res) => {
    const p = principalOf(req);
    if (p.userType !== 'STAFF') throw forbidden('Staff only');
    const o = await db.order.findFirst({
      where: {
        id: Number(req.params.id) || 0,
        ...(p.routeIds.length ? { routeId: { in: p.routeIds } } : {}),
      },
      select: {
        id: true,
        orderNumber: true,
        distributorId: true,
        distributor: { select: { code: true } },
      },
    });
    // Outside the staff member's routes: 404 (NFR-SEC-03).
    if (!o) throw notFound();
    const { amount, breakdown } = await orderBalance(db, o.distributorId, o.id);
    if (amount <= 0) throw conflict('NOTHING_TO_PAY', 'Nothing to pay');
    const i = await newIntent(
      db,
      o.distributorId,
      o,
      o.orderNumber ?? o.distributor.code ?? '',
      amount,
      { breakdown, requestedById: p.userId },
    );
    const intent = publicIntent(i);
    const n = o.orderNumber ?? '';
    const fromCredit = breakdown?.fromCredit ?? 0;
    await notify(
      db,
      await loginsOf(db, o.distributorId),
      'account.balance_requested',
      {
        titleEn: 'Balance to pay',
        titleHi: 'बकाया भुगतान',
        bodyEn: `Order ${n} was increased.${fromCredit > 0 ? ` ${rupees(fromPaise(fromCredit))} of your credit has been used.` : ''} Please pay the balance of ${rupees(intent.amount)} from the order.`,
        bodyHi: `ऑर्डर ${n} बढ़ाया गया है।${fromCredit > 0 ? ` आपके क्रेडिट से ${rupees(fromPaise(fromCredit))} लगाए गए हैं।` : ''} कृपया ऑर्डर से ${rupees(intent.amount)} का बकाया भुगतान करें।`,
      },
      'order',
      o.id,
    );
    await audit(
      db,
      {
        actorUserId: p.userId,
        actorName: p.fullName,
        action: 'account.balance_requested',
        entityType: 'order',
        entityId: o.id,
        after: { amount: intent.amount, intent: i.id, ...intent.breakdown },
      },
      requestOrigin(req),
    );
    created(res, intent);
  });

  // Development only: stands in for the payment provider's webhook (DEC-043, provider not chosen yet).
  if (opts.simulate)
    pay.post('/intents/:id/simulate', 'signed-in', async (req, res) => {
      const p = principalOf(req);
      const i = await readableIntent(p, String(req.params.id));
      if (i.status !== 'PENDING')
        throw conflict('INVALID_STATUS_TRANSITION', 'Not waiting for payment');
      const d = await db.distributor.findUniqueOrThrow({
        where: { id: i.distributorId },
        select: { id: true, ownerName: true },
      });
      const at = new Date();
      const utr = String(100_000_000_000 + Math.floor(Math.random() * 899_999_999_999));
      const today = businessDateOf(at);
      await recordPayment(db, d.id, () =>
        db.$transaction(async (tx) => {
          const r = await tx.paymentIntent.updateMany({
            where: { id: i.id, status: 'PENDING' },
            data: {
              status: 'PAID',
              paidAt: at,
              utr,
              payerName: d.ownerName,
              payerVpa: `${d.ownerName.split(' ')[0]!.toLowerCase()}${d.id}@okaxis`,
              payeeName: 'Shwetdhara',
            },
          });
          if (r.count !== 1)
            throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'Not waiting for payment');
          // DEC-061: the credit the distributor chose to use is taken with this payment.
          const credit = toPaise(i.creditUsed.toFixed(2));
          if (credit > 0 && i.orderId) await useCredit(tx, d.id, i.orderId, credit, at);
          await tx.payment.create({
            data: {
              distributorId: d.id,
              orderId: i.orderId,
              intentId: i.id,
              paymentDate: asDate(today),
              amount: i.amount,
              mode: 'UPI',
              reference: utr,
              note: i.order?.orderNumber ? `UPI payment for ${i.order.orderNumber}` : 'UPI payment',
              recordedByName: 'UPI (automatic)',
            },
          });
        }),
      );
      await audit(
        db,
        {
          actorUserId: p.userId,
          actorName: p.fullName,
          action: 'account.payment_upi',
          entityType: 'distributor',
          entityId: d.id,
          after: { amount: i.amount.toFixed(2), utr, intent: i.id },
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
          bodyEn: `We have recorded your payment of ${rupees(i.amount.toFixed(2))} dated ${today}. Thank you.`,
          bodyHi: `${today} का आपका ${rupees(i.amount.toFixed(2))} का भुगतान दर्ज कर लिया गया है। धन्यवाद।`,
        },
        'account',
        d.id,
      );
      ok(
        res,
        publicIntent(
          await db.paymentIntent.findUniqueOrThrow({ where: { id: i.id }, include: intentInclude }),
        ),
      );
    });

  return {
    routers: [
      { base: '/payments', router: pay.router },
      { base: '/orders', router: orders.router },
    ],
    routes: [...pay.routes, ...orders.routes],
  };
}

export type { IntentRow };

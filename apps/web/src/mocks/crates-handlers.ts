/**
 * Mock crate endpoints (FR-CRT-01..14, WORKFLOWS.md §3.3) and the
 * distributor's own profile. Distributors only ever see their own retailers
 * and ledger; staff with routes see only those.
 */
import { http } from 'msw';
import {
  crateAdjustmentSchema,
  crateDailyQuerySchema,
  crateVerifySchema,
  dairyCrateTxnSchema,
  retailerCrateTxnSchema,
  type CrateBalance,
  type CrateTxn,
} from '@dms/contracts';
import {
  addDays,
  businessDateOf,
  crateBalances,
  dailyCrateMovements,
  type CratePartyType,
  type CrateTxnType,
} from '@dms/domain';
import type { MockUser } from './data';
import { formatTxnNumber, TXN_PREFIX, type StoredCrateTxn } from './crates-data';
import { notifyCrateReturn } from './notifications';
import {
  API,
  fail,
  invalid,
  invalidFields,
  latency,
  ok,
  page,
  readJson,
  requirePermission,
} from './respond';
import { audit, db, nextId, persist } from './store';

const isDistributor = (u: MockUser) => u.userType === 'DISTRIBUTOR';

function distributorRoutes(id: number) {
  return db().distributors.find((d) => d.id === id)?.routeIds ?? [];
}

/** Can this user see this distributor's crate ledger? */
function canSeeDistributor(user: MockUser, distributorId: number) {
  if (isDistributor(user)) return user.distributorId === distributorId;
  return (
    user.routeIds.length === 0 ||
    distributorRoutes(distributorId).some((t) => user.routeIds.includes(t))
  );
}

function toTxn(t: StoredCrateTxn, user: MockUser): CrateTxn {
  const state = db();
  const d = state.distributors.find((x) => x.id === t.distributorId);
  const r = t.retailerId ? state.retailers.find((x) => x.id === t.retailerId) : null;
  const order = t.orderId ? state.orders.find((o) => o.id === t.orderId) : null;
  const today = businessDateOf(new Date());
  return {
    id: t.id,
    txnNumber: t.txnNumber,
    txnType: t.txnType,
    status: t.status,
    txnDate: t.txnDate,
    distributor: { id: t.distributorId, code: d?.code ?? null, name: d?.firmName ?? '' },
    retailer: r ? { id: r.id, code: r.code, name: r.shopName } : null,
    orderNumber: order?.orderNumber ?? null,
    items: t.items.map((i) => ({
      crateTypeId: i.crateTypeId,
      crateTypeName: state.crateTypes.find((c) => c.id === i.crateTypeId)?.nameEn ?? '',
      quantity: i.quantity,
      verifiedQuantity: i.verifiedQuantity,
    })),
    totalQuantity: t.items.reduce((n, i) => n + (i.verifiedQuantity ?? i.quantity), 0),
    notes: t.notes,
    verificationRemarks: t.verificationRemarks,
    createdByName: t.createdByName,
    createdAt: t.createdAt,
    // FR-CRT-08: the distributor's own return, still submitted, on the same day.
    canCancel:
      isDistributor(user) &&
      t.txnType === 'RETAILER_RETURN' &&
      t.status === 'SUBMITTED' &&
      t.createdByUserId === user.id &&
      businessDateOf(new Date(t.createdAt)) === today,
  };
}

export function nextTxnNumber(type: CrateTxnType, date: string) {
  const key = `${TXN_PREFIX[type]}${date}`;
  const counters = db().crateCounters;
  counters[key] = (counters[key] ?? 0) + 1;
  return formatTxnNumber(type, date, counters[key]!);
}

function crateTypeErrors(items: { crateTypeId: number }[]) {
  return items
    .map((it, i) => ({ it, i }))
    .filter(({ it }) => !db().crateTypes.some((c) => c.id === it.crateTypeId && c.isActive))
    .map(({ i }) => ({ path: `items.${i}.crateTypeId`, code: 'validation.required' }));
}

/** Balances per party from the ledger (D-08). */
export function balancesFor(party: CratePartyType, partyId: number): Map<number, number> {
  const txns = db().crateTxns.filter((t) =>
    party === 'RETAILER'
      ? t.retailerId === partyId &&
        (t.txnType === 'RETAILER_ISSUE' ||
          t.txnType === 'RETAILER_RETURN' ||
          (t.txnType === 'ADJUSTMENT' && t.adjustmentParty === 'RETAILER'))
      : t.distributorId === partyId &&
        (t.txnType === 'DAIRY_ISSUE' ||
          t.txnType === 'DAIRY_RETURN' ||
          (t.txnType === 'ADJUSTMENT' && t.adjustmentParty === 'DISTRIBUTOR')),
  );
  return crateBalances(
    party,
    txns.map((t) => ({
      txnType: t.txnType,
      status: t.status,
      adjustmentParty: t.adjustmentParty ?? undefined,
      items: t.items,
    })),
  );
}

function lastMovement(party: CratePartyType, partyId: number) {
  const list = db().crateTxns.filter((t) =>
    party === 'RETAILER'
      ? t.retailerId === partyId
      : t.distributorId === partyId && t.retailerId === null,
  );
  return list.reduce<string | null>(
    (m, t) => (m === null || t.createdAt > m ? t.createdAt : m),
    null,
  );
}

function toBalance(party: CratePartyType, partyId: number): CrateBalance {
  const state = db();
  const map = balancesFor(party, partyId);
  const name =
    party === 'RETAILER'
      ? state.retailers.find((r) => r.id === partyId)
      : state.distributors.find((d) => d.id === partyId);
  const balances = state.crateTypes
    .filter((c) => c.isActive || map.has(c.id))
    .map((c) => ({ crateTypeId: c.id, crateTypeName: c.nameEn, balance: map.get(c.id) ?? 0 }));
  return {
    partyType: party,
    partyId,
    partyCode:
      party === 'RETAILER'
        ? ((name as { code?: string })?.code ?? null)
        : ((name as { code?: string | null })?.code ?? null),
    partyName:
      party === 'RETAILER'
        ? ((name as { shopName?: string })?.shopName ?? '')
        : ((name as { firmName?: string })?.firmName ?? ''),
    balances,
    total: balances.reduce((n, b) => n + b.balance, 0),
    lastMovementAt: lastMovement(party, partyId),
  };
}

/** Retailer returns and issues by a distributor (FR-CRT-01..05). */
function retailerMovement(type: 'RETAILER_RETURN' | 'RETAILER_ISSUE') {
  return http.post(
    `${API}/crates/${type === 'RETAILER_RETURN' ? 'returns' : 'issues'}`,
    async ({ request }) => {
      await latency();
      const user = requirePermission(request, 'crates.create');
      if (user instanceof Response) return user;
      if (!isDistributor(user) || !user.distributorId)
        return fail(403, 'FORBIDDEN', 'Distributors record retailer movements');
      const key = request.headers.get('Idempotency-Key');
      if (key && db().idempotency[key]) return ok(db().idempotency[key], 201);
      const parsed = retailerCrateTxnSchema.safeParse(await readJson(request));
      if (!parsed.success) return invalid(parsed.error);
      const v = parsed.data;
      const retailer = db().retailers.find(
        (r) => r.id === v.retailerId && r.distributorId === user.distributorId,
      );
      if (!retailer) return fail(404, 'NOT_FOUND', 'Not found');
      // FR-RET-07: inactive retailers cannot be chosen for new crate movements.
      if (retailer.status !== 'ACTIVE') return fail(422, 'RETAILER_INACTIVE', 'Retailer inactive');
      const today = businessDateOf(new Date());
      const earliest = addDays(today, -db().settings.crates.backdateDays);
      if (v.txnDate > today)
        return invalidFields([{ path: 'txnDate', code: 'validation.futureDate' }]);
      if (v.txnDate < earliest)
        return fail(422, 'BACKDATE_LIMIT_EXCEEDED', 'Too far back', { earliest });
      const typeErrors = crateTypeErrors(v.items);
      if (typeErrors.length) return invalidFields(typeErrors);
      const t: StoredCrateTxn = {
        id: nextId(db().crateTxns),
        txnNumber: nextTxnNumber(type, v.txnDate),
        txnType: type,
        status: 'SUBMITTED',
        txnDate: v.txnDate,
        distributorId: user.distributorId,
        retailerId: retailer.id,
        orderId: null,
        adjustmentParty: null,
        items: v.items.map((i) => ({ ...i, verifiedQuantity: null })),
        notes: v.notes || null,
        verificationRemarks: null,
        createdByName: user.fullName,
        createdByUserId: user.id,
        createdAt: new Date().toISOString(),
      };
      db().crateTxns.push(t);
      audit(user, `crates.${type.toLowerCase()}`, 'crate_txn', t.id, null, {
        txnNumber: t.txnNumber,
        retailerId: retailer.id,
        items: t.items,
      });
      const body = toTxn(t, user);
      if (key) db().idempotency[key] = body;
      persist();
      return ok(body, 201);
    },
  );
}

export const cratesHandlers = [
  http.get(`${API}/crates/types`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'crates.view');
    if (user instanceof Response) return user;
    return ok(db().crateTypes.filter((c) => c.isActive));
  }),

  retailerMovement('RETAILER_RETURN'),
  retailerMovement('RETAILER_ISSUE'),

  http.post(`${API}/crates/dairy-movements`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'crates.dairy');
    if (user instanceof Response) return user;
    const key = request.headers.get('Idempotency-Key');
    if (key && db().idempotency[key]) return ok(db().idempotency[key], 201);
    const parsed = dairyCrateTxnSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    const d = db().distributors.find((x) => x.id === v.distributorId);
    if (!d || !canSeeDistributor(user, d.id)) return fail(404, 'NOT_FOUND', 'Not found');
    if (v.orderId !== undefined) {
      const o = db().orders.find((x) => x.id === v.orderId && x.distributorId === d.id);
      if (!o) return invalidFields([{ path: 'orderId', code: 'validation.required' }]);
      // One dispatch record per order; corrections go through adjustments.
      if (
        v.type === 'DAIRY_ISSUE' &&
        db().crateTxns.some(
          (t) => t.orderId === o.id && t.txnType === 'DAIRY_ISSUE' && t.status !== 'CANCELLED',
        )
      )
        return fail(409, 'DUPLICATE', 'Crates already recorded for this order');
    }
    if (v.txnDate > businessDateOf(new Date()))
      return invalidFields([{ path: 'txnDate', code: 'validation.futureDate' }]);
    const typeErrors = crateTypeErrors(v.items);
    if (typeErrors.length) return invalidFields(typeErrors);
    const t: StoredCrateTxn = {
      id: nextId(db().crateTxns),
      txnNumber: nextTxnNumber(v.type, v.txnDate),
      txnType: v.type,
      status: 'SUBMITTED',
      txnDate: v.txnDate,
      distributorId: d.id,
      retailerId: null,
      orderId: v.orderId ?? null,
      adjustmentParty: null,
      items: v.items.map((i) => ({ ...i, verifiedQuantity: null })),
      notes: v.notes || null,
      verificationRemarks: null,
      createdByName: user.fullName,
      createdByUserId: user.id,
      createdAt: new Date().toISOString(),
    };
    db().crateTxns.push(t);
    audit(user, `crates.${v.type.toLowerCase()}`, 'crate_txn', t.id, null, {
      txnNumber: t.txnNumber,
      distributorId: d.id,
      orderId: t.orderId,
      items: t.items,
    });
    const body = toTxn(t, user);
    if (key) db().idempotency[key] = body;
    persist();
    return ok(body, 201);
  }),

  http.post(`${API}/crates/adjustments`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'crates.adjust');
    if (user instanceof Response) return user;
    const parsed = crateAdjustmentSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    const state = db();
    const retailer =
      v.partyType === 'RETAILER' ? state.retailers.find((r) => r.id === v.partyId) : null;
    const distributorId = retailer ? retailer.distributorId : v.partyId;
    if (
      (v.partyType === 'RETAILER' && !retailer) ||
      !state.distributors.some((d) => d.id === distributorId) ||
      !canSeeDistributor(user, distributorId)
    )
      return fail(404, 'NOT_FOUND', 'Not found');
    const t: StoredCrateTxn = {
      id: nextId(state.crateTxns),
      txnNumber: nextTxnNumber('ADJUSTMENT', v.txnDate),
      txnType: 'ADJUSTMENT',
      status: 'SUBMITTED',
      txnDate: v.txnDate,
      distributorId,
      retailerId: retailer?.id ?? null,
      orderId: null,
      adjustmentParty: v.partyType,
      items: v.items.map((i) => ({
        crateTypeId: i.crateTypeId,
        quantity: i.delta,
        verifiedQuantity: null,
      })),
      notes: v.reason,
      verificationRemarks: null,
      createdByName: user.fullName,
      createdByUserId: user.id,
      createdAt: new Date().toISOString(),
    };
    state.crateTxns.push(t);
    // FR-CRT-13: adjustments need a reason and are audited.
    audit(user, 'crates.adjustment', 'crate_txn', t.id, null, {
      partyType: v.partyType,
      partyId: v.partyId,
      items: v.items,
      reason: v.reason,
    });
    persist();
    return ok(toTxn(t, user), 201);
  }),

  http.get(`${API}/crates/transactions`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'crates.view');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const type = url.searchParams.get('txnType');
    const status = url.searchParams.get('status');
    const retailerId = Number(url.searchParams.get('retailerId')) || null;
    const distributorId = Number(url.searchParams.get('distributorId')) || null;
    const from = url.searchParams.get('dateFrom');
    const to = url.searchParams.get('dateTo');
    const q = url.searchParams.get('q')?.trim().toLowerCase();
    const rows = db()
      .crateTxns.filter(
        (t) =>
          canSeeDistributor(user, t.distributorId) &&
          // Distributors see their retailer movements and dairy movements, not internal adjustments of others.
          (!type || t.txnType === type) &&
          (!status || t.status === status) &&
          (retailerId === null || t.retailerId === retailerId) &&
          (distributorId === null || t.distributorId === distributorId) &&
          (!from || t.txnDate >= from) &&
          (!to || t.txnDate <= to) &&
          (!q || q.length < 2 || t.txnNumber.toLowerCase().includes(q)),
      )
      .sort((a, b) => b.txnDate.localeCompare(a.txnDate) || b.id - a.id);
    const pageNo = Math.max(1, Number(url.searchParams.get('page')) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize')) || 20));
    return page(
      rows.map((t) => toTxn(t, user)),
      pageNo,
      pageSize,
    );
  }),

  http.get(`${API}/crates/transactions/:id`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'crates.view');
    if (user instanceof Response) return user;
    const t = db().crateTxns.find((x) => x.id === Number(params.id));
    if (!t || !canSeeDistributor(user, t.distributorId)) return fail(404, 'NOT_FOUND', 'Not found');
    return ok(toTxn(t, user));
  }),

  http.post(`${API}/crates/transactions/:id/cancel`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'crates.cancel');
    if (user instanceof Response) return user;
    const t = db().crateTxns.find((x) => x.id === Number(params.id));
    if (!t || !canSeeDistributor(user, t.distributorId)) return fail(404, 'NOT_FOUND', 'Not found');
    if (!toTxn(t, user).canCancel)
      return fail(409, 'INVALID_STATUS_TRANSITION', 'Only today’s submitted returns');
    t.status = 'CANCELLED';
    audit(
      user,
      'crates.cancel',
      'crate_txn',
      t.id,
      { status: 'SUBMITTED' },
      { status: 'CANCELLED' },
    );
    persist();
    return ok(toTxn(t, user));
  }),

  http.post(`${API}/crates/transactions/:id/verify`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'crates.verify');
    if (user instanceof Response) return user;
    const t = db().crateTxns.find((x) => x.id === Number(params.id));
    if (!t || !canSeeDistributor(user, t.distributorId)) return fail(404, 'NOT_FOUND', 'Not found');
    if (t.txnType !== 'RETAILER_RETURN' || t.status !== 'SUBMITTED')
      return fail(409, 'INVALID_STATUS_TRANSITION', 'Only submitted returns are verified');
    const parsed = crateVerifySchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    const corrected = (v.items ?? []).some(
      (c) => t.items.find((i) => i.crateTypeId === c.crateTypeId)?.quantity !== c.verifiedQuantity,
    );
    // FR-CRT-07: a rejection or a corrected quantity needs a reason.
    if ((v.decision === 'REJECTED' || corrected) && !v.remarks)
      return invalidFields([{ path: 'remarks', code: 'validation.required' }]);
    const before = { status: t.status, items: t.items };
    t.status = v.decision;
    t.verificationRemarks = v.remarks ?? null;
    if (v.decision === 'VERIFIED') {
      for (const c of v.items ?? []) {
        const item = t.items.find((i) => i.crateTypeId === c.crateTypeId);
        if (item) item.verifiedQuantity = c.verifiedQuantity;
      }
    }
    notifyCrateReturn(
      t.distributorId,
      t.id,
      t.txnNumber,
      v.decision === 'VERIFIED',
      t.verificationRemarks,
    );
    audit(user, `crates.${v.decision.toLowerCase()}`, 'crate_txn', t.id, before, {
      status: t.status,
      items: t.items,
      remarks: t.verificationRemarks,
    });
    persist();
    return ok(toTxn(t, user));
  }),

  http.get(`${API}/crates/daily`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'crates.view');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const parsed = crateDailyQuerySchema.safeParse(Object.fromEntries(url.searchParams));
    if (!parsed.success) return invalid(parsed.error);
    const q = parsed.data;
    const distributorId = isDistributor(user) ? user.distributorId! : (q.distributorId ?? null);
    if (distributorId === null)
      return invalidFields([{ path: 'distributorId', code: 'validation.required' }]);
    if (!canSeeDistributor(user, distributorId)) return fail(404, 'NOT_FOUND', 'Not found');
    // A quarter at most keeps the day list readable.
    if (addDays(q.dateFrom, 92) < q.dateTo)
      return invalidFields([{ path: 'dateTo', code: 'validation.dateRange' }]);
    const txns = db()
      .crateTxns.filter((t) => t.distributorId === distributorId)
      .map((t) => ({ ...t, adjustmentParty: t.adjustmentParty ?? undefined }));
    return ok(dailyCrateMovements(txns, q.dateFrom, q.dateTo, q.crateTypeId ?? null));
  }),

  http.get(`${API}/crates/balances`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'crates.view');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const party = (url.searchParams.get('partyType') ?? 'RETAILER') as CratePartyType;
    const distributorId = Number(url.searchParams.get('distributorId')) || null;
    const routeId = Number(url.searchParams.get('routeId')) || null;
    const retailerId = Number(url.searchParams.get('retailerId')) || null;
    const q = url.searchParams.get('q')?.trim().toLowerCase();
    const state = db();
    let rows: CrateBalance[];
    if (party === 'RETAILER') {
      rows = state.retailers
        .filter(
          (r) =>
            canSeeDistributor(user, r.distributorId) &&
            (isDistributor(user) ||
              user.routeIds.length === 0 ||
              user.routeIds.includes(r.routeId)) &&
            (distributorId === null || r.distributorId === distributorId) &&
            (routeId === null || r.routeId === routeId) &&
            (retailerId === null || r.id === retailerId) &&
            (!q ||
              q.length < 2 ||
              r.shopName.toLowerCase().includes(q) ||
              r.code.toLowerCase().includes(q)),
        )
        .map((r) => toBalance('RETAILER', r.id));
    } else {
      rows = state.distributors
        .filter(
          (d) =>
            d.status !== 'PENDING_APPROVAL' &&
            d.status !== 'REJECTED' &&
            canSeeDistributor(user, d.id) &&
            (distributorId === null || d.id === distributorId) &&
            (routeId === null || d.routeIds.includes(routeId)) &&
            (!q ||
              q.length < 2 ||
              d.firmName.toLowerCase().includes(q) ||
              (d.code ?? '').toLowerCase().includes(q)),
        )
        .map((d) => toBalance('DISTRIBUTOR', d.id));
    }
    rows.sort((a, b) => b.total - a.total);
    const pageNo = Math.max(1, Number(url.searchParams.get('page')) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize')) || 20));
    return page(rows, pageNo, pageSize);
  }),

  http.get(`${API}/me/profile`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'profile.view');
    if (user instanceof Response) return user;
    const d = db().distributors.find((x) => x.id === user.distributorId);
    if (!d) return fail(404, 'NOT_FOUND', 'Not found');
    const route = (id: number) => db().routes.find((t) => t.id === id);
    const s = db().settings.support;
    return ok({
      distributor: {
        id: d.id,
        code: d.code,
        firmName: d.firmName,
        ownerName: d.ownerName,
        mobile: d.mobile,
        altMobile: d.altMobile,
        email: d.email,
        gstin: d.gstin,
        panMasked: d.pan ? `${d.pan.slice(0, 2)}XXX${d.pan.slice(5, 9)}X` : null,
        addressLine1: d.addressLine1,
        addressLine2: d.addressLine2,
        locality: d.locality,
        city: d.city,
        district: d.district,
        state: d.state,
        pincode: d.pincode,
        latitude: d.latitude,
        longitude: d.longitude,
        status: d.status,
        statusReason: d.statusReason,
        routes: d.routeIds.map((id) => ({
          id,
          code: route(id)?.code ?? '',
          name: route(id)?.nameEn ?? '',
          isPrimary: id === d.primaryRouteId,
        })),
        retailerCount: db().retailers.filter((r) => r.distributorId === d.id).length,
        approvedAt: d.approvedAt,
        createdAt: d.createdAt,
        version: d.version,
      },
      documents: db()
        .documents.filter((x) => x.distributorId === d.id && x.status !== 'SUPERSEDED')
        .map(({ distributorId: _, ...doc }) => doc),
      bankAccounts: db()
        .bankAccounts.filter((b) => b.distributorId === d.id)
        .map(({ distributorId: _, accountNumber: __, ...b }) => b),
      support: s,
    });
  }),
];

/** Submitted returns waiting for staff (dashboard tile). */
export function pendingCrateVerifications(user: MockUser): number {
  return db().crateTxns.filter(
    (t) =>
      t.txnType === 'RETAILER_RETURN' &&
      t.status === 'SUBMITTED' &&
      canSeeDistributor(user, t.distributorId),
  ).length;
}

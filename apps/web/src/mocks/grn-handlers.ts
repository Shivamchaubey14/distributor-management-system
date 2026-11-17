/**
 * Goods received notes and the stock register (DEC-059), for the mock API.
 * The dispatcher records what arrived from the supplier (grn.create) as a
 * draft or posted straight away; a posted GRN counts in stock and can only be
 * cancelled with a reason (grn.cancel). The stock register (stock.view) adds
 * up posted receipts and returns, what was sent to distributors and staff
 * corrections (stock.adjust). Validated with the same Zod contracts as the API.
 */
import { http } from 'msw';
import {
  grnCancelSchema,
  grnInputSchema,
  signGrnSchema,
  stockAdjustInputSchema,
  type FieldError,
  type Grn,
  type GrnLine,
  type GrnReturn,
} from '@dms/contracts';
import {
  businessDateOf,
  grnNumber,
  stockRegister,
  type BusinessDate,
  type StockMove,
} from '@dms/domain';
import {
  API,
  fail,
  invalid,
  invalidFields,
  latency,
  ok,
  readJson,
  requirePermission,
} from './respond';
import { audit, db, nextId, permissionsOf, persist } from './store';

const MILK_CATEGORY = 'MILK';
/** Orders whose goods left the dairy: they count as sold for their delivery date. */
const SENT = new Set(['DISPATCHED', 'DELIVERED']);

const packOf = (p: { packSize: string; uomCode: string }) => `${p.packSize} ${p.uomCode}`.trim();

function productInfo(id: number) {
  const state = db();
  const p = state.products.find((x) => x.id === id);
  if (!p) return null;
  const uom = state.uom.find((u) => u.id === p.uomId);
  const category = state.categories.find((c) => c.id === p.categoryId);
  return {
    p,
    name: `${p.nameEn} ${p.packSize} ${uom?.code ?? p.uomCode}`.trim(),
    perCrate: p.unitsPerCrate ?? null,
    isMilk: category?.code === MILK_CATEGORY,
  };
}

type LineIn = ReturnType<typeof grnInputSchema.parse>['lines'][number];

/** Lines with something on them, checked; a hand-written item needs its name. */
function buildLines(
  input: LineIn[],
  path: 'lines' | 'returns',
  errors: FieldError[],
): (GrnLine & { reason?: string | null })[] {
  const out: (GrnLine & { reason?: string | null })[] = [];
  input.forEach((l, i) => {
    const crates = l.crates ?? 0;
    const pieces = l.pieces ?? 0;
    if (crates === 0 && pieces === 0) return;
    if (l.productId === null) {
      const name = (l.name ?? '').trim();
      if (!name) errors.push({ path: `${path}.${i}.name`, code: 'validation.required' });
      out.push({
        productId: null,
        name,
        crates,
        pieces,
        isMilk: false,
        totalPieces: 0,
        reason: (l as { reason?: string | null }).reason ?? null,
      });
      return;
    }
    const info = productInfo(l.productId);
    if (!info) {
      errors.push({ path: `${path}.${i}.productId`, code: 'validation.required' });
      return;
    }
    out.push({
      productId: l.productId,
      name: info.name,
      crates,
      pieces,
      isMilk: info.isMilk,
      totalPieces: crates * (info.perCrate ?? 1) + pieces,
      reason: (l as { reason?: string | null }).reason ?? null,
    });
  });
  return out;
}

/** The GRN from the form: lines and returns checked, totals worked out as in the book. */
function fromInput(
  v: ReturnType<typeof grnInputSchema.parse>,
): { lines: GrnLine[]; returns: GrnReturn[]; totals: Grn['totals'] } | { errors: FieldError[] } {
  const errors: FieldError[] = [];
  const lines = buildLines(v.lines, 'lines', errors).map(({ reason: _r, ...l }) => l);
  const returns = buildLines(v.returns, 'returns', errors).map(({ isMilk: _m, reason, ...r }) => ({
    ...r,
    reason: reason ?? '',
  }));
  if (lines.length === 0) errors.push({ path: 'lines', code: 'validation.grnEmpty' });
  if (errors.length) return { errors };
  const milkCrates = lines.filter((l) => l.isMilk).reduce((n, l) => n + l.crates, 0);
  const productCrates = lines.filter((l) => !l.isMilk).reduce((n, l) => n + l.crates, 0);
  return {
    lines,
    returns,
    totals: {
      milkCrates,
      productCrates,
      netCrates: milkCrates + productCrates,
      returnedCrates: returns.reduce((n, r) => n + r.crates, 0),
    },
  };
}

function nextGrnNumber(date: BusinessDate): string {
  const state = db();
  const fy = grnNumber(date, 0).slice(4, 9);
  state.grnCounters[fy] = (state.grnCounters[fy] ?? 0) + 1;
  return grnNumber(date, state.grnCounters[fy]!);
}

/** Every stock movement: posted receipts and returns, goods sent, corrections. */
export function stockMoves(): StockMove[] {
  const state = db();
  const moves: StockMove[] = [];
  for (const g of state.grns.filter((x) => x.status === 'POSTED')) {
    for (const l of g.lines)
      if (l.productId !== null)
        moves.push({
          productId: l.productId,
          date: g.stockDate,
          kind: 'RECEIVED',
          pieces: l.totalPieces,
        });
    for (const r of g.returns)
      if (r.productId !== null)
        moves.push({
          productId: r.productId,
          date: g.stockDate,
          kind: 'RETURNED',
          pieces: r.totalPieces,
        });
  }
  for (const o of state.orders.filter((x) => SENT.has(x.status)))
    for (const l of o.lines)
      moves.push({
        productId: l.productId,
        date: o.deliveryDate,
        kind: 'SOLD',
        pieces: l.dispatchedQuantity ?? l.quantity,
      });
  for (const a of state.stockAdjustments)
    moves.push({ productId: a.productId, date: a.date, kind: 'ADJUSTED', pieces: a.pieces });
  return moves;
}

export const grnHandlers = [
  http.get(`${API}/grns`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'grn.view');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const status = url.searchParams.get('status');
    const q = url.searchParams.get('q')?.trim().toLowerCase();
    const rows = db()
      .grns.filter(
        (g) =>
          (!from || g.stockDate >= from) &&
          (!to || g.stockDate <= to) &&
          (!status || g.status === status) &&
          (!q ||
            [g.grnNumber, g.transporterName, g.vehicleNo].some((x) => x.toLowerCase().includes(q))),
      )
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.id - a.id);
    return ok(rows);
  }),

  /** What distributors ordered for a delivery, per product: the reference for the GRN. */
  http.get(`${API}/grns/expected`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'grn.view');
    if (user instanceof Response) return user;
    const date = new URL(request.url).searchParams.get('date') ?? businessDateOf(new Date());
    const pieces = new Map<number, number>();
    for (const o of db().orders)
      if (o.deliveryDate === date && !['DRAFT', 'CANCELLED', 'REJECTED'].includes(o.status))
        for (const l of o.lines)
          pieces.set(
            l.productId,
            (pieces.get(l.productId) ?? 0) + (l.dispatchedQuantity ?? l.quantity),
          );
    return ok(
      [...pieces.entries()].map(([productId, n]) => {
        const per = productInfo(productId)?.perCrate ?? null;
        return { productId, pieces: n, crates: per ? Math.ceil(n / per) : 0 };
      }),
    );
  }),

  http.get(`${API}/grns/:id`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'grn.view');
    if (user instanceof Response) return user;
    const g = db().grns.find((x) => x.id === Number(params.id));
    return g ? ok(g) : fail(404, 'NOT_FOUND', 'Not found');
  }),

  http.post(`${API}/grns`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'grn.create');
    if (user instanceof Response) return user;
    const parsed = grnInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    const built = fromInput(v);
    if ('errors' in built) return invalidFields(built.errors);
    const state = db();
    const at = new Date().toISOString();
    const g: Grn = {
      id: nextId(state.grns),
      grnNumber: nextGrnNumber(v.stockDate),
      status: v.post ? 'POSTED' : 'DRAFT',
      stockDate: v.stockDate,
      receivedAt: v.receivedAt,
      supplierName: v.supplierName,
      transporterName: v.transporterName,
      vehicleNo: v.vehicleNo,
      ...built,
      emptyCratesSent: v.emptyCratesSent,
      remarks: v.remarks || null,
      createdBy: user.fullName,
      createdAt: at,
      postedBy: v.post ? user.fullName : null,
      postedAt: v.post ? at : null,
      cancelledBy: null,
      cancelledAt: null,
      cancelReason: null,
      // DEC-075: the receiver signed while the GRN was recorded.
      receiverSignature: v.receiverSignature ?? null,
      receiverSignedAt: v.receiverSignature ? at : null,
      receiverSignedBy: v.receiverSignature ? user.fullName : null,
    };
    state.grns.push(g);
    audit(user, v.post ? 'grn.post' : 'grn.create', 'grn', g.grnNumber, null, {
      netCrates: g.totals.netCrates,
      returnedCrates: g.totals.returnedCrates,
    });
    persist();
    return ok(g, 201);
  }),

  http.put(`${API}/grns/:id`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'grn.create');
    if (user instanceof Response) return user;
    const g = db().grns.find((x) => x.id === Number(params.id));
    if (!g) return fail(404, 'NOT_FOUND', 'Not found');
    if (g.status !== 'DRAFT') return fail(422, 'INVALID_STATUS_TRANSITION', 'Only drafts change');
    const parsed = grnInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    const built = fromInput(v);
    if ('errors' in built) return invalidFields(built.errors);
    const at = new Date().toISOString();
    Object.assign(g, {
      stockDate: v.stockDate,
      receivedAt: v.receivedAt,
      supplierName: v.supplierName,
      transporterName: v.transporterName,
      vehicleNo: v.vehicleNo,
      ...built,
      emptyCratesSent: v.emptyCratesSent,
      remarks: v.remarks || null,
      status: v.post ? 'POSTED' : 'DRAFT',
      postedBy: v.post ? user.fullName : null,
      postedAt: v.post ? at : null,
      ...(v.receiverSignature
        ? {
            receiverSignature: v.receiverSignature,
            receiverSignedAt: at,
            receiverSignedBy: user.fullName,
          }
        : {}),
    });
    audit(user, v.post ? 'grn.post' : 'grn.update', 'grn', g.grnNumber, null, {
      netCrates: g.totals.netCrates,
    });
    persist();
    return ok(g);
  }),

  // DEC-075: the receiver signs a GRN already recorded; a posted GRN's signature is replaced only by an administrator.
  http.put(`${API}/grns/:id/signature`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'grn.create');
    if (user instanceof Response) return user;
    const g = db().grns.find((x) => x.id === Number(params.id));
    if (!g) return fail(404, 'NOT_FOUND', 'Not found');
    if (g.status === 'CANCELLED')
      return fail(422, 'INVALID_STATUS_TRANSITION', 'Cancelled GRNs are not signed');
    const parsed = signGrnSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const had = !!g.receiverSignature;
    if (had && g.status === 'POSTED' && !permissionsOf(user).includes('grn.cancel'))
      return fail(409, 'SIGNATURE_LOCKED', 'Signed: only an administrator can sign again');
    Object.assign(g, {
      receiverSignature: parsed.data.signature,
      receiverSignedAt: new Date().toISOString(),
      receiverSignedBy: user.fullName,
    });
    audit(user, 'grn.receiver_signed', 'grn', g.grnNumber, { signed: had }, { signed: true });
    persist();
    return ok(g);
  }),

  http.post(`${API}/grns/:id/cancel`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'grn.cancel');
    if (user instanceof Response) return user;
    const g = db().grns.find((x) => x.id === Number(params.id));
    if (!g) return fail(404, 'NOT_FOUND', 'Not found');
    if (g.status === 'CANCELLED')
      return fail(422, 'INVALID_STATUS_TRANSITION', 'Already cancelled');
    const parsed = grnCancelSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const before = g.status;
    Object.assign(g, {
      status: 'CANCELLED',
      cancelledBy: user.fullName,
      cancelledAt: new Date().toISOString(),
      cancelReason: parsed.data.reason,
    });
    audit(
      user,
      'grn.cancel',
      'grn',
      g.grnNumber,
      { status: before },
      { status: 'CANCELLED', reason: parsed.data.reason },
    );
    persist();
    return ok(g);
  }),

  http.get(`${API}/stock`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'stock.view');
    if (user instanceof Response) return user;
    const date = new URL(request.url).searchParams.get('date') ?? businessDateOf(new Date());
    const state = db();
    const products = state.products
      .filter((p) => p.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const rows = stockRegister(
      date,
      products.map((p) => p.id),
      stockMoves(),
    );
    return ok({
      date,
      rows: rows.map((r) => {
        const p = products.find((x) => x.id === r.productId)!;
        const uom = state.uom.find((u) => u.id === p.uomId);
        return {
          ...r,
          sku: p.sku,
          nameEn: p.nameEn,
          nameHi: p.nameHi,
          pack: packOf({ packSize: p.packSize, uomCode: uom?.code ?? p.uomCode }),
          categoryCode: state.categories.find((c) => c.id === p.categoryId)?.code ?? '',
          unitsPerCrate: p.unitsPerCrate ?? null,
        };
      }),
      grns: state.grns
        .filter((g) => g.status === 'POSTED' && g.stockDate === date)
        .map((g) => ({ id: g.id, grnNumber: g.grnNumber })),
    });
  }),

  http.post(`${API}/stock/adjust`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'stock.adjust');
    if (user instanceof Response) return user;
    const parsed = stockAdjustInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    const state = db();
    if (!state.products.some((p) => p.id === v.productId))
      return invalidFields([{ path: 'productId', code: 'validation.required' }]);
    const row = {
      id: nextId(state.stockAdjustments),
      date: v.date,
      productId: v.productId,
      pieces: v.pieces,
      reason: v.reason,
      by: user.fullName,
      at: new Date().toISOString(),
    };
    state.stockAdjustments.push(row);
    audit(user, 'stock.adjust', 'product', v.productId, null, {
      date: v.date,
      pieces: v.pieces,
      reason: v.reason,
    });
    persist();
    return ok(row, 201);
  }),
];

/**
 * Goods received notes and the stock register on the phone (DEC-059), with
 * the web's rules (apps/web/src/mocks/grn-handlers.ts and @dms/domain stock):
 * the dispatcher records what arrived from the supplier (grn.create) as a
 * draft or posted straight away; a posted GRN counts in stock and can only be
 * cancelled with a reason (grn.cancel). Stock = opening + received − sold −
 * returned ± corrections; sold is what was sent to distributors (dispatched
 * or delivered orders) for that delivery date. Until the API exists.
 */
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import type { Grn, GrnLine, GrnReturn } from '@dms/contracts';
import {
  addDays,
  businessDateOf,
  grnNumber,
  stockRegister,
  type BusinessDate,
  type StockMove,
  type StockRow,
} from '@dms/domain';
import { grns as grnsApi, LIVE } from '../api';
import { liveProduct, useCatalogue } from '../catalogue-live';
import { PRODUCTS } from '../catalogue';
import { useOrders } from '../demo-orders';
import { useDairy } from './dairy';
import { audit } from './platform';

export const DEFAULT_SUPPLIER = 'Mother Dairy';

export interface StockAdjustment {
  id: number;
  date: BusinessDate;
  productId: number;
  pieces: number;
  reason: string;
  by: string;
  at: string;
}

interface GrnState {
  grns: Grn[];
  counters: Record<string, number>;
  adjustments: StockAdjustment[];
  /** With the API: the register read for each day, and what was ordered for each delivery. */
  stock: Record<string, StockRow[]>;
  expected: Record<string, Map<number, { pieces: number; crates: number }>>;
}

export const useGrns = create<GrnState>(() => ({
  grns: [],
  counters: {},
  adjustments: [],
  stock: {},
  expected: {},
}));

/** "Full Cream Milk 500 ML", as on the GRN book. */
export const productName = (id: number) => {
  const p = liveProduct(id);
  return p ? `${p.nameEn} ${p.packSize} ${p.uom}`.trim() : '';
};
const MILK = 'MILK';
const isMilk = (id: number) =>
  useCatalogue.getState().categories.find((c) => c.id === liveProduct(id)?.categoryId)?.code ===
  MILK;

export interface LineInput {
  productId: number | null;
  name?: string;
  crates: number;
  pieces: number;
}

export interface GrnFormInput {
  stockDate: BusinessDate;
  receivedAt: string;
  supplierName: string;
  transporterName: string;
  vehicleNo: string;
  lines: LineInput[];
  returns: (LineInput & { reason: string })[];
  emptyCratesSent: number;
  remarks: string | null;
  /** DEC-075: the receiver's signature, when signed afresh on this form. */
  receiverSignature?: string | null;
}

export type GrnError =
  'TRANSPORTER' | 'VEHICLE' | 'EMPTY' | 'EXTRA_NAME' | 'RETURN_REASON' | 'STATUS';

/** The phone's own checks (the API's refusals come back as their error codes). */
export const GRN_ERRORS: readonly string[] = [
  'TRANSPORTER',
  'VEHICLE',
  'EMPTY',
  'EXTRA_NAME',
  'RETURN_REASON',
  'STATUS',
];

const VEHICLE = /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{3,4}$/;
export const cleanVehicle = (v: string) => v.toUpperCase().replace(/[\s-]+/g, '');

function build(
  input: GrnFormInput,
):
  | Omit<
      Grn,
      | 'id'
      | 'grnNumber'
      | 'status'
      | 'createdBy'
      | 'createdAt'
      | 'postedBy'
      | 'postedAt'
      | 'cancelledBy'
      | 'cancelledAt'
      | 'cancelReason'
      | 'receiverSignature'
      | 'receiverSignedAt'
      | 'receiverSignedBy'
    >
  | GrnError {
  if (!input.transporterName.trim()) return 'TRANSPORTER';
  const vehicleNo = cleanVehicle(input.vehicleNo);
  if (!VEHICLE.test(vehicleNo)) return 'VEHICLE';
  const lines: GrnLine[] = [];
  for (const l of input.lines) {
    if (!l.crates && !l.pieces) continue;
    if (l.productId === null) {
      if (!l.name?.trim()) return 'EXTRA_NAME';
      lines.push({
        productId: null,
        name: l.name.trim(),
        crates: l.crates,
        pieces: l.pieces,
        isMilk: false,
        totalPieces: 0,
      });
    } else {
      const per = liveProduct(l.productId)?.unitsPerCrate ?? 1;
      lines.push({
        productId: l.productId,
        name: productName(l.productId),
        crates: l.crates,
        pieces: l.pieces,
        isMilk: isMilk(l.productId),
        totalPieces: l.crates * per + l.pieces,
      });
    }
  }
  if (lines.length === 0) return 'EMPTY';
  const returns: GrnReturn[] = [];
  for (const r of input.returns) {
    if (r.productId === null || (!r.crates && !r.pieces)) continue;
    if (!r.reason.trim()) return 'RETURN_REASON';
    const per = liveProduct(r.productId)?.unitsPerCrate ?? 1;
    returns.push({
      productId: r.productId,
      name: productName(r.productId),
      crates: r.crates,
      pieces: r.pieces,
      reason: r.reason.trim(),
      totalPieces: r.crates * per + r.pieces,
    });
  }
  const milkCrates = lines.filter((l) => l.isMilk).reduce((n, l) => n + l.crates, 0);
  const productCrates = lines.filter((l) => !l.isMilk).reduce((n, l) => n + l.crates, 0);
  return {
    stockDate: input.stockDate,
    receivedAt: input.receivedAt,
    supplierName: input.supplierName.trim() || DEFAULT_SUPPLIER,
    transporterName: input.transporterName.trim(),
    vehicleNo,
    lines,
    returns,
    emptyCratesSent: input.emptyCratesSent,
    remarks: input.remarks?.trim() || null,
    totals: {
      milkCrates,
      productCrates,
      netCrates: milkCrates + productCrates,
      returnedCrates: returns.reduce((n, r) => n + r.crates, 0),
    },
  };
}

/** Save a new GRN (draft or posted) or change a draft. Returns the GRN or why not. */
export function saveGrn(
  input: GrnFormInput,
  post: boolean,
  who: string,
  draftId?: number,
): Grn | GrnError {
  const built = build(input);
  if (typeof built === 'string') return built;
  const s = useGrns.getState();
  const at = new Date().toISOString();
  const posted = {
    status: post ? ('POSTED' as const) : ('DRAFT' as const),
    postedBy: post ? who : null,
    postedAt: post ? at : null,
    // DEC-075: who recorded the GRN had the receiver sign it, now.
    ...(input.receiverSignature
      ? { receiverSignature: input.receiverSignature, receiverSignedAt: at, receiverSignedBy: who }
      : {}),
  };
  if (draftId) {
    const g = s.grns.find((x) => x.id === draftId);
    if (!g || g.status !== 'DRAFT') return 'STATUS';
    const next: Grn = { ...g, ...built, ...posted };
    useGrns.setState({ grns: s.grns.map((x) => (x.id === draftId ? next : x)) });
    audit({
      actor: who,
      action: post ? 'grn.post' : 'grn.update',
      entityType: 'grn',
      entityId: next.grnNumber,
      before: null,
      after: { netCrates: next.totals.netCrates },
    });
    return next;
  }
  const fy = grnNumber(built.stockDate, 0).slice(4, 9);
  const seq = (s.counters[fy] ?? 0) + 1;
  const g: Grn = {
    id: Math.max(0, ...s.grns.map((x) => x.id)) + 1,
    grnNumber: grnNumber(built.stockDate, seq),
    ...built,
    ...posted,
    createdBy: who,
    createdAt: at,
    cancelledBy: null,
    cancelledAt: null,
    cancelReason: null,
    receiverSignature: null,
    receiverSignedAt: null,
    receiverSignedBy: null,
    ...posted,
  };
  useGrns.setState({ grns: [g, ...s.grns], counters: { ...s.counters, [fy]: seq } });
  audit({
    actor: who,
    action: post ? 'grn.post' : 'grn.create',
    entityType: 'grn',
    entityId: g.grnNumber,
    before: null,
    after: { netCrates: g.totals.netCrates, returnedCrates: g.totals.returnedCrates },
  });
  return g;
}

export function cancelGrn(id: number, reason: string, who: string): GrnError | null {
  if (!reason.trim()) return 'RETURN_REASON';
  const g = useGrns.getState().grns.find((x) => x.id === id);
  if (!g || g.status === 'CANCELLED') return 'STATUS';
  const at = new Date().toISOString();
  useGrns.setState((s) => ({
    grns: s.grns.map((x) =>
      x.id === id
        ? {
            ...x,
            status: 'CANCELLED',
            cancelledBy: who,
            cancelledAt: at,
            cancelReason: reason.trim(),
          }
        : x,
    ),
  }));
  audit({
    actor: who,
    action: 'grn.cancel',
    entityType: 'grn',
    entityId: g.grnNumber,
    before: { status: g.status },
    after: { status: 'CANCELLED', reason: reason.trim() },
  });
  return null;
}

/**
 * DEC-075: the receiver signs a GRN already recorded. Not a cancelled one;
 * a posted GRN's signature is replaced only by an administrator (grn.cancel).
 */
export function signGrn(
  id: number,
  signature: string,
  who: string,
  isAdmin: boolean,
): 'STATUS' | 'SIGNATURE_LOCKED' | null {
  const g = useGrns.getState().grns.find((x) => x.id === id);
  if (!g || g.status === 'CANCELLED') return 'STATUS';
  if (g.receiverSignature && g.status === 'POSTED' && !isAdmin) return 'SIGNATURE_LOCKED';
  const at = new Date().toISOString();
  useGrns.setState((s) => ({
    grns: s.grns.map((x) =>
      x.id === id
        ? { ...x, receiverSignature: signature, receiverSignedAt: at, receiverSignedBy: who }
        : x,
    ),
  }));
  audit({
    actor: who,
    action: 'grn.receiver_signed',
    entityType: 'grn',
    entityId: g.grnNumber,
    before: { signed: g.receiverSignature !== null },
    after: { signed: true, name: who },
  });
  return null;
}

export function adjustStock(
  input: Omit<StockAdjustment, 'id' | 'by' | 'at'>,
  who: string,
): boolean {
  if (!input.pieces || !input.reason.trim()) return false;
  const list = useGrns.getState().adjustments;
  useGrns.setState({
    adjustments: [
      ...list,
      {
        ...input,
        reason: input.reason.trim(),
        id: list.length + 1,
        by: who,
        at: new Date().toISOString(),
      },
    ],
  });
  audit({
    actor: who,
    action: 'stock.adjust',
    entityType: 'product',
    entityId: String(input.productId),
    before: null,
    after: { date: input.date, pieces: input.pieces },
  });
  return true;
}

const SENT = new Set(['DISPATCHED', 'DELIVERED']);

/** What distributors ordered for a delivery, per product (pieces and crates): the GRN's reference. */
export function expectedFor(date: BusinessDate): Map<number, { pieces: number; crates: number }> {
  if (LIVE) return useGrns.getState().expected[date] ?? new Map();
  const orders = [...useOrders.getState().orders, ...useDairy.getState().others].filter(
    (o) => o.deliveryDate === date && !['DRAFT', 'CANCELLED', 'REJECTED'].includes(o.status),
  );
  const out = new Map<number, { pieces: number; crates: number }>();
  for (const o of orders)
    for (const l of o.lines) {
      const n = (out.get(l.productId)?.pieces ?? 0) + (l.dispatchedQuantity ?? l.quantity);
      const per = liveProduct(l.productId)?.unitsPerCrate ?? null;
      out.set(l.productId, { pieces: n, crates: per ? Math.ceil(n / per) : 0 });
    }
  return out;
}

/** The register for a day, every active product, in catalogue order. */
export function stockFor(date: BusinessDate) {
  if (LIVE) return useGrns.getState().stock[date] ?? [];
  const { grns, adjustments } = useGrns.getState();
  const moves: StockMove[] = [];
  for (const g of grns.filter((x) => x.status === 'POSTED')) {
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
  for (const o of [...useOrders.getState().orders, ...useDairy.getState().others].filter((x) =>
    SENT.has(x.status),
  ))
    for (const l of o.lines)
      moves.push({
        productId: l.productId,
        date: o.deliveryDate,
        kind: 'SOLD',
        pieces: l.dispatchedQuantity ?? l.quantity,
      });
  for (const a of adjustments)
    moves.push({ productId: a.productId, date: a.date, kind: 'ADJUSTED', pieces: a.pieces });
  const ids = [...PRODUCTS, ...useCatalogue.getState().added]
    .map((p) => liveProduct(p.id)!)
    .filter((p) => p.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((p) => p.id);
  return stockRegister(date, ids, moves);
}

// --- With the API -------------------------------------------------------------------------------

/** The receipts of the last 30 days and ahead, and what was ordered for today and tomorrow. */
export async function loadGrns() {
  const today = businessDateOf(new Date());
  const [list] = await Promise.all([
    grnsApi.list({ from: addDays(today, -30), to: addDays(today, 1) }),
    loadExpected(today),
    loadExpected(addDays(today, 1)),
  ]);
  useGrns.setState({ grns: list });
}

export async function loadExpected(date: BusinessDate) {
  const rows = await grnsApi.expected(date);
  useGrns.setState((s) => ({
    expected: {
      ...s.expected,
      [date]: new Map(rows.map((r) => [r.productId, { pieces: r.pieces, crates: r.crates }])),
    },
  }));
}

export async function loadStock(date: BusinessDate) {
  const reg = await grnsApi.stock(date);
  useGrns.setState((s) => ({
    stock: {
      ...s.stock,
      [date]: reg.rows.map((r) => ({
        productId: r.productId,
        opening: r.opening,
        received: r.received,
        sold: r.sold,
        returned: r.returned,
        adjusted: r.adjusted,
        closing: r.closing,
      })),
    },
  }));
  return reg.rows.length;
}

/** With the API: the register for a day, read while a screen shows it (no-op on the demo). */
export function useLiveStock(date: BusinessDate) {
  useGrns((s) => s.stock[date]);
  useQuery({
    queryKey: ['live-stock', date],
    enabled: LIVE,
    refetchInterval: 60_000,
    queryFn: () => loadStock(date),
  });
}

/** With the API: what was ordered for a delivery, for the receipt form. */
export function useLiveExpected(date: BusinessDate) {
  useGrns((s) => s.expected[date]);
  useQuery({
    queryKey: ['live-expected', date],
    enabled: LIVE,
    queryFn: async () => (await loadExpected(date), 1),
  });
}

/** Save a receipt on the API (draft or posted), after the same checks as the demo. */
export async function saveGrnLive(
  input: GrnFormInput,
  post: boolean,
  draftId?: number,
): Promise<Grn | GrnError | string> {
  const built = build(input);
  if (typeof built === 'string') return built;
  const body = {
    stockDate: built.stockDate,
    receivedAt: built.receivedAt,
    supplierName: built.supplierName,
    transporterName: built.transporterName,
    vehicleNo: built.vehicleNo,
    lines: built.lines.map((l) => ({
      productId: l.productId,
      name: l.productId === null ? l.name : undefined,
      crates: l.crates,
      pieces: l.pieces,
    })),
    returns: built.returns.map((r) => ({
      productId: r.productId,
      crates: r.crates,
      pieces: r.pieces,
      reason: r.reason,
    })),
    emptyCratesSent: built.emptyCratesSent,
    remarks: built.remarks,
    ...(input.receiverSignature ? { receiverSignature: input.receiverSignature } : {}),
    post,
  };
  try {
    const g = draftId ? await grnsApi.update(draftId, body) : await grnsApi.create(body);
    useGrns.setState((s) => ({ grns: [g, ...s.grns.filter((x) => x.id !== g.id)] }));
    if (post) void loadStock(g.stockDate).catch(() => undefined);
    return g;
  } catch (err) {
    return codeOf(err);
  }
}

/** Cancel a receipt on the API, with the reason; null when done, else the API's code. */
export async function cancelGrnLive(id: number, reason: string): Promise<string | null> {
  if (!reason.trim()) return 'RETURN_REASON';
  try {
    const g = await grnsApi.cancel(id, reason.trim());
    useGrns.setState((s) => ({ grns: s.grns.map((x) => (x.id === id ? g : x)) }));
    void loadStock(g.stockDate).catch(() => undefined);
    return null;
  } catch (err) {
    return codeOf(err);
  }
}

/** DEC-075: the receiver signs a GRN on the API; null when done, else the API's code. */
export async function signGrnLive(id: number, signature: string): Promise<string | null> {
  try {
    const g = await grnsApi.sign(id, signature);
    useGrns.setState((s) => ({ grns: s.grns.map((x) => (x.id === id ? g : x)) }));
    return null;
  } catch (err) {
    return codeOf(err);
  }
}

/** A stock correction on the API (stock.adjust); null when done, else the API's code. */
export async function adjustStockLive(input: {
  date: BusinessDate;
  productId: number;
  pieces: number;
  reason: string;
}): Promise<string | null> {
  try {
    await grnsApi.adjust({ ...input, reason: input.reason.trim() });
    await loadStock(input.date);
    return null;
  } catch (err) {
    return codeOf(err);
  }
}

const codeOf = (err: unknown) =>
  err && typeof err === 'object' && 'code' in err
    ? String((err as { code: string }).code)
    : 'NETWORK';

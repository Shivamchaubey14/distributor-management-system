/**
 * The distributor's retailers and crates with the API (Phase 4.4 and 4.5).
 *
 * As with orders (live-orders.ts), the screens keep reading the same store
 * (useRetailers); with the API (LIVE) it is filled from the API and the
 * changes go to it, so its rules apply (a mobile unique among active shops,
 * a reason to activate or deactivate, back-dating limits, cancelling only the
 * same day).
 *
 *   GET /retailers, POST /retailers, PATCH /retailers/:id, PATCH /retailers/:id/status,
 *   PUT /retailers/:id/location
 *   GET /crates/types, GET /crates/transactions, POST /crates/returns | issues,
 *   POST /crates/transactions/:id/cancel
 */
import * as Crypto from 'expo-crypto';
import { useQuery } from '@tanstack/react-query';
import { isApiError } from '@dms/api-client';
import type { CrateTxn, Retailer } from '@dms/contracts';
import type { BusinessDate } from '@dms/domain';
import { useSession } from '@/stores/session';
import { crates, LIVE, retailers as retailersApi } from './api';
import { ME } from './catalogue-live';
import { remember, useHydrate } from './offline/cache';
import { isOfflineError, useNetwork } from './offline/network';
import {
  enqueue,
  registerOutboxHandler,
  rewritePayloads,
  useOutbox,
  type OutboxItem,
} from './offline/outbox';
import {
  useRetailers,
  type CapturedLocation,
  type CrateMove,
  type RetailerError,
  type RetailerInput,
} from './demo-retailers';

/** Every page of a list (the API gives at most 100 rows a page). */
async function allPages<T>(
  read: (q: { page: number; pageSize: number }) => Promise<{ data: T[]; meta: { total: number } }>,
) {
  const rows: T[] = [];
  for (let page = 1; ; page++) {
    const p = await read({ page, pageSize: 100 });
    rows.push(...p.data);
    if (rows.length >= p.meta.total || p.data.length === 0) return rows;
  }
}

/** A crate movement as the screens hold it, from the API's transaction. */
export function toMove(t: CrateTxn): CrateMove {
  const recorded = t.items.reduce((n, i) => n + i.quantity, 0);
  return {
    id: t.id,
    retailerId: t.retailer?.id ?? null,
    kind: t.txnType,
    date: t.txnDate as BusinessDate,
    // The dairy's count when it verified one (FR-CRT-07).
    quantity: t.totalQuantity,
    status: t.status,
    number: t.txnNumber,
    ...(recorded !== t.totalQuantity ? { recordedQuantity: recorded } : {}),
    remarks: t.verificationRemarks,
    notes: t.notes,
    createdAt: t.createdAt,
    mine: t.createdByName === useSession.getState().session?.name,
    orderId: null,
  };
}

/** The crate type a count is recorded against (only the milk crate exists). */
let crateTypeId: number | null = null;

/** When shops were last read: later reads ask only for what changed (`updatedSince`, NFR-OFF-02). */
let shopsReadAt: string | null = null;

/** Shops and crate movements added on this phone and not sent yet (temporary negative ids). */
const isLocal = (id: number) => id < 0;

export async function loadRetailers() {
  const since = shopsReadAt;
  const startedAt = new Date().toISOString();
  const [shops, txns, types] = await Promise.all([
    allPages((q) => retailersApi.list(since ? { ...q, updatedSince: since } : q)),
    allPages((q) => crates.transactions(q)),
    crateTypeId === null ? crates.types() : Promise.resolve(null),
  ]);
  if (types) crateTypeId = types.find((t) => t.isActive)?.id ?? types[0]?.id ?? null;
  shopsReadAt = startedAt;
  useRetailers.setState((s) => {
    const byId = new Map(s.retailers.map((r) => [r.id, r]));
    // A delta read merges what changed; the first read replaces (keeping shops not sent yet).
    const base = since ? byId : new Map([...byId].filter(([id]) => isLocal(id)));
    for (const r of shops) base.set(r.id, r);
    return {
      retailers: [...base.values()],
      moves: [...s.moves.filter((m) => isLocal(m.id)), ...txns.map(toMove)],
    };
  });
  const st = useRetailers.getState();
  remember('retailers', { retailers: st.retailers, moves: st.moves, crateTypeId, shopsReadAt });
}

const keepShop = (r: Retailer) => {
  useRetailers.setState((s) => ({
    retailers: s.retailers.some((x) => x.id === r.id)
      ? s.retailers.map((x) => (x.id === r.id ? r : x))
      : [r, ...s.retailers],
  }));
  return r;
};

const keepMove = (t: CrateTxn) => {
  const m = toMove(t);
  useRetailers.setState((s) => ({
    moves: s.moves.some((x) => x.id === m.id)
      ? s.moves.map((x) => (x.id === m.id ? m : x))
      : [...s.moves, m],
  }));
  return m;
};

/** The screens show "this mobile is already used" for a clash; other refusals pass their code on. */
function shopError(err: unknown): { error: RetailerError } {
  if (isApiError(err) && err.code === 'DUPLICATE') return { error: 'DUPLICATE' };
  throw err;
}

const routeOf = () => ME.routeId;
const localId = () => -(Date.now() % 1_000_000_000) - Math.floor(Math.random() * 1000);
const offline = () => !useNetwork.getState().online;
/** The queued "add" of a shop not sent yet (its later changes wait for it). */
const addItemOf = (shopId: number) =>
  useOutbox
    .getState()
    .items.find(
      (x) => x.type === 'retailer.add' && (x.payload as { localId?: number }).localId === shopId,
    )?.id ?? null;

function liveActions() {
  const find = (id: number) => useRetailers.getState().retailers.find((r) => r.id === id);
  return {
    add: async (input: RetailerInput, location: CapturedLocation | null) => {
      // No connection (DEC-068): shown at once, queued; the server gives it its code when sent.
      const queue = async () => {
        const id = localId();
        const now = new Date().toISOString();
        const shop = {
          id,
          code: '',
          distributorId: ME.distributorId,
          ...input,
          routeId: routeOf(),
          routeName: '',
          latitude: location?.latitude ?? null,
          longitude: location?.longitude ?? null,
          locationAccuracyM: location ? Math.round(location.accuracyM) : null,
          locationCapturedAt: location ? now : null,
          status: 'ACTIVE',
          statusReason: null,
          version: 1,
          updatedAt: now,
        } as Retailer;
        keepShop(shop);
        await enqueue('retailer.add', {
          localId: id,
          input,
          location,
          routeId: routeOf(),
          name: input.shopName,
        });
        return { retailer: shop };
      };
      if (offline()) return queue();
      try {
        const r = await retailersApi.create(
          {
            ...input,
            routeId: routeOf(),
            distributorId: ME.distributorId,
            clientRef: Crypto.randomUUID(),
          },
          Crypto.randomUUID(),
        );
        // The location goes with its own request, as when it is captured later.
        return {
          retailer: keepShop(location ? await retailersApi.setLocation(r.id, location) : r),
        };
      } catch (err) {
        if (isOfflineError(err)) return queue();
        return shopError(err);
      }
    },
    update: async (id: number, input: RetailerInput) => {
      const r = find(id)!;
      const queue = async () => {
        keepShop({ ...r, ...input });
        await enqueue(
          'retailer.update',
          { id, input, routeId: r.routeId, version: r.version, name: input.shopName },
          addItemOf(id),
        );
        return { retailer: { ...r, ...input } };
      };
      if (offline() || isLocal(id)) return queue();
      try {
        return {
          retailer: keepShop(
            await retailersApi.update(id, { ...input, routeId: r.routeId, version: r.version }),
          ),
        };
      } catch (err) {
        if (isOfflineError(err)) return queue();
        return shopError(err);
      }
    },
    setStatus: async (id: number, reason: string) => {
      const r = find(id)!;
      try {
        const status = r.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
        return { retailer: keepShop(await retailersApi.setStatus(id, status, reason)) };
      } catch (err) {
        return shopError(err);
      }
    },
    setLocation: async (id: number, location: CapturedLocation) => {
      const r = find(id)!;
      const queue = async () => {
        keepShop({
          ...r,
          latitude: location.latitude,
          longitude: location.longitude,
          locationAccuracyM: Math.round(location.accuracyM),
          locationCapturedAt: new Date().toISOString(),
        });
        await enqueue('retailer.location', { id, location, name: r.shopName }, addItemOf(id));
      };
      if (offline() || isLocal(id)) return queue();
      try {
        keepShop(await retailersApi.setLocation(id, location));
      } catch (err) {
        if (isOfflineError(err)) return queue();
        throw err;
      }
    },
    recordCrates: async (input: {
      kind: 'RETAILER_RETURN' | 'RETAILER_ISSUE';
      retailerId: number;
      date: BusinessDate;
      quantity: number;
      notes: string | null;
    }) => {
      // A return records a physical event: queued offline (SRS §14); an issue needs the connection.
      const queue = async () => {
        const move: CrateMove = {
          id: localId(),
          retailerId: input.retailerId,
          kind: 'RETAILER_RETURN',
          date: input.date,
          quantity: input.quantity,
          status: 'SUBMITTED',
          number: '',
          notes: input.notes,
          createdAt: new Date().toISOString(),
          mine: true,
          orderId: null,
        };
        useRetailers.setState((s) => ({ moves: [...s.moves, move] }));
        await enqueue(
          'crates.return',
          {
            localMoveId: move.id,
            retailerId: input.retailerId,
            date: input.date,
            quantity: input.quantity,
            notes: input.notes,
            name: find(input.retailerId)?.shopName ?? '',
          },
          addItemOf(input.retailerId),
        );
        return move;
      };
      const isReturn = input.kind === 'RETAILER_RETURN';
      if (isReturn && (offline() || isLocal(input.retailerId))) return queue();
      if (crateTypeId === null) await loadRetailers();
      const body = {
        retailerId: input.retailerId,
        txnDate: input.date,
        items: [{ crateTypeId: crateTypeId!, quantity: input.quantity }],
        notes: input.notes,
        clientRef: Crypto.randomUUID(),
      };
      const key = Crypto.randomUUID();
      try {
        return keepMove(
          await (isReturn ? crates.recordReturn(body, key) : crates.recordIssue(body, key)),
        );
      } catch (err) {
        if (isReturn && isOfflineError(err)) return queue();
        throw err;
      }
    },
    cancelCrates: async (id: number) => {
      try {
        keepMove(await crates.cancel(id));
        return true;
      } catch {
        return false;
      }
    },
  };
}

if (LIVE)
  useRetailers.setState({ retailers: [], moves: [], ...(liveActions() as unknown as object) });

// --- Offline: what the outbox does with queued shop and crate changes ------------------------------

interface QueuedShop {
  localId: number;
  input: RetailerInput;
  location: CapturedLocation | null;
  routeId: number;
}

registerOutboxHandler('retailer.add', {
  send: async (item: OutboxItem) => {
    const p = item.payload as unknown as QueuedShop;
    // clientRef and Idempotency-Key are the item's id: a replay finds the shop already made.
    let r = await retailersApi.create(
      { ...p.input, routeId: p.routeId, distributorId: ME.distributorId, clientRef: item.id },
      item.id,
    );
    if (p.location) r = await retailersApi.setLocation(r.id, p.location);
    // The temporary shop becomes the server's, here and in what waits for it.
    useRetailers.setState((s) => ({
      retailers: s.retailers.map((x) => (x.id === p.localId ? r : x)),
      moves: s.moves.map((m) => (m.retailerId === p.localId ? { ...m, retailerId: r.id } : m)),
    }));
    await rewritePayloads((x) => {
      const q = x.payload as { id?: number; retailerId?: number };
      if (q.id === p.localId) return { ...x.payload, id: r.id, version: r.version };
      if (q.retailerId === p.localId) return { ...x.payload, retailerId: r.id };
      return null;
    });
  },
  discarded: (item: OutboxItem) => {
    const p = item.payload as unknown as QueuedShop;
    useRetailers.setState((s) => ({
      retailers: s.retailers.filter((x) => x.id !== p.localId),
      moves: s.moves.filter((m) => m.retailerId !== p.localId),
    }));
  },
});

registerOutboxHandler('retailer.update', {
  // The server wins on a conflict (VERSION_CONFLICT): the item waits in the sync centre.
  send: async (item: OutboxItem) => {
    const p = item.payload as unknown as {
      id: number;
      input: RetailerInput;
      routeId: number;
      version: number;
    };
    keepShop(
      await retailersApi.update(p.id, { ...p.input, routeId: p.routeId, version: p.version }),
    );
  },
  discarded: () => void loadRetailers().catch(() => undefined),
});

registerOutboxHandler('retailer.location', {
  send: async (item: OutboxItem) => {
    const p = item.payload as unknown as { id: number; location: CapturedLocation };
    keepShop(await retailersApi.setLocation(p.id, p.location));
  },
  discarded: () => void loadRetailers().catch(() => undefined),
});

registerOutboxHandler('crates.return', {
  send: async (item: OutboxItem) => {
    const p = item.payload as unknown as {
      localMoveId: number;
      retailerId: number;
      date: BusinessDate;
      quantity: number;
      notes: string | null;
    };
    if (crateTypeId === null) await loadRetailers();
    const t = await crates.recordReturn(
      {
        retailerId: p.retailerId,
        txnDate: p.date,
        items: [{ crateTypeId: crateTypeId!, quantity: p.quantity }],
        notes: p.notes,
        clientRef: item.id,
      },
      item.id,
    );
    useRetailers.setState((s) => ({ moves: s.moves.filter((m) => m.id !== p.localMoveId) }));
    keepMove(t);
  },
  discarded: (item: OutboxItem) => {
    const p = item.payload as unknown as { localMoveId: number };
    useRetailers.setState((s) => ({ moves: s.moves.filter((m) => m.id !== p.localMoveId) }));
  },
});

/** Put the last shops and crate movements back at launch. */
function useHydrateRetailers() {
  useHydrate<{
    retailers: Retailer[];
    moves: CrateMove[];
    crateTypeId: number | null;
    shopsReadAt: string | null;
  }>('retailers', (v) => {
    if (useRetailers.getState().retailers.length) return;
    crateTypeId = v.crateTypeId;
    shopsReadAt = v.shopsReadAt;
    useRetailers.setState({ retailers: v.retailers, moves: v.moves });
  });
}

/** Keep the retailers and crate movements fresh while the distributor app is open. */
export function useLiveRetailers() {
  useHydrateRetailers();
  return useQuery({
    queryKey: ['live-retailers'],
    enabled:
      LIVE &&
      useSession.getState().session?.kind === 'distributor' &&
      !useSession.getState().session?.applicant,
    refetchInterval: 60_000,
    queryFn: async () => {
      await loadRetailers();
      return Date.now();
    },
  });
}

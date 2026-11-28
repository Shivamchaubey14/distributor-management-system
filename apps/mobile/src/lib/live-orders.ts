/**
 * The distributor's catalogue and orders with the API (Phase 4.3).
 *
 * The screens keep reading the same stores as with the demo data
 * (useCatalogue, useOrders); with the API (LIVE) those stores are filled
 * from it, and the order actions go to it, so its rules apply (the cutoff,
 * one order per slot, earlier deliveries to accept, prices that changed).
 *
 *   GET /catalogue                  this distributor's prices and ordering rules
 *   GET /orders, GET /orders/:id    the orders, with lines and history
 *   POST /orders, PUT /orders/:id, POST /orders/:id/submit | cancel | accept, DELETE
 *   POST /payments/intents (+ the development stand-in for the bank, until ICICI's API)
 */
import * as Crypto from 'expo-crypto';
import { useQuery } from '@tanstack/react-query';
import { isApiError } from '@dms/api-client';
import type { CatalogueResponse, OrderDetail, OrderSummary } from '@dms/contracts';
import { addDays, businessDateOf, type BusinessDate } from '@dms/domain';
import { formatBusinessDate } from '@dms/i18n';
import { useSession } from '@/stores/session';
import { accounts, LIVE, orders as ordersApi } from './api';
import { PRODUCTS, type DemoProduct } from './catalogue';
import { ME, useCatalogue } from './catalogue-live';
import { remember, useHydrate } from './offline/cache';
import { isOfflineError, useNetwork } from './offline/network';
import { enqueue, registerOutboxHandler, type OutboxItem } from './offline/outbox';
import { useOrderWindows } from './order-windows';
import { i18n } from './i18n';
import { toast } from '@/components/toast';
import { useCart } from '@/stores/cart';
import {
  useOrders,
  type CartLines,
  type CycleCode,
  type DemoOrder,
  type OrderError,
} from './demo-orders';

/** The price list the catalogue was read from (sent with orders; the API refuses older prices). */
let priceListVersion = 0;

/** Fill the catalogue store with this distributor's catalogue. */
export async function loadCatalogue() {
  const cat: CatalogueResponse = await ordersApi.catalogue(undefined);
  priceListVersion = cat.priceListVersion;
  ME.routeId = cat.routeId;
  const listed = new Map(cat.items.map((i) => [i.productId, i]));
  useCatalogue.setState((s) => {
    const rules = { ...s.rules };
    // Products the dairy does not offer this distributor are hidden.
    for (const id of Object.keys(rules).map(Number))
      if (!listed.has(id)) rules[id] = { ...rules[id]!, isActive: false };
    const added: DemoProduct[] = [];
    for (const i of cat.items) {
      rules[i.productId] = {
        isActive: true,
        isAvailable: i.isAvailable,
        reasonEn: i.unavailableReasonEn,
        reasonHi: i.unavailableReasonHi,
        minOrderQty: i.minOrderQty,
        orderMultiple: i.orderMultiple,
        nameEn: i.nameEn,
        nameHi: i.nameHi,
        categoryId: i.categoryId,
        sortOrder: i.sortOrder,
      };
      if (!PRODUCTS.some((p) => p.id === i.productId)) {
        const [size = '', uom = ''] = i.packLabel.split(' ');
        added.push({
          id: i.productId,
          sku: i.sku,
          categoryId: i.categoryId,
          nameEn: i.nameEn,
          nameHi: i.nameHi,
          packSize: size,
          uom,
          packType: i.packLabel.split('·')[1]?.trim() ?? '',
          unitsPerCrate: i.unitsPerCrate,
          sortOrder: i.sortOrder,
          price: i.price,
          mrp: i.mrp ?? i.price,
          taxRate: '0',
          photo: null,
        });
      }
    }
    // The price in force for this distributor, as the API resolved it (D-06).
    const prices = cat.items.map((i, n) => ({
      id: -(n + 1),
      productId: i.productId,
      scope: 'DISTRIBUTOR' as const,
      scopeRefId: ME.distributorId,
      scopeLabel: null,
      price: i.price,
      mrp: i.mrp,
      retailPrice: i.retailPrice,
      purchasePrice: null,
      taxRate: PRODUCTS.find((p) => p.id === i.productId)?.taxRate ?? '0',
      effectiveFrom: '2000-01-01T00:00:00.000Z',
      effectiveTo: null,
      createdBy: '',
      createdAt: cat.generatedAt,
    }));
    return { rules, added, prices };
  });
  const c = useCatalogue.getState();
  remember('catalogue', {
    rules: c.rules,
    added: c.added,
    prices: c.prices,
    priceListVersion,
    routeId: ME.routeId,
  });
}

/** An order as the screens hold it, from the API's order. */
export function toDemoOrder(o: OrderDetail): DemoOrder {
  const me = useSession.getState().session?.name;
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    cycleCode: o.deliveryCycle.code as CycleCode,
    deliveryDate: o.deliveryDate as BusinessDate,
    lines: o.lines.map((l) => ({
      lineId: l.id,
      productId: l.productId,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      taxRate: l.taxRate,
      dispatchedQuantity: l.dispatchedQuantity,
    })),
    revision: o.revision,
    version: o.version,
    allowedActions: o.allowedActions,
    submittedAt: o.submittedAt,
    acceptedAt: o.acceptance?.acceptedAt ?? null,
    cancelReason: o.cancelReason,
    rejectReason: o.rejectReason,
    paid: o.payment?.paid ?? '0.00',
    paidOn: (o.payment?.paidOn ?? null) as BusinessDate | null,
    history: o.history.map((h) => ({
      status: h.toStatus,
      at: h.createdAt,
      by: h.actorType === 'SYSTEM' ? 'system' : h.actorName === me ? 'you' : 'dairy',
      ...(h.event ? { event: h.event } : {}),
      revision: h.revision,
      name: h.actorName,
      reason: h.reason,
    })),
    updatedAt: o.updatedAt,
    dispatchSlips: o.dispatchSlips,
  };
}

/** What tells that an order changed since it was read (a payment need not touch updatedAt). */
const stamp = (o: OrderSummary) =>
  [o.updatedAt, o.status, o.payment?.paid ?? '', o.acceptedAt ?? ''].join('|');
const seen = new Map<number, string>();

/**
 * Fill the orders store: the last 60 days of delivery dates and anything
 * ahead. Only orders that changed since the last read are read again in full.
 */
export async function loadOrders() {
  const today = businessDateOf(new Date());
  const rows: OrderSummary[] = [];
  for (let page = 1; ; page++) {
    const p = await ordersApi.list({ deliveryDateFrom: addDays(today, -60), page, pageSize: 100 });
    rows.push(...p.data);
    if (rows.length >= p.meta.total || p.data.length === 0) break;
  }
  const held = new Map(useOrders.getState().orders.map((o) => [o.id, o]));
  const stale = rows.filter((o) => !held.has(o.id) || seen.get(o.id) !== stamp(o));
  // A few at a time: a phone on a slow network.
  for (let i = 0; i < stale.length; i += 6)
    for (const d of await Promise.all(stale.slice(i, i + 6).map((o) => ordersApi.get(o.id)))) {
      held.set(d.id, toDemoOrder(d));
      seen.set(d.id, stamp(d));
    }
  // Orders queued on this phone (not placed yet) stay until the outbox sends them.
  useOrders.setState({ orders: rows.map((o) => held.get(o.id)!) });
  remember('orders', { orders: useOrders.getState().orders, seen: [...seen] });
}

const keep = (o: OrderDetail) => {
  const order = toDemoOrder(o);
  seen.set(o.id, stamp(o));
  useOrders.setState((s) => ({
    orders: s.orders.some((x) => x.id === order.id)
      ? s.orders.map((x) => (x.id === order.id ? order : x))
      : [order, ...s.orders],
  }));
  return order;
};

const linesOf = (cart: CartLines) =>
  Object.entries(cart)
    .filter(([, q]) => q > 0)
    .map(([id, q]) => ({ productId: Number(id), quantity: q }));

/** The API's refusal as the screens' error codes (they read errors:<code>). */
function orderError(err: unknown): { error: OrderError; orderId?: number } {
  if (!isApiError(err)) return { error: 'NETWORK' as OrderError };
  if (err.code === 'ORDER_SLOT_TAKEN')
    return { error: 'SLOT_TAKEN', orderId: (err.details as { orderId?: number }).orderId };
  if (err.code === 'CUTOFF_PASSED' || err.code === 'DELIVERY_DATE_NOT_ALLOWED')
    return { error: 'CUTOFF_PASSED' };
  if (err.code === 'PRICE_CHANGED') void loadCatalogue().catch(() => undefined);
  return { error: err.code as OrderError };
}

/** The order actions, sent to the API (the screens wait for them). */
function liveActions() {
  const find = (id: number) => useOrders.getState().orders.find((o) => o.id === id);
  return {
    place: async (
      slot: { cycle: CycleCode; date: BusinessDate },
      cart: CartLines,
      asDraft = false,
    ) => {
      const lines = linesOf(cart);
      if (!lines.length) return { error: 'EMPTY' as const };
      const body = {
        deliveryCycle: slot.cycle,
        deliveryDate: slot.date,
        routeId: ME.routeId,
        priceListVersion,
        lines,
        asDraft,
      };
      // No connection: queued, not placed (DEC-068); the server checks it when it is sent.
      const queue = async () => {
        await enqueue('order.place', { body, cart, slot });
        return { queued: true as const };
      };
      if (!useNetwork.getState().online) return queue();
      try {
        const o = await ordersApi.create(
          {
            deliveryCycle: slot.cycle,
            deliveryDate: slot.date,
            routeId: ME.routeId,
            priceListVersion,
            lines,
            asDraft,
          },
          Crypto.randomUUID(),
        );
        return { order: keep(o) };
      } catch (err) {
        if (isOfflineError(err)) return queue();
        return orderError(err);
      }
    },
    change: async (id: number, cart: CartLines) => {
      const lines = linesOf(cart);
      if (!lines.length) return { error: 'EMPTY' as const };
      try {
        return {
          order: keep(
            await ordersApi.update(id, {
              version: find(id)?.version ?? 1,
              priceListVersion,
              lines,
            }),
          ),
        };
      } catch (err) {
        return orderError(err);
      }
    },
    submitDraft: async (id: number) => {
      try {
        return { order: keep(await ordersApi.submit(id, priceListVersion)) };
      } catch (err) {
        return orderError(err);
      }
    },
    cancel: async (id: number, reason: string | null) => {
      keep(await ordersApi.cancel(id, reason ?? undefined));
    },
    deleteDraft: async (id: number) => {
      await ordersApi.remove(id);
      useOrders.setState((s) => ({ orders: s.orders.filter((o) => o.id !== id) }));
    },
    accept: async (id: number) => {
      keep(await ordersApi.accept(id));
    },
    // Paying: a UPI request, settled by the development stand-in until ICICI Bank's API arrives.
    pay: async (id: number) => {
      const intent = await accounts.createIntent(id);
      await accounts.simulateIntent(intent.id);
      keep(await ordersApi.get(id));
    },
    payAccount: async () => {
      const intent = await accounts.createIntent();
      await accounts.simulateIntent(intent.id);
      await loadOrders();
      return intent.amount;
    },
    // The cutoff sweep runs on the server.
    sweep: () => undefined,
  };
}

if (LIVE) useOrders.setState({ orders: [], ...(liveActions() as unknown as object) });

/** This distributor's ordering window now (opening, cutoff, kept open by the dairy). */
export async function loadWindow() {
  const d = await ordersApi.distributorDashboard();
  const card = d.cycles.find((c) => c.window) ?? null;
  useOrderWindows.setState({ live: card?.window ?? null });
  remember('window', card?.window ?? null);
}

// --- Offline (DEC-068) -------------------------------------------------------------------------------

const lang = () => (i18n.language === 'hi' ? 'hi' : 'en');

interface QueuedOrder {
  body: Parameters<typeof ordersApi.create>[0];
  cart: CartLines;
  slot: { cycle: CycleCode; date: BusinessDate };
}

registerOutboxHandler('order.place', {
  // Sent with the item's id as Idempotency-Key: a replay creates the order once.
  send: async (item: OutboxItem) => {
    const { body } = item.payload as unknown as QueuedOrder;
    const o = await ordersApi.create({ ...body, priceListVersion }, item.id);
    const order = keep(o);
    toast(
      i18n.t('mobile:offline.orderSentBody', {
        number: order.orderNumber ?? '',
        date: formatBusinessDate(body.deliveryDate as BusinessDate, lang()),
      }),
    );
  },
  // Refused (cutoff passed, prices changed, slot taken…): never placed; the cart comes back for review.
  refused: (item: OutboxItem, code: string) => {
    const { cart, slot } = item.payload as unknown as QueuedOrder;
    useCart.getState().load(slot, cart, null);
    if (code === 'PRICE_CHANGED') void loadCatalogue().catch(() => undefined);
    toast(
      i18n.t('mobile:offline.orderFailedBody', {
        date: formatBusinessDate(slot.date, lang()),
        reason: i18n.t(`errors:${code}`),
      }),
      'error',
    );
  },
});

/** Put the last catalogue, orders and window back at launch (before the network answers). */
function useHydrateOrders() {
  useHydrate<{
    rules: never;
    added: never;
    prices: never;
    priceListVersion: number;
    routeId: number;
  }>('catalogue', (c) => {
    priceListVersion = c.priceListVersion;
    ME.routeId = c.routeId;
    useCatalogue.setState({ rules: c.rules, added: c.added, prices: c.prices });
  });
  useHydrate<{ orders: DemoOrder[]; seen: [number, string][] }>('orders', (o) => {
    if (useOrders.getState().orders.length) return;
    for (const [id, st] of o.seen) seen.set(id, st);
    useOrders.setState({ orders: o.orders });
  });
  useHydrate<OrderWindowLive>('window', (w) => {
    if (!useOrderWindows.getState().live) useOrderWindows.setState({ live: w });
  });
}

type OrderWindowLive = ReturnType<typeof useOrderWindows.getState>['live'];

/** Keep the catalogue and orders fresh while the distributor app is open (every minute). */
export function useLiveOrders() {
  useHydrateOrders();
  return useQuery({
    queryKey: ['live-orders'],
    enabled:
      LIVE &&
      useSession.getState().session?.kind === 'distributor' &&
      !useSession.getState().session?.applicant,
    refetchInterval: 60_000,
    queryFn: async () => {
      await Promise.all([loadCatalogue(), loadOrders(), loadWindow()]);
      return Date.now();
    },
  });
}

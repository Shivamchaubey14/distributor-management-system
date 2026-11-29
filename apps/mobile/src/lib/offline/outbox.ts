/**
 * The outbox (WORKFLOWS §5, NFR-OFF-03..05): changes made without a
 * connection wait here and are sent when it returns.
 *
 * - Each item's id is its Idempotency-Key (and clientRef where the API takes
 *   one), so a retry, a double tap or a replay after a crash creates the
 *   record once.
 * - Items go in the order they were made; one that depends on another (a
 *   crate return for a shop added offline) waits until that one is sent, and
 *   the shop's temporary id is replaced by the server's.
 * - No connection, or the server failing (5xx, 408, 429): tried again later,
 *   1 s doubling to at most 5 minutes, plus jitter.
 * - The server saying no (a business rule): never retried by itself; it waits
 *   in the sync centre for the person to retry or discard it, with the reason
 *   in their language.
 *
 * The sync runs one at a time, when the connection returns, when the app comes
 * to the front, every 60 seconds, and right after something is queued.
 */
import * as Crypto from 'expo-crypto';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { isApiError } from '@dms/api-client';
import { LIVE } from '../api';
import { db } from './db';
import { onReconnect, useNetwork } from './network';

export type OutboxType =
  'order.place' | 'crates.return' | 'retailer.add' | 'retailer.update' | 'retailer.location';

export type OutboxStatus = 'PENDING' | 'SENDING' | 'FAILED';

export interface OutboxItem<P = Record<string, unknown>> {
  id: string;
  type: OutboxType;
  payload: P;
  status: OutboxStatus;
  attempts: number;
  nextAttemptAt: number;
  /** The API's error code (or NETWORK) from the last try. */
  lastError: string | null;
  lastTriedAt: string | null;
  /** Another item's id this one waits for. */
  dependsOn: string | null;
  createdAt: string;
}

/** What each kind of change does when sent, refused or discarded (set by live-orders, live-retailers). */
export interface OutboxHandler {
  send: (item: OutboxItem) => Promise<void>;
  /** The server said no (not retried): tell the person, put things back for review. */
  refused?: (item: OutboxItem, code: string) => void;
  /** The person discarded it: remove what was shown for it. */
  discarded?: (item: OutboxItem) => void;
}

const handlers = new Map<OutboxType, OutboxHandler>();
export const registerOutboxHandler = (type: OutboxType, h: OutboxHandler) => handlers.set(type, h);

interface OutboxState {
  items: OutboxItem[];
}

export const useOutbox = create<OutboxState>(() => ({ items: [] }));

interface Row {
  id: string;
  type: OutboxType;
  payload: string;
  status: OutboxStatus;
  attempts: number;
  nextAttemptAt: number;
  lastError: string | null;
  lastTriedAt: string | null;
  dependsOn: string | null;
  createdAt: string;
}

/** Read the outbox into the store (at launch and after each change). */
export async function loadOutbox() {
  const d = await db();
  const rows = await d.getAllAsync<Row>('SELECT * FROM outbox ORDER BY createdAt, rowid');
  useOutbox.setState({
    items: rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) as Record<string, unknown> })),
  });
}

async function save(item: OutboxItem) {
  const d = await db();
  await d.runAsync(
    `INSERT OR REPLACE INTO outbox
       (id, type, payload, status, attempts, nextAttemptAt, lastError, lastTriedAt, dependsOn, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    item.id,
    item.type,
    JSON.stringify(item.payload),
    item.status,
    item.attempts,
    item.nextAttemptAt,
    item.lastError,
    item.lastTriedAt,
    item.dependsOn,
    item.createdAt,
  );
}

async function remove(id: string) {
  const d = await db();
  await d.runAsync('DELETE FROM outbox WHERE id = ?', id);
}

/** Queue a change; its id is returned (the Idempotency-Key it will be sent with). */
export async function enqueue(
  type: OutboxType,
  payload: Record<string, unknown>,
  dependsOn?: string | null,
) {
  const item: OutboxItem = {
    id: Crypto.randomUUID(),
    type,
    payload,
    status: 'PENDING',
    attempts: 0,
    nextAttemptAt: 0,
    lastError: null,
    lastTriedAt: null,
    dependsOn: dependsOn ?? null,
    createdAt: new Date().toISOString(),
  };
  await save(item);
  await loadOutbox();
  void syncNow();
  return item.id;
}

/** Change what waiting items carry (a shop's temporary id becomes the server's). */
export async function rewritePayloads(fn: (item: OutboxItem) => Record<string, unknown> | null) {
  for (const item of useOutbox.getState().items) {
    const next = fn(item);
    if (next) await save({ ...item, payload: next });
  }
  await loadOutbox();
}

/** 1 s doubling to at most 5 minutes, plus up to a second of jitter. */
const backoff = (attempts: number) =>
  Math.min(1000 * 2 ** attempts, 300_000) + Math.floor(Math.random() * 1000);

/** Worth trying again later: no connection, the server failing, or too many requests. */
const transient = (err: unknown) =>
  !isApiError(err) ||
  err.status === 0 ||
  err.status >= 500 ||
  err.status === 408 ||
  err.status === 429;

let running: Promise<void> | null = null;

/** Send what is waiting (one run at a time). */
export function syncNow(): Promise<void> {
  if (!LIVE) return Promise.resolve();
  running ??= run().finally(() => (running = null));
  return running;
}

async function run() {
  if (!useNetwork.getState().online) return;
  await loadOutbox();
  for (const item of useOutbox.getState().items) {
    if (item.status === 'FAILED' || item.nextAttemptAt > Date.now()) continue;
    // Waits while the item it depends on is still in the outbox (sent items are removed).
    if (item.dependsOn && useOutbox.getState().items.some((x) => x.id === item.dependsOn)) continue;
    const handler = handlers.get(item.type);
    if (!handler) continue;
    useOutbox.setState((s) => ({
      items: s.items.map((x) => (x.id === item.id ? { ...x, status: 'SENDING' } : x)),
    }));
    const triedAt = new Date().toISOString();
    try {
      await handler.send(item);
      await remove(item.id);
    } catch (err) {
      const code = isApiError(err) ? err.code : 'NETWORK';
      if (isApiError(err) && err.status === 401) {
        // The session ended: stop; the item waits for the next sign-in.
        await save({ ...item, status: 'PENDING', lastError: code, lastTriedAt: triedAt });
        break;
      }
      if (transient(err)) {
        await save({
          ...item,
          status: 'PENDING',
          attempts: item.attempts + 1,
          nextAttemptAt: Date.now() + backoff(item.attempts),
          lastError: code,
          lastTriedAt: triedAt,
        });
        if (code === 'NETWORK') break; // the connection is gone: the rest would fail too
      } else {
        await save({ ...item, status: 'FAILED', lastError: code, lastTriedAt: triedAt });
        handler.refused?.(item, code);
      }
    }
    await loadOutbox();
  }
  await loadOutbox();
}

/** Sync centre: try a refused or waiting item again now. */
export async function retryItem(id: string) {
  const item = useOutbox.getState().items.find((x) => x.id === id);
  if (!item) return;
  await save({ ...item, status: 'PENDING', attempts: 0, nextAttemptAt: 0 });
  await loadOutbox();
  await syncNow();
}

/** Sync centre: drop an item (and anything waiting for it). */
export async function discardItem(id: string) {
  const { items } = useOutbox.getState();
  for (const item of items.filter((x) => x.id === id || x.dependsOn === id)) {
    await remove(item.id);
    handlers.get(item.type)?.discarded?.(item);
  }
  await loadOutbox();
}

/** How many items are waiting, and how many need the person. */
export function useOutboxCounts() {
  const items = useOutbox((s) => s.items);
  return {
    waiting: items.filter((x) => x.status !== 'FAILED').length,
    failed: items.filter((x) => x.status === 'FAILED').length,
  };
}

let started = false;
/** Start the sync (once, at launch; only with the API). */
export function startOutbox() {
  if (!LIVE || started) return;
  started = true;
  void loadOutbox().then(() => syncNow());
  onReconnect(() => void syncNow());
  AppState.addEventListener('change', (s) => {
    if (s === 'active') void syncNow();
  });
  setInterval(() => void syncNow(), 60_000);
}

/** Sync centre, on a conflict (the server wins): send the person's change again on top of the server's version. */
export async function reapplyOnTop(id: string, version: number) {
  const item = useOutbox.getState().items.find((x) => x.id === id);
  if (!item) return;
  await save({
    ...item,
    payload: { ...item.payload, version },
    status: 'PENDING',
    attempts: 0,
    nextAttemptAt: 0,
  });
  await loadOutbox();
  await syncNow();
}

/**
 * Data read from the API, kept on the phone (NFR-OFF-02): after each refresh a
 * store's data is saved; at launch it is put back before the network answers,
 * so the catalogue, prices, orders, retailers, crates, the inbox and Home open
 * offline. The banner shows when it was last refreshed.
 */
import { useEffect } from 'react';
import { LIVE } from '../api';
import { cacheGet, cachePut } from './db';
import { useNetwork } from './network';

/** Save a store's data after it was refreshed from the API. */
export function remember(key: string, value: unknown) {
  if (!LIVE) return;
  const at = new Date().toISOString();
  useNetwork.getState().setSynced(at);
  void cachePut(key, value).catch(() => undefined);
  void cachePut('syncedAt', at).catch(() => undefined);
}

const done = new Map<string, Promise<void>>();

/** Put saved data back (once per launch). */
export function hydrate<T>(key: string, apply: (value: T) => void): Promise<void> {
  if (!LIVE) return Promise.resolve();
  let p = done.get(key);
  if (!p) {
    p = cacheGet<T>(key)
      .then((row) => {
        if (row) apply(row.value);
      })
      .catch(() => undefined);
    done.set(key, p);
  }
  return p;
}

/** In a hook: put saved data back when the screen area first opens. */
export function useHydrate<T>(key: string, apply: (value: T) => void) {
  useEffect(() => {
    void hydrate(key, apply);
    // Once per key per launch (hydrate keeps one promise per key).
  }, [key]);
}

/** The time of the last refresh, put back at launch for the offline banner. */
export function hydrateSyncedAt() {
  void hydrate<string>('syncedAt', (at) => {
    if (!useNetwork.getState().lastSyncedAt) useNetwork.getState().setSynced(at);
  });
}

/** A failed sign-out-and-wipe must not keep the old cache's promises around. */
export function forgetHydration() {
  done.clear();
}

/**
 * Is the API reachable? (NFR-OFF-01) Expo Network says whether the phone has a
 * connection; a light probe of the API's health every 30 seconds (and when the
 * connection changes) says whether the dairy's server answers. Offline when
 * either says no.
 */
import * as Network from 'expo-network';
import { isApiError } from '@dms/api-client';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { API_BASE, LIVE } from '../api';

interface NetworkState {
  /** Can the app reach the API now? */
  online: boolean;
  /** When the cached data was last refreshed from the API (ISO), for "last updated". */
  lastSyncedAt: string | null;
  setSynced: (at?: string) => void;
}

export const useNetwork = create<NetworkState>((set) => ({
  online: true,
  lastSyncedAt: null,
  setSynced: (at) => set({ lastSyncedAt: at ?? new Date().toISOString() }),
}));

const listeners = new Set<() => void>();
/** Run something when the connection comes back (the outbox sends what waits). */
export function onReconnect(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

async function probe(): Promise<boolean> {
  const state = await Network.getNetworkStateAsync().catch(() => null);
  // Only "no connection at all" short-circuits. isInternetReachable is not used:
  // on Android it needs the network's "validated internet" flag, which says
  // nothing about reaching the dairy's server (e.g. on the office LAN); the
  // probe below answers that.
  if (state?.isConnected === false) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    // /health/live: the server answers (ARCHITECTURE §10); there is no bare /health.
    const res = await fetch(`${API_BASE}/health/live`, { signal: ctrl.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkNow() {
  const before = useNetwork.getState().online;
  const online = await probe();
  if (online !== before) useNetwork.setState({ online });
  if (online && !before) listeners.forEach((fn) => fn());
  return online;
}

let started = false;
/** Start watching (once, at launch; only with the API). */
export function watchNetwork() {
  if (!LIVE || started) return;
  started = true;
  void checkNow();
  Network.addNetworkStateListener(() => void checkNow());
  AppState.addEventListener('change', (s) => {
    if (s === 'active') void checkNow();
  });
  setInterval(() => void checkNow(), 30_000);
}

/** A request failed because the API could not be reached (not because it said no). */
export const isOfflineError = (err: unknown) =>
  !isApiError(err) || err.code === 'NETWORK' || err.status === 0;

/**
 * The API on the phone (Phase 4.0): the shared client (packages/api-client),
 * which checks every reply against the contracts.
 *
 * The app talks to the API when EXPO_PUBLIC_API_URL is set (for example
 * http://192.168.1.10:4000 on the same Wi-Fi as the laptop running the API);
 * without it, the app keeps running on the demo data on the phone, as before.
 *
 * Tokens (ARCHITECTURE §6): the access token lives in memory; the refresh
 * token is kept in SecureStore and renewed (rotated) by the API on each use.
 * The phone sends tokens in the body, never cookies.
 */
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { fetch as streamingFetch } from 'expo/fetch';
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import {
  accountsApi,
  administrationApi,
  assistantApi,
  authApi,
  catalogueAdminApi,
  cratesApi,
  distributorsApi,
  grnApi,
  importsApi,
  mastersApi,
  createApiClient,
  isApiError,
  notificationsApi,
  ordersApi,
  profileApi,
  reportsApi,
  monitoringApi,
  retailersAdminApi,
  type ApiClient,
} from '@dms/api-client';
import type { DeviceInfo, Principal, Tokens } from '@dms/contracts';
import { useSession } from '@/stores/session';

const RAW_URL = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '') || null;

/** The API's address (…/api/v1). */
export const API_BASE = `${RAW_URL ?? 'http://localhost:4000'}/api/v1`;

/** True when the app runs on the API; false on the demo data. */
export const LIVE = RAW_URL !== null;

const REFRESH_KEY = 'dms.refresh.v1';
const DEVICE_KEY = 'dms.device.v1';

let accessToken: string | null = null;

/** Keep a new session's tokens. */
export async function keepTokens(tokens: Tokens) {
  accessToken = tokens.accessToken;
  if (tokens.refreshToken)
    await SecureStore.setItemAsync(REFRESH_KEY, tokens.refreshToken).catch(() => undefined);
}

/** Forget the tokens (sign-out, or the session could not be renewed). */
export async function forgetTokens() {
  accessToken = null;
  await SecureStore.deleteItemAsync(REFRESH_KEY).catch(() => undefined);
}

/** This install's id, made once and kept (the API ties sessions and push tokens to it). */
export async function deviceInfo(): Promise<DeviceInfo> {
  let uid = await SecureStore.getItemAsync(DEVICE_KEY).catch(() => null);
  if (!uid) {
    uid = Crypto.randomUUID();
    await SecureStore.setItemAsync(DEVICE_KEY, uid).catch(() => undefined);
  }
  return {
    deviceUid: uid,
    platform: Platform.OS === 'ios' ? 'IOS' : 'ANDROID',
    deviceName: Device.modelName ?? undefined,
    appVersion: Constants.expoConfig?.version ?? undefined,
    osVersion: Device.osVersion ?? undefined,
  };
}

let renewing: Promise<boolean> | null = null;

/** Renew the access token with the kept refresh token; false when the session is over. */
async function renew(): Promise<boolean> {
  const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY).catch(() => null);
  if (!refreshToken) return false;
  try {
    await keepTokens(await auth.refresh(refreshToken));
    return true;
  } catch {
    return false;
  }
}

const clientOptions = {
  baseUrl: API_BASE,
  getAccessToken: () => accessToken,
  refresh: () => (renewing ??= renew().finally(() => (renewing = null))),
  onSessionExpired: () => {
    void forgetTokens();
    useSession.getState().signOut();
  },
  getLanguage: () => useSession.getState().language ?? 'hi',
};

export const api: ApiClient = createApiClient(clientOptions);

/**
 * The assistant's answers are streamed (Server-Sent Events); React Native's
 * own fetch cannot read a response as it arrives, Expo's can.
 */
export const assistant = assistantApi(
  createApiClient({ ...clientOptions, fetchImpl: streamingFetch as unknown as typeof fetch }),
);

export const auth = authApi(api);
export const orders = ordersApi(api);
export const accounts = accountsApi(api);
export const crates = cratesApi(api);
export const notifications = notificationsApi(api);
export const profile = profileApi(api);
export const reports = reportsApi(api);
export const monitoring = monitoringApi(api);
export const retailers = retailersAdminApi(api);
export const distributors = distributorsApi(api);
export const masters = mastersApi(api);
export const grns = grnApi(api);
export const catalogueAdmin = catalogueAdminApi(api);
export const administration = administrationApi(api);
export const imports = importsApi(api);

/** A prepared report file (GET /reports/exports/:id/file), saved to the phone's cache. */
export const downloadExport = (id: number, fileName: string) =>
  downloadFile(`/reports/exports/${id}/file`, fileName);

/** Any file the API serves (a report, an upload template), saved to the phone's cache. */
export async function downloadFile(path: string, fileName: string): Promise<File> {
  const url = `${RAW_URL ?? 'http://localhost:4000'}/api/v1${path}`;
  const target = new File(Paths.cache, fileName);
  const get = () =>
    File.downloadFileAsync(url, target, {
      headers: { Authorization: `Bearer ${accessToken ?? ''}` },
      idempotent: true,
    });
  try {
    return await get();
  } catch {
    // The access token may have run out: renew once and try again.
    if (!(await (renewing ??= renew().finally(() => (renewing = null)))))
      throw new Error('SESSION');
    return get();
  }
}

/** After a restart: renew the session kept on the phone; false when there is none. */
export async function resumeSession(): Promise<Principal | null> {
  if (!LIVE) return null;
  if (!(await renew())) return null;
  try {
    return await auth.me();
  } catch {
    return null;
  }
}

/** The session the app shows (name, the line under it, staff role and routes) from the API's principal. */
export function sessionFromPrincipal(p: Principal) {
  const d = p.distributor;
  return {
    kind: p.userType === 'STAFF' ? ('staff' as const) : ('distributor' as const),
    login: p.userType === 'STAFF' ? (p.email ?? p.mobile) : p.mobile,
    name: p.fullName,
    subtitle: d
      ? [d.code, d.primaryRoute?.name].filter(Boolean).join(' · ') || d.firmName
      : (p.roles[0] ?? null),
    ...(p.userType === 'STAFF'
      ? { role: p.roles[0] as never, routeIds: p.routeIds, permissions: p.permissions }
      : {}),
    ...(d && (d.status === 'PENDING_APPROVAL' || d.status === 'REJECTED')
      ? { applicant: true }
      : {}),
  };
}

/** An API failure in the reader's words (errors namespace), e.g. OTP_INVALID or NETWORK. */
export function apiErrorText(t: (key: string) => string, err: unknown): string {
  const code = isApiError(err) ? err.code : 'NETWORK';
  const text = t(`errors:${code}`);
  return text === `errors:${code}` || text === code ? t('errors:INTERNAL_ERROR') : text;
}

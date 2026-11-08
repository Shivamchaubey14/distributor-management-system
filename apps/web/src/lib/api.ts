import { QueryClient } from '@tanstack/react-query';
import {
  administrationApi,
  assistantApi,
  monitoringApi,
  authApi,
  catalogueAdminApi,
  cratesApi,
  createApiClient,
  dashboardApi,
  distributorsApi,
  importsApi,
  grnApi,
  isApiError,
  mastersApi,
  notificationsApi,
  reportsApi,
  accountsApi,
  ordersApi,
  profileApi,
  retailersAdminApi,
} from '@dms/api-client';
import type { Principal, Tokens } from '@dms/contracts';
import type { Language } from '@dms/domain';
import { useAuth } from '@/stores/auth';
import { hasStoredLanguage, i18n, setLanguage } from './i18n';

export const api = createApiClient({
  baseUrl: `${window.location.origin}/api/v1`,
  credentials: 'include',
  getAccessToken: () => useAuth.getState().accessToken,
  getLanguage: () => (i18n.resolvedLanguage ?? i18n.language) as Language,
  refresh: async () => {
    try {
      const tokens = await auth.refresh();
      useAuth.getState().setAccessToken(tokens.accessToken);
      return true;
    } catch {
      return false;
    }
  },
  onSessionExpired: () => {
    useAuth.getState().setAnonymous();
    queryClient.clear();
  },
});

export const auth = authApi(api);
export const masters = mastersApi(api);
export const catalogueAdmin = catalogueAdminApi(api);
export const dashboard = dashboardApi(api);
export const distributors = distributorsApi(api);
export const retailersAdmin = retailersAdminApi(api);
export const administration = administrationApi(api);
export const orders = ordersApi(api);
export const crates = cratesApi(api);
export const profile = profileApi(api);
export const notifications = notificationsApi(api);
export const reports = reportsApi(api);
export const accounts = accountsApi(api);
export const imports = importsApi(api);
export const grn = grnApi(api);
export const monitoring = monitoringApi(api);

/**
 * Downloads a file from the API with the session's access token (the JSON
 * client cannot carry binary bodies).
 */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const token = useAuth.getState().accessToken;
  const response = await fetch(`${window.location.origin}/api/v1${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    credentials: 'include',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  const name =
    /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ??
    fallbackName;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (count, error) => !isApiError(error) || (error.status >= 500 && count < 2),
      refetchOnWindowFocus: false,
    },
  },
});

/**
 * Starts a session after login. The language chosen on this device wins;
 * otherwise the user's saved preference is applied (NFR-I18N-03).
 */
export async function startSession(tokens: Tokens, principal: Principal): Promise<void> {
  useAuth.getState().setSession(tokens, principal);
  if (hasStoredLanguage()) {
    const current = (i18n.resolvedLanguage ?? i18n.language) as Language;
    if (current !== principal.language)
      void auth.updatePreferences({ language: current }).catch(() => {});
  } else {
    await setLanguage(principal.language);
  }
}

/** Restores the session on page load from the refresh cookie. */
export async function restoreSession(): Promise<void> {
  try {
    const tokens = await auth.refresh();
    useAuth.getState().setAccessToken(tokens.accessToken);
    const principal = await auth.me();
    useAuth.getState().setSession(tokens, principal);
  } catch {
    useAuth.getState().setAnonymous();
  }
}

export async function reloadPrincipal(): Promise<Principal> {
  const principal = await auth.me();
  useAuth.getState().setPrincipal(principal);
  return principal;
}

export async function logout(): Promise<void> {
  try {
    await auth.logout();
  } finally {
    useAuth.getState().setAnonymous();
    queryClient.clear();
  }
}

// Keep the saved preference in step when a signed-in user switches language.
i18n.on('languageChanged', (lang) => {
  if (useAuth.getState().status === 'authenticated') {
    void auth.updatePreferences({ language: lang as Language }).catch(() => {});
  }
});

/** The AI assistant (DEC-066). */
export const assistant = assistantApi(api);

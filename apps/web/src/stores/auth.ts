import { create } from 'zustand';
import type { Permission, Principal, Tokens } from '@dms/contracts';

export type SessionStatus = 'loading' | 'authenticated' | 'anonymous';

interface AuthState {
  status: SessionStatus;
  /** Access token lives in memory only; the refresh token is an httpOnly cookie. */
  accessToken: string | null;
  principal: Principal | null;
  setSession: (tokens: Tokens, principal: Principal) => void;
  setAccessToken: (token: string) => void;
  setPrincipal: (principal: Principal) => void;
  setAnonymous: () => void;
}

export const useAuth = create<AuthState>((set) => ({
  status: 'loading',
  accessToken: null,
  principal: null,
  setSession: (tokens, principal) =>
    set({ status: 'authenticated', accessToken: tokens.accessToken, principal }),
  setAccessToken: (accessToken) => set({ accessToken }),
  setPrincipal: (principal) => set({ principal }),
  setAnonymous: () => set({ status: 'anonymous', accessToken: null, principal: null }),
}));

export function can(principal: Principal | null, permission: Permission): boolean {
  return !!principal?.permissions.includes(permission);
}

export function usePermission(permission: Permission): boolean {
  return useAuth((s) => can(s.principal, permission));
}

/** Where a signed-in user belongs: staff → admin panel, active distributor → portal, applicant → status page. */
export function homePath(principal: Principal | null): string {
  if (!principal) return '/login';
  if (principal.userType === 'STAFF') return '/admin';
  if (principal.distributor?.status === 'ACTIVE') return '/app';
  return '/application';
}

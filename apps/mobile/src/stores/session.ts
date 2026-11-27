/**
 * Session and preferences, kept in SecureStore so they survive restarts.
 *
 * Until the API exists (Phase 3) sign-in is a local demo: distributors use
 * any valid Indian mobile number with the code 123456; dairy staff use the
 * web demo accounts (DEMO_STAFF) with the demo password. The real
 * token-based session replaces this shape.
 */
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import type { Language } from '@dms/domain';
import type { SystemRole } from '@dms/contracts';

const KEY = 'dms.session.v1';

export interface Session {
  kind: 'distributor' | 'staff';
  /** Distributors: E.164 mobile. Staff: email. */
  login: string;
  /** Name for the header; null when unknown (a distributor not in the demo list). */
  name: string | null;
  /** Second line under the name: "SD10001 · Ayodhya - 01" or the staff role. */
  subtitle: string | null;
  /** Staff only: the role (permissions as on the web) and assigned routes (none = all). */
  role?: SystemRole;
  routeIds?: number[];
  /** With the API: the staff member's permissions as the API gives them (their roles now). */
  permissions?: string[];
  /** With the API: a distributor whose application is still being reviewed, or was not approved. */
  applicant?: boolean;
  signedInAt: string;
}

interface Stored {
  language: Language | null;
  session: Session | null;
}

interface SessionState extends Stored {
  /** False until the stored state has been read at launch. */
  ready: boolean;
  load: () => Promise<void>;
  setLanguage: (language: Language) => void;
  signIn: (session: Omit<Session, 'signedInAt'>) => void;
  signOut: () => void;
}

export const DEMO_OTP = '123456';
export const DEMO_PASSWORD = 'Demo@12345';

/** The web demo's staff accounts (apps/web/src/mocks/data.ts). */
export const DEMO_STAFF = [
  {
    email: 'superadmin@shwetdhara.test',
    mobile: '+919800000001',
    name: 'Anita Singh',
    role: 'Super Admin',
    code: 'SUPER_ADMIN',
    routeIds: [],
  },
  {
    email: 'admin@shwetdhara.test',
    mobile: '+919800000002',
    name: 'Rahul Mishra',
    role: 'Administrator',
    code: 'ADMIN',
    routeIds: [],
  },
  {
    email: 'ops@shwetdhara.test',
    mobile: '+919800000003',
    name: 'Pooja Yadav',
    role: 'Operations',
    code: 'OPS_STAFF',
    routeIds: [1],
  },
  {
    email: 'reports@shwetdhara.test',
    mobile: '+919800000004',
    name: 'Vikas Gupta',
    role: 'Reporting',
    code: 'REPORTING',
    routeIds: [],
  },
  {
    email: 'dispatch@shwetdhara.test',
    mobile: '+919800000005',
    name: 'Suresh Yadav',
    role: 'Dispatcher',
    code: 'DISPATCHER',
    routeIds: [],
  },
] as const;

export const useSession = create<SessionState>((set, get) => {
  const save = () => {
    const { language, session } = get();
    // Not available in the web preview; on a phone a failed save only means signing in again.
    SecureStore.setItemAsync(KEY, JSON.stringify({ language, session } satisfies Stored)).catch(
      () => undefined,
    );
  };
  return {
    ready: false,
    language: null,
    session: null,
    load: async () => {
      try {
        const raw = await SecureStore.getItemAsync(KEY);
        const stored = raw ? (JSON.parse(raw) as Partial<Stored>) : {};
        // Sessions saved before staff sign-in existed have no kind: sign in again.
        const session = stored.session?.kind ? stored.session : null;
        set({ language: stored.language ?? null, session, ready: true });
      } catch {
        set({ ready: true });
      }
    },
    setLanguage: (language) => {
      set({ language });
      save();
    },
    signIn: (next) => {
      set({ session: { ...next, signedInAt: new Date().toISOString() } });
      save();
    },
    signOut: () => {
      set({ session: null });
      save();
    },
  };
});

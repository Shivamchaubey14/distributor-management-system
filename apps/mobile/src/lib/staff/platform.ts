/**
 * Administration on the phone (DEC-055 part 3), as the web admin's Users,
 * Roles, Settings and Audit log (apps/web/src/mocks/parties-data.ts and
 * data.ts): staff users with their roles and route scope, system and custom
 * roles with their permissions, the dairy's settings, and the audit trail of
 * what staff changed.
 *
 * Sign-in reads the users here: a deactivated user cannot sign in, a new user
 * signs in with the demo password, and a user's roles and routes apply to
 * their screens straight away (useStaff). Until the API exists.
 */
import { create } from 'zustand';
import {
  PERMISSIONS,
  SYSTEM_ROLE_PERMISSIONS,
  type AppSettings,
  type Permission,
  type SystemRole,
} from '@dms/contracts';
import type { UserStatus } from '@dms/domain';
import { DEMO_STAFF } from '@/stores/session';

export interface RoleRow {
  id: number;
  code: string;
  nameEn: string;
  nameHi: string;
  description: string | null;
  isSystem: boolean;
  permissions: Permission[];
}

export interface StaffUserRow {
  id: number;
  fullName: string;
  email: string;
  mobile: string;
  status: UserStatus;
  roleIds: number[];
  /** Empty: every route. */
  routeIds: number[];
  twoFactor: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AuditRow {
  id: number;
  at: string;
  /** null: done by the system. */
  actor: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

/** Roles as the web seed (ROLE_NAMES in parties-data.ts); Distributor is not a staff role. */
const SYSTEM_ROLES: { code: SystemRole; nameEn: string; nameHi: string; description: string }[] = [
  {
    code: 'SUPER_ADMIN',
    nameEn: 'Super Admin',
    nameHi: 'सुपर एडमिन',
    description: 'Everything, including roles and system settings',
  },
  {
    code: 'ADMIN',
    nameEn: 'Administrator',
    nameHi: 'एडमिनिस्ट्रेटर',
    description: 'All business data; no role or system-setting changes',
  },
  {
    code: 'OPS_STAFF',
    nameEn: 'Operations Staff',
    nameHi: 'ऑपरेशन स्टाफ़',
    description: 'Depot, dispatch and crate desk',
  },
  {
    code: 'REPORTING',
    nameEn: 'Reporting User',
    nameHi: 'रिपोर्टिंग यूज़र',
    description: 'Read-only views and reports',
  },
  {
    code: 'DISTRIBUTOR',
    nameEn: 'Distributor',
    nameHi: 'वितरक',
    description: 'A distributor login; cannot be combined with staff roles',
  },
  {
    code: 'DISPATCHER',
    nameEn: 'Dispatcher',
    nameHi: 'डिस्पैचर',
    description: 'Loads and sends orders route by route; may send more or less than ordered',
  },
];

const SEEDED_AT = '2026-11-01T04:30:00.000Z';

function seedRoles(): RoleRow[] {
  return SYSTEM_ROLES.map((r, i) => ({
    id: i + 1,
    ...r,
    isSystem: true,
    permissions: [...SYSTEM_ROLE_PERMISSIONS[r.code]],
  }));
}

function seedUsers(roles: RoleRow[]): StaffUserRow[] {
  const roleId = (code: string) => roles.find((r) => r.code === code)!.id;
  return DEMO_STAFF.map((u, i) => ({
    id: i + 1,
    fullName: u.name,
    email: u.email,
    mobile: u.mobile,
    status: 'ACTIVE',
    roleIds: [roleId(u.code)],
    routeIds: [...u.routeIds],
    twoFactor: u.code === 'SUPER_ADMIN',
    lastLoginAt: i < 3 ? '2026-11-26T04:10:00.000Z' : null,
    createdAt: SEEDED_AT,
  }));
}

function seedSettings(): AppSettings {
  return {
    otp: { ttlSeconds: 300, resendAfterSeconds: 30, maxSendsPerHour: 5, maxAttempts: 5 },
    ordering: {
      maxOpenDates: 1,
      horizonDays: 1,
      cutoffReminderMinutes: 60,
      windowOpensAt: '00:00',
    },
    crates: { backdateDays: 3, verificationRequired: false },
    support: {
      phone: '+919800000099',
      whatsapp: null,
      email: 'support@shwetdhara.test',
      hoursEn: null,
      hoursHi: null,
    },
    app: { minAndroidVersion: '1.0.0', minIosVersion: '1.0.0' },
  };
}

/** The web seed's audit entries, oldest first. */
const SEED_AUDIT: AuditRow[] = [
  {
    id: 1,
    at: '2025-06-03T11:30:00.000Z',
    actor: 'Rahul Mishra',
    action: 'distributor.approve',
    entityType: 'distributor',
    entityId: 'SD10001',
    before: { status: 'PENDING_APPROVAL' },
    after: { status: 'ACTIVE', code: 'SD10001', routeIds: [1] },
  },
  {
    id: 2,
    at: '2025-08-21T07:15:00.000Z',
    actor: 'Rahul Mishra',
    action: 'distributor.reject',
    entityType: 'distributor',
    entityId: '3',
    before: { status: 'PENDING_APPROVAL' },
    after: {
      status: 'REJECTED',
      reason: 'FSSAI licence has expired. Please upload a valid licence.',
    },
  },
  {
    id: 3,
    at: '2026-03-25T06:00:00.000Z',
    actor: 'Rahul Mishra',
    action: 'price.import',
    entityType: 'price',
    entityId: 'import-2026-04',
    before: null,
    after: { created: 14, effectiveFrom: '2026-04-01' },
  },
  {
    id: 4,
    at: '2026-11-01T04:30:00.000Z',
    actor: null,
    action: 'order.auto_confirm',
    entityType: 'order',
    entityId: 'AM261101',
    before: { status: 'SUBMITTED' },
    after: { status: 'CONFIRMED' },
  },
];

/** The phone's own checks (the API's refusals come back as their error codes). */
export const PLATFORM_ERRORS: readonly string[] = [
  'NAME',
  'EMAIL',
  'MOBILE',
  'EMAIL_TAKEN',
  'ROLE',
  'CODE',
  'CODE_TAKEN',
  'PERMISSIONS',
  'IN_USE',
  'SYSTEM',
  'SELF',
  'RANGE',
];

export type PlatformError =
  | 'NAME'
  | 'EMAIL'
  | 'MOBILE'
  | 'EMAIL_TAKEN'
  | 'ROLE'
  | 'CODE'
  | 'CODE_TAKEN'
  | 'PERMISSIONS'
  | 'IN_USE'
  | 'SYSTEM'
  | 'SELF'
  | 'RANGE';

interface PlatformState {
  roles: RoleRow[];
  users: StaffUserRow[];
  settings: AppSettings;
  audit: AuditRow[];
  log: (entry: Omit<AuditRow, 'id' | 'at'>) => void;
}

const initialRoles = seedRoles();

export const usePlatform = create<PlatformState>((set) => ({
  roles: initialRoles,
  users: seedUsers(initialRoles),
  settings: seedSettings(),
  audit: SEED_AUDIT,
  log: (entry) =>
    set((s) => ({
      audit: [...s.audit, { ...entry, id: s.audit.length + 1, at: new Date().toISOString() }],
    })),
}));

/** Record something staff changed in the audit trail (any staff screen). */
export const audit = (entry: Omit<AuditRow, 'id' | 'at'>) => usePlatform.getState().log(entry);

/** The permissions a user has through all their roles. */
export function permissionsOf(user: StaffUserRow, roles: RoleRow[]): Permission[] {
  const set = new Set<Permission>();
  for (const id of user.roleIds)
    for (const p of roles.find((r) => r.id === id)?.permissions ?? []) set.add(p);
  return PERMISSIONS.filter((p) => set.has(p));
}

export const userByLogin = (login: string) =>
  usePlatform.getState().users.find((u) => u.email === login || u.mobile === login);

/** Sign-in check: the user, if active (status INACTIVE or LOCKED cannot sign in). */
export function staffSignIn(login: string): StaffUserRow | 'NOT_FOUND' | 'INACTIVE' {
  const u = userByLogin(login);
  if (!u) return 'NOT_FOUND';
  if (u.status !== 'ACTIVE') return 'INACTIVE';
  usePlatform.setState((s) => ({
    users: s.users.map((x) =>
      x.id === u.id ? { ...x, lastLoginAt: new Date().toISOString() } : x,
    ),
  }));
  return u;
}

/** The system role code a user's screens are titled with: their first system role. */
export function primaryRole(user: StaffUserRow, roles: RoleRow[]): SystemRole {
  for (const id of user.roleIds) {
    const r = roles.find((x) => x.id === id);
    if (r?.isSystem) return r.code as SystemRole;
  }
  return 'REPORTING';
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE = /^\+91[6-9]\d{9}$/;

export function saveUser(
  input: Omit<StaffUserRow, 'id' | 'status' | 'lastLoginAt' | 'createdAt'> & { id?: number },
  who: string,
): StaffUserRow | PlatformError {
  if (!input.fullName.trim()) return 'NAME';
  if (!EMAIL.test(input.email.trim())) return 'EMAIL';
  if (!MOBILE.test(input.mobile)) return 'MOBILE';
  if (input.roleIds.length === 0) return 'ROLE';
  const { users, roles } = usePlatform.getState();
  const email = input.email.trim().toLowerCase();
  if (users.some((u) => u.id !== input.id && (u.email === email || u.mobile === input.mobile)))
    return 'EMAIL_TAKEN';
  // Distributor is a login of its own; it cannot be given to staff (as the web).
  const distributor = roles.find((r) => r.code === 'DISTRIBUTOR')?.id;
  if (distributor && input.roleIds.includes(distributor)) return 'ROLE';
  const clean = { ...input, fullName: input.fullName.trim(), email };
  let saved: StaffUserRow;
  if (input.id) {
    const before = users.find((u) => u.id === input.id)!;
    saved = { ...before, ...clean, id: input.id };
    usePlatform.setState({ users: users.map((u) => (u.id === input.id ? saved : u)) });
    audit({
      actor: who,
      action: 'user.update',
      entityType: 'user',
      entityId: String(saved.id),
      before: { roleIds: before.roleIds, routeIds: before.routeIds },
      after: { roleIds: saved.roleIds, routeIds: saved.routeIds },
    });
  } else {
    saved = {
      ...clean,
      id: Math.max(0, ...users.map((u) => u.id)) + 1,
      status: 'ACTIVE',
      lastLoginAt: null,
      createdAt: new Date().toISOString(),
    };
    usePlatform.setState({ users: [...users, saved] });
    audit({
      actor: who,
      action: 'user.create',
      entityType: 'user',
      entityId: String(saved.id),
      before: null,
      after: { email: saved.email, roleIds: saved.roleIds },
    });
  }
  return saved;
}

export function setUserStatus(
  id: number,
  status: UserStatus,
  who: string,
  whoLogin: string,
): PlatformError | null {
  const { users } = usePlatform.getState();
  const u = users.find((x) => x.id === id);
  if (!u) return 'NAME';
  if (u.email === whoLogin && status !== 'ACTIVE') return 'SELF';
  usePlatform.setState({ users: users.map((x) => (x.id === id ? { ...x, status } : x)) });
  audit({
    actor: who,
    action: status === 'ACTIVE' ? 'user.status.active' : 'user.status.inactive',
    entityType: 'user',
    entityId: String(id),
    before: { status: u.status },
    after: { status },
  });
  return null;
}

export function saveRole(
  input: Omit<RoleRow, 'id' | 'isSystem'> & { id?: number },
  who: string,
): RoleRow | PlatformError {
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(code)) return 'CODE';
  if (!input.nameEn.trim() || !input.nameHi.trim()) return 'NAME';
  if (input.permissions.length === 0) return 'PERMISSIONS';
  const { roles } = usePlatform.getState();
  if (roles.some((r) => r.code === code && r.id !== input.id)) return 'CODE_TAKEN';
  const existing = input.id ? roles.find((r) => r.id === input.id) : undefined;
  if (existing?.isSystem) return 'SYSTEM';
  const permissions = PERMISSIONS.filter((p) => input.permissions.includes(p));
  const saved: RoleRow = {
    id: existing?.id ?? Math.max(0, ...roles.map((r) => r.id)) + 1,
    code,
    nameEn: input.nameEn.trim(),
    nameHi: input.nameHi.trim(),
    description: input.description?.trim() || null,
    isSystem: false,
    permissions,
  };
  usePlatform.setState({
    roles: existing ? roles.map((r) => (r.id === saved.id ? saved : r)) : [...roles, saved],
  });
  audit({
    actor: who,
    action: existing ? 'role.update' : 'role.create',
    entityType: 'role',
    entityId: code,
    before: existing ? { permissions: existing.permissions.length } : null,
    after: { permissions: permissions.length },
  });
  return saved;
}

export function deleteRole(id: number, who: string): PlatformError | null {
  const { roles, users } = usePlatform.getState();
  const r = roles.find((x) => x.id === id);
  if (!r) return 'NAME';
  if (r.isSystem) return 'SYSTEM';
  if (users.some((u) => u.roleIds.includes(id))) return 'IN_USE';
  usePlatform.setState({ roles: roles.filter((x) => x.id !== id) });
  audit({
    actor: who,
    action: 'role.delete',
    entityType: 'role',
    entityId: r.code,
    before: { name: r.nameEn },
    after: null,
  });
  return null;
}

/** Save the settings, with the web's ranges (appSettingsSchema). */
export function saveSettings(next: AppSettings, who: string): PlatformError | null {
  const inRange = (v: number, min: number, max: number) =>
    Number.isInteger(v) && v >= min && v <= max;
  const { otp, ordering, crates } = next;
  if (
    !inRange(otp.ttlSeconds, 60, 900) ||
    !inRange(otp.resendAfterSeconds, 15, 300) ||
    !inRange(otp.maxSendsPerHour, 1, 20) ||
    !inRange(otp.maxAttempts, 1, 10) ||
    !inRange(ordering.maxOpenDates, 1, 7) ||
    !inRange(ordering.horizonDays, 1, 30) ||
    !inRange(ordering.cutoffReminderMinutes, 0, 720) ||
    !inRange(crates.backdateDays, 0, 30) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(ordering.windowOpensAt ?? '00:00')
  )
    return 'RANGE';
  const before = usePlatform.getState().settings;
  usePlatform.setState({ settings: next });
  audit({
    actor: who,
    action: 'settings.update',
    entityType: 'settings',
    entityId: 'app',
    before: before as unknown as Record<string, unknown>,
    after: next as unknown as Record<string, unknown>,
  });
  return null;
}

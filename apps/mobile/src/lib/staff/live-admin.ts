/**
 * Administration in the staff app with the API: staff users, roles, the
 * dairy's settings and the audit log are read from it (each only when the
 * person's role may), and changes go to it. The screens keep reading
 * usePlatform; with the API it is filled from it.
 *
 *   GET|POST|PATCH /users, PATCH /users/:id/status        (users.view, users.manage)
 *   GET|POST|PATCH|DELETE /roles                           (roles.manage)
 *   GET|PUT /settings                                      (settings.manage)
 *   GET /audit-logs                                        (audit.view)
 */
import { isApiError } from '@dms/api-client';
import type { AppSettings, Permission } from '@dms/contracts';
import { administration } from '../api';
import {
  usePlatform,
  type AuditRow,
  type PlatformError,
  type RoleRow,
  type StaffUserRow,
} from './platform';

const allowed = <T>(p: Promise<T>) => p.catch(() => null);

export async function loadAdmin() {
  const [users, roles, settings, audit] = await Promise.all([
    allowed(administration.users({ page: 1, pageSize: 100 })),
    allowed(administration.roles()),
    allowed(administration.settings()),
    allowed(administration.auditLogs({ page: 1, pageSize: 100 })),
  ]);
  usePlatform.setState((s) => ({
    roles: roles
      ? roles.map((r): RoleRow => ({
          id: r.id,
          code: r.code,
          nameEn: r.nameEn,
          nameHi: r.nameHi ?? r.nameEn,
          description: r.description ?? null,
          isSystem: r.isSystem,
          permissions: r.permissions as Permission[],
        }))
      : s.roles,
    users: users
      ? users.data.map((u): StaffUserRow => ({
          id: u.id,
          fullName: u.fullName,
          email: u.email ?? '',
          mobile: u.mobile,
          status: u.status,
          roleIds: u.roles.map((r) => r.id),
          routeIds: u.routeIds,
          twoFactor: u.twoFactorEnabled,
          lastLoginAt: u.lastLoginAt,
          createdAt: u.createdAt,
        }))
      : s.users,
    settings: settings ?? s.settings,
    audit: audit
      ? audit.data.map((a): AuditRow => ({
          id: a.id,
          at: a.createdAt,
          actor: a.actorType === 'SYSTEM' ? null : a.actorName,
          action: a.action,
          entityType: a.entityType,
          entityId: a.entityId ?? '',
          before: (a.before as Record<string, unknown> | null) ?? null,
          after: (a.after as Record<string, unknown> | null) ?? null,
        }))
      : s.audit,
  }));
}

const refusal = (err: unknown): PlatformError =>
  (isApiError(err)
    ? err.code === 'DUPLICATE'
      ? 'EMAIL_TAKEN'
      : err.code
    : 'NETWORK') as PlatformError;

export async function saveUserLive(
  input: Omit<StaffUserRow, 'id' | 'status' | 'lastLoginAt' | 'createdAt'> & { id?: number },
): Promise<StaffUserRow | PlatformError> {
  if (!input.fullName.trim()) return 'NAME';
  if (input.roleIds.length === 0) return 'ROLE';
  const body = {
    fullName: input.fullName.trim(),
    mobile: input.mobile,
    email: input.email.trim().toLowerCase(),
    roleIds: input.roleIds,
    routeIds: input.routeIds,
    twoFactorEnabled: input.twoFactor,
  };
  try {
    const u = input.id
      ? await administration.updateUser(input.id, body)
      : await administration.createUser(body);
    await loadAdmin();
    return usePlatform.getState().users.find((x) => x.id === u.id)!;
  } catch (err) {
    return refusal(err);
  }
}

export async function setUserStatusLive(
  id: number,
  status: 'ACTIVE' | 'INACTIVE',
): Promise<PlatformError | null> {
  try {
    await administration.setUserStatus(id, status);
    await loadAdmin();
    return null;
  } catch (err) {
    return refusal(err);
  }
}

export async function saveRoleLive(
  input: Omit<RoleRow, 'id' | 'isSystem'> & { id?: number },
): Promise<RoleRow | PlatformError> {
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(code)) return 'CODE';
  if (!input.nameEn.trim()) return 'NAME';
  if (input.permissions.length === 0) return 'PERMISSIONS';
  const body = {
    code,
    nameEn: input.nameEn.trim(),
    nameHi: input.nameHi.trim() || input.nameEn.trim(),
    description: input.description?.trim() || null,
    permissions: input.permissions,
  };
  try {
    const r = input.id
      ? await administration.updateRole(input.id, body)
      : await administration.createRole(body);
    await loadAdmin();
    return usePlatform.getState().roles.find((x) => x.id === r.id)!;
  } catch (err) {
    return refusal(err);
  }
}

export async function deleteRoleLive(id: number): Promise<PlatformError | null> {
  try {
    await administration.deleteRole(id);
    await loadAdmin();
    return null;
  } catch (err) {
    return refusal(err);
  }
}

export async function saveSettingsLive(next: AppSettings): Promise<PlatformError | null> {
  try {
    await administration.saveSettings(next);
    await loadAdmin();
    return null;
  } catch (err) {
    return refusal(err);
  }
}

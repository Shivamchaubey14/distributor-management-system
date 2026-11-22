/**
 * The principal: who is signed in and what they may do (GET /auth/me, and on
 * every authenticated request). Permissions come from the user's roles,
 * narrowed by the sidebar pages an admin chose (DEC-063); a distributor that
 * is not yet active sees only its own application (profile.view).
 */
import { PERMISSIONS, permissionsWithPages, type Permission, type Principal } from '@dms/contracts';
import type { Db } from '../../core/db';

const KNOWN = new Set<string>(PERMISSIONS);

export interface LoadedPrincipal extends Principal {
  status: 'ACTIVE' | 'INACTIVE' | 'LOCKED';
}

export async function loadPrincipal(db: Db, userId: number): Promise<LoadedPrincipal | null> {
  const user = await db.user.findFirst({
    where: { id: userId, deletedAt: null },
    include: {
      roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
      routeScopes: { select: { routeId: true } },
      distributor: { include: { primaryRoute: true } },
    },
  });
  if (!user) return null;
  const granted = new Set<Permission>();
  for (const ur of user.roles)
    for (const rp of ur.role.permissions)
      if (KNOWN.has(rp.permission.code)) granted.add(rp.permission.code as Permission);
  const pages = user.userType === 'STAFF' ? ((user.pageAccess as string[] | null) ?? null) : null;
  let permissions = permissionsWithPages(
    PERMISSIONS.filter((p) => granted.has(p)),
    pages,
  );
  const d = user.distributor;
  // Applicants can only see their own application until approved.
  if (d && d.status !== 'ACTIVE') permissions = ['profile.view'];
  return {
    userId: user.id,
    userType: user.userType,
    fullName: user.fullName,
    mobile: user.mobile,
    email: user.email,
    language: user.preferredLanguage,
    roles: user.roles.map((r) => r.role.code),
    permissions,
    distributor: d
      ? {
          id: d.id,
          code: d.code,
          firmName: d.firmName,
          status: d.status,
          primaryRoute: d.primaryRoute
            ? { id: d.primaryRoute.id, code: d.primaryRoute.code, name: d.primaryRoute.nameEn }
            : null,
        }
      : null,
    routeIds: user.routeScopes.map((r) => r.routeId),
    pages,
    status: user.status,
  };
}

/** The principal as sent to clients (without the internal status). */
export function publicPrincipal({ status: _status, ...p }: LoadedPrincipal): Principal {
  return p;
}

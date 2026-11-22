/**
 * Administration (API_SPECIFICATION §2 Administration; USER_ROLES.md §4):
 * staff users, roles and permissions, app settings and the audit log, with
 * the behaviour the web admin has used since Phase 2:
 * - Admins manage staff users but not Super Admins; nobody removes their own
 *   right to manage users or changes their own sidebar pages (no lock-out);
 * - built-in roles are read-only; a role still assigned cannot be deleted;
 * - deactivating a user, or resetting their password, ends their sessions;
 * - every change is audited and drops the cached principals it affects.
 */
import type { Request, RequestHandler, Router } from 'express';
import {
  ADMIN_PAGES,
  appSettingsSchema,
  auditListQuerySchema,
  pageQuerySchema,
  PERMISSION_GROUPS,
  PERMISSIONS,
  roleInputSchema,
  staffUserInputSchema,
  staffUserStatusChangeSchema,
  userPagesInputSchema,
  type AppSettings,
  type Permission,
} from '@dms/contracts';
import { z } from 'zod';
import { audit, requestOrigin } from '../../core/audit';
import type { Db } from '../../core/db';
import { conflict, forbidden, invalidFields, notFound } from '../../core/http/errors';
import { created, ok, page } from '../../core/http/respond';
import { defineRoutes, type RouteDeclaration } from '../../core/http/routes';
import { Prisma } from '../../generated/prisma/client';
import { principalOf } from '../auth/middleware';
import type { PrincipalCache } from '../auth/principal-cache';
import { revokeUserSessions } from '../auth/sessions';

export interface AdminDeps {
  db: Db;
  principals: PrincipalCache;
  authenticate: RequestHandler;
}

const SUPER = 'SUPER_ADMIN';
const idParam = (req: Request) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw notFound();
  return id;
};

const userInclude = {
  roles: { include: { role: true } },
  routeScopes: { select: { routeId: true } },
} as const;
type UserRow = Prisma.UserGetPayload<{ include: typeof userInclude }>;

function toStaffUser(u: UserRow) {
  return {
    id: u.id,
    fullName: u.fullName,
    mobile: u.mobile,
    email: u.email,
    status: u.status,
    roles: u.roles.map((r) => ({ id: r.role.id, code: r.role.code, name: r.role.nameEn })),
    routeIds: u.routeScopes.map((r) => r.routeId),
    twoFactorEnabled: u.twoFactorEnabled,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
    pages: (u.pageAccess as string[] | null) ?? null,
  };
}

/** Admins manage staff users, but not Super Admins (USER_ROLES.md §4). */
function mayManage(actorRoles: string[], targetRoles: string[] | null, newRoles: string[]) {
  if (actorRoles.includes(SUPER)) return true;
  if (targetRoles?.includes(SUPER)) return false;
  return !newRoles.includes(SUPER);
}

const moduleOf = (p: Permission) =>
  PERMISSION_GROUPS.find((g) => g.permissions.includes(p))?.module ?? p.split('.')[0]!;

export function adminRoutes({ db, principals, authenticate }: AdminDeps): {
  routers: { base: string; router: Router }[];
  routes: RouteDeclaration[];
} {
  const users = defineRoutes('/users', authenticate);
  const roles = defineRoutes('/roles', authenticate);
  const permissions = defineRoutes('/permissions', authenticate);
  const settings = defineRoutes('/settings', authenticate);
  const auditLogs = defineRoutes('/audit-logs', authenticate);

  const loadStaff = async (id: number) => {
    const u = await db.user.findFirst({
      where: { id, userType: 'STAFF', deletedAt: null },
      include: userInclude,
    });
    if (!u) throw notFound();
    return u;
  };
  const codesOf = (u: UserRow) => u.roles.map((r) => r.role.code);

  /** The roles chosen for a staff user: they exist and none is the distributor role. */
  async function staffRoles(roleIds: number[]) {
    const found = await db.role.findMany({
      where: { id: { in: roleIds } },
      include: { permissions: { include: { permission: true } } },
    });
    if (found.length !== new Set(roleIds).size || found.some((r) => r.code === 'DISTRIBUTOR'))
      throw invalidFields([{ path: 'roleIds', code: 'validation.role.required' }]);
    return found;
  }

  async function checkRoutes(routeIds: number[]) {
    if (!routeIds.length) return;
    const n = await db.route.count({ where: { id: { in: routeIds }, deletedAt: null } });
    if (n !== new Set(routeIds).size)
      throw invalidFields([{ path: 'routeIds', code: 'validation.invalid' }]);
  }

  async function checkUnique(email: string, mobile: string, exceptId?: number) {
    const clash = await db.user.findFirst({
      where: { OR: [{ email }, { mobile }], ...(exceptId ? { NOT: { id: exceptId } } : {}) },
      select: { email: true },
    });
    if (clash)
      throw conflict('DUPLICATE', 'In use', {
        fields: [
          { path: clash.email === email ? 'email' : 'mobile', code: 'validation.duplicate' },
        ],
      });
  }

  // Staff users ----------------------------------------------------------------
  const userListQuery = pageQuerySchema.extend({
    status: z.enum(['ACTIVE', 'INACTIVE', 'LOCKED']).optional(),
    roleId: z.coerce.number().int().positive().optional(),
  });

  users.get('/', ['users.view'], async (req, res) => {
    const q = userListQuery.parse(req.query);
    const where: Prisma.UserWhereInput = {
      userType: 'STAFF',
      deletedAt: null,
      ...(q.status ? { status: q.status } : {}),
      ...(q.roleId ? { roles: { some: { roleId: q.roleId } } } : {}),
      ...(q.q
        ? {
            OR: [
              { fullName: { contains: q.q } },
              { email: { contains: q.q } },
              { mobile: { contains: q.q } },
            ],
          }
        : {}),
    };
    const [field, dir] = (q.sort ?? 'fullName:asc').split(':');
    const orderBy: Prisma.UserOrderByWithRelationInput =
      field === 'lastLoginAt'
        ? { lastLoginAt: dir === 'desc' ? 'desc' : 'asc' }
        : { fullName: dir === 'desc' ? 'desc' : 'asc' };
    const [rows, total] = await Promise.all([
      db.user.findMany({
        where,
        include: userInclude,
        orderBy: [orderBy, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      db.user.count({ where }),
    ]);
    page(res, rows.map(toStaffUser), { page: q.page, pageSize: q.pageSize, total });
  });

  users.post('/', ['users.manage'], async (req, res) => {
    const actor = principalOf(req);
    const v = staffUserInputSchema.parse(req.body);
    const chosen = await staffRoles(v.roleIds);
    const codes = chosen.map((r) => r.code);
    if (!mayManage(actor.roles, null, codes)) throw forbidden('Only a Super Admin can do this');
    await checkRoutes(v.routeIds);
    const email = v.email.toLowerCase();
    await checkUnique(email, v.mobile);
    // No password yet: the new user sets one with "Forgot password" (a code to their mobile).
    const u = await db.user.create({
      data: {
        userType: 'STAFF',
        fullName: v.fullName,
        mobile: v.mobile,
        email,
        twoFactorEnabled: v.twoFactorEnabled,
        roles: { create: chosen.map((r) => ({ roleId: r.id })) },
        routeScopes: { create: v.routeIds.map((routeId) => ({ routeId })) },
      },
      include: userInclude,
    });
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'user.create',
        entityType: 'user',
        entityId: u.id,
        after: { fullName: u.fullName, roles: codes, routeIds: v.routeIds },
      },
      requestOrigin(req),
    );
    created(res, toStaffUser(u));
  });

  users.patch('/:id', ['users.manage'], async (req, res) => {
    const actor = principalOf(req);
    const u = await loadStaff(idParam(req));
    const v = staffUserInputSchema.parse(req.body);
    const chosen = await staffRoles(v.roleIds);
    const codes = chosen.map((r) => r.code);
    if (!mayManage(actor.roles, codesOf(u), codes))
      throw forbidden('Only a Super Admin can do this');
    // Nobody removes their own ability to manage users (no lock-out).
    if (
      u.id === actor.userId &&
      !chosen.some((r) => r.permissions.some((p) => p.permission.code === 'users.manage'))
    )
      throw invalidFields([{ path: 'roleIds', code: 'validation.role.selfLockout' }]);
    await checkRoutes(v.routeIds);
    const email = v.email.toLowerCase();
    await checkUnique(email, v.mobile, u.id);
    const before = {
      fullName: u.fullName,
      roles: codesOf(u),
      routeIds: u.routeScopes.map((r) => r.routeId),
    };
    const updated = await db.$transaction(async (tx) => {
      await tx.userRole.deleteMany({ where: { userId: u.id } });
      await tx.userRouteScope.deleteMany({ where: { userId: u.id } });
      return tx.user.update({
        where: { id: u.id },
        data: {
          fullName: v.fullName,
          mobile: v.mobile,
          email,
          twoFactorEnabled: v.twoFactorEnabled,
          roles: { create: chosen.map((r) => ({ roleId: r.id })) },
          routeScopes: { create: v.routeIds.map((routeId) => ({ routeId })) },
        },
        include: userInclude,
      });
    });
    await principals.drop(u.id);
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'user.update',
        entityType: 'user',
        entityId: u.id,
        before,
        after: { fullName: updated.fullName, roles: codes, routeIds: v.routeIds },
      },
      requestOrigin(req),
    );
    ok(res, toStaffUser(updated));
  });

  users.patch('/:id/status', ['users.manage'], async (req, res) => {
    const actor = principalOf(req);
    const u = await loadStaff(idParam(req));
    if (!mayManage(actor.roles, codesOf(u), codesOf(u)))
      throw forbidden('Only a Super Admin can do this');
    const { status } = staffUserStatusChangeSchema.parse(req.body);
    if (u.id === actor.userId)
      throw conflict('INVALID_STATUS_TRANSITION', 'You cannot deactivate yourself');
    const updated = await db.user.update({
      where: { id: u.id },
      data: { status },
      include: userInclude,
    });
    // FR-AUTH-11: deactivation ends the user's sessions at once.
    if (status !== 'ACTIVE') await revokeUserSessions(db, u.id, 'DEACTIVATED');
    await principals.drop(u.id);
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: `user.status.${status.toLowerCase()}`,
        entityType: 'user',
        entityId: u.id,
        before: { status: u.status },
        after: { status },
      },
      requestOrigin(req),
    );
    ok(res, toStaffUser(updated));
  });

  users.post('/:id/reset-password', ['users.manage'], async (req, res) => {
    const actor = principalOf(req);
    const u = await loadStaff(idParam(req));
    if (!mayManage(actor.roles, codesOf(u), codesOf(u)))
      throw forbidden('Only a Super Admin can do this');
    // FR-AUTH-07: the old password stops working and sessions end; the user sets a new one
    // with "Forgot password" (a code to their registered mobile).
    await db.user.update({ where: { id: u.id }, data: { passwordHash: null } });
    await revokeUserSessions(db, u.id, 'PASSWORD_RESET');
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'user.password_reset',
        entityType: 'user',
        entityId: u.id,
      },
      requestOrigin(req),
    );
    ok(res, undefined);
  });

  // DEC-063: the sidebar pages a staff user may open (null: follow their roles).
  users.put('/:id/pages', ['users.manage'], async (req, res) => {
    const actor = principalOf(req);
    const u = await loadStaff(idParam(req));
    if (!mayManage(actor.roles, codesOf(u), codesOf(u)))
      throw forbidden('Only a Super Admin can do this');
    const { pages } = userPagesInputSchema.parse(req.body);
    // Nobody changes their own pages, so an admin cannot lock themselves out.
    if (u.id === actor.userId)
      throw invalidFields([{ path: 'pages', code: 'validation.pages.self' }]);
    if (pages && pages.length === 0)
      throw invalidFields([{ path: 'pages', code: 'validation.pages.none' }]);
    // Kept in sidebar order, without repeats.
    const next = pages ? ADMIN_PAGES.filter((p) => pages.includes(p.key)).map((p) => p.key) : null;
    const updated = await db.user.update({
      where: { id: u.id },
      data: { pageAccess: next ?? Prisma.DbNull },
      include: userInclude,
    });
    await principals.drop(u.id);
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'user.pages',
        entityType: 'user',
        entityId: u.id,
        before: { pages: (u.pageAccess as string[] | null) ?? null },
        after: { pages: next },
      },
      requestOrigin(req),
    );
    ok(res, toStaffUser(updated));
  });

  users.delete('/:id/sessions', ['users.manage'], async (req, res) => {
    const actor = principalOf(req);
    const u = await loadStaff(idParam(req));
    if (!mayManage(actor.roles, codesOf(u), codesOf(u)))
      throw forbidden('Only a Super Admin can do this');
    await revokeUserSessions(db, u.id, 'ADMIN_REVOKED');
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'user.sessions_revoked',
        entityType: 'user',
        entityId: u.id,
      },
      requestOrigin(req),
    );
    ok(res, undefined);
  });

  // Roles and permissions --------------------------------------------------------
  const roleInclude = {
    permissions: { include: { permission: true } },
    _count: { select: { users: true } },
  } as const;
  type RoleRow = Prisma.RoleGetPayload<{ include: typeof roleInclude }>;
  const toRole = (r: RoleRow) => ({
    id: r.id,
    code: r.code,
    nameEn: r.nameEn,
    nameHi: r.nameHi,
    description: r.description,
    isSystem: r.isSystem,
    permissions: PERMISSIONS.filter((p) => r.permissions.some((x) => x.permission.code === p)),
    userCount: r._count.users,
  });
  const permissionIds = async (codes: readonly Permission[]) =>
    (
      await db.permission.findMany({ where: { code: { in: [...codes] } }, select: { id: true } })
    ).map((p) => p.id);

  // Read by the users screen (role picker) as well as the roles screen.
  roles.get('/', ['users.view'], async (_req, res) => {
    const rows = await db.role.findMany({ include: roleInclude, orderBy: { id: 'asc' } });
    ok(res, rows.map(toRole));
  });

  permissions.get('/', ['roles.manage'], async (_req, res) => {
    ok(
      res,
      PERMISSIONS.map((code) => ({ code, module: moduleOf(code) })),
    );
  });

  roles.post('/', ['roles.manage'], async (req, res) => {
    const actor = principalOf(req);
    const v = roleInputSchema.parse(req.body);
    if (await db.role.findUnique({ where: { code: v.code } }))
      throw conflict('DUPLICATE', 'Code in use', {
        fields: [{ path: 'code', code: 'validation.duplicate' }],
      });
    const role = await db.role.create({
      data: {
        code: v.code,
        nameEn: v.nameEn,
        nameHi: v.nameHi,
        description: v.description ?? null,
        isSystem: false,
        permissions: {
          create: (await permissionIds(v.permissions)).map((permissionId) => ({ permissionId })),
        },
      },
      include: roleInclude,
    });
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'role.create',
        entityType: 'role',
        entityId: role.id,
        after: { code: role.code, permissions: v.permissions },
      },
      requestOrigin(req),
    );
    created(res, toRole(role));
  });

  roles.patch('/:id', ['roles.manage'], async (req, res) => {
    const actor = principalOf(req);
    const role = await db.role.findUnique({ where: { id: idParam(req) }, include: roleInclude });
    if (!role) throw notFound();
    // Built-in roles are seeded and versioned with the code (DEC-022).
    if (role.isSystem) throw conflict('INVALID_STATUS_TRANSITION', 'System roles are read-only');
    const v = roleInputSchema.parse(req.body);
    const clash = await db.role.findFirst({ where: { code: v.code, NOT: { id: role.id } } });
    if (clash)
      throw conflict('DUPLICATE', 'Code in use', {
        fields: [{ path: 'code', code: 'validation.duplicate' }],
      });
    const ids = await permissionIds(v.permissions);
    const updated = await db.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      return tx.role.update({
        where: { id: role.id },
        data: {
          code: v.code,
          nameEn: v.nameEn,
          nameHi: v.nameHi,
          description: v.description ?? null,
          permissions: { create: ids.map((permissionId) => ({ permissionId })) },
        },
        include: roleInclude,
      });
    });
    // Everyone holding the role may have different permissions now.
    await principals.dropAll();
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'role.update',
        entityType: 'role',
        entityId: role.id,
        before: { code: role.code, permissions: toRole(role).permissions },
        after: { code: updated.code, permissions: v.permissions },
      },
      requestOrigin(req),
    );
    ok(res, toRole(updated));
  });

  roles.delete('/:id', ['roles.manage'], async (req, res) => {
    const actor = principalOf(req);
    const role = await db.role.findUnique({ where: { id: idParam(req) }, include: roleInclude });
    if (!role) throw notFound();
    // FR-ADM-08: built-in roles cannot be deleted.
    if (role.isSystem)
      throw conflict('INVALID_STATUS_TRANSITION', 'System roles cannot be deleted');
    if (role._count.users > 0)
      throw conflict('INVALID_STATUS_TRANSITION', 'Role still assigned', { reason: 'ROLE_IN_USE' });
    await db.role.delete({ where: { id: role.id } });
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'role.delete',
        entityType: 'role',
        entityId: role.id,
        before: { code: role.code },
      },
      requestOrigin(req),
    );
    ok(res, undefined);
  });

  // Settings -----------------------------------------------------------------------
  const GROUPS = ['otp', 'ordering', 'crates', 'support', 'app'] as const;
  async function readSettings(): Promise<AppSettings> {
    const rows = await db.appSetting.findMany({ where: { key: { in: [...GROUPS] } } });
    const value = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    const parsed = appSettingsSchema.safeParse(value);
    // Stored settings that no longer validate are the server's problem, not the caller's.
    if (!parsed.success) throw new Error(`Stored settings are invalid: ${parsed.error.message}`);
    return parsed.data;
  }

  settings.get('/', ['settings.manage'], async (_req, res) => {
    ok(res, await readSettings());
  });

  settings.put('/', ['settings.manage'], async (req, res) => {
    const actor = principalOf(req);
    const next = appSettingsSchema.parse(req.body);
    const before = await readSettings();
    await db.$transaction(
      GROUPS.map((key) =>
        db.appSetting.upsert({
          where: { key },
          create: { key, value: next[key] as Prisma.InputJsonValue, updatedById: actor.userId },
          update: { value: next[key] as Prisma.InputJsonValue, updatedById: actor.userId },
        }),
      ),
    );
    await audit(
      db,
      {
        actorUserId: actor.userId,
        actorName: actor.fullName,
        action: 'settings.update',
        entityType: 'settings',
        entityId: 'app',
        before: before as unknown as Record<string, unknown>,
        after: next as unknown as Record<string, unknown>,
      },
      requestOrigin(req),
    );
    ok(res, next);
  });

  // Audit log ------------------------------------------------------------------------
  auditLogs.get('/', ['audit.view'], async (req, res) => {
    const q = auditListQuerySchema.parse(req.query);
    const where: Prisma.AuditLogWhereInput = {
      ...(q.actorUserId ? { actorUserId: q.actorUserId } : {}),
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(q.entityId ? { entityId: q.entityId } : {}),
      ...(q.action ? { action: { startsWith: q.action } } : {}),
      ...(q.from || q.to
        ? {
            createdAt: {
              ...(q.from ? { gte: new Date(q.from) } : {}),
              ...(q.to ? { lt: new Date(q.to) } : {}),
            },
          }
        : {}),
      ...(q.q
        ? {
            OR: [
              { actorName: { contains: q.q } },
              { action: { contains: q.q } },
              { entityId: { contains: q.q } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      db.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      db.auditLog.count({ where }),
    ]);
    page(
      res,
      rows.map((a) => ({
        id: a.id,
        actorName: a.actorName,
        actorType: a.actorType,
        action: a.action,
        entityType: a.entityType,
        entityId: a.entityId,
        before: (a.before as Record<string, unknown> | null) ?? null,
        after: (a.after as Record<string, unknown> | null) ?? null,
        ip: a.ip,
        requestId: a.requestId,
        createdAt: a.createdAt.toISOString(),
      })),
      { page: q.page, pageSize: q.pageSize, total },
    );
  });

  const all = [users, roles, permissions, settings, auditLogs];
  return {
    routers: [
      { base: '/users', router: users.router },
      { base: '/roles', router: roles.router },
      { base: '/permissions', router: permissions.router },
      { base: '/settings', router: settings.router },
      { base: '/audit-logs', router: auditLogs.router },
    ],
    routes: all.flatMap((r) => r.routes),
  };
}

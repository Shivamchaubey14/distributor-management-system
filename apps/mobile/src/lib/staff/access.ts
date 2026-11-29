/**
 * What a signed-in staff member may see and do on the phone: the same role
 * permissions as the web admin (SYSTEM_ROLE_PERMISSIONS in @dms/contracts)
 * and their route scope (none assigned = every route, USER_ROLES.md §2).
 */
import { SYSTEM_ROLE_PERMISSIONS, type Permission, type SystemRole } from '@dms/contracts';
import { localized } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { useLang } from '@/lib/i18n';
import { useSession } from '@/stores/session';
import { useMasters } from '../masters-live';
import { liveRoutes } from './dairy';
import { permissionsOf, usePlatform } from './platform';

/** Role names as the web seed has them (ROLE_NAMES in apps/web mocks). */
const ROLE_NAMES: Record<SystemRole, [string, string]> = {
  SUPER_ADMIN: ['Super Admin', 'सुपर एडमिन'],
  ADMIN: ['Administrator', 'एडमिनिस्ट्रेटर'],
  OPS_STAFF: ['Operations Staff', 'ऑपरेशन स्टाफ़'],
  REPORTING: ['Reporting User', 'रिपोर्टिंग यूज़र'],
  DISTRIBUTOR: ['Distributor', 'वितरक'],
  DISPATCHER: ['Dispatcher', 'डिस्पैचर'],
};

export function useStaff() {
  const session = useSession((s) => s.session);
  const lang = useLang();
  const users = usePlatform((s) => s.users);
  const routeRows = useMasters((s) => s.rows.routes);
  const roles = usePlatform((s) => s.roles);
  const role = session?.kind === 'staff' ? session.role : undefined;
  // The user's roles and routes as the dairy keeps them now (Users and Roles), so a
  // change applies at once; the session's role only if the user is not found.
  const user = session?.kind === 'staff' ? users.find((u) => u.email === session.login) : undefined;
  // With the API: the permissions and routes the API gave at sign-in.
  const permissions: readonly Permission[] =
    LIVE && session?.kind === 'staff'
      ? ((session.permissions ?? []) as Permission[])
      : user
        ? permissionsOf(user, roles)
        : role
          ? SYSTEM_ROLE_PERMISSIONS[role]
          : [];
  const routeIds = (LIVE ? session?.routeIds : (user?.routeIds ?? session?.routeIds)) ?? [];
  return {
    name: session?.name ?? '',
    role,
    roleName: role ? localized(ROLE_NAMES[role][0], ROLE_NAMES[role][1], lang) : '',
    can: (p: Permission) => permissions.includes(p),
    /** Outside the staff member's routes an order is not shown (404 on the server). */
    inScope: (routeId: number) => routeIds.length === 0 || routeIds.includes(routeId),
    routes: liveRoutes(routeRows).filter(
      (r) => r.isActive && (routeIds.length === 0 || routeIds.includes(r.id)),
    ),
    allRoutes: routeIds.length === 0,
  };
}

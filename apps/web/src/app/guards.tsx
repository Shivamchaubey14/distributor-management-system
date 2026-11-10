import { TbLoader2 as Loader2 } from 'react-icons/tb';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation } from 'react-router';
import { firstAdminPath } from './navigation';
import type { Permission } from '@dms/contracts';
import { can, homePath, useAuth } from '@/stores/auth';
import { ForbiddenPage } from '@/features/system/SystemPages';

export function FullPageSpinner() {
  const { t } = useTranslation();
  return (
    <div role="status" className="flex min-h-dvh items-center justify-center text-text-muted">
      <Loader2 className="size-6 animate-spin" aria-hidden />
      <span className="sr-only">{t('states.loading')}</span>
    </div>
  );
}

/**
 * Only for signed-in users of the given type. Distributors who are not yet
 * approved are sent to their application status page.
 */
export function RequireSession({
  userType,
  children,
}: {
  userType: 'STAFF' | 'DISTRIBUTOR' | 'APPLICANT';
  children: ReactNode;
}) {
  const { status, principal } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <FullPageSpinner />;
  if (status === 'anonymous' || !principal) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  const isApplicant =
    principal.userType === 'DISTRIBUTOR' && principal.distributor?.status !== 'ACTIVE';
  const actual =
    principal.userType === 'STAFF' ? 'STAFF' : isApplicant ? 'APPLICANT' : 'DISTRIBUTOR';
  if (actual !== userType) return <Navigate to={homePath(principal)} replace />;
  return <>{children}</>;
}

/** Pages for signed-out users only (login, registration). */
export function PublicOnly({ children }: { children: ReactNode }) {
  const { status, principal } = useAuth();
  if (status === 'loading') return <FullPageSpinner />;
  if (status === 'authenticated') return <Navigate to={homePath(principal)} replace />;
  return <>{children}</>;
}

export function RequirePermission({
  permission,
  page,
  children,
}: {
  permission: Permission;
  /**
   * DEC-063: the admin sidebar page this screen belongs to. When an admin chose
   * the user's pages, a page that is not theirs is blocked even if a role allows it.
   */
  page?: string | null;
  children: ReactNode;
}) {
  const principal = useAuth((s) => s.principal);
  const pages = principal?.pages ?? null;
  const pageAllowed = !page || !pages || pages.includes(page);
  if (!pageAllowed && page === 'dashboard' && principal) {
    // Without the dashboard, the user starts on their first page instead.
    const first = firstAdminPath(principal.permissions, pages);
    if (first !== '/admin') return <Navigate to={first} replace />;
  }
  if (!can(principal, permission) || !pageAllowed) return <ForbiddenPage />;
  return <>{children}</>;
}

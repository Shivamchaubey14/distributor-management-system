import { useEffect } from 'react';
import { useLocation, useRouteError } from 'react-router';
import { ErrorState } from '@/components/common/states';
import { reportError } from '@/lib/report-errors';
import { isStaleCode, reloadForFreshCode } from '@/lib/stale-code';

/** A screen that failed to draw: reported to System health (DEC-070), and a way back. */
export function RouteError() {
  const error = useRouteError();
  const { pathname } = useLocation();
  const stale = isStaleCode(error);
  useEffect(() => {
    // Out-of-date page code (a deploy, or the dev server re-bundled): fetch it again.
    if (stale && reloadForFreshCode()) return;
    reportError(error, pathname);
  }, [error, pathname, stale]);
  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg p-4">
      <ErrorState onRetry={() => window.location.reload()} />
    </div>
  );
}

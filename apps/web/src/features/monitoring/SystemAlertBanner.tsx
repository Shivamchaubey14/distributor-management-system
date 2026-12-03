import { TbAlertTriangle as Alert, TbPlugConnectedX as Unplugged } from 'react-icons/tb';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import { cn } from '@/lib/utils';
import { troubled, useMonitoringFeed } from './feed';

/**
 * DEC-070: a strip at the top of every admin page while a part of the system
 * is down or has a problem, or the API cannot be reached. Gone once all is well.
 */
export function SystemAlertBanner() {
  const { t } = useTranslation('monitoring');
  const { overview, apiReachable } = useMonitoringFeed();
  const onPage = useLocation().pathname.startsWith('/admin/system-health');
  const bad = troubled(overview);
  if (apiReachable && bad.length === 0) return null;
  const down = !apiReachable || bad.some((c) => c.status === 'DOWN');
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2.5 text-sm font-semibold sm:px-6',
        down
          ? 'border-danger/30 bg-danger-soft text-danger-text'
          : 'border-warning/30 bg-warning-soft text-warning-text',
      )}
    >
      {apiReachable ? (
        <Alert className="size-5 shrink-0" aria-hidden />
      ) : (
        <Unplugged className="size-5 shrink-0" aria-hidden />
      )}
      <span className="min-w-0 flex-1">
        {apiReachable
          ? `${t('alerts.banner', { count: bad.length })}: ${bad.map((c) => t(`components.${c.key}`)).join(', ')}`
          : t('alerts.apiUnreachable')}
      </span>
      {onPage ? null : (
        <Link to="/admin/system-health" className="underline underline-offset-2 hover:no-underline">
          {t('alerts.openPage')}
        </Link>
      )}
    </div>
  );
}

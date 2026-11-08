import {
  TbAlertTriangle as AlertTriangle,
  TbInbox as Inbox,
  TbRotateClockwise as RotateCw,
  TbWifiOff as WifiOff,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
  className,
}: {
  icon?: IconType;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center gap-3 px-6 py-12 text-center', className)}>
      <span className="flex size-16 items-center justify-center rounded-full bg-primary-soft text-primary-accent">
        <Icon className="size-8" strokeWidth={1.5} aria-hidden />
      </span>
      <p className="text-subheading text-text">{title}</p>
      {description ? <p className="max-w-sm text-sm text-text-muted">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title,
  onRetry,
  className,
}: {
  title?: string;
  onRetry?: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className={cn('flex flex-col items-center gap-3 px-6 py-12 text-center', className)}
    >
      <span className="flex size-16 items-center justify-center rounded-full bg-danger-soft text-danger-text">
        <AlertTriangle className="size-8" strokeWidth={1.5} aria-hidden />
      </span>
      <p className="text-subheading text-text">{title ?? t('states.error')}</p>
      <p className="max-w-sm text-sm text-text-muted">{t('states.errorHint')}</p>
      {onRetry ? (
        <Button variant="outline" onClick={onRetry} className="mt-2">
          <RotateCw aria-hidden />
          {t('actions.retry')}
        </Button>
      ) : null}
    </div>
  );
}

/** Persistent slim banner shown while the device is offline. */
export function OfflineBanner({ pendingCount = 0 }: { pendingCount?: number }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="flex items-center gap-2 bg-warning-soft px-4 py-2 text-label text-warning-text"
    >
      <WifiOff className="size-4 shrink-0" aria-hidden />
      <span>
        {pendingCount > 0
          ? t('states.offlineWithQueue', { count: pendingCount })
          : t('states.offline')}
      </span>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-4', className)}>
      <div className="min-w-0">
        <h1 className="text-title text-text">{title}</h1>
        {description ? (
          <p className="mt-1 max-w-3xl text-sm text-text-muted">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

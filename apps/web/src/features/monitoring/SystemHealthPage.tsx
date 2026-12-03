import { useMutation, useQuery } from '@tanstack/react-query';
import {
  TbChevronDown as ChevronDown,
  TbCircleCheck as CircleCheck,
  TbAlertTriangle as Alert,
  TbCircleX as CircleX,
  TbRefresh as Refresh,
} from 'react-icons/tb';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type {
  ComponentHealth,
  ComponentStatus,
  ErrorIssue,
  Incident,
  MonitoringOverview,
} from '@dms/contracts';
import { formatDateTime, formatTime } from '@dms/i18n';
import { TimeText } from '@/components/common/format';
import { ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Badge, Card, Skeleton, Switch } from '@/components/ui/primitives';
import { monitoring } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { showApiError } from '@/lib/form-errors';
import { cn } from '@/lib/utils';
import { useMonitoringFeed } from './feed';

const TONE: Record<ComponentStatus, 'success' | 'warning' | 'danger' | 'neutral'> = {
  UP: 'success',
  DEGRADED: 'warning',
  DOWN: 'danger',
  NOT_CONFIGURED: 'neutral',
};

/** Figures that are a number of seconds (shown as a duration). */
const SECONDS = new Set(['uptimeSeconds', 'secondsSinceHeartbeat', 'oldestSeconds']);

function useDuration() {
  const { t } = useTranslation('monitoring');
  return (seconds: number) => {
    const s = Math.max(0, Math.round(seconds));
    if (s < 60) return t('duration.seconds', { count: s });
    const m = Math.floor(s / 60);
    if (m < 60) return t('duration.minutes', { count: m });
    const h = Math.floor(m / 60);
    if (h < 24) return t('duration.hours', { count: h, minutes: m % 60 });
    return t('duration.days', { count: Math.floor(h / 24), hours: h % 24 });
  };
}

/** System health (DEC-070): every part, incidents and errors, live. */
export function SystemHealthPage() {
  const { t } = useTranslation('monitoring');
  const feed = useMonitoringFeed();
  const first = useQuery({
    queryKey: ['monitoring'],
    queryFn: ({ signal }) => monitoring.overview(signal),
    enabled: !feed.overview,
  });
  const check = useMutation({
    mutationFn: () => monitoring.checkNow(),
    onSuccess: (overview) => useMonitoringFeed.getState().set({ overview }),
    onError: showApiError,
  });
  const overview = feed.overview ?? first.data ?? null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <LiveMark connected={feed.connected} />
            <Button variant="outline" onClick={() => check.mutate()} disabled={check.isPending}>
              <Refresh aria-hidden className={cn(check.isPending && 'animate-spin')} />
              {t('checkNow')}
            </Button>
          </>
        }
      />
      {overview ? (
        <Dashboard overview={overview} />
      ) : first.isError ? (
        <Card>
          <ErrorState onRetry={() => void first.refetch()} />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-32" />
          ))}
        </div>
      )}
    </div>
  );
}

function LiveMark({ connected }: { connected: boolean }) {
  const { t } = useTranslation('monitoring');
  return (
    <span
      className="inline-flex h-10 items-center gap-2 px-2 text-sm font-semibold text-text-muted"
      aria-live="polite"
    >
      <span className="relative flex size-2.5">
        {connected ? (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
        ) : null}
        <span
          className={cn(
            'relative inline-flex size-2.5 rounded-full',
            connected ? 'bg-success' : 'bg-text-disabled',
          )}
        />
      </span>
      {connected ? t('live') : t('reconnecting')}
    </span>
  );
}

function Dashboard({ overview }: { overview: MonitoringOverview }) {
  const { t } = useTranslation('monitoring');
  const lang = useLanguage();
  const Icon =
    overview.overall === 'DOWN' ? CircleX : overview.overall === 'DEGRADED' ? Alert : CircleCheck;
  return (
    <>
      <Card
        className={cn(
          'flex flex-wrap items-center gap-4 p-5',
          overview.overall === 'DOWN' && 'border-danger-border bg-danger-soft',
          overview.overall === 'DEGRADED' && 'border-warning/40 bg-warning-soft',
        )}
      >
        <Icon
          aria-hidden
          className={cn(
            'size-9 shrink-0',
            overview.overall === 'DOWN'
              ? 'text-danger-text'
              : overview.overall === 'DEGRADED'
                ? 'text-warning-text'
                : 'text-success-text',
          )}
        />
        <div className="min-w-0 flex-1">
          <p className="text-subheading text-text">{t(`overall.${overview.overall}`)}</p>
          <p className="text-sm text-text-muted">
            {t('checkedAt', { time: formatTime(overview.checkedAt, lang) })}
            {' · '}
            {t('errors.lastHour', { count: overview.errorsLastHour })}
          </p>
        </div>
      </Card>

      <section aria-label={t('title')} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {overview.components.map((c) => (
          <ComponentCard key={c.key} c={c} />
        ))}
      </section>

      <Incidents
        title={t('incidents.open')}
        empty={t('incidents.noneOpen')}
        items={overview.openIncidents}
      />
      <Errors issues={overview.errors} />
      <Incidents
        title={t('incidents.recent')}
        empty={t('incidents.noneRecent')}
        items={overview.recentIncidents}
      />
    </>
  );
}

function ComponentCard({ c }: { c: ComponentHealth }) {
  const { t } = useTranslation('monitoring');
  const duration = useDuration();
  const figures = Object.entries(c.figures);
  return (
    <Card
      className={cn(
        'flex flex-col gap-2 p-4',
        c.status === 'DOWN' && 'border-danger-border',
        c.status === 'DEGRADED' && 'border-warning/50',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-bold text-text">{t(`components.${c.key}`)}</h2>
        <Badge tone={TONE[c.status]}>{t(`status.${c.status}`)}</Badge>
      </div>
      <p className="text-sm text-text-muted">{t(`hints.${c.key}`)}</p>
      {c.detail ? (
        <p
          className={cn(
            'break-words rounded-sm px-2 py-1 font-mono text-xs',
            c.status === 'DOWN'
              ? 'bg-danger-soft text-danger-text'
              : c.status === 'DEGRADED'
                ? 'bg-warning-soft text-warning-text'
                : 'bg-surface-hover text-text-secondary',
          )}
        >
          {c.detail}
        </p>
      ) : null}
      {figures.length || c.latencyMs !== null ? (
        <dl className="mt-auto flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-text-muted">
          {c.latencyMs !== null ? (
            <div className="flex gap-1">
              <dt className="sr-only">{t('figures.latency')}</dt>
              <dd className="font-semibold text-text-secondary">
                {t('latency', { ms: c.latencyMs })}
              </dd>
            </div>
          ) : null}
          {figures.map(([k, v]) => (
            <div key={k} className="flex gap-1">
              <dt>{t(`figures.${k}`)}:</dt>
              <dd className="font-semibold text-text-secondary">
                {SECONDS.has(k) ? duration(v) : v}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </Card>
  );
}

function Incidents({ title, empty, items }: { title: string; empty: string; items: Incident[] }) {
  const { t } = useTranslation('monitoring');
  const duration = useDuration();
  return (
    <Card className="p-0">
      <h2 className="border-b border-border px-4 py-3 font-bold text-text">{title}</h2>
      {items.length === 0 ? (
        <p className="px-4 py-6 text-sm text-text-muted">{empty}</p>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
              <Badge tone={TONE[i.status]}>{t(`status.${i.status}`)}</Badge>
              <span className="font-semibold text-text">{t(`components.${i.component}`)}</span>
              <span className="min-w-0 flex-1 break-words font-mono text-xs text-text-muted">
                {i.detail}
              </span>
              <span className="text-xs text-text-muted">
                <TimeText value={i.startedAt} withDate />
                {i.resolvedAt
                  ? ` · ${t('incidents.lasted', {
                      duration: duration(
                        (Date.parse(i.resolvedAt) - Date.parse(i.startedAt)) / 1000,
                      ),
                    })}`
                  : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Errors({ issues }: { issues: ErrorIssue[] }) {
  const { t } = useTranslation('monitoring');
  const [showResolved, setShowResolved] = useState(false);
  const shown = issues.filter((i) => showResolved || !i.resolvedAt);
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-bold text-text">{t('errors.title')}</h2>
          <p className="text-xs text-text-muted">{t('errors.description')}</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold text-text-secondary">
          <Switch checked={showResolved} onCheckedChange={setShowResolved} />
          {t('errors.showResolved')}
        </label>
      </div>
      {shown.length === 0 ? (
        <p className="px-4 py-6 text-sm text-text-muted">{t('errors.none')}</p>
      ) : (
        <ul className="divide-y divide-border">
          {shown.map((i) => (
            <ErrorRow key={i.id} issue={i} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function ErrorRow({ issue }: { issue: ErrorIssue }) {
  const { t } = useTranslation('monitoring');
  const lang = useLanguage();
  const [open, setOpen] = useState(false);
  const resolve = useMutation({
    mutationFn: () => monitoring.resolveError(issue.id),
    onSuccess: (updated) => {
      toast.success(t('errors.resolvedToast'));
      const { overview, set } = useMonitoringFeed.getState();
      if (overview)
        set({
          overview: {
            ...overview,
            errors: overview.errors.map((x) => (x.id === updated.id ? updated : x)),
          },
        });
    },
    onError: showApiError,
  });
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-surface-hover"
      >
        <Badge tone={issue.resolvedAt ? 'neutral' : 'danger'}>
          {t(`errors.sources.${issue.source}`)}
        </Badge>
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              'block break-words font-semibold text-text',
              issue.resolvedAt && 'line-through opacity-70',
            )}
          >
            {issue.message}
          </span>
          {issue.location ? (
            <span className="block font-mono text-xs text-text-muted">{issue.location}</span>
          ) : null}
        </span>
        <span className="text-sm font-bold text-text" title={t('errors.count')}>
          ×{issue.count}
        </span>
        <span className="text-xs text-text-muted">
          <TimeText value={issue.lastSeenAt} withDate />
        </span>
        <ChevronDown
          aria-hidden
          className={cn('size-4 text-text-muted transition-transform', open && 'rotate-180')}
        />
      </button>
      {open ? (
        <div className="flex flex-col gap-3 bg-surface-muted px-4 py-3">
          <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
            <p className="text-text-muted">
              {t('errors.firstSeen', { time: formatDateTime(issue.firstSeenAt, lang) })}
            </p>
            {issue.lastRequestId ? (
              <div>
                <dt className="inline text-text-muted">{t('errors.requestId')}: </dt>
                <dd className="inline font-mono">{issue.lastRequestId}</dd>
              </div>
            ) : null}
          </dl>
          {issue.stack ? (
            <div>
              <p className="pb-1 text-xs font-bold text-text-secondary">{t('errors.stack')}</p>
              <pre className="max-h-64 overflow-auto rounded-sm bg-surface p-3 font-mono text-[11px] leading-relaxed text-text-secondary ring-1 ring-border">
                {issue.stack}
              </pre>
            </div>
          ) : null}
          {issue.resolvedAt ? (
            <Badge tone="success" className="self-start">
              {t('errors.resolved')}
            </Badge>
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => resolve.mutate()}
              disabled={resolve.isPending}
            >
              <CircleCheck aria-hidden />
              {t('errors.resolve')}
            </Button>
          )}
        </div>
      ) : null}
    </li>
  );
}

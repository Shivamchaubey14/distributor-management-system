import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { TbClockHour3 as Clock, TbLock as Lock, TbLockOpen as LockOpen } from 'react-icons/tb';
import { toast } from 'sonner';
import type { OrderWindowBoard } from '@dms/contracts';
import { formatBusinessDate, formatClock, formatDateTime, formatTime } from '@dms/i18n';
import { useTicker } from '@/components/common/order-window';
import { FormField } from '@/components/common/forms';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { AnalogClockPicker } from '@/components/common/analog-clock';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/overlays';
import { Badge, Card, Skeleton } from '@/components/ui/primitives';
import { orders } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { usePermission } from '@/stores/auth';

type Row = OrderWindowBoard['distributors'][number];
type Filter = 'missing' | 'all';

/** "HH:mm" IST of an instant. */
const istTime = (iso: string) =>
  new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(11, 16);

/**
 * Order windows (DEC-057): ordering for the next morning delivery closes at
 * 15:30. Staff see who has and has not ordered for the delivery in hand, and
 * can keep the window open for one distributor until a chosen time with a
 * reason (orders.override), or close it again. The distributor is told and
 * their app counts down to the new time.
 */
export function OrderWindowsPage() {
  const { t } = useTranslation(['adminOrders', 'common']);
  const lang = useLanguage();
  const now = useTicker(1000);
  const canOpen = usePermission('orders.override');
  const [filter, setFilter] = useState<Filter>('missing');
  const [opening, setOpening] = useState<Row | null>(null);
  const queryClient = useQueryClient();
  const board = useQuery({
    queryKey: ['orders', 'windows'],
    queryFn: ({ signal }) => orders.windowBoard(undefined, signal),
    refetchInterval: 30_000,
  });
  const close = useMutation({
    mutationFn: (id: number) => orders.closeExtension(id),
    onSuccess: (x) => {
      void queryClient.invalidateQueries({ queryKey: ['orders', 'windows'] });
      toast.success(t('windows.closedFor', { name: x.distributorName }));
    },
    onError: showApiError,
  });

  if (board.isError) return <ErrorState onRetry={() => void board.refetch()} />;
  const w = board.data?.window ?? null;
  const live = w
    ? now.getTime() < Date.parse(w.opensAt)
      ? 'NOT_YET_OPEN'
      : now.getTime() < Date.parse(w.cutoffAt)
        ? 'OPEN'
        : 'CLOSED'
    : null;
  const rows = (board.data?.distributors ?? []).filter((r) => filter === 'all' || !r.ordered);
  const missing = (board.data?.distributors ?? []).filter((r) => !r.ordered).length;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('windows.title')} description={t('windows.description')} />

      {board.isPending ? (
        <Skeleton className="h-28" />
      ) : w ? (
        <Card
          className={cn(
            'flex flex-col gap-3 bg-gradient-to-br to-surface to-70% p-5 sm:flex-row sm:items-center sm:gap-6',
            live === 'OPEN'
              ? 'border-orange/30 from-orange-soft'
              : 'border-border from-surface-hover',
          )}
        >
          <span
            className={cn(
              'flex size-11 shrink-0 items-center justify-center rounded-xl bg-surface ring-1',
              live === 'OPEN' ? 'text-orange ring-orange/30' : 'text-text-muted ring-border',
            )}
            aria-hidden
          >
            {live === 'OPEN' ? <LockOpen className="size-5" /> : <Lock className="size-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-subheading text-text">
              {t('windows.forDelivery', { date: formatBusinessDate(w.deliveryDate, lang, 'long') })}
            </p>
            <p className="text-caption text-text-muted">
              {live === 'OPEN'
                ? t('windows.openUntil', { time: formatTime(w.cutoffAt, lang) })
                : live === 'NOT_YET_OPEN'
                  ? t('windows.opensAt', { time: formatTime(w.opensAt, lang) })
                  : t('windows.closedAt', { time: formatTime(w.cutoffAt, lang) })}
              {' · '}
              {t('windows.notOrdered', { count: missing })}
            </p>
          </div>
          {live !== 'CLOSED' ? (
            <div className="flex items-center gap-2 sm:flex-col sm:items-end sm:gap-0">
              <span className="flex items-center gap-1 text-caption font-semibold text-text-muted">
                <Clock className="size-4" aria-hidden />
                {live === 'OPEN' ? t('windows.closesIn') : t('windows.opensIn')}
              </span>
              <span className="font-display text-title tabular text-primary-text" role="timer">
                {formatClock(live === 'OPEN' ? w.cutoffAt : w.opensAt, now)}
              </span>
            </div>
          ) : null}
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center gap-2" role="group">
        {(['missing', 'all'] as Filter[]).map((f) => (
          <Button
            key={f}
            size="sm"
            variant={filter === f ? 'primary' : 'outline'}
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
          >
            {f === 'missing'
              ? t('windows.filterMissing', { count: missing })
              : t('windows.filterAll')}
          </Button>
        ))}
      </div>

      {board.isPending ? (
        <Skeleton className="h-64" />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState icon={LockOpen} title={t('windows.allOrdered')} />
        </Card>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {rows.map((r) => {
            const extended = !!r.extension;
            const stillOpen = now.getTime() < Date.parse(r.closesAt);
            return (
              <li key={r.id}>
                <Card className="flex h-full flex-col gap-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link
                        to={`/admin/distributors/${r.id}`}
                        className="text-subheading text-text hover:underline"
                      >
                        {r.firmName}
                      </Link>
                      <p className="text-caption text-text-muted">{r.code}</p>
                    </div>
                    {r.ordered ? (
                      <Badge tone="success">{t('windows.ordered')}</Badge>
                    ) : (
                      <Badge tone="warning">{t('windows.notYet')}</Badge>
                    )}
                  </div>
                  <p className={cn('text-sm', extended ? 'text-primary-text' : 'text-text-muted')}>
                    {extended
                      ? t('windows.keptOpen', {
                          time: formatTime(r.closesAt, lang),
                          by: r.extension!.createdBy,
                        })
                      : stillOpen
                        ? t('windows.closesAtShort', { time: formatTime(r.closesAt, lang) })
                        : t('windows.closedShort')}
                    {extended && r.extension!.reason ? ` — ${r.extension!.reason}` : ''}
                  </p>
                  <div className="mt-auto flex flex-wrap justify-end gap-2">
                    {r.orderId ? (
                      <Button asChild size="sm" variant="outline">
                        <Link to={`/admin/orders/${r.orderId}`}>{t('windows.viewOrder')}</Link>
                      </Button>
                    ) : null}
                    {canOpen && extended && stillOpen ? (
                      <Button
                        size="sm"
                        variant="outline"
                        loading={close.isPending && close.variables === r.extension!.id}
                        onClick={() => close.mutate(r.extension!.id)}
                      >
                        {t('windows.closeNow')}
                      </Button>
                    ) : null}
                    {/* DEC-069: also when they ordered (to change it), until packing starts. */}
                    {canOpen &&
                    w &&
                    (!r.ordered ||
                      r.orderStatus === 'SUBMITTED' ||
                      r.orderStatus === 'CONFIRMED') ? (
                      <Button size="sm" onClick={() => setOpening(r)}>
                        <LockOpen aria-hidden />
                        {extended ? t('windows.changeTime') : t('windows.keepOpen')}
                      </Button>
                    ) : null}
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {board.data?.extensions.length ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-subheading text-text">{t('windows.history')}</h2>
          <Card className="divide-y divide-border p-0">
            {board.data.extensions.map((x) => (
              <div key={x.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="font-semibold text-text">{x.distributorName}</span>{' '}
                  <span className="text-text-muted">
                    · {formatBusinessDate(x.deliveryDate, lang)} ·{' '}
                    {t('windows.until', { time: formatTime(x.until, lang) })} · {x.reason}
                  </span>
                </span>
                <span className="text-caption text-text-muted">
                  {x.createdBy} · {formatDateTime(x.createdAt, lang)}
                </span>
                {x.revokedAt ? <Badge tone="neutral">{t('windows.replaced')}</Badge> : null}
              </div>
            ))}
          </Card>
        </section>
      ) : null}

      {opening && w ? (
        <KeepOpenDialog
          row={opening}
          deliveryDate={w.deliveryDate}
          cutoffAt={w.cutoffAt}
          onClose={() => setOpening(null)}
        />
      ) : null}
    </div>
  );
}

function KeepOpenDialog({
  row,
  deliveryDate,
  cutoffAt,
  onClose,
}: {
  row: Row;
  deliveryDate: string;
  cutoffAt: string;
  onClose: () => void;
}) {
  const { t } = useTranslation(['adminOrders', 'common']);
  const lang = useLanguage();
  const queryClient = useQueryClient();
  // Quick choices: five half-hour steps after the later of the cutoff and now,
  // on the hour or half hour (after a 15:30 cutoff: 4:00 to 6:00 PM).
  const from = Math.max(Date.parse(cutoffAt), Date.now());
  const HALF_HOUR = 30 * 60_000;
  const base = Math.ceil(from / HALF_HOUR) * HALF_HOUR;
  const quick = [1, 2, 3, 4, 5].map((k) => new Date(base + k * HALF_HOUR));
  const [time, setTime] = useState(istTime(quick[1]!.toISOString()));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  // The time is on the cutoff day (the day before delivery), in IST.
  const cutoffDay = new Date(Date.parse(cutoffAt) + 330 * 60_000).toISOString().slice(0, 10);
  const until = /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
    ? new Date(`${cutoffDay}T${time}:00+05:30`)
    : null;
  const save = useMutation({
    mutationFn: () =>
      orders.extendWindow({
        distributorId: row.id,
        deliveryDate,
        cycleCode: 'AM',
        until: until!.toISOString(),
        reason: reason.trim(),
      }),
    onSuccess: (x) => {
      void queryClient.invalidateQueries({ queryKey: ['orders', 'windows'] });
      toast.success(
        t('windows.opened', { name: x.distributorName, time: formatTime(x.until, lang) }),
      );
      onClose();
    },
    onError: showApiError,
  });
  const go = () => {
    if (!until || until.getTime() <= from) return setError(t('windows.afterCutoff'));
    if (!reason.trim()) return setError(t('windows.reasonNeeded'));
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      {/* Capped below the screen height so there is always room above and below. */}
      <DialogContent className="max-h-[calc(100dvh-5rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('windows.keepOpenTitle', { name: row.firmName })}</DialogTitle>
          <DialogDescription>
            {t('windows.keepOpenBody', { date: formatBusinessDate(deliveryDate, lang, 'long') })}
          </DialogDescription>
        </DialogHeader>
        {/* One row of equal buttons across the full width. */}
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {quick.map((q) => (
            <Button
              key={q.toISOString()}
              size="sm"
              className="w-full"
              variant={istTime(q.toISOString()) === time ? 'primary' : 'outline'}
              onClick={() => {
                setTime(istTime(q.toISOString()));
                setError(null);
              }}
            >
              {formatTime(q.toISOString(), lang)}
            </Button>
          ))}
        </div>
        {/* The time is set on the clock (drag the hands) or with a quick choice above. */}
        <AnalogClockPicker
          size={218}
          value={time}
          onChange={(v) => {
            setTime(v);
            setError(null);
          }}
        />
        <FormField label={t('windows.reason')} required>
          <Textarea
            rows={2}
            className="min-h-16"
            maxLength={255}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setError(null);
            }}
          />
        </FormField>
        {error ? (
          <p role="alert" className="text-caption text-danger-text">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button loading={save.isPending} onClick={go}>
            <LockOpen aria-hidden />
            {t('windows.keepOpen')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

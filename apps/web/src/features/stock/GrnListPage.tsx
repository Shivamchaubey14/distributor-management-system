import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import {
  TbArrowBackUp as ArrowBack,
  TbBottle as Bottle,
  TbBox as Box,
  TbBuildingFactory2 as Factory,
  TbChevronRight as ChevronRight,
  TbUser as UserIcon,
  TbFileInvoice as FileInvoice,
  TbPlus as Plus,
  TbSum as Sum,
  TbTruck as Truck,
} from 'react-icons/tb';
import { addDays, businessDateOf } from '@dms/domain';
import { formatBusinessDate, formatDateTime } from '@dms/i18n';
import { StatCard } from '@/components/common/cards';
import { DatePicker } from '@/components/common/date-picker';
import { FilterBar } from '@/components/common/forms';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/primitives';
import { grn } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { usePermission } from '@/stores/auth';
import { GrnStatusBadge } from './shared';

/** Colours per GRN status: posted in the brand's orange, drafts blue, cancelled red. */
const STATUS_LOOK = {
  POSTED: {
    band: 'from-orange to-primary',
    wash: 'from-orange-soft',
    border: 'border-orange/35',
  },
  DRAFT: {
    band: 'from-info to-primary-accent',
    wash: 'from-info-soft',
    border: 'border-info/35',
  },
  CANCELLED: {
    band: 'from-danger to-danger-text',
    wash: 'from-danger-soft',
    border: 'border-danger/30',
  },
} as const;

/**
 * Goods received notes (DEC-059): every truck from the supplier, newest
 * first, with transporter, vehicle and crates; New GRN for the dispatcher.
 */
export function GrnListPage() {
  const { t } = useTranslation(['stock', 'common']);
  const lang = useLanguage();
  const navigate = useNavigate();
  const canCreate = usePermission('grn.create');
  const today = businessDateOf(new Date());
  const [from, setFrom] = useState(addDays(today, -30));
  const [to, setTo] = useState(addDays(today, 1));
  const [q, setQ] = useState('');
  const list = useQuery({
    queryKey: ['grns', { from, to, q }],
    queryFn: ({ signal }) => grn.list({ from, to, q: q.trim() || undefined }, signal),
  });

  // Totals for the period, from posted GRNs only (drafts and cancelled ones add nothing).
  const posted = (list.data ?? []).filter((g) => g.status === 'POSTED');
  const sum = (k: 'milkCrates' | 'productCrates' | 'netCrates') =>
    posted.reduce((n, g) => n + g.totals[k], 0);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('grn.title')}
        description={t('grn.description')}
        actions={
          canCreate ? (
            <Button asChild>
              <Link to="/admin/grn/new">
                <Plus aria-hidden />
                {t('grn.new')}
              </Link>
            </Button>
          ) : null
        }
      />
      <FilterBar search={q} onSearch={setQ} placeholder={t('grn.searchPlaceholder')}>
        <DatePicker
          variant="tinted"
          label={t('grn.from')}
          aria-label={t('grn.from')}
          className="w-full sm:w-56"
          value={from}
          onChange={setFrom}
          max={to}
        />
        <DatePicker
          variant="tinted"
          label={t('grn.to')}
          aria-label={t('grn.to')}
          className="w-full sm:w-56"
          value={to}
          onChange={setTo}
          min={from}
        />
      </FilterBar>

      {list.data && list.data.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label={t('grn.summary.trucks')}
            value={posted.length}
            icon={Truck}
            tone="neutral"
          />
          <StatCard
            label={t('grn.totals.milk')}
            value={sum('milkCrates')}
            icon={Bottle}
            tone="info"
          />
          <StatCard
            label={t('grn.totals.product')}
            value={sum('productCrates')}
            icon={Box}
            tone="warning"
          />
          <StatCard
            label={t('grn.totals.net')}
            value={sum('netCrates')}
            icon={Sum}
            tone="success"
          />
        </div>
      ) : null}

      {list.isError ? (
        <Card>
          <ErrorState onRetry={() => void list.refetch()} />
        </Card>
      ) : list.isPending ? (
        <Skeleton className="h-64" />
      ) : list.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={FileInvoice}
            title={t('grn.empty')}
            description={canCreate ? t('grn.emptyHint') : undefined}
          />
        </Card>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {list.data.map((g) => (
            <li key={g.id}>
              <Card
                role="button"
                tabIndex={0}
                aria-label={g.grnNumber}
                onClick={() => navigate(`/admin/grn/${g.id}`)}
                onKeyDown={(e) => e.key === 'Enter' && navigate(`/admin/grn/${g.id}`)}
                className={cn(
                  'group flex cursor-pointer flex-col overflow-hidden p-0 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-primary',
                  STATUS_LOOK[g.status].border,
                  g.status === 'CANCELLED' && 'opacity-85',
                )}
              >
                {/* Coloured band: the GRN number and status, in the status colour. */}
                <div
                  className={cn(
                    'flex items-center justify-between gap-3 bg-gradient-to-r px-4 py-3 text-text-on-primary',
                    STATUS_LOOK[g.status].band,
                  )}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-white/20 ring-1 ring-white/35"
                      aria-hidden
                    >
                      <Truck className="size-5" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-display text-subheading tabular">{g.grnNumber}</p>
                      <p className="text-caption text-white/85">
                        {t('grn.stockFor', { date: formatBusinessDate(g.stockDate, lang) })} ·{' '}
                        {formatDateTime(g.receivedAt, lang)}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full bg-surface px-0.5 py-0.5 shadow-sm">
                    <GrnStatusBadge status={g.status} />
                  </span>
                </div>

                <div
                  className={cn(
                    'flex flex-col gap-3 bg-gradient-to-br to-surface to-70% p-4',
                    STATUS_LOOK[g.status].wash,
                  )}
                >
                  {/* Transporter, vehicle and supplier as tags. */}
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        [UserIcon, t('grn.transporter'), g.transporterName],
                        [Truck, t('grn.vehicle'), g.vehicleNo],
                        [Factory, t('grn.supplier'), g.supplierName],
                      ] as const
                    ).map(([Icon, label, value]) => (
                      <span
                        key={label}
                        title={label}
                        className="inline-flex items-center gap-1.5 rounded-full bg-surface px-2.5 py-1 text-caption font-semibold text-text shadow-sm ring-1 ring-border"
                      >
                        <Icon className="size-3.5 text-primary" aria-hidden />
                        <span className="sr-only">{label}: </span>
                        {value}
                      </span>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {(
                      [
                        [
                          'milk',
                          g.totals.milkCrates,
                          Bottle,
                          'bg-info-soft text-info-text ring-info/30',
                        ],
                        [
                          'product',
                          g.totals.productCrates,
                          Box,
                          'bg-warning-soft text-warning-text ring-warning/35',
                        ],
                        [
                          'net',
                          g.totals.netCrates,
                          Sum,
                          'bg-success-soft text-success-text ring-success/30',
                        ],
                        [
                          'returned',
                          g.totals.returnedCrates,
                          ArrowBack,
                          'bg-surface-muted text-text-secondary ring-border',
                        ],
                      ] as const
                    ).map(([k, v, Icon, tone]) => (
                      <div key={k} className={cn('rounded-lg px-2 py-2 text-center ring-1', tone)}>
                        <p className="flex items-center justify-center gap-1.5 font-display text-title tabular">
                          <Icon className="size-4 opacity-80" aria-hidden />
                          {v}
                        </p>
                        <p className="text-caption font-semibold">{t(`grn.totals.${k}`)}</p>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-3 border-t border-border/70 pt-3 text-caption">
                    <span className="text-text-muted">
                      {t('grn.emptyCrates')}:{' '}
                      <b className="font-semibold text-text tabular">{g.emptyCratesSent}</b>
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-primary-text group-hover:underline">
                      {t('grn.open')}
                      <ChevronRight className="size-4" aria-hidden />
                    </span>
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

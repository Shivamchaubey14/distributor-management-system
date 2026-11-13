import { useQuery } from '@tanstack/react-query';
import {
  TbAlertTriangle as AlertTriangle,
  TbChevronRight as ChevronRight,
  TbClipboardList as ClipboardList,
  TbFileAlert as FileWarning,
  TbBuildingBank as Landmark,
  TbMapPinOff as MapPinOff,
  TbHourglassHigh as Hourglass,
  TbPlus as Plus,
  TbQrcode as Qrcode,
  TbTruckDelivery as TruckDelivery,
  TbWallet as Wallet,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import type { DistributorDashboard } from '@dms/contracts';
import { toPaise } from '@dms/domain';
import { formatBusinessDate, formatMoney } from '@dms/i18n';
import { CycleCard } from '@/components/common/cards';
import { Money } from '@/components/common/format';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/common/states';
import { Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { accounts, orders } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { OrderWindowBanner } from '@/components/common/order-window';
import { useAuth, usePermission } from '@/stores/auth';
import { OrderState, OrderValue, useCycleName } from '../orders/shared';
import { ICONS } from '@/lib/icons';
import { PaymentWindow } from '../accounts/PaymentWindow';
import { staggerChildren } from '@/lib/motion';

/** Distributor home (FR-DASH-01..06). */
export function HomePage() {
  const { t } = useTranslation('portal');
  const dashboard = useQuery({
    queryKey: ['dashboard', 'distributor'],
    queryFn: ({ signal }) => orders.distributorDashboard(signal),
    refetchInterval: 60_000,
  });
  if (dashboard.isError) return <ErrorState onRetry={() => void dashboard.refetch()} />;
  return (
    <div className="flex flex-col gap-6">
      <Welcome today={dashboard.data?.today} />
      {dashboard.isPending ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      ) : (
        <>
          {/* DEC-057: the live ordering window, refreshed when it opens or closes. */}
          <OrderWindowBanner
            window={dashboard.data.cycles[0]?.window}
            onClosed={() => void dashboard.refetch()}
          />
          <Body data={dashboard.data} />
        </>
      )}
      <span className="sr-only">{t('home.title')}</span>
    </div>
  );
}

function Welcome({ today }: { today?: string }) {
  const { t } = useTranslation('portal');
  const lang = useLanguage();
  const principal = useAuth((s) => s.principal);
  const d = principal?.distributor;
  return (
    <Card className="relative overflow-hidden border-primary-soft-hover bg-primary-soft p-5 sm:p-6">
      <span
        className="pointer-events-none absolute -right-10 -top-12 hidden size-48 rounded-full bg-accent/15 sm:block"
        aria-hidden
      />
      <p className="text-sm text-text-muted">
        {today ? formatBusinessDate(today, lang, 'long') : ' '}
      </p>
      <h1 className="mt-1 font-display text-title text-text">
        {t('home.welcome', { name: principal?.fullName ?? '' })}
      </h1>
      <p className="mt-1 text-sm font-semibold text-primary-text">
        {[d?.firmName, d?.code, d?.primaryRoute?.name].filter(Boolean).join(' · ')}
      </p>
    </Card>
  );
}

/** What the distributor owes now, with any short-supply credit (Q-29, Q-14). */
function AccountCard() {
  const { t } = useTranslation('accounts');
  const lang = useLanguage();
  const allowed = usePermission('accounts.view');
  const account = useQuery({
    queryKey: ['accounts', 'me'],
    queryFn: ({ signal }) => accounts.mine(signal),
    enabled: allowed,
  });
  if (!allowed || !account.data) return null;
  const s = account.data.summary;
  const advance = toPaise(s.outstanding) < 0;
  const owing = toPaise(s.outstanding) > 0;
  return (
    <Link
      to="/app/account"
      className={cn(
        'flex flex-wrap items-center gap-4 rounded-lg border bg-gradient-to-br to-surface p-4 transition-shadow hover:shadow-sm',
        owing ? 'border-danger/30 from-danger-soft' : 'border-brand/25 from-primary-soft',
      )}
    >
      <span
        className={cn(
          'flex size-11 shrink-0 items-center justify-center rounded-xl',
          owing
            ? 'bg-surface text-danger ring-1 ring-danger/30'
            : 'bg-surface text-brand-hover ring-1 ring-brand/25',
        )}
        aria-hidden
      >
        <Wallet className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-label text-text-neutral">
          {advance ? t('totals.advance') : t('totals.outstanding')}
        </span>
        <span
          className={cn(
            'block font-display text-title tabular',
            owing ? 'text-danger-text' : 'text-primary-text',
          )}
        >
          {formatMoney(s.outstanding.replace(/^-/, ''), lang)}
        </span>
        {toPaise(s.credit) > 0 ? (
          <span className="block text-caption text-text-muted">
            {t('home.credit', { amount: formatMoney(s.credit, lang) })}
          </span>
        ) : null}
      </span>
      <span className="flex items-center gap-1 text-label font-semibold text-primary-text">
        {t('home.view')}
        <ChevronRight className="size-4" aria-hidden />
      </span>
    </Link>
  );
}

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const ALERTS: Record<
  DistributorDashboard['alerts'][number]['kind'],
  { icon: IconType; to: string }
> = {
  // D-14: the ordering page lists deliveries to accept, with an Accept button each.
  DELIVERY_TO_ACCEPT: { icon: TruckDelivery, to: '/app/orders/new' },
  RETAILER_LOCATION_MISSING: { icon: MapPinOff, to: '/app/retailers?missingLocation=true' },
  DOCUMENT_EXPIRING: { icon: FileWarning, to: '/app/more' },
  DOCUMENT_REJECTED: { icon: AlertTriangle, to: '/app/more' },
  BANK_PENDING: { icon: Landmark, to: '/app/more' },
};

/** Show this many orders to pay on Home; the rest are counted with a link to all orders. */
const DUE_SHOWN = 3;

/**
 * DEC-061: orders with something left to pay, as alerts with Pay now. A
 * submitted order is not placed with the dairy until it is paid, so it says so.
 */
function PaymentsDue({
  data,
  onPay,
}: {
  data: DistributorDashboard;
  onPay: (orderId: number) => void;
}) {
  const { t } = useTranslation(['portal', 'accounts']);
  const lang = useLanguage();
  const cycleName = useCycleName();
  const due = data.paymentsDue;
  if (due.length === 0) return null;
  const more = due.length - DUE_SHOWN;
  return (
    <section aria-labelledby="payments-due-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <h2 id="payments-due-heading" className="text-subheading text-text">
          {t('home.paymentsDue.title')}
        </h2>
        <p className="text-caption text-text-muted">{t('home.paymentsDue.hint')}</p>
      </div>
      <ul className={cn('grid gap-3', due.length > 1 && 'lg:grid-cols-2')}>
        {due.slice(0, DUE_SHOWN).map((o) => {
          const awaiting = o.status === 'SUBMITTED';
          const part = toPaise(o.paid) > 0;
          return (
            <li
              key={o.orderId}
              className={cn(
                'flex flex-wrap items-center gap-3 rounded-lg border bg-gradient-to-br to-surface p-4',
                awaiting
                  ? 'border-warning/30 from-warning-soft'
                  : 'border-danger/30 from-danger-soft',
              )}
            >
              <span
                className={cn(
                  'flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-text-on-primary',
                  awaiting ? 'from-warning to-warning-text' : 'from-danger to-danger-text',
                )}
                aria-hidden
              >
                {awaiting ? <Hourglass className="size-5" /> : <Wallet className="size-5" />}
              </span>
              <Link
                to={`/app/orders/${o.orderId}`}
                className="min-w-0 flex-1 basis-40 hover:underline"
              >
                <span className="block text-sm font-semibold text-text tabular">
                  {o.orderNumber}
                </span>
                <span className="block text-caption text-text-muted">
                  {t('home.paymentsDue.delivery', {
                    cycle: cycleName(o.cycleCode),
                    date: formatBusinessDate(o.deliveryDate, lang),
                  })}
                </span>
                <span
                  className={cn(
                    'block text-caption font-semibold',
                    awaiting ? 'text-warning-text' : 'text-danger-text',
                  )}
                >
                  {awaiting ? t('home.paymentsDue.awaiting') : t('home.paymentsDue.owed')}
                  {part
                    ? ` · ${t('home.paymentsDue.paidPart', {
                        paid: formatMoney(o.paid, lang),
                        due: formatMoney(o.due, lang),
                      })}`
                    : ''}
                </span>
              </Link>
              <span className="flex w-full items-center justify-between gap-3 sm:w-auto sm:justify-end">
                <Money value={o.balance} className="font-display text-subheading tabular" />
                <Button size="sm" onClick={() => onPay(o.orderId)}>
                  <Qrcode aria-hidden />
                  {t('home.paymentsDue.payNow')}
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      {more > 0 ? (
        <Link
          to="/app/orders"
          className="flex items-center gap-1 self-start text-label font-semibold text-primary-text hover:underline"
        >
          {t('home.paymentsDue.more', { count: more })}
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      ) : null}
      {toPaise(data.creditAvailable) > 0 ? (
        <p className="flex items-center gap-2 rounded-md bg-success-soft px-3 py-2 text-sm text-success-text">
          <Wallet className="size-4 shrink-0" aria-hidden />
          {t('home.paymentsDue.credit', { amount: formatMoney(data.creditAvailable, lang) })}
        </p>
      ) : null}
    </section>
  );
}

function Body({ data }: { data: DistributorDashboard }) {
  const { t } = useTranslation(['portal', 'orders', 'nav']);
  const lang = useLanguage();
  const navigate = useNavigate();
  const now = useNow();
  const cycleName = useCycleName();
  // With one active cycle (e.g. evening switched off) its cards use the full width.
  const single = data.cycles.length === 1;
  // DEC-061: the order being paid for from Home, if any.
  const [paying, setPaying] = useState<number | null>(null);

  return (
    <>
      <PaymentsDue data={data} onPay={setPaying} />
      <PaymentWindow
        open={paying !== null}
        onOpenChange={(v) => !v && setPaying(null)}
        orderId={paying ?? undefined}
      />
      <section aria-labelledby="cycles-heading" className="flex flex-col gap-3">
        <h2 id="cycles-heading" className="text-subheading text-text">
          {t('home.nextDeliveries')}
        </h2>
        <div ref={staggerChildren} className={cn('grid gap-4', single ? '' : 'md:grid-cols-2')}>
          {data.cycles.map((c) => (
            <CycleCard
              key={c.cycleCode}
              cycleCode={c.cycleCode}
              nameEn={c.cycleNameEn}
              nameHi={c.cycleNameHi}
              deliveryDate={c.deliveryDate}
              cutoffAt={c.cutoffAt}
              opensAt={c.window?.opensAt ?? null}
              state={c.state}
              submitted={c.submitted}
              expected={c.expected}
              orderValue={c.orderValue}
              now={now}
              wide={single}
              awaitingPayment={c.awaitingPayment}
              onPay={c.orderId ? () => setPaying(c.orderId) : undefined}
              onAction={
                c.orderId
                  ? () => navigate(`/app/orders/${c.orderId}`)
                  : c.cutoffAt &&
                      Date.parse(c.cutoffAt) > now.getTime() &&
                      (!c.window || Date.parse(c.window.opensAt) <= now.getTime())
                    ? () => navigate(`/app/orders/new?cycle=${c.cycleCode}`)
                    : undefined
              }
            />
          ))}
        </div>
      </section>

      <section aria-labelledby="counts-heading" className="flex flex-col gap-3">
        <h2 id="counts-heading" className="text-subheading text-text">
          {t('home.statusTitle')}
        </h2>
        <div className={cn('grid gap-3', single ? '' : 'sm:grid-cols-2')}>
          {data.statusCounts.map((s) => (
            <Card key={s.cycleCode} className="grid grid-cols-3 divide-x divide-border p-0">
              {(
                [
                  ['pending', s.pending, 'text-warning-text', 'from-warning-soft'],
                  ['submitted', s.submitted, 'text-primary-text', 'from-primary-soft'],
                  ['confirmed', s.confirmed, 'text-success-text', 'from-success-soft'],
                ] as const
              ).map(([key, value, tone, wash]) => (
                <div
                  key={key}
                  className={cn(
                    'flex flex-col items-center gap-0.5 bg-gradient-to-b to-surface px-2 py-3 first:rounded-l-lg last:rounded-r-lg',
                    wash,
                  )}
                >
                  <span className={cn('font-display text-title tabular', tone)}>{value}</span>
                  <span className="text-center text-caption text-text-muted">
                    {t(`orders:${key}Group`)} · {cycleName(s.cycleCode)}
                  </span>
                </div>
              ))}
            </Card>
          ))}
        </div>
      </section>

      <AccountCard />

      {data.alerts.length > 0 ? (
        <section aria-labelledby="alerts-heading" className="flex flex-col gap-3">
          <h2 id="alerts-heading" className="text-subheading text-text">
            {t('home.alerts')}
          </h2>
          <ul className={cn('grid gap-3', data.alerts.length > 1 && 'sm:grid-cols-2')}>
            {data.alerts.map((a) => {
              const { icon: Icon, to } = ALERTS[a.kind];
              return (
                <li key={a.kind}>
                  <Link
                    to={to}
                    className="flex items-center gap-3 rounded-lg border border-warning/30 bg-gradient-to-br from-warning-soft to-surface p-4 transition-shadow hover:shadow-sm"
                  >
                    <span
                      className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-warning to-warning-text text-text-on-primary"
                      aria-hidden
                    >
                      <Icon className="size-5" />
                    </span>
                    <span className="flex-1 text-sm font-semibold text-text">
                      {t(`home.alert.${a.kind}`, { count: a.count })}
                    </span>
                    <ChevronRight className="size-4 text-text-muted" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="quick-heading" className="flex flex-col gap-3">
        <h2 id="quick-heading" className="text-subheading text-text">
          {t('home.quickActions')}
        </h2>
        <div ref={staggerChildren} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {(
            [
              ['/app/orders/new', Plus, t('nav:newOrder')],
              ['/app/retailers', ICONS.retailers, t('nav:retailers')],
              ['/app/crates', ICONS.crates, t('home.returnCrates')],
              // DEC-074: the assistant places, changes and cancels orders and opens payment.
              ['/app/assistant', ICONS.assistant, t('nav:assistant')],
            ] as const
          ).map(([to, Icon, label]) => (
            <Link
              key={to}
              to={to}
              className="flex flex-col items-center gap-2 rounded-xl border border-primary/20 bg-gradient-to-br from-primary-soft to-surface p-4 text-center text-sm font-semibold text-primary-text transition-shadow hover:shadow-sm"
            >
              <span
                className="flex size-11 items-center justify-center rounded-xl bg-gradient-to-br from-primary-accent to-primary text-text-on-primary shadow-sm"
                aria-hidden
              >
                <Icon className="size-5" />
              </span>
              {label}
            </Link>
          ))}
        </div>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>{t('home.recent')}</CardTitle>
          <Link
            to="/app/orders"
            className="text-label font-semibold text-primary-text hover:underline"
          >
            {t('home.allOrders')}
          </Link>
        </CardHeader>
        <CardContent>
          {data.recentOrders.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-text-muted">
              <ClipboardList className="size-4" aria-hidden />
              {t('home.noOrders')}
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {data.recentOrders.map((o) => (
                <li key={o.id}>
                  <Link
                    to={`/app/orders/${o.id}`}
                    className="flex items-center justify-between gap-3 py-3 hover:bg-primary-soft/40"
                  >
                    <span className="min-w-0">
                      <span className="block font-semibold tabular">
                        {o.orderNumber ?? t('orders:status.DRAFT')}
                      </span>
                      <span className="block text-caption text-text-muted">
                        {formatBusinessDate(o.deliveryDate, lang)} ·{' '}
                        {cycleName(o.deliveryCycle.code)}
                      </span>
                    </span>
                    <span className="flex flex-col items-end gap-1">
                      <OrderValue order={o} className="font-semibold" />
                      <OrderState order={o} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}

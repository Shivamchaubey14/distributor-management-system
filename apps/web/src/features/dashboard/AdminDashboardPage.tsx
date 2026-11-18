import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  TbAlertCircle as AlertCircle,
  TbCircleCheck as CheckCircle2,
  TbClock as Clock,
  TbFileTime as FileClock,
  TbCurrencyRupee as IndianRupee,
  TbPackageImport as PackageCheck,
  TbStopwatch as Timer,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AdminDashboard } from '@dms/contracts';
import { businessDateOf } from '@dms/domain';
import { formatBusinessDate, formatMoney, formatNumber, localized } from '@dms/i18n';
import { StatCard } from '@/components/common/cards';
import { Money, NumberText } from '@/components/common/format';
import { DatePicker } from '@/components/common/date-picker';
import { FormField } from '@/components/common/forms';
import { ErrorState, PageHeader } from '@/components/common/states';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@/components/ui/primitives';
import { dashboard, masters } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { Language } from '@dms/domain';
import { ICONS } from '@/lib/icons';
import { staggerChildren } from '@/lib/motion';

const ALL = 'all';
const SERIES = 'var(--color-chart1)';
const GRID = 'var(--color-border)';
const AXIS = 'var(--color-text-muted)';

/** Admin KPIs and charts for a date and cycle (FR-DASH-07, FR-DASH-08). */
export function AdminDashboardPage() {
  const { t } = useTranslation(['dashboard', 'common']);
  const lang = useLanguage();
  const [date, setDate] = useState(businessDateOf(new Date()));
  const [cycle, setCycle] = useState(ALL);

  const cycles = useQuery({
    queryKey: ['masters', 'deliveryCycles'],
    queryFn: ({ signal }) => masters.deliveryCycles.list(signal),
  });
  const data = useQuery({
    queryKey: ['dashboard', 'admin', date, cycle, lang],
    queryFn: ({ signal }) => dashboard.admin({ date, cycle: cycle === ALL ? null : cycle }, signal),
    placeholderData: keepPreviousData,
    enabled: !!date,
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('title')}
        description={t('subtitle', { date: formatBusinessDate(date, lang, 'long') })}
        actions={
          <div className="flex w-full flex-wrap items-end gap-3 sm:w-auto">
            <FormField label={t('filters.date')} className="w-full sm:w-60">
              <DatePicker variant="tinted" value={date} onChange={setDate} />
            </FormField>
            <FormField label={t('filters.cycle')} className="w-full sm:w-48">
              <CycleSelect
                value={cycle}
                onChange={setCycle}
                options={(cycles.data ?? [])
                  .filter((c) => c.isActive)
                  .map((c) => ({ value: c.code, label: localized(c.nameEn, c.nameHi, lang) }))}
              />
            </FormField>
          </div>
        }
      />

      {data.isError ? (
        <Card>
          <ErrorState onRetry={() => void data.refetch()} />
        </Card>
      ) : !data.data ? (
        <DashboardSkeleton />
      ) : (
        <DashboardBody data={data.data} lang={lang} />
      )}
    </div>
  );
}

function CycleSelect({
  value,
  onChange,
  options,
  ...aria
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  const { t } = useTranslation('dashboard');
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger variant="tinted" icon={Timer} {...aria}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{t('filters.allCycles')}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function DashboardBody({ data, lang }: { data: AdminDashboard; lang: Language }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const count = (...statuses: string[]) =>
    data.ordersByStatus.filter((s) => statuses.includes(s.status)).reduce((n, s) => n + s.count, 0);

  const kpis: {
    label: string;
    value: number | React.ReactNode;
    icon: IconType;
    tone: 'info' | 'success' | 'warning' | 'danger' | 'neutral';
    to?: string;
    wide?: boolean;
  }[] = [
    { label: t('kpi.ordersSubmitted'), value: count('SUBMITTED'), icon: Clock, tone: 'info' },
    {
      label: t('kpi.ordersConfirmed'),
      // Confirmed and every later stage of fulfilment.
      value: count('CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED'),
      icon: CheckCircle2,
      tone: 'success',
    },
    { label: t('kpi.ordersDraft'), value: count('DRAFT'), icon: FileClock, tone: 'neutral' },
    {
      label: t('kpi.notYetOrdered'),
      value: data.notYetOrdered,
      icon: AlertCircle,
      tone: data.notYetOrdered > 0 ? 'warning' : 'success',
    },
    {
      label: t('kpi.crateVerifications'),
      value: data.pendingCrateVerifications,
      icon: PackageCheck,
      tone: data.pendingCrateVerifications > 0 ? 'warning' : 'neutral',
    },
    {
      label: t('kpi.orderValue'),
      value: <Money value={data.orderValue} />,
      icon: IndianRupee,
      tone: 'info',
      wide: true,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="orders-heading" className="flex flex-col gap-3">
        <h2 id="orders-heading" className="flex items-center gap-2 text-subheading text-text">
          <span
            className="h-5 w-1.5 rounded-full bg-gradient-to-b from-primary-accent to-primary"
            aria-hidden
          />
          {data.cycleCode ? t('ordersFor', { cycle: data.cycleCode }) : t('ordersAllCycles')}
        </h2>
        <div ref={staggerChildren} className="grid grid-cols-2 gap-3 xl:grid-cols-3">
          {kpis.map((k) => (
            <StatCard
              key={k.label}
              label={k.label}
              value={k.value}
              icon={k.icon}
              tone={k.tone}
              className={k.wide ? 'col-span-2 xl:col-span-1' : undefined}
            />
          ))}
        </div>
      </section>

      <section aria-labelledby="parties-heading" className="flex flex-col gap-3">
        <h2 id="parties-heading" className="flex items-center gap-2 text-subheading text-text">
          <span
            className="h-5 w-1.5 rounded-full bg-gradient-to-b from-primary-accent to-primary"
            aria-hidden
          />
          {t('parties')}
        </h2>
        <div ref={staggerChildren} className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <StatCard
            label={t('kpi.distributorsActive')}
            value={data.distributors.active}
            icon={ICONS.distributors}
            tone="success"
          />
          <StatCard
            label={t('kpi.distributorsTotal')}
            value={data.distributors.total}
            icon={ICONS.distributors}
            tone="neutral"
          />
          <Link to="registrations" className="rounded-md focus-visible:outline-2">
            <StatCard
              label={t('kpi.pendingApproval')}
              value={data.distributors.pendingApproval}
              icon={FileClock}
              tone={data.distributors.pendingApproval > 0 ? 'warning' : 'neutral'}
              className="h-full transition-shadow hover:shadow-sm"
            />
          </Link>
          <StatCard
            label={t('kpi.retailers')}
            value={t('kpi.retailersValue', {
              active: formatNumber(data.retailers.active, lang),
              total: formatNumber(data.retailers.total, lang),
            })}
            icon={ICONS.retailers}
            tone="info"
          />
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        <TrendCard data={data} lang={lang} />
        <DemandCard data={data} lang={lang} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <RankCard
          title={t('top.title')}
          rows={data.topDistributors}
          empty={t('top.empty')}
          accent="fresh"
        />
        <RankCard
          title={t('bottom.title')}
          rows={data.bottomDistributors}
          empty={t('top.empty')}
          accent="warning"
        />
      </div>
    </div>
  );
}

function ChartTooltip({
  active,
  payload,
  label,
  format,
}: {
  active?: boolean;
  payload?: { value?: number | string }[];
  label?: string | number;
  format: (value: number, label: string) => { title: string; value: string };
}) {
  if (!active || !payload?.length) return null;
  const f = format(Number(payload[0]!.value), String(label));
  return (
    <div className="rounded-md border border-border bg-surface px-3 py-2 text-label shadow-md">
      <p className="text-text-muted">{f.title}</p>
      <p className="font-semibold text-text tabular">{f.value}</p>
    </div>
  );
}

function TrendCard({ data, lang }: { data: AdminDashboard; lang: Language }) {
  const { t } = useTranslation('dashboard');
  const [measure, setMeasure] = useState<'orders' | 'value'>('orders');
  const rows = data.trend.map((d) => ({ date: d.date, orders: d.orders, value: Number(d.value) }));
  const fmt = (v: number) =>
    measure === 'orders' ? formatNumber(v, lang) : formatMoney(String(v), lang, { compact: true });
  return (
    <Card className={tintedCard('primary')}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{t('trend.title')}</CardTitle>
        <Tabs value={measure} onValueChange={(v) => setMeasure(v as 'orders' | 'value')}>
          <TabsList>
            <TabsTrigger value="orders">{t('trend.orders')}</TabsTrigger>
            <TabsTrigger value="value">{t('trend.value')}</TabsTrigger>
          </TabsList>
        </Tabs>
      </CardHeader>
      <CardContent>
        <div className="h-64" role="img" aria-label={t('trend.aria')}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis
                dataKey="date"
                tick={{ fill: AXIS, fontSize: 12 }}
                tickLine={false}
                axisLine={{ stroke: GRID }}
                minTickGap={24}
                tickFormatter={(d: string) => formatBusinessDate(d, lang).replace(/\s\d{4}$/, '')}
              />
              <YAxis
                tick={{ fill: AXIS, fontSize: 12 }}
                tickLine={false}
                axisLine={false}
                width={56}
                tickFormatter={fmt}
              />
              <Tooltip
                cursor={{ stroke: AXIS, strokeDasharray: '3 3' }}
                content={
                  <ChartTooltip
                    format={(v, label) => ({
                      title: formatBusinessDate(label, lang, 'long'),
                      value:
                        measure === 'orders'
                          ? t('trend.ordersValue', { count: v, n: formatNumber(v, lang) })
                          : formatMoney(String(v), lang),
                    })}
                  />
                }
              />
              <Line
                type="monotone"
                dataKey={measure}
                stroke={SERIES}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 5, stroke: 'var(--color-surface)', strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}

function DemandCard({ data, lang }: { data: AdminDashboard; lang: Language }) {
  const { t } = useTranslation('dashboard');
  const rows = data.demandByProduct.slice(0, 10);
  // Narrow screens give the bars more room and let long names truncate.
  const narrow = typeof window !== 'undefined' && window.innerWidth < 640;
  return (
    <Card className={tintedCard('fresh')}>
      <CardHeader className="flex-col items-start gap-1">
        <CardTitle>{t('demand.title')}</CardTitle>
        <p className="text-sm text-text-muted">{t('demand.hint')}</p>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="py-12 text-center text-sm text-text-muted">{t('demand.empty')}</p>
        ) : (
          <div style={{ height: rows.length * 32 + 24 }} role="img" aria-label={t('demand.aria')}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={rows}
                layout="vertical"
                margin={{ top: 0, right: 16, bottom: 0, left: 0 }}
                barCategoryGap={6}
              >
                <CartesianGrid stroke={GRID} horizontal={false} />
                <XAxis
                  type="number"
                  tick={{ fill: AXIS, fontSize: 12 }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v: number) => formatNumber(v, lang)}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={narrow ? 112 : 190}
                  tick={{ fill: AXIS, fontSize: 12 }}
                  tickLine={false}
                  axisLine={{ stroke: GRID }}
                />
                <Tooltip
                  cursor={{ fill: 'var(--color-primary-soft)' }}
                  content={
                    <ChartTooltip
                      format={(v, label) => ({
                        title: label,
                        value: t('demand.units', { n: formatNumber(v, lang) }),
                      })}
                    />
                  }
                />
                <Bar
                  dataKey="quantity"
                  fill={SERIES}
                  radius={[0, 4, 4, 0]}
                  maxBarSize={20}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Panel style matching the stat cards: a soft wash of the tone and an even,
 * lightly tinted border, so the rounded corners stay clean.
 */
function tintedCard(tone: 'primary' | 'fresh' | 'warning'): string {
  return cn(
    'bg-gradient-to-br to-surface to-60%',
    tone === 'primary' && 'border-primary/20 from-primary-soft',
    tone === 'fresh' && 'border-fresh/30 from-success-soft',
    tone === 'warning' && 'border-warning/30 from-warning-soft',
  );
}

function RankCard({
  title,
  rows,
  empty,
  accent,
}: {
  title: string;
  rows: AdminDashboard['topDistributors'];
  empty: string;
  accent: 'fresh' | 'warning';
}) {
  const max = Math.max(...rows.map((r) => Number(r.value)), 1);
  return (
    <Card className={tintedCard(accent)}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-text-muted">{empty}</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {rows.map((r, i) => (
              <li key={r.id} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate">
                    <span className="mr-2 text-text-muted tabular">
                      <NumberText value={i + 1} />
                    </span>
                    {r.name}
                  </span>
                  <Money value={r.value} className="font-semibold" />
                </div>
                <div className="h-1.5 rounded-full bg-surface-muted" aria-hidden>
                  <div
                    className={cn(
                      'h-full rounded-full',
                      accent === 'fresh' ? 'bg-fresh' : 'bg-warning',
                    )}
                    style={{ width: `${(Number(r.value) / max) * 100}%` }}
                  />
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <Skeleton className="h-80" />
        <Skeleton className="h-80" />
      </div>
    </div>
  );
}

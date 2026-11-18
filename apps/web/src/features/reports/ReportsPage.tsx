import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TbArrowDownLeft as ArrowDownLeft,
  TbArrowUpRight as ArrowUpRight,
  TbChartBar as BarChart3,
  TbCircleX as CircleX,
  TbClipboardList as ClipboardList,
  TbHourglass as Hourglass,
  TbCurrencyRupee as IndianRupee,
  TbPackageImport as PackageCheck,
  TbPackageOff as PackageMinus,
  TbPercentage as Percent,
  TbTrendingUp as TrendingUp,
  TbBox as Boxes,
  TbCalendar as CalendarDays,
  TbDownload as Download,
  TbFileSpreadsheet as FileSpreadsheet,
  TbFileText as FileText,
  TbFilter as Filter,
  TbMapPin as MapPin,
  TbPackage as Package,
  TbArrowBackUp as RotateCcw,
  TbBuildingStore as Store,
  TbTruck as Truck,
  TbUser as UserRound,
  TbTruckDelivery as TruckDelivery,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useSearchParams } from 'react-router';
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
import { toast } from 'sonner';
import type {
  ExportJob,
  ReportCode,
  ReportFilter,
  ReportResult,
  ReportValueKind,
} from '@dms/contracts';
import { addDays, businessDateOf, type BusinessDate, type Language } from '@dms/domain';
import { formatBusinessDate, formatMoney, formatNumber, formatTime, localized } from '@dms/i18n';
import { StatCard } from '@/components/common/cards';
import { DatePicker } from '@/components/common/date-picker';
import { TimeText } from '@/components/common/format';
import { SearchSelect } from '@/components/common/search-select';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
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
import { catalogueAdmin, downloadFile, masters, reports, retailersAdmin } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useAuth, usePermission } from '@/stores/auth';
import { ICONS } from '@/lib/icons';

type FilterKey = 'cycle' | 'route' | 'distributor' | 'category' | 'product' | 'status' | 'retailer';

interface ReportDef {
  code: ReportCode;
  group: 'orders' | 'crates';
  icon: IconType;
  /** Filters offered; route and distributor are shown to staff only. */
  filters: FilterKey[];
  /** 'range' (from and to), 'asOf' (one date) or 'none' (a list as of today). */
  dates: 'range' | 'asOf' | 'none';
  defaultRange: 'today' | 'last7' | 'thisMonth';
  staffOnly?: boolean;
}

/** FR-RPT-01..10. Order follows how often the dairy looks at each one. */
const REPORTS: ReportDef[] = [
  {
    code: 'daily-orders',
    group: 'orders',
    icon: CalendarDays,
    filters: ['cycle', 'route', 'distributor', 'category', 'product', 'status'],
    dates: 'range',
    defaultRange: 'today',
  },
  {
    code: 'cycle-summary',
    group: 'orders',
    icon: BarChart3,
    filters: ['cycle', 'route', 'distributor', 'category', 'product'],
    dates: 'range',
    defaultRange: 'today',
  },
  {
    code: 'monthly-orders',
    group: 'orders',
    icon: BarChart3,
    filters: ['cycle', 'route', 'distributor', 'category', 'product'],
    dates: 'range',
    defaultRange: 'thisMonth',
  },
  {
    code: 'product-wise',
    group: 'orders',
    icon: Package,
    filters: ['cycle', 'route', 'distributor', 'category'],
    dates: 'range',
    defaultRange: 'last7',
  },
  {
    code: 'distributor-wise',
    group: 'orders',
    icon: ICONS.distributors,
    filters: ['cycle', 'route', 'category', 'product'],
    dates: 'range',
    defaultRange: 'last7',
  },
  {
    code: 'route-wise',
    group: 'orders',
    icon: ICONS.routes,
    filters: ['cycle', 'category', 'product'],
    dates: 'range',
    defaultRange: 'last7',
    staffOnly: true,
  },
  {
    code: 'delivery',
    group: 'orders',
    icon: TruckDelivery,
    filters: ['cycle', 'route', 'distributor'],
    dates: 'range',
    defaultRange: 'last7',
    staffOnly: true,
  },
  {
    code: 'cancelled-orders',
    group: 'orders',
    icon: RotateCcw,
    filters: ['cycle', 'route', 'distributor'],
    dates: 'range',
    defaultRange: 'last7',
  },
  {
    code: 'distributor-performance',
    group: 'orders',
    icon: ICONS.distributors,
    filters: ['cycle', 'route', 'distributor'],
    dates: 'range',
    defaultRange: 'thisMonth',
    staffOnly: true,
  },
  {
    code: 'crate-movements',
    group: 'crates',
    icon: Boxes,
    filters: ['route', 'distributor', 'retailer'],
    dates: 'range',
    defaultRange: 'last7',
  },
  {
    code: 'crate-balances',
    group: 'crates',
    icon: Boxes,
    filters: ['route', 'distributor', 'retailer'],
    dates: 'asOf',
    defaultRange: 'today',
  },
];

const ALL = 'all';
const STAFF_ONLY_FILTERS: FilterKey[] = ['route', 'distributor'];
const ORDER_STATUSES = [
  'SUBMITTED',
  'CONFIRMED',
  'PROCESSING',
  'DISPATCHED',
  'DELIVERED',
  'CANCELLED',
  'REJECTED',
];
const PAGE = 50;

const SERIES = 'var(--color-chart1)';
const GRID = 'var(--color-border)';
const AXIS = 'var(--color-text-muted)';

type Range = { from: BusinessDate; to: BusinessDate };

function rangeFor(kind: 'today' | 'last7' | 'thisMonth' | 'lastMonth'): Range {
  const today = businessDateOf(new Date());
  if (kind === 'today') return { from: today, to: today };
  if (kind === 'last7') return { from: addDays(today, -6), to: today };
  const first = `${today.slice(0, 8)}01` as BusinessDate;
  if (kind === 'thisMonth') return { from: first, to: today };
  const lastOfPrev = addDays(first, -1);
  return { from: `${lastOfPrev.slice(0, 8)}01` as BusinessDate, to: lastOfPrev };
}

/** Reads a value in the reader's language and format. */
function useFormatter() {
  const { t } = useTranslation('reports');
  const lang = useLanguage();
  return (
    key: string,
    kind: ReportValueKind,
    row: Record<string, unknown> | null,
    value: unknown,
  ): string => {
    if (value === null || value === undefined || value === '') return '—';
    const hi = row && lang === 'hi' ? row[`${key}_hi`] : undefined;
    if (typeof hi === 'string' && hi) return hi;
    switch (kind) {
      case 'money':
        return formatMoney(String(value), lang);
      case 'number':
        return formatNumber(Number(value), lang);
      case 'percent':
        return `${formatNumber(Number(value), lang)}%`;
      case 'date':
        return formatBusinessDate(String(value), lang);
      case 'status':
        return t(`codes.${key}.${String(value)}`, { defaultValue: String(value) });
      default:
        return String(value);
    }
  };
}

/** Reports for staff (all, within their routes) and distributors (their own data). */
export function ReportsPage() {
  const { t } = useTranslation(['reports', 'common']);
  const lang = useLanguage();
  const portal = useLocation().pathname.startsWith('/app');
  const isStaff = useAuth((s) => s.principal?.userType === 'STAFF');
  const canExport = usePermission('reports.export');
  const [params, setParams] = useSearchParams();
  const available = REPORTS.filter((r) => isStaff || !r.staffOnly);
  const def = available.find((r) => r.code === params.get('report')) ?? available[0]!;
  const defaults = rangeFor(def.defaultRange);
  const from = (params.get('from') ?? defaults.from) as BusinessDate;
  const to = (params.get('to') ?? defaults.to) as BusinessDate;
  const value = (k: FilterKey) => params.get(k) ?? ALL;
  const shown = def.filters.filter((f) => isStaff || !STAFF_ONLY_FILTERS.includes(f));
  const datesApply = def.dates !== 'none' && !(def.code === 'distributor-wise' && !isStaff);

  const setParam = (changes: Record<string, string | null>) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(changes)) {
          if (v === null || v === ALL) next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true },
    );

  const filters: ReportFilter = {
    dateFrom: def.dates === 'asOf' ? to : from,
    dateTo: to,
    deliveryCycle: shown.includes('cycle') && value('cycle') !== ALL ? value('cycle') : undefined,
    routeId: num(shown, 'route', value('route')),
    distributorId: num(shown, 'distributor', value('distributor')),
    categoryId: num(shown, 'category', value('category')),
    productId: num(shown, 'product', value('product')),
    retailerId: num(shown, 'retailer', value('retailer')),
    status:
      shown.includes('status') && value('status') !== ALL
        ? (value('status') as ReportFilter['status'])
        : undefined,
  };

  const result = useQuery({
    queryKey: ['reports', def.code, filters],
    queryFn: ({ signal }) => reports.run(def.code, filters, signal),
    placeholderData: keepPreviousData,
    enabled: from <= to,
  });

  const title = (code: ReportCode) =>
    portal ? t([`portalTitles.${code}`, `titles.${code}`]) : t(`titles.${code}`);
  const about = (code: ReportCode) =>
    portal ? t([`portalAbout.${code}`, `about.${code}`]) : t(`about.${code}`);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('title')} description={t('description')} />
      <div className="grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <ReportPicker
          reports={available}
          current={def.code}
          title={title}
          onPick={(code) => setParams({ report: code }, { replace: true })}
        />
        <div className="flex min-w-0 flex-col gap-5">
          <Card className="overflow-hidden border-primary/20 p-0 shadow-sm">
            {/* Title bar: which report, what it shows, and the downloads. */}
            <div className="flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-primary-soft via-primary-soft/60 to-surface px-5 py-4">
              <div className="flex min-w-0 items-center gap-3.5">
                <span
                  className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary-accent to-primary text-text-on-primary shadow-sm"
                  aria-hidden
                >
                  <def.icon className="size-5" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-subheading text-text">{title(def.code)}</h2>
                  <p className="mt-0.5 text-sm text-text-muted">{about(def.code)}</p>
                </div>
              </div>
              {canExport ? (
                <ExportButtons code={def.code} filters={filters} disabled={!result.data} />
              ) : null}
            </div>
            <div className="flex flex-col gap-5 border-t border-primary/15 px-5 py-5">
              <ControlSection icon={CalendarDays} label={t('filters.dates')}>
                {datesApply ? (
                  <DateControls
                    mode={def.dates === 'asOf' ? 'asOf' : 'range'}
                    from={from}
                    to={to}
                    onChange={(r) => setParam({ from: r.from, to: r.to })}
                  />
                ) : (
                  <p className="text-sm text-text-muted">{t('filters.noDates')}</p>
                )}
              </ControlSection>
              {shown.length > 0 && !(def.code === 'distributor-wise' && !isStaff) ? (
                <ControlSection icon={Filter} label={t('filters.label')}>
                  <FilterControls
                    shown={shown}
                    value={value}
                    onChange={(k, v) =>
                      setParam({ [k]: v, ...(k === 'category' ? { product: null } : {}) })
                    }
                    isStaff={isStaff}
                    categoryId={filters.categoryId}
                  />
                </ControlSection>
              ) : null}
            </div>
          </Card>
          {from > to ? (
            <p role="alert" className="text-sm text-danger-text">
              {t('validation:dateRange')}
            </p>
          ) : result.isError ? (
            <ErrorState onRetry={() => void result.refetch()} />
          ) : !result.data ? (
            <ReportSkeleton />
          ) : (
            <ReportBody report={result.data} lang={lang} stale={result.isFetching} />
          )}
        </div>
      </div>
      {/* The table gets the full page width, so every column fits without wrapping. */}
      {from <= to && result.data ? (
        <div className={cn('transition-opacity', result.isFetching && 'opacity-60')}>
          <ReportTable key={`${def.code}-${result.data.generatedAt}`} report={result.data} />
        </div>
      ) : null}
      {canExport ? <RecentExports /> : null}
    </div>
  );
}

/** A labelled block inside the controls card (Dates, Filters). */
function ControlSection({
  icon: Icon,
  label,
  children,
}: {
  icon: IconType;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2.5" aria-label={label}>
      <h3 className="flex items-center gap-1.5 text-caption font-bold uppercase tracking-wider text-primary-text">
        <Icon className="size-3.5" aria-hidden />
        {label}
      </h3>
      {children}
    </section>
  );
}

function num(shown: FilterKey[], key: FilterKey, v: string) {
  return shown.includes(key) && v !== ALL ? Number(v) : undefined;
}

function ReportPicker({
  reports: list,
  current,
  title,
  onPick,
}: {
  reports: ReportDef[];
  current: ReportCode;
  title: (c: ReportCode) => string;
  onPick: (c: ReportCode) => void;
}) {
  const { t } = useTranslation('reports');
  return (
    <>
      {/* Phones and tablets: a searchable list at the top. */}
      <div className="lg:hidden">
        <SearchSelect
          variant="tinted"
          icon={BarChart3}
          aria-label={t('choose')}
          value={current}
          options={list.map((r) => ({
            value: r.code,
            label: title(r.code),
            hint: t(`groups.${r.group}`),
          }))}
          onChange={(v) => onPick(v as ReportCode)}
        />
      </div>
      <nav aria-label={t('choose')} className="hidden lg:block">
        <Card className="sticky top-20 flex flex-col gap-4 border-primary/20 bg-primary-soft p-3 shadow-sm">
          {(['orders', 'crates'] as const).map((g) => (
            <div key={g} className="flex flex-col gap-1">
              <p className="mb-1 flex items-center gap-2 rounded-lg bg-primary-soft-hover px-2.5 py-1.5 text-caption font-bold uppercase tracking-wider text-primary-text">
                {g === 'orders' ? (
                  <ClipboardList className="size-3.5" aria-hidden />
                ) : (
                  <Boxes className="size-3.5" aria-hidden />
                )}
                {t(`groups.${g}`)}
              </p>
              {list
                .filter((r) => r.group === g)
                .map((r) => {
                  const Icon = r.icon;
                  const active = r.code === current;
                  return (
                    <button
                      key={r.code}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => onPick(r.code)}
                      className={cn(
                        'flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm font-semibold transition-colors',
                        active
                          ? 'bg-gradient-to-r from-primary to-primary-hover text-text-on-primary shadow-sm'
                          : 'text-text-neutral hover:bg-surface hover:text-primary-text hover:shadow-sm',
                      )}
                    >
                      <span
                        className={cn(
                          'flex size-7 shrink-0 items-center justify-center rounded-md',
                          active
                            ? 'bg-surface/20'
                            : 'bg-surface text-primary ring-1 ring-primary/15',
                        )}
                        aria-hidden
                      >
                        <Icon className="size-4" />
                      </span>
                      {title(r.code)}
                    </button>
                  );
                })}
            </div>
          ))}
        </Card>
      </nav>
    </>
  );
}

function DateControls({
  mode,
  from,
  to,
  onChange,
}: {
  mode: 'range' | 'asOf';
  from: BusinessDate;
  to: BusinessDate;
  onChange: (r: Range) => void;
}) {
  const { t } = useTranslation('reports');
  const today = businessDateOf(new Date());
  if (mode === 'asOf') {
    return (
      <DatePicker
        variant="tinted"
        label={t('filters.asOf')}
        aria-label={t('filters.asOf')}
        className="w-full sm:w-60"
        max={today}
        value={to}
        onChange={(v) => v && onChange({ from: v as BusinessDate, to: v as BusinessDate })}
      />
    );
  }
  const quick = (['today', 'last7', 'thisMonth', 'lastMonth'] as const).map((k) => ({
    k,
    r: rangeFor(k),
  }));
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <DatePicker
        variant="tinted"
        label={t('filters.from')}
        aria-label={t('filters.from')}
        className="w-full"
        max={today}
        value={from}
        onChange={(v) => v && onChange({ from: v as BusinessDate, to })}
      />
      <DatePicker
        variant="tinted"
        label={t('filters.to')}
        aria-label={t('filters.to')}
        className="w-full"
        min={from}
        value={to}
        onChange={(v) => v && onChange({ from, to: v as BusinessDate })}
      />
      {/* One segmented control, the same height as the date boxes beside it. */}
      <div
        role="group"
        aria-label={t('ranges.label')}
        className="grid min-h-11 grid-cols-2 gap-1 rounded-xl bg-surface p-1 shadow-sm ring-1 ring-primary/20 sm:col-span-2 sm:grid-cols-4"
      >
        {quick.map(({ k, r }) => {
          const active = r.from === from && r.to === to;
          return (
            <button
              key={k}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(r)}
              className={cn(
                'flex items-center justify-center whitespace-nowrap rounded-lg px-3.5 py-1.5 text-label font-semibold transition-colors',
                active
                  ? 'bg-gradient-to-r from-primary to-primary-hover text-text-on-primary shadow-sm'
                  : 'text-primary-text hover:bg-primary-soft',
              )}
            >
              {t(`ranges.${k}`)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function FilterControls({
  shown,
  value,
  onChange,
  isStaff,
  categoryId,
}: {
  shown: FilterKey[];
  value: (k: FilterKey) => string;
  onChange: (k: FilterKey, v: string) => void;
  isStaff: boolean;
  categoryId: number | undefined;
}) {
  const { t } = useTranslation(['reports', 'common']);
  const lang = useLanguage();
  const wants = (k: FilterKey) => shown.includes(k);
  const routes = useQuery({
    queryKey: ['masters', 'routes'],
    queryFn: ({ signal }) => masters.routes.list(signal),
    enabled: isStaff && wants('route'),
  });
  const distributorOptions = useQuery({
    queryKey: ['distributors', 'options'],
    queryFn: ({ signal }) => catalogueAdmin.distributorOptions(signal),
    enabled: isStaff && wants('distributor'),
  });
  const products = useQuery({
    queryKey: ['products', 'report-options'],
    queryFn: ({ signal }) => catalogueAdmin.products({ page: 1, pageSize: 100 }, signal),
    enabled: wants('category') || wants('product'),
  });
  const retailers = useQuery({
    queryKey: ['retailers', 'report-options'],
    queryFn: ({ signal }) => retailersAdmin.list({ page: 1, pageSize: 100 }, signal),
    enabled: wants('retailer'),
  });
  const productRows = products.data?.data ?? [];
  const categories = [...new Map(productRows.map((p) => [p.categoryId, p.categoryName])).entries()];

  const options: Record<
    FilterKey,
    {
      label: string;
      icon: IconType;
      all: string;
      items: { value: string; label: string; hint?: string }[];
    }
  > = {
    cycle: {
      label: t('filters.cycle'),
      icon: CalendarDays,
      all: t('filters.allCycles'),
      items: ['AM'].map((c) => ({ value: c, label: t(`codes.cycle.${c}`) })),
    },
    route: {
      label: t('filters.route'),
      icon: ICONS.routes,
      all: t('filters.allRoutes'),
      items: (routes.data ?? []).map((x) => ({
        value: String(x.id),
        label: localized(x.nameEn, x.nameHi, lang),
        hint: x.code,
      })),
    },
    distributor: {
      label: t('filters.distributor'),
      icon: ICONS.distributors,
      all: t('filters.allDistributors'),
      items: (distributorOptions.data ?? []).map((d) => ({
        value: String(d.id),
        label: d.firmName,
        hint: d.code ?? undefined,
      })),
    },
    category: {
      label: t('filters.category'),
      icon: ICONS.categories,
      all: t('filters.allCategories'),
      items: categories.map(([id, name]) => ({ value: String(id), label: name })),
    },
    product: {
      label: t('filters.product'),
      icon: ICONS.products,
      all: t('filters.allProducts'),
      items: productRows
        .filter((p) => !categoryId || p.categoryId === categoryId)
        .map((p) => ({
          value: String(p.id),
          label: localized(p.nameEn, p.nameHi, lang),
          hint: p.sku,
        })),
    },
    status: {
      label: t('filters.status'),
      icon: Filter,
      all: t('filters.allStatuses'),
      items: ORDER_STATUSES.map((s) => ({ value: s, label: t(`codes.status.${s}`) })),
    },
    retailer: {
      label: t('filters.retailer'),
      icon: ICONS.retailers,
      all: t('filters.allRetailers'),
      items: (retailers.data?.data ?? []).map((r) => ({
        value: String(r.id),
        label: r.shopName,
        hint: r.code,
      })),
    },
  };
  const active = shown.some((k) => value(k) !== ALL);

  return (
    <div className="flex flex-col gap-2">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((k) => {
          const o = options[k];
          return (
            <SearchSelect
              key={k}
              variant="tinted"
              icon={o.icon}
              aria-label={o.label}
              className="w-full"
              value={value(k)}
              options={[{ value: ALL, label: o.all }, ...o.items]}
              onChange={(v) => onChange(k, v)}
            />
          );
        })}
      </div>
      {active ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-end"
          onClick={() => shown.forEach((k) => onChange(k, ALL))}
        >
          <RotateCcw aria-hidden />
          {t('filters.reset')}
        </Button>
      ) : null}
    </div>
  );
}

function ReportBody({
  report,
  lang,
  stale,
}: {
  report: ReportResult;
  lang: Language;
  stale: boolean;
}) {
  const { t } = useTranslation('reports');
  const fmt = useFormatter();
  return (
    <div
      className={cn('flex flex-col gap-5 transition-opacity', stale && 'opacity-60')}
      aria-busy={stale}
    >
      {report.summary.length > 0 ? (
        // Same card as the dashboard, one colour throughout; the icon tells the figures apart.
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
          {report.summary.map((s) => (
            <StatCard
              key={s.key}
              tone="info"
              icon={SUMMARY_ICONS[s.key] ?? BarChart3}
              label={t(`summary.${s.key}`)}
              value={`${s.kind === 'percent' && Number(s.value) > 0 ? '+' : ''}${fmt(s.key, s.kind, null, s.value)}`}
            />
          ))}
        </div>
      ) : null}
      {report.chart && report.rows.length > 0 ? (
        <ReportChart chart={report.chart} lang={lang} />
      ) : null}
    </div>
  );
}

const SUMMARY_ICONS: Record<string, IconType> = {
  orders: ClipboardList,
  placedValue: IndianRupee,
  value: IndianRupee,
  valueLost: IndianRupee,
  averagePerDay: IndianRupee,
  changeVsPrevious: TrendingUp,
  distributorsOrdered: UserRound,
  distributors: UserRound,
  neverOrdered: UserRound,
  averageRegularity: Percent,
  cancelledOrRejected: CircleX,
  cancelled: CircleX,
  rejected: CircleX,
  cancellations: CircleX,
  units: Package,
  products: Package,
  routes: MapPin,
  retailers: Store,
  activeRetailers: Store,
  withLocation: MapPin,
  retailersHolding: Store,
  dispatched: Truck,
  delivered: PackageCheck,
  shortUnits: PackageMinus,
  shortOrders: PackageMinus,
  cratesHeld: Boxes,
  withRetailers: Boxes,
  withDistributors: Boxes,
  issuedToRetailers: ArrowUpRight,
  returnedByRetailers: ArrowDownLeft,
  receivedFromDairy: ArrowDownLeft,
  returnedToDairy: ArrowUpRight,
  oldestDays: Hourglass,
};

function ReportChart({
  chart,
  lang,
}: {
  chart: NonNullable<ReportResult['chart']>;
  lang: Language;
}) {
  const { t } = useTranslation('reports');
  const fmt = useFormatter();
  const [measure, setMeasure] = useState(chart.yKeys[0]!);
  const y = chart.yKeys.includes(measure) ? measure : chart.yKeys[0]!;
  const yKind: ReportValueKind =
    y === 'value' ? 'money' : y === 'regularity' ? 'percent' : 'number';
  const xKind = chart.xKind ?? 'text';
  const rows = useMemo(
    () => chart.rows.map((r) => ({ ...r, __x: fmt(chart.xKey, xKind, r, r[chart.xKey]) })),
    [chart, xKind, fmt],
  );
  const measureName = t(`columns.${y}`);
  const byName = t(`columns.${chart.xKey}`);
  const tick = (v: number) =>
    yKind === 'money'
      ? formatMoney(String(v), lang, { compact: true })
      : yKind === 'percent'
        ? `${formatNumber(v, lang)}%`
        : formatNumber(v, lang);
  const horizontal = chart.kind === 'bar' && chart.rows.length > 4;
  const narrow = typeof window !== 'undefined' && window.innerWidth < 640;

  return (
    <Card className="border-primary/15 bg-gradient-to-br from-primary-soft/60 to-surface to-50%">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>
          {t('chart.title', { measure: measureName, by: byName.toLowerCase() })}
        </CardTitle>
        {chart.yKeys.length > 1 ? (
          <Tabs value={y} onValueChange={setMeasure}>
            <TabsList aria-label={t('chart.measure')}>
              {chart.yKeys.map((k) => (
                <TabsTrigger key={k} value={k}>
                  {t(`columns.${k}`)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        ) : null}
      </CardHeader>
      <CardContent>
        <div
          role="img"
          aria-label={t('chart.aria', { measure: measureName, by: byName.toLowerCase() })}
          style={{ height: horizontal ? rows.length * 34 + 32 : 260 }}
        >
          <ResponsiveContainer width="100%" height="100%">
            {chart.kind === 'line' ? (
              <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis
                  dataKey="__x"
                  tick={{ fill: AXIS, fontSize: 12 }}
                  tickLine={false}
                  axisLine={{ stroke: GRID }}
                  minTickGap={24}
                  tickFormatter={(v: string) => v.replace(/\s\d{4}$/, '')}
                />
                <YAxis
                  tick={{ fill: AXIS, fontSize: 12 }}
                  tickLine={false}
                  axisLine={false}
                  width={60}
                  tickFormatter={tick}
                  allowDecimals={yKind !== 'number'}
                />
                <Tooltip
                  cursor={{ stroke: AXIS, strokeDasharray: '3 3' }}
                  content={<ChartTip format={(v) => fmt(y, yKind, null, v)} />}
                />
                <Line
                  type="monotone"
                  dataKey={y}
                  stroke={SERIES}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 5, stroke: 'var(--color-surface)', strokeWidth: 2 }}
                  isAnimationActive={false}
                />
              </LineChart>
            ) : horizontal ? (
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
                  tickFormatter={tick}
                  allowDecimals={yKind !== 'number'}
                />
                <YAxis
                  type="category"
                  dataKey="__x"
                  width={narrow ? 112 : 190}
                  tick={{ fill: AXIS, fontSize: 12 }}
                  tickLine={false}
                  axisLine={{ stroke: GRID }}
                />
                <Tooltip
                  cursor={{ fill: 'var(--color-primary-soft)' }}
                  content={<ChartTip format={(v) => fmt(y, yKind, null, v)} />}
                />
                <Bar
                  dataKey={y}
                  fill={SERIES}
                  radius={[0, 4, 4, 0]}
                  maxBarSize={20}
                  isAnimationActive={false}
                />
              </BarChart>
            ) : (
              <BarChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis
                  dataKey="__x"
                  tick={{ fill: AXIS, fontSize: 12 }}
                  tickLine={false}
                  axisLine={{ stroke: GRID }}
                />
                <YAxis
                  tick={{ fill: AXIS, fontSize: 12 }}
                  tickLine={false}
                  axisLine={false}
                  width={60}
                  tickFormatter={tick}
                  allowDecimals={yKind !== 'number'}
                />
                <Tooltip
                  cursor={{ fill: 'var(--color-primary-soft)' }}
                  content={<ChartTip format={(v) => fmt(y, yKind, null, v)} />}
                />
                <Bar
                  dataKey={y}
                  fill={SERIES}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={48}
                  isAnimationActive={false}
                />
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}

function ChartTip({
  active,
  payload,
  label,
  format,
}: {
  active?: boolean;
  payload?: { value?: number | string }[];
  label?: string | number;
  format: (v: number) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-border bg-surface px-3 py-2 text-label shadow-md">
      <p className="text-text-muted">{String(label)}</p>
      <p className="font-semibold text-text tabular">{format(Number(payload[0]!.value))}</p>
    </div>
  );
}

function ReportTable({ report }: { report: ReportResult }) {
  const { t } = useTranslation('reports');
  const lang = useLanguage();
  const fmt = useFormatter();
  const [limit, setLimit] = useState(PAGE);
  const rows = report.rows.slice(0, limit);
  const numeric = (k: ReportValueKind) => k === 'number' || k === 'money' || k === 'percent';
  return (
    <Card className="overflow-hidden border-primary/20 p-0 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-primary/15 bg-gradient-to-r from-primary-soft via-primary-soft/50 to-surface px-5 py-3.5">
        <h3 className="text-subheading">{t('table.title')}</h3>
        <p className="text-caption text-text-muted">
          {t('table.rows', { count: report.rows.length })} ·{' '}
          {t('table.generated', { time: formatTime(report.generatedAt, lang) })}
        </p>
      </div>
      {report.rows.length === 0 ? (
        <EmptyState icon={FileText} title={t('table.empty')} />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-max text-sm">
              <thead className="bg-surface-muted text-left text-label text-text-neutral">
                <tr>
                  {report.columns.map((c) => (
                    <th
                      key={c.key}
                      scope="col"
                      className={cn(
                        'whitespace-nowrap px-3.5 py-2.5 font-semibold',
                        numeric(c.kind) && 'text-right',
                      )}
                    >
                      {t(`columns.${c.key}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r, i) => (
                  <tr key={i} className="hover:bg-primary-soft/40">
                    {report.columns.map((c) => (
                      <td
                        key={c.key}
                        className={cn(
                          'px-3.5 py-2.5',
                          'whitespace-nowrap',
                          numeric(c.kind) && 'text-right tabular',
                          c.key === 'reason' && 'max-w-xs truncate whitespace-normal',
                        )}
                      >
                        {fmt(c.key, c.kind, r, r[c.key])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {report.rows.length > limit ? (
            <div className="border-t border-border p-3 text-center">
              <Button variant="ghost" onClick={() => setLimit((n) => n + PAGE)}>
                {t('table.showMore', { count: Math.min(PAGE, report.rows.length - limit) })}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Card>
  );
}

function ExportButtons({
  code,
  filters,
  disabled,
}: {
  code: ReportCode;
  filters: ReportFilter;
  disabled: boolean;
}) {
  const { t } = useTranslation('reports');
  const queryClient = useQueryClient();
  const run = useMutation({
    mutationFn: (format: 'XLSX' | 'PDF') => reports.requestExport(code, format, filters),
    onSuccess: async (job) => {
      void queryClient.invalidateQueries({ queryKey: ['reports', 'exports'] });
      if (job.status === 'DONE' && job.downloadUrl) {
        await downloadFile(
          job.downloadUrl,
          `${code}.${job.format === 'XLSX' ? 'xlsx' : 'pdf'}`,
        ).catch(showApiError);
      } else {
        toast.info(t('export.background', { count: job.rowCount ?? 0 }));
      }
    },
    onError: showApiError,
  });
  return (
    <div role="group" aria-label={t('export.label')} className="flex gap-2">
      <Button
        size="sm"
        disabled={disabled}
        loading={run.isPending && run.variables === 'XLSX'}
        onClick={() => run.mutate('XLSX')}
      >
        <FileSpreadsheet aria-hidden />
        {t('export.excel')}
      </Button>
      <Button
        size="sm"
        disabled={disabled}
        loading={run.isPending && run.variables === 'PDF'}
        onClick={() => run.mutate('PDF')}
      >
        <FileText aria-hidden />
        {t('export.pdf')}
      </Button>
    </div>
  );
}

function RecentExports() {
  const { t } = useTranslation('reports');
  const jobs = useQuery({
    queryKey: ['reports', 'exports'],
    queryFn: ({ signal }) => reports.exports(signal),
    // Keep checking while something is still being prepared.
    refetchInterval: (q) =>
      q.state.data?.some((j) => j.status === 'RUNNING' || j.status === 'QUEUED') ? 3000 : false,
  });
  const list = jobs.data ?? [];
  if (list.length === 0) return null;
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-subheading">{t('export.recent')}</h3>
        <p className="text-caption text-text-muted">{t('export.validFor')}</p>
      </div>
      <ul className="divide-y divide-border">
        {list.slice(0, 5).map((j) => (
          <ExportRow key={j.id} job={j} />
        ))}
      </ul>
    </Card>
  );
}

function ExportRow({ job }: { job: ExportJob }) {
  const { t } = useTranslation('reports');
  const expired = job.expiresAt !== null && Date.parse(job.expiresAt) < Date.now();
  const ext = job.format === 'XLSX' ? 'xlsx' : 'pdf';
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2.5">
      <span className="flex min-w-0 items-center gap-2 text-sm">
        {job.format === 'XLSX' ? (
          <FileSpreadsheet className="size-4 shrink-0 text-fresh" aria-hidden />
        ) : (
          <FileText className="size-4 shrink-0 text-danger-text" aria-hidden />
        )}
        <span className="truncate font-semibold">{t(`titles.${job.reportCode}`)}</span>
        <span className="text-caption text-text-muted">
          <TimeText value={job.createdAt} withDate />
        </span>
      </span>
      {job.status === 'DONE' && job.downloadUrl && !expired ? (
        <Button
          size="sm"
          onClick={() =>
            void downloadFile(job.downloadUrl!, `${job.reportCode}.${ext}`).catch(showApiError)
          }
        >
          <Download aria-hidden />
          {t('export.again')}
        </Button>
      ) : (
        <span className="text-caption text-text-muted">
          {expired
            ? t('export.expired')
            : job.status === 'FAILED'
              ? t('export.failed')
              : t('export.running')}
        </span>
      )}
    </li>
  );
}

function ReportSkeleton() {
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
      <Skeleton className="h-64" />
      <Skeleton className="h-48" />
    </div>
  );
}

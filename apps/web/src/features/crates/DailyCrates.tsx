import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  TbArrowBarToDown as ArrowDownToLine,
  TbArrowBarUp as ArrowUpFromLine,
  TbBuildingStore as Store,
  TbCalendarStats as CalendarStats,
  TbTruck as Truck,
  TbTruckReturn as TruckReturn,
} from 'react-icons/tb';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CrateDailyRow } from '@dms/contracts';
import { addDays, businessDateOf } from '@dms/domain';
import { formatBusinessDate } from '@dms/i18n';
import { StatCard } from '@/components/common/cards';
import { DatePicker } from '@/components/common/date-picker';
import { FormField } from '@/components/common/forms';
import { NumberText } from '@/components/common/format';
import { SearchSelect } from '@/components/common/search-select';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { catalogueAdmin, crates } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useCrateTypes } from './shared';

const ALL = 'all';
type Range = 'week' | 'fortnight' | 'month';

function rangeOf(range: Range, today: string) {
  if (range === 'month') return { from: `${today.slice(0, 8)}01`, to: today };
  return { from: addDays(today, range === 'week' ? -6 : -13), to: today };
}

/** A count in a movement column: "+5" style colouring, "–" for none. */
function Qty({ value, tone }: { value: number; tone: 'in' | 'out' }) {
  if (value === 0) return <span className="text-text-disabled">–</span>;
  return (
    <span
      className={cn('font-semibold', tone === 'in' ? 'text-success-text' : 'text-primary-text')}
    >
      <NumberText value={value} />
    </span>
  );
}

function Signed({ value }: { value: number }) {
  if (value === 0) return <span className="text-text-disabled">–</span>;
  return (
    <span className="font-semibold tabular">
      {value > 0 ? '+' : '−'}
      <NumberText value={Math.abs(value)} />
    </span>
  );
}

/**
 * Day-by-day crate movement: what came from the dairy, went to shops, came
 * back from shops and went back to the dairy, with the balances at the end of
 * each day. Staff pick the distributor; distributors always see their own.
 */
export function DailyCrates({ staff = false }: { staff?: boolean }) {
  const { t } = useTranslation('crates');
  const lang = useLanguage();
  const today = businessDateOf(new Date());
  const types = useCrateTypes();
  const [range, setRange] = useState<Range | null>('week');
  const [from, setFrom] = useState(rangeOf('week', today).from);
  const [to, setTo] = useState(today);
  const [crateType, setCrateType] = useState(ALL);
  const [distributorId, setDistributorId] = useState('');
  const options = useQuery({
    queryKey: ['distributors', 'options'],
    queryFn: ({ signal }) => catalogueAdmin.distributorOptions(signal),
    enabled: staff,
  });

  const query = {
    dateFrom: from,
    dateTo: to,
    crateTypeId: crateType === ALL ? undefined : Number(crateType),
    distributorId: staff && distributorId ? Number(distributorId) : undefined,
  };
  const ready = from <= to && (!staff || !!distributorId);
  const daily = useQuery({
    queryKey: ['crates', 'daily', query],
    queryFn: ({ signal }) => crates.daily(query, signal),
    enabled: ready,
    placeholderData: keepPreviousData,
  });

  const pick = (r: Range) => {
    const next = rangeOf(r, today);
    setRange(r);
    setFrom(next.from);
    setTo(next.to);
  };
  const days = daily.data?.days ?? [];
  const total = (k: keyof CrateDailyRow) => days.reduce((s, d) => s + (d[k] as number), 0);
  const corrections = days.some((d) => d.adjustedWithYou || d.adjustedWithRetailers);
  const dayLabel = (d: string) => formatBusinessDate(d, lang, 'long');

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="flex flex-col gap-4 pt-4">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {staff ? (
              <FormField label={t('daily.distributor')} required>
                <SearchSelect
                  value={distributorId}
                  onChange={setDistributorId}
                  placeholder={t('daily.chooseDistributor')}
                  options={(options.data ?? []).map((d) => ({
                    value: String(d.id),
                    label: d.firmName,
                    hint: d.code,
                  }))}
                />
              </FormField>
            ) : null}
            <FormField label={t('daily.from')}>
              <DatePicker
                value={from}
                max={to}
                onChange={(v) => {
                  setFrom(v);
                  setRange(null);
                }}
              />
            </FormField>
            <FormField label={t('daily.to')}>
              <DatePicker
                value={to}
                min={from}
                max={today}
                onChange={(v) => {
                  setTo(v);
                  setRange(null);
                }}
              />
            </FormField>
            <FormField label={t('daily.crateType')}>
              <SearchSelect
                value={crateType}
                onChange={setCrateType}
                options={[
                  { value: ALL, label: t('daily.allTypes') },
                  ...(types.data ?? []).map((ct) => ({
                    value: String(ct.id),
                    label: lang === 'hi' ? (ct.nameHi ?? ct.nameEn) : ct.nameEn,
                  })),
                ]}
              />
            </FormField>
          </div>
          <div
            className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-surface-muted p-1"
            role="group"
            aria-label={t('daily.quick')}
          >
            {(['week', 'fortnight', 'month'] as const).map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={range === r}
                onClick={() => pick(r)}
                className={cn(
                  'h-10 rounded-md text-sm font-semibold transition-colors',
                  range === r
                    ? 'bg-primary text-text-on-primary shadow-xs'
                    : 'text-text-secondary hover:bg-surface hover:text-text',
                )}
              >
                {t(`daily.range.${r}`)}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {!ready ? (
        <Card>
          <EmptyState icon={CalendarStats} title={t('daily.pickDistributor')} />
        </Card>
      ) : daily.isError ? (
        <ErrorState onRetry={() => void daily.refetch()} />
      ) : daily.isPending ? (
        <Skeleton className="h-96" />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
            <StatCard
              label={t('daily.received')}
              value={total('receivedFromDairy')}
              icon={Truck}
              tone="success"
            />
            <StatCard
              label={t('daily.issued')}
              value={total('issuedToRetailers')}
              icon={ArrowUpFromLine}
              tone="info"
            />
            <StatCard
              label={t('daily.returned')}
              value={total('returnedByRetailers')}
              icon={ArrowDownToLine}
              tone="success"
            />
            <StatCard
              label={t('daily.toDairy')}
              value={total('returnedToDairy')}
              icon={TruckReturn}
              tone="info"
            />
          </div>

          <Card className="overflow-hidden">
            <CardHeader className="flex-wrap pb-3">
              <CardTitle>{t('daily.title')}</CardTitle>
              <p className="text-caption text-text-muted">
                {t('daily.opening', {
                  date: dayLabel(from),
                  you: daily.data.opening.withYou,
                  shops: daily.data.opening.withRetailers,
                })}
              </p>
            </CardHeader>
            {/* Laptops and tablets: one row per day. */}
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('daily.title')}</caption>
                <thead className="bg-surface-muted text-[0.75rem] font-bold tracking-[0.02em] text-text-secondary">
                  <tr className="border-y border-border">
                    <th scope="col" className="px-4 py-3 text-left">
                      {t('daily.date')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      {t('daily.received')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      {t('daily.issued')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      {t('daily.returned')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      {t('daily.toDairy')}
                    </th>
                    {corrections ? (
                      <th scope="col" className="px-4 py-3 text-right">
                        {t('daily.corrections')}
                      </th>
                    ) : null}
                    <th scope="col" className="border-l border-border px-4 py-3 text-right">
                      {t('daily.withYou')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      {t('daily.withRetailers')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {days.map((d) => (
                    <tr
                      key={d.date}
                      className={cn(
                        'border-b border-border-subtle last:border-0 hover:bg-surface-muted',
                        d.movements === 0 && 'text-text-muted',
                      )}
                    >
                      <th
                        scope="row"
                        className="whitespace-nowrap px-4 py-3 text-left font-semibold"
                      >
                        {dayLabel(d.date)}
                        {d.movements === 0 ? (
                          <span className="block text-caption font-normal text-text-muted">
                            {t('daily.noMovement')}
                          </span>
                        ) : null}
                      </th>
                      <td className="px-4 py-3 text-right tabular">
                        <Qty value={d.receivedFromDairy} tone="in" />
                      </td>
                      <td className="px-4 py-3 text-right tabular">
                        <Qty value={d.issuedToRetailers} tone="out" />
                      </td>
                      <td className="px-4 py-3 text-right tabular">
                        <Qty value={d.returnedByRetailers} tone="in" />
                      </td>
                      <td className="px-4 py-3 text-right tabular">
                        <Qty value={d.returnedToDairy} tone="out" />
                      </td>
                      {corrections ? (
                        <td className="px-4 py-3 text-right">
                          <Signed value={d.adjustedWithYou + d.adjustedWithRetailers} />
                        </td>
                      ) : null}
                      <td className="border-l border-border px-4 py-3 text-right font-bold tabular text-text">
                        <NumberText value={d.withYou} />
                      </td>
                      <td className="px-4 py-3 text-right font-bold tabular text-text">
                        <NumberText value={d.withRetailers} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Phones: one card per day. */}
            <ul className="flex flex-col divide-y divide-border sm:hidden">
              {days.map((d) => (
                <li
                  key={d.date}
                  className={cn('px-4 py-3', d.movements === 0 && 'text-text-muted')}
                >
                  <p className="font-semibold">{dayLabel(d.date)}</p>
                  <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                    {(
                      [
                        ['received', d.receivedFromDairy, 'in'],
                        ['issued', d.issuedToRetailers, 'out'],
                        ['returned', d.returnedByRetailers, 'in'],
                        ['toDairy', d.returnedToDairy, 'out'],
                      ] as const
                    ).map(([key, value, tone]) => (
                      <div key={key} className="flex justify-between gap-2">
                        <dt className="text-text-muted">{t(`daily.${key}`)}</dt>
                        <dd className="tabular">
                          <Qty value={value} tone={tone} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-2 flex gap-4 text-caption">
                    <span className="inline-flex items-center gap-1">
                      <Truck className="size-3.5" aria-hidden />
                      {t('daily.withYou')}: <strong className="tabular">{d.withYou}</strong>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Store className="size-3.5" aria-hidden />
                      {t('daily.withRetailers')}:{' '}
                      <strong className="tabular">{d.withRetailers}</strong>
                    </span>
                  </p>
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}

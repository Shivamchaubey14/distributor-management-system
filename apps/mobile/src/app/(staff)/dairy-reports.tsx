import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import type { Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { fromPaise, toPaise } from '@dms/domain';
import { formatBusinessDate, formatMoney, formatNumber, localized } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { GroupedList, ListRow } from '@/components/home/list';
import { Reveal } from '@/components/motion';
import { toast } from '@/components/toast';
import { DayBars, HBar, useGrow } from '@/components/reports/charts';
import { ScreenHeader } from '@/components/screen-header';
import { EmptyState } from '@/components/staff/admin';
import { Kpi, RouteChips, SectionTitle } from '@/components/staff/parts';
import { Segmented, Text } from '@/components/ui';
import { productById, productLabel, suppliedValue } from '@/lib/demo-orders';
import { buildReport, type Period } from '@/lib/demo-reports';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { useAccounts } from '@/lib/staff/accounts';
import { heldBy, useCratesHeld } from '@/lib/staff/crates';
import { distributorOf, routeOf, useAllOrders, useDistributors } from '@/lib/staff/dairy';
import { useLongerOrderHistory } from '@/lib/staff/live-staff';
import { shareCsv, toCsv, type Cell } from '@/lib/staff/exports';
import { colors, radii, shadows } from '@/theme';

const DEAD = new Set(['DRAFT', 'CANCELLED', 'REJECTED']);

/**
 * The dairy's sales on the phone (as the web admin's Reports, FR-RPT-12): for
 * the last 7 or 30 days and the staff member's routes, the order value and its
 * change, orders, units, value per day by cycle, the top products and the top
 * distributors. Files to download stay on the web admin.
 */
export default function StaffReportsScreen() {
  const { t } = useTranslation(['mobile', 'reports', 'accounts', 'common']);
  // With the API: two months of orders, so the 30-day view and its comparison are complete.
  const history = useLongerOrderHistory();
  const lang = useLang();
  const staff = useStaff();
  const all = useAllOrders();
  const [period, setPeriod] = useState<Period>(7);
  const [routeId, setRouteId] = useState<number | null>(null);
  const grow = useGrow(`${period}-${routeId}`);

  const orders = useMemo(
    () =>
      all.filter((o) => staff.inScope(o.routeId) && (routeId === null || o.routeId === routeId)),
    [all, staff, routeId],
  );
  const report = useMemo(() => buildReport(orders, [], [], period, new Date()), [orders, period]);
  const topDistributors = useMemo(() => {
    const m = new Map<number, number>();
    for (const o of orders)
      if (!DEAD.has(o.status) && o.deliveryDate >= report.from && o.deliveryDate <= report.to)
        m.set(o.distributorId, (m.get(o.distributorId) ?? 0) + toPaise(suppliedValue(o)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [orders, report]);

  const up = (report.change ?? 0) >= 0;
  const whole = report.change === null ? null : Math.round(Math.abs(report.change * 100));
  const pct = whole === null ? null : `${whole === 0 ? '' : up ? '+' : '−'}${whole}%`;
  const accounts = useAccounts();
  const held = useCratesHeld();
  const distributors = useDistributors();
  const inRange = orders.filter(
    (o) => o.deliveryDate >= report.from && o.deliveryDate <= report.to,
  );
  const rupees = (paise: number) => (paise / 100).toFixed(2);
  const routeCode = (id: number) => routeOf(id)?.code ?? '';
  const scoped = distributors.filter(
    (d) =>
      d.status === 'ACTIVE' &&
      d.routeId !== null &&
      staff.inScope(d.routeId) &&
      (routeId === null || d.routeId === routeId),
  );
  const col = (k: string) => t(`reports:columns.${k}`);
  const downloads: {
    code: string;
    title: string;
    header: string[];
    rows: () => Cell[][];
    show: boolean;
  }[] = [
    {
      code: 'daily-orders',
      title: t('reports:titles.daily-orders'),
      header: [
        col('deliveryDate'),
        col('cycle'),
        col('orderNumber'),
        col('distributorCode'),
        col('distributor'),
        col('route'),
        col('status'),
        col('units'),
        col('value'),
      ],
      rows: () =>
        [...inRange]
          .sort(
            (a, b) =>
              a.deliveryDate.localeCompare(b.deliveryDate) ||
              a.cycleCode.localeCompare(b.cycleCode),
          )
          .map((o) => {
            const d = distributorOf(o.distributorId);
            return [
              o.deliveryDate,
              o.cycleCode,
              o.orderNumber,
              d?.code,
              d?.firmName,
              routeCode(o.routeId),
              o.status,
              o.lines.reduce((n, l) => n + (l.dispatchedQuantity ?? l.quantity), 0),
              suppliedValue(o),
            ];
          }),
      show: true,
    },
    {
      code: 'product-wise',
      title: t('reports:titles.product-wise'),
      header: [col('sku'), col('product'), col('units'), col('value')],
      rows: () => {
        const m = new Map<number, { units: number; value: number }>();
        for (const o of inRange.filter((x) => !DEAD.has(x.status)))
          for (const l of o.lines) {
            const q = l.dispatchedQuantity ?? l.quantity;
            const e = m.get(l.productId) ?? { units: 0, value: 0 };
            e.units += q;
            e.value += Math.round(q * toPaise(l.unitPrice));
            m.set(l.productId, e);
          }
        return [...m.entries()]
          .sort((a, b) => b[1].value - a[1].value)
          .map(([pid, v]) => {
            const p = productById(pid);
            return [p?.sku, p ? `${p.nameEn} ${productLabel(p)}` : pid, v.units, rupees(v.value)];
          });
      },
      show: true,
    },
    {
      code: 'distributor-wise',
      title: t('reports:titles.distributor-wise'),
      header: [
        col('distributorCode'),
        col('distributor'),
        col('route'),
        col('orders'),
        col('value'),
      ],
      rows: () =>
        scoped
          .map((d) => {
            const mine = inRange.filter((o) => o.distributorId === d.id && !DEAD.has(o.status));
            return {
              d,
              n: mine.length,
              v: mine.reduce((s, o) => s + toPaise(suppliedValue(o)), 0),
            };
          })
          .sort((a, b) => b.v - a.v)
          .map(({ d, n, v }) => [
            d.code,
            d.firmName,
            d.routeId ? routeCode(d.routeId) : '',
            n,
            rupees(v),
          ]),
      show: true,
    },
    {
      code: 'cancelled-orders',
      title: t('reports:titles.cancelled-orders'),
      header: [
        col('deliveryDate'),
        col('cycle'),
        col('orderNumber'),
        col('distributor'),
        col('status'),
        col('reason'),
      ],
      rows: () =>
        inRange
          .filter((o) => o.status === 'CANCELLED' || o.status === 'REJECTED')
          .map((o) => [
            o.deliveryDate,
            o.cycleCode,
            o.orderNumber,
            distributorOf(o.distributorId)?.firmName,
            o.status,
            o.rejectReason ?? o.cancelReason,
          ]),
      show: true,
    },
    {
      code: 'crate-balances',
      title: t('reports:titles.crate-balances'),
      header: [col('partyCode'), col('partyName'), col('route'), col('balance')],
      rows: () =>
        scoped.map((d) => [
          d.code,
          d.firmName,
          d.routeId ? routeCode(d.routeId) : '',
          heldBy(held, d.id),
        ]),
      show: staff.can('crates.view'),
    },
    {
      code: 'outstanding',
      title: t('mobile:manage.outstandingReport'),
      header: [
        col('distributorCode'),
        col('distributor'),
        t('accounts:totals.billed'),
        t('accounts:totals.credit'),
        t('accounts:totals.paid'),
        t('accounts:totals.outstanding'),
      ],
      rows: () =>
        scoped.map((d) => {
          const a = accounts.get(d.id)?.totals;
          return [d.code, d.firmName, a?.billed, a?.credit, a?.paid, a?.outstanding];
        }),
      show: staff.can('accounts.view'),
    },
  ].filter((d) => d.show);
  const download = async (d: (typeof downloads)[number]) => {
    const name = `${d.code}_${report.from}_${report.to}.csv`;
    try {
      const res = await shareCsv(name, toCsv(d.header, d.rows()));
      if (res === 'UNAVAILABLE') toast(t('mobile:manage.shareUnavailable'), 'error');
    } catch {
      toast(t('mobile:manage.shareFailed'), 'error');
    }
  };
  const maxTop = Math.max(1, ...report.top.map((p) => p.value));
  const maxDist = Math.max(1, ...topDistributors.map(([, v]) => v));

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('mobile:reports.title')}
        subtitle={t('mobile:reports.range', {
          from: formatBusinessDate(report.from, lang),
          to: formatBusinessDate(report.to, lang),
        })}
        fallback={'/staff-more' as Href}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}>
        {LIVE && history.isFetching && !history.data ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text variant="caption" color={colors.textMuted}>
              {t('common:states.loading')}
            </Text>
          </View>
        ) : null}
        <Segmented
          value={String(period)}
          onChange={(v) => setPeriod(Number(v) as Period)}
          options={[
            { value: '7', label: t('mobile:reports.last7') },
            { value: '30', label: t('mobile:reports.last30') },
          ]}
        />
        <RouteChips value={routeId} onChange={setRouteId} />

        <Reveal index={0}>
          <LinearGradient
            colors={[colors.primaryAccent, colors.primary, colors.primaryActive]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[{ borderRadius: radii.lg + 10, padding: 20, gap: 8 }, shadows.md]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="trending-up" size={18} color={colors.textOnPrimary} />
              <Text weight="semibold" color="rgba(255,255,255,0.92)">
                {t('mobile:reports.value')}
              </Text>
            </View>
            <Text variant="display" weight="bold" color={colors.textOnPrimary} singleLine>
              {formatMoney(report.value, lang)}
            </Text>
            {pct ? (
              <Text weight="semibold" color="rgba(255,255,255,0.92)">
                {t('mobile:manage.vsBefore', { pct, days: period })}
              </Text>
            ) : null}
          </LinearGradient>
        </Reveal>

        <Reveal index={1}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            <Kpi
              icon="receipt"
              tone="info"
              label={t('mobile:reports.orders')}
              value={formatNumber(report.orders, lang)}
            />
            <Kpi
              icon="cube"
              tone="success"
              label={t('mobile:reports.units')}
              value={formatNumber(report.units, lang)}
            />
            <Kpi
              icon="calendar"
              label={t('mobile:reports.perDay')}
              value={formatMoney(report.perDay, lang, { compact: true })}
            />
            <Kpi
              icon="close-circle"
              tone={report.cancelled ? 'danger' : 'success'}
              label={t('mobile:reports.cancelled')}
              value={formatNumber(report.cancelled, lang)}
            />
          </View>
        </Reveal>

        <Reveal index={2} style={{ gap: 10 }}>
          <SectionTitle>{t('mobile:reports.byDay')}</SectionTitle>
          <View
            style={[
              {
                borderRadius: radii.lg + 4,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.borderSubtle,
                padding: 14,
                gap: 10,
              },
              shadows.sm,
            ]}
          >
            {report.orders ? (
              <>
                <DayBars days={report.days} />
              </>
            ) : (
              <EmptyState icon="bar-chart-outline" title={t('mobile:reports.noData')} />
            )}
          </View>
        </Reveal>

        {report.top.length ? (
          <Reveal index={3} style={{ gap: 10 }}>
            <SectionTitle>{t('mobile:manage.topProducts')}</SectionTitle>
            <View style={{ gap: 10 }}>
              {report.top.map((p, i) => {
                const prod = productById(p.productId);
                return (
                  <HBar
                    key={p.productId}
                    index={i}
                    grow={grow}
                    color={colors.primary}
                    label={
                      prod
                        ? `${localized(prod.nameEn, prod.nameHi, lang)} · ${productLabel(prod)}`
                        : ''
                    }
                    sub={t('mobile:manage.units', { count: p.units })}
                    value={formatMoney(fromPaise(p.value), lang, { compact: true })}
                    fraction={p.value / maxTop}
                  />
                );
              })}
            </View>
          </Reveal>
        ) : null}

        {topDistributors.length ? (
          <Reveal index={4} style={{ gap: 10 }}>
            <SectionTitle>{t('mobile:manage.topDistributors')}</SectionTitle>
            <View style={{ gap: 10 }}>
              {topDistributors.map(([did, v], i) => (
                <HBar
                  key={did}
                  index={i}
                  grow={grow}
                  color={colors.info}
                  label={distributorOf(did)?.firmName ?? ''}
                  sub={distributorOf(did)?.code ?? undefined}
                  value={formatMoney(fromPaise(v), lang, { compact: true })}
                  fraction={v / maxDist}
                />
              ))}
            </View>
          </Reveal>
        ) : null}

        {staff.can('reports.export') ? (
          <Reveal index={5} style={{ gap: 10 }}>
            <SectionTitle hint={t('mobile:manage.downloadHint')}>
              {t('mobile:reports.download')}
            </SectionTitle>
            <GroupedList>
              {downloads.map((d) => (
                <ListRow
                  key={d.code}
                  icon="download-outline"
                  title={d.title}
                  subtitle={t('mobile:manage.csvFor', {
                    from: formatBusinessDate(report.from, lang),
                    to: formatBusinessDate(report.to, lang),
                  })}
                  onPress={() => void download(d)}
                />
              ))}
            </GroupedList>
          </Reveal>
        ) : null}
      </ScrollView>
    </View>
  );
}

import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';
import { fromPaise } from '@dms/domain';
import { formatBusinessDate, formatMoney, formatNumber, localized } from '@dms/i18n';
import { apiErrorText, LIVE } from '@/lib/api';
import { openExport } from '@/lib/live-reports';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { DayBars, HBar, useGrow } from '@/components/reports/charts';
import { Sheet } from '@/components/sheet';
import { toast } from '@/components/toast';
import { Button, Screen, Segmented, Text } from '@/components/ui';
import { productById, useOrders } from '@/lib/demo-orders';
import {
  DOWNLOADABLE,
  buildReport,
  useExports,
  type DownloadCode,
  type ExportRequest,
  type Period,
  type Report,
} from '@/lib/demo-reports';
import { useRetailers } from '@/lib/demo-retailers';
import { useLang } from '@/lib/i18n';
import { colors, radii, shadows } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

const REPORT_ICON: Record<DownloadCode, IconName> = {
  'daily-orders': 'calendar-outline',
  'cycle-summary': 'partly-sunny-outline',
  'monthly-orders': 'trending-up-outline',
  'product-wise': 'cube-outline',
  'distributor-wise': 'storefront-outline',
  'cancelled-orders': 'close-circle-outline',
  'crate-movements': 'swap-vertical-outline',
  'crate-balances': 'file-tray-stacked-outline',
};

/**
 * Reports (FR-RPT-12): the distributor's own figures for the last 7 or 30
 * days, as summary cards and charts (value by day, morning and evening, top
 * products, crates), and the portal's reports to request as Excel or PDF.
 */
export default function ReportsScreen() {
  const { t } = useTranslation(['mobile', 'reports']);
  const lang = useLang();
  const orders = useOrders((s) => s.orders);
  const moves = useRetailers((s) => s.moves);
  const retailers = useRetailers((s) => s.retailers);
  const [period, setPeriod] = useState<Period>(7);
  const [refreshing, setRefreshing] = useState(false);
  const report = useMemo(
    () => buildReport(orders, moves, retailers, period, new Date()),
    [orders, moves, retailers, period],
  );

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        setTimeout(() => setRefreshing(false), 500);
      }}
      contentStyle={{ gap: 18, paddingBottom: 28 }}
    >
      <Reveal index={0} style={{ gap: 12 }}>
        <View>
          <Text variant="title" weight="bold" singleLine>
            {t('mobile:reports.title')}
          </Text>
          <Text variant="caption" color={colors.textMuted} singleLine>
            {t('mobile:reports.subtitle')} ·{' '}
            {t('mobile:reports.range', {
              from: formatBusinessDate(report.from, lang),
              to: formatBusinessDate(report.to, lang),
            })}
          </Text>
        </View>
        <Segmented
          value={String(period) as '7' | '30'}
          onChange={(v) => setPeriod(Number(v) as Period)}
          label={t('reports:filters.dates')}
          options={[
            { value: '7', label: t('mobile:reports.last7') },
            { value: '30', label: t('mobile:reports.last30') },
          ]}
        />
      </Reveal>

      <Reveal index={1}>
        <ValueHero report={report} period={period} />
      </Reveal>

      <Reveal index={2}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Stat
            icon="receipt-outline"
            label={t('mobile:reports.orders')}
            value={formatNumber(report.orders, lang)}
          />
          <Stat
            icon="cube-outline"
            label={t('mobile:reports.units')}
            value={formatNumber(report.units, lang)}
          />
          <Stat
            icon="calendar-outline"
            label={t('mobile:reports.perDay')}
            value={`₹${formatNumber(Math.round(Number(report.perDay)), lang)}`}
          />
          <Stat
            icon="close-circle-outline"
            label={t('mobile:reports.cancelled')}
            value={formatNumber(report.cancelled, lang)}
            tone={report.cancelled ? 'danger' : undefined}
          />
        </View>
      </Reveal>

      <Reveal index={3}>
        <Panel title={t('mobile:reports.byDay')} icon="bar-chart-outline">
          {report.orders ? (
            <DayBars days={report.days} />
          ) : (
            <Empty text={t('mobile:reports.noData')} />
          )}
        </Panel>
      </Reveal>

      {/* One morning cycle (DEC-057): no morning/evening split card. */}
      <Reveal index={5}>
        <Top report={report} period={period} />
      </Reveal>

      <Reveal index={6}>
        <Crates report={report} />
      </Reveal>

      <Reveal index={7}>
        <Downloads report={report} />
      </Reveal>
    </Screen>
  );
}

function ValueHero({ report, period }: { report: Report; period: Period }) {
  const { t } = useTranslation('mobile');
  const lang = useLang();
  const up = (report.change ?? 0) >= 0;
  const pct =
    report.change === null ? null : `${up ? '+' : '−'}${Math.abs(report.change * 100).toFixed(0)}%`;
  return (
    <LinearGradient
      colors={[colors.primaryAccent, colors.primary, colors.primaryActive]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[
        { borderRadius: radii.lg + 10, padding: 20, gap: 10, overflow: 'hidden' },
        shadows.md,
      ]}
    >
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          right: -50,
          top: -60,
          width: 180,
          height: 180,
          borderRadius: 90,
          backgroundColor: 'rgba(255,255,255,0.12)',
        }}
      />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name="trending-up" size={18} color={colors.textOnPrimary} />
        <Text weight="semibold" color="rgba(255,255,255,0.92)">
          {t('reports.value')}
        </Text>
      </View>
      <Text variant="display" weight="bold" color={colors.textOnPrimary} singleLine>
        {formatMoney(report.value, lang)}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 10,
            paddingVertical: 4,
            borderRadius: radii.full,
            backgroundColor: 'rgba(255,255,255,0.95)',
          }}
        >
          {pct ? (
            <Ionicons
              name={up ? 'arrow-up' : 'arrow-down'}
              size={13}
              color={up ? colors.successText : colors.dangerText}
            />
          ) : null}
          <Text
            variant="caption"
            weight="bold"
            color={pct ? (up ? colors.successText : colors.dangerText) : colors.textSecondary}
          >
            {pct
              ? t('reports.change', { pct, days: period })
              : t('reports.noPrevious', { days: period })}
          </Text>
        </View>
        <Text variant="caption" color="rgba(255,255,255,0.9)">
          {t('reports.ordersCount', { count: report.orders })}
        </Text>
      </View>
    </LinearGradient>
  );
}

function Stat({
  icon,
  label,
  value,
  tone,
}: {
  icon: IconName;
  label: string;
  value: string;
  tone?: 'danger';
}) {
  return (
    <View
      style={[
        {
          flexBasis: '47%',
          flexGrow: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          padding: 12,
          borderRadius: radii.lg + 4,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.borderSubtle,
        },
        shadows.sm,
      ]}
    >
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: 12,
          backgroundColor: tone === 'danger' ? colors.dangerSoft : colors.primarySoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons
          name={icon}
          size={19}
          color={tone === 'danger' ? colors.danger : colors.primary}
        />
      </View>
      <View style={{ flex: 1 }}>
        <Text variant="heading" weight="bold" singleLine>
          {value}
        </Text>
        <Text variant="caption" color={colors.textMuted} singleLine>
          {label}
        </Text>
      </View>
    </View>
  );
}

function Panel({ title, icon, children }: { title: string; icon: IconName; children: ReactNode }) {
  return (
    <View
      style={[
        {
          gap: 14,
          padding: 16,
          borderRadius: radii.lg + 4,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.borderSubtle,
        },
        shadows.sm,
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View
          style={{
            width: 30,
            height: 30,
            borderRadius: 10,
            backgroundColor: colors.primarySoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={icon} size={16} color={colors.primary} />
        </View>
        <Text variant="subheading" weight="bold" style={{ flex: 1 }} singleLine>
          {title}
        </Text>
      </View>
      {children}
    </View>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <View style={{ alignItems: 'center', gap: 8, paddingVertical: 16 }}>
      <Ionicons name="bar-chart-outline" size={28} color={colors.textMuted} />
      <Text color={colors.textMuted}>{text}</Text>
    </View>
  );
}

function Top({ report, period }: { report: Report; period: Period }) {
  const { t } = useTranslation('mobile');
  const lang = useLang();
  const grow = useGrow(period);
  const max = Math.max(1, ...report.top.map((p) => p.value));
  return (
    <Panel title={t('reports.top')} icon="podium-outline">
      {report.top.length === 0 ? (
        <Empty text={t('reports.noData')} />
      ) : (
        report.top.map((p, i) => {
          const product = productById(p.productId);
          const name = product
            ? `${localized(product.nameEn, product.nameHi, lang)} ${product.packSize} ${product.uom}`
            : `#${p.productId}`;
          return (
            <HBar
              key={p.productId}
              index={i}
              grow={grow}
              label={name}
              value={formatMoney(fromPaise(p.value), lang, { compact: true })}
              sub={t('reports.qty', { qty: formatNumber(p.units, lang) })}
              fraction={p.value / max}
              color={colors.primary}
            />
          );
        })
      )}
    </Panel>
  );
}

function Crates({ report }: { report: Report }) {
  const { t } = useTranslation('mobile');
  const lang = useLang();
  const items: { icon: IconName; label: string; value: number; color: string }[] = [
    {
      icon: 'arrow-up-circle',
      label: t('reports.issued'),
      value: report.crates.issued,
      color: colors.primaryAccent,
    },
    {
      icon: 'arrow-down-circle',
      label: t('reports.returned'),
      value: report.crates.returned,
      color: colors.info,
    },
    {
      icon: 'cube',
      label: t('reports.withShops'),
      value: report.crates.withShops,
      color: colors.primary,
    },
  ];
  return (
    <Panel title={t('reports.crates')} icon="cube-outline">
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {items.map((x) => (
          <View
            key={x.label}
            style={{
              flex: 1,
              alignItems: 'center',
              gap: 4,
              paddingVertical: 12,
              paddingHorizontal: 4,
              borderRadius: radii.md,
              backgroundColor: colors.primaryTint,
            }}
          >
            <Ionicons name={x.icon} size={22} color={x.color} />
            <Text variant="heading" weight="bold">
              {formatNumber(x.value, lang)}
            </Text>
            <Text variant="caption" color={colors.textMuted} align="center" numberOfLines={2}>
              {x.label}
            </Text>
          </View>
        ))}
      </View>
    </Panel>
  );
}

/** The portal's reports, requested as Excel or PDF for the dates shown (FR-RPT-11). */
function Downloads({ report }: { report: Report }) {
  const { t } = useTranslation(['mobile', 'reports']);
  const lang = useLang();
  const requests = useExports((s) => s.requests);
  const request = useExports((s) => s.request);
  const [open, setOpen] = useState<DownloadCode | null>(null);
  const [demo, setDemo] = useState(false);
  const title = (code: DownloadCode) =>
    code === 'distributor-wise'
      ? t('reports:portalTitles.distributor-wise')
      : t(`reports:titles.${code}`);
  const range = t('mobile:reports.range', {
    from: formatBusinessDate(report.from, lang),
    to: formatBusinessDate(report.to, lang),
  });

  return (
    <View style={{ gap: 10 }}>
      <View style={{ paddingHorizontal: 4 }}>
        <Text variant="heading" weight="bold">
          {t('mobile:reports.download')}
        </Text>
        <Text variant="caption" color={colors.textMuted}>
          {t('mobile:reports.downloadHint')}
        </Text>
      </View>
      <GroupedList>
        {DOWNLOADABLE.map((code) => (
          <PressableScale key={code} onPress={() => setOpen(code)} accessibilityLabel={title(code)}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 12,
                  backgroundColor: colors.primarySoft,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name={REPORT_ICON[code]} size={20} color={colors.primary} />
              </View>
              <Text weight="bold" style={{ flex: 1 }} numberOfLines={1}>
                {title(code)}
              </Text>
              <Ionicons name="download-outline" size={20} color={colors.textMuted} />
            </View>
          </PressableScale>
        ))}
      </GroupedList>

      <View style={{ paddingHorizontal: 4, marginTop: 6 }}>
        <Text variant="label" weight="bold" color={colors.textMuted}>
          {t('reports:export.recent')}
        </Text>
        <Text variant="caption" color={colors.textMuted}>
          {t('reports:export.validFor')}
        </Text>
      </View>
      {requests.length === 0 ? (
        <Text color={colors.textMuted} style={{ paddingHorizontal: 4 }}>
          {t('reports:export.none')}
        </Text>
      ) : (
        <GroupedList>
          {requests.map((r) => (
            <RequestRow
              key={r.id}
              request={r}
              title={title(r.code)}
              onOpen={() =>
                LIVE
                  ? void openExport(r).catch((err) => Alert.alert(apiErrorText(t, err)))
                  : setDemo(true)
              }
            />
          ))}
        </GroupedList>
      )}

      <Sheet
        visible={open !== null}
        onClose={() => setOpen(null)}
        title={open ? title(open) : undefined}
        subtitle={range}
      >
        {(['XLSX', 'PDF'] as const).map((format) => (
          <Button
            key={format}
            variant={format === 'XLSX' ? 'primary' : 'secondary'}
            icon={format === 'XLSX' ? 'grid-outline' : 'document-text-outline'}
            title={format === 'XLSX' ? t('reports:export.excel') : t('reports:export.pdf')}
            onPress={() => {
              if (!open) return;
              request(open, format, report.from, report.to);
              toast(t('mobile:reports.requested', { name: title(open) }));
              setOpen(null);
            }}
          />
        ))}
      </Sheet>
      <Sheet visible={demo} onClose={() => setDemo(false)} title={t('mobile:reports.demoTitle')}>
        <Text color={colors.textSecondary}>{t('mobile:reports.demoFile')}</Text>
        <Button
          title={t('common:actions.close')}
          variant="secondary"
          onPress={() => setDemo(false)}
        />
      </Sheet>
    </View>
  );
}

function RequestRow({
  request: r,
  title,
  onOpen,
}: {
  request: ExportRequest;
  title: string;
  onOpen: () => void;
}) {
  const { t } = useTranslation(['mobile', 'reports']);
  const lang = useLang();
  const ready = r.status === 'READY';
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
      <Ionicons
        name={r.format === 'PDF' ? 'document-text' : 'grid'}
        size={24}
        color={r.format === 'PDF' ? colors.danger : colors.success}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <Text weight="bold" numberOfLines={1}>
          {title}
        </Text>
        <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
          {r.format === 'PDF' ? t('reports:export.pdf') : t('reports:export.excel')} ·{' '}
          {formatBusinessDate(r.from, lang)} – {formatBusinessDate(r.to, lang)}
        </Text>
        {ready ? (
          <Text variant="caption" weight="semibold" color={colors.successText}>
            {t('mobile:reports.ready')}
          </Text>
        ) : null}
      </View>
      {ready ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t('mobile:reports.open')}: ${title}`}
          onPress={onOpen}
          hitSlop={6}
          style={({ pressed }) => ({
            minHeight: 36,
            paddingHorizontal: 14,
            borderRadius: radii.full,
            justifyContent: 'center',
            backgroundColor: pressed ? colors.primaryHover : colors.primary,
          })}
        >
          <Text variant="label" weight="bold" color={colors.textOnPrimary} singleLine>
            {t('mobile:reports.open')}
          </Text>
        </Pressable>
      ) : r.status === 'FAILED' ? (
        <Badge tone="danger">{t('reports:export.failed')}</Badge>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Badge tone="info">{t('reports:export.running')}</Badge>
        </View>
      )}
    </View>
  );
}

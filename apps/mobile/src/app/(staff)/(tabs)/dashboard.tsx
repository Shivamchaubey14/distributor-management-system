import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, type Href } from 'expo-router';
import { useMemo, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { businessDateOf, fromPaise, sumPaise, toPaise } from '@dms/domain';
import { formatBusinessDate, formatMoney, formatNumber, localized } from '@dms/i18n';
import { BrandHeader } from '@/components/brand';
import { LanguageSwitch } from '@/components/language-switch';
import { PressableScale, Reveal } from '@/components/motion';
import { HBar, useGrow } from '@/components/reports/charts';
import { Kpi, SectionTitle, SlotPicker, type Slot } from '@/components/staff/parts';
import { Screen, Text } from '@/components/ui';
import { productById, suppliedValue } from '@/lib/demo-orders';
import { useRetailers } from '@/lib/demo-retailers';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { useAllOrders, useDistributors } from '@/lib/staff/dairy';
import { useAllRetailers } from '@/lib/staff/retailers';
import { StaffWindowStrip } from '@/components/staff/window-strip';
import { colors, radii, shadows } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

const LIVE = new Set(['SUBMITTED', 'CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED']);
const PAST_SUBMIT = new Set(['CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED']);
/** Retailers per demo distributor on the web (14, one inactive); Govind Kumar's are live. */

/**
 * Staff dashboard (FR-DASH-07), in the distributor app's visual language: a
 * greeting, the delivery picker, the order value as the hero (with orders
 * submitted, confirmed and not yet received inside it), the round quick
 * actions, the parties as tinted statistic cards, and what is ordered most.
 * Scoped to the staff member's routes.
 */
export default function StaffDashboard() {
  const { t } = useTranslation(['dashboard', 'mobile', 'nav', 'common', 'assistant']);
  const lang = useLang();
  const staff = useStaff();
  const all = useAllOrders();
  const distributors = useDistributors();
  const retailers = useAllRetailers();
  const moves = useRetailers((s) => s.moves);
  const today = businessDateOf(new Date());
  const [slot, setSlot] = useState<Slot>({ date: today, cycle: 'ALL' });
  const grow = useGrow(`${slot.date}${slot.cycle}`);

  const k = useMemo(() => {
    const active = distributors.filter(
      (d) => d.status === 'ACTIVE' && d.routeId !== null && staff.inScope(d.routeId),
    );
    const orders = all.filter(
      (o) =>
        staff.inScope(o.routeId) &&
        o.deliveryDate === slot.date &&
        (slot.cycle === 'ALL' || o.cycleCode === slot.cycle),
    );
    const live = orders.filter((o) => LIVE.has(o.status));
    const cycles: 'AM'[] = ['AM']; // one morning cycle (DEC-057)
    let notYet = 0;
    for (const c of cycles)
      notYet += active.filter(
        (d) => !live.some((o) => o.distributorId === d.id && o.cycleCode === c),
      ).length;
    const products = new Map<number, number>();
    for (const o of live)
      for (const l of o.lines)
        products.set(l.productId, (products.get(l.productId) ?? 0) + l.quantity);
    const top = [...products.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
    const govindInScope = staff.inScope(1);
    const shops = retailers.filter((r) => staff.inScope(r.routeId));
    return {
      submitted: orders.filter((o) => o.status === 'SUBMITTED').length,
      confirmed: orders.filter((o) => PAST_SUBMIT.has(o.status)).length,
      notYet,
      value: fromPaise(sumPaise(live.map((o) => toPaise(suppliedValue(o))))),
      activeDistributors: active.length,
      allDistributors: distributors.filter((d) => d.routeId === null || staff.inScope(d.routeId))
        .length,
      pending: distributors.filter((d) => d.status === 'PENDING_APPROVAL').length,
      retailersTotal: shops.length,
      retailersActive: shops.filter((r) => r.status === 'ACTIVE').length,
      crateChecks: govindInScope
        ? moves.filter((m) => m.kind === 'RETAILER_RETURN' && m.status === 'SUBMITTED').length
        : 0,
      top,
    };
  }, [all, slot, staff, distributors, retailers, moves]);

  const maxTop = Math.max(1, ...k.top.map(([, q]) => q));
  const cycleText =
    slot.cycle === 'ALL' ? t('dashboard:filters.allCycles') : t(`common:cycle.${slot.cycle}`);
  const actions: { label: string; icon: IconName; to: Href; show: boolean }[] = [
    {
      label: t('mobile:staff.quickOrders'),
      icon: 'clipboard-outline',
      to: '/all-orders' as Href,
      show: staff.can('orders.view'),
    },
    {
      label: t('nav:dispatch'),
      icon: 'bus-outline',
      to: '/dispatch' as Href,
      show: staff.can('orders.dispatch'),
    },
    {
      label: t('mobile:staff.demandTab'),
      icon: 'list-outline',
      to: '/demand' as Href,
      show: staff.can('orders.view'),
    },
    { label: t('nav:more'), icon: 'ellipsis-horizontal', to: '/staff-more' as Href, show: true },
  ];

  return (
    <Screen contentStyle={{ gap: 20, paddingBottom: 28 }}>
      <Reveal index={0}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <BrandHeader width={140} />
          <LanguageSwitch />
        </View>
      </Reveal>

      {/* Greeting, as the distributor Home's. */}
      <Reveal index={1}>
        <View style={{ gap: 2, paddingHorizontal: 4 }}>
          <Text variant="label" color={colors.textMuted} singleLine>
            {formatBusinessDate(today, lang, 'long')}
          </Text>
          <Text variant="title" weight="bold" singleLine>
            {t('mobile:staff.greeting', { name: staff.name })}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="shield-checkmark-outline" size={14} color={colors.primaryText} />
            <Text variant="label" color={colors.primaryText} singleLine style={{ flexShrink: 1 }}>
              {staff.roleName} ·{' '}
              {staff.allRoutes
                ? t('mobile:staff.allRoutes')
                : t('mobile:staff.yourRoutes', {
                    routes: staff.routes.map((r) => localized(r.nameEn, r.nameHi, lang)).join(', '),
                  })}
            </Text>
          </View>
        </View>
      </Reveal>

      <Reveal index={2} style={{ gap: 12 }}>
        <SlotPicker value={slot} onChange={setSlot} allowAll />
        {staff.can('orders.confirm') ? <StaffWindowStrip /> : null}
      </Reveal>

      {staff.can('assistant.use') ? (
        <Reveal index={3}>
          <PressableScale
            onPress={() => router.push('/assistant' as Href)}
            accessibilityLabel={t('nav:assistant')}
          >
            <View
              style={[
                {
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 14,
                  borderRadius: radii.lg + 4,
                  backgroundColor: colors.primaryTint,
                  borderWidth: 1,
                  borderColor: colors.primarySoft,
                },
                shadows.sm,
              ]}
            >
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: colors.primary,
                }}
              >
                <Ionicons name="sparkles" size={20} color={colors.textOnPrimary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text weight="bold">{t('nav:assistant')}</Text>
                <Text variant="caption" color={colors.textSecondary} numberOfLines={1}>
                  {t('assistant:examples.demand')}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.primaryText} />
            </View>
          </PressableScale>
        </Reveal>
      ) : null}

      {/* The order value leads, as the balance does on the distributor Home. */}
      <Reveal index={3}>
        <PressableScale
          onPress={() =>
            staff.can('orders.view') ? router.push('/all-orders' as Href) : undefined
          }
          accessibilityLabel={`${t('dashboard:kpi.orderValue')}: ${formatMoney(k.value, lang)}`}
        >
          <View style={[{ borderRadius: radii.lg + 8, overflow: 'hidden' }, shadows.md]}>
            <LinearGradient
              colors={[colors.primaryAccent, colors.primary, colors.primaryActive]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
            <View pointerEvents="none" style={[styles.blob, styles.blobTop]} />
            <View pointerEvents="none" style={[styles.blob, styles.blobBottom]} />
            <View style={{ padding: 20, gap: 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name="cash-outline" size={18} color="rgba(255,255,255,0.9)" />
                <Text
                  variant="label"
                  weight="semibold"
                  color="rgba(255,255,255,0.9)"
                  singleLine
                  style={{ flex: 1 }}
                >
                  {t('mobile:staff.heroLabel')} · {cycleText}
                </Text>
              </View>
              <Text
                variant="display"
                weight="bold"
                color={colors.textOnPrimary}
                singleLine
                style={{ fontSize: 34, lineHeight: 42 }}
              >
                {formatMoney(k.value, lang)}
              </Text>
              <Text variant="caption" color="rgba(255,255,255,0.85)" numberOfLines={2}>
                {t('dashboard:subtitle', { date: formatBusinessDate(slot.date, lang, 'long') })}
              </Text>
              <View style={styles.strip}>
                {(
                  [
                    [k.submitted, t('dashboard:kpi.ordersSubmitted')],
                    [k.confirmed, t('dashboard:kpi.ordersConfirmed')],
                    [k.notYet, t('dashboard:kpi.notYetOrdered')],
                  ] as const
                ).map(([n, label], i) => (
                  <View key={label} style={[styles.cell, i === 0 ? null : styles.cellDivider]}>
                    <Text variant="heading" weight="bold" color={colors.textOnPrimary}>
                      {formatNumber(n, lang)}
                    </Text>
                    <Text
                      variant="caption"
                      color="rgba(255,255,255,0.9)"
                      align="center"
                      numberOfLines={3}
                    >
                      {label}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          </View>
        </PressableScale>
      </Reveal>

      {/* Round shortcuts, as the distributor Home's quick actions. */}
      <Reveal index={4}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
          {actions
            .filter((a) => a.show)
            .map((a, i) => (
              <PressableScale
                key={a.label}
                onPress={() => router.navigate(a.to)}
                accessibilityLabel={a.label}
                style={{ flex: 1, alignItems: 'center', gap: 8 }}
              >
                {i === 0 ? (
                  <LinearGradient
                    colors={[colors.primaryAccent, colors.primary]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={[styles.action, shadows.sm]}
                  >
                    <Ionicons name={a.icon} size={24} color={colors.textOnPrimary} />
                  </LinearGradient>
                ) : (
                  <View style={[styles.action, styles.actionQuiet, shadows.sm]}>
                    <Ionicons name={a.icon} size={24} color={colors.primary} />
                  </View>
                )}
                <Text variant="caption" weight="semibold" align="center" singleLine>
                  {a.label}
                </Text>
              </PressableScale>
            ))}
        </View>
      </Reveal>

      <Reveal index={5} style={{ gap: 12 }}>
        <SectionTitle>{t('dashboard:parties')}</SectionTitle>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          <Kpi
            icon="business"
            label={t('dashboard:kpi.distributorsActive')}
            onPress={
              staff.can('distributors.view')
                ? () => router.push('/distributors' as Href)
                : undefined
            }
            value={formatNumber(k.activeDistributors, lang)}
          />
          <Kpi
            icon="people"
            tone="info"
            label={t('dashboard:kpi.distributorsTotal')}
            onPress={
              staff.can('distributors.view')
                ? () => router.push('/distributors' as Href)
                : undefined
            }
            value={formatNumber(k.allDistributors, lang)}
          />
          <Kpi
            icon="person-add"
            tone={k.pending ? 'warning' : 'success'}
            label={t('dashboard:kpi.pendingApproval')}
            onPress={
              staff.can('distributors.approve')
                ? () => router.push('/registrations' as Href)
                : undefined
            }
            value={formatNumber(k.pending, lang)}
            hint={k.pending ? t('mobile:staff.pendingHint') : undefined}
          />
          <Kpi
            icon="storefront"
            tone="info"
            label={t('dashboard:kpi.retailers')}
            onPress={staff.can('retailers.view') ? () => router.push('/shops' as Href) : undefined}
            value={t('dashboard:kpi.retailersValue', {
              active: formatNumber(k.retailersActive, lang),
              total: formatNumber(k.retailersTotal, lang),
            })}
          />
          <Kpi
            wide
            icon="cube"
            tone={k.crateChecks ? 'warning' : 'success'}
            label={t('dashboard:kpi.crateVerifications')}
            onPress={
              staff.can('crates.view') ? () => router.push('/crate-desk' as Href) : undefined
            }
            value={formatNumber(k.crateChecks, lang)}
            hint={k.crateChecks ? t('mobile:staff.cratesHint') : undefined}
          />
        </View>
      </Reveal>

      <Reveal index={6} style={{ gap: 12 }}>
        <SectionTitle hint={t('dashboard:demand.hint')}>{t('dashboard:demand.title')}</SectionTitle>
        <View style={[styles.panel, shadows.sm]}>
          <LinearGradient
            colors={[colors.primaryTint, colors.surface]}
            start={{ x: 0, y: 0 }}
            end={{ x: 0, y: 1 }}
            locations={[0, 0.4]}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
          {k.top.length === 0 ? (
            <View style={{ alignItems: 'center', gap: 8, paddingVertical: 12 }}>
              <Ionicons name="bar-chart-outline" size={28} color={colors.textMuted} />
              <Text color={colors.textMuted}>{t('dashboard:demand.empty')}</Text>
            </View>
          ) : (
            k.top.map(([pid, qty], i) => {
              const p = productById(pid);
              return (
                <HBar
                  key={pid}
                  index={i}
                  grow={grow}
                  label={
                    p ? `${localized(p.nameEn, p.nameHi, lang)} ${p.packSize} ${p.uom}` : `#${pid}`
                  }
                  value={t('dashboard:demand.units', { n: formatNumber(qty, lang) })}
                  fraction={qty / maxTop}
                  color={i === 0 ? colors.primary : colors.primaryAccent}
                />
              );
            })
          )}
        </View>
      </Reveal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  blob: { position: 'absolute', backgroundColor: 'rgba(255,255,255,0.12)' },
  blobTop: { right: -50, top: -60, width: 180, height: 180, borderRadius: 90 },
  blobBottom: {
    right: 40,
    bottom: -70,
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  strip: {
    flexDirection: 'row',
    marginTop: 10,
    borderRadius: radii.lg,
    backgroundColor: 'rgba(255,255,255,0.16)',
    overflow: 'hidden',
  },
  cell: { flex: 1, paddingVertical: 10, paddingHorizontal: 6, alignItems: 'center', gap: 2 },
  cellDivider: { borderLeftWidth: 1, borderLeftColor: 'rgba(255,255,255,0.22)' },
  action: {
    width: 58,
    height: 58,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionQuiet: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primarySoftHover,
  },
  panel: {
    gap: 16,
    padding: 18,
    borderRadius: radii.lg + 6,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    overflow: 'hidden',
  },
});

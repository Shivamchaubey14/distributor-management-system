import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, RefreshControl, ScrollView, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { addDays, businessDateOf, ORDER_STATUSES, type OrderStatus } from '@dms/domain';
import { formatBusinessDate, formatMoney } from '@dms/i18n';
import { OrderStateBadges } from '@/components/badges';
import { GroupedList, ListRow } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { Sheet } from '@/components/sheet';
import { Button, Text } from '@/components/ui';
import { suppliedValue, toSummary, useOrders, type DemoOrder, orderHref } from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { colors, radii, shadows } from '@/theme';

type Period = 'any' | 'upcoming' | 'last7' | 'last30';
type CycleFilter = 'any' | 'AM';

/**
 * Order history (FR-ORD-13): search by number, filter by status, cycle and
 * period in a bottom sheet, orders grouped by delivery date, and the New
 * order button in the thumb zone.
 */
export default function OrdersScreen() {
  const { t } = useTranslation(['nav', 'portal', 'orders', 'mobile', 'common']);
  const lang = useLang();
  const orders = useOrders((s) => s.orders);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<OrderStatus | 'any'>('any');
  const [cycle, setCycle] = useState<CycleFilter>('any');
  const [period, setPeriod] = useState<Period>('any');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const today = businessDateOf(new Date());
  const active =
    (status !== 'any' ? 1 : 0) + (cycle !== 'any' ? 1 : 0) + (period !== 'any' ? 1 : 0);

  const list = useMemo(() => {
    const needle = q.trim().toUpperCase();
    return orders
      .filter((o) => !needle || (o.orderNumber ?? '').includes(needle))
      .filter((o) => status === 'any' || o.status === status)
      .filter((o) => cycle === 'any' || o.cycleCode === cycle)
      .filter((o) =>
        period === 'upcoming'
          ? o.deliveryDate >= today
          : period === 'last7'
            ? o.deliveryDate >= addDays(today, -7) && o.deliveryDate <= today
            : period === 'last30'
              ? o.deliveryDate >= addDays(today, -30) && o.deliveryDate <= today
              : true,
      )
      .sort(
        (a, b) =>
          b.deliveryDate.localeCompare(a.deliveryDate) ||
          b.cycleCode.localeCompare(a.cycleCode) ||
          b.id - a.id,
      );
  }, [orders, q, status, cycle, period, today]);

  // Orders grouped by delivery date.
  const groups = useMemo(() => {
    const map = new Map<string, DemoOrder[]>();
    for (const o of list) map.set(o.deliveryDate, [...(map.get(o.deliveryDate) ?? []), o]);
    return [...map.entries()];
  }, [list]);

  const dayLabel = (date: string) =>
    date === today
      ? t('mobile:orders.today')
      : date === addDays(today, 1)
        ? t('mobile:orders.tomorrow')
        : date === addDays(today, -1)
          ? t('mobile:orders.yesterday')
          : formatBusinessDate(date, lang, 'long');

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ paddingHorizontal: 16, paddingTop: 12, gap: 12 }}>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <View style={{ flex: 1 }}>
            <Text variant="title" weight="bold" singleLine>
              {t('orders:history')}
            </Text>
            <Text variant="caption" color={colors.textMuted} singleLine>
              {t('mobile:orders.results', { count: list.length })}
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 14,
              minHeight: 48,
              borderRadius: radii.lg + 4,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          >
            <Ionicons name="search" size={18} color={colors.textMuted} />
            <TextInput
              value={q}
              onChangeText={setQ}
              autoCapitalize="characters"
              placeholder={t('portal:history.search')}
              placeholderTextColor={colors.textDisabled}
              accessibilityLabel={t('portal:history.search')}
              style={{ flex: 1, paddingVertical: 10, color: colors.text, fontSize: 15 }}
            />
            {q ? (
              <Pressable onPress={() => setQ('')} hitSlop={8} accessibilityRole="button">
                <Ionicons name="close-circle" size={18} color={colors.textMuted} />
              </Pressable>
            ) : null}
          </View>
          <PressableScale
            onPress={() => setFiltersOpen(true)}
            accessibilityLabel={t('mobile:orders.filters')}
          >
            <View
              style={{
                width: 48,
                height: 48,
                borderRadius: radii.lg + 4,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: active ? colors.primary : colors.surface,
                borderWidth: 1,
                borderColor: active ? colors.primary : colors.border,
              }}
            >
              <Ionicons
                name="options-outline"
                size={22}
                color={active ? colors.textOnPrimary : colors.text}
              />
              {active ? (
                <View
                  style={{
                    position: 'absolute',
                    top: -5,
                    right: -5,
                    minWidth: 18,
                    height: 18,
                    borderRadius: 9,
                    backgroundColor: colors.surface,
                    borderWidth: 1.5,
                    borderColor: colors.primary,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text
                    variant="caption"
                    weight="bold"
                    color={colors.primaryText}
                    style={{ fontSize: 10, lineHeight: 12 }}
                  >
                    {active}
                  </Text>
                </View>
              ) : null}
            </View>
          </PressableScale>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 96 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              setTimeout(() => setRefreshing(false), 500);
            }}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
      >
        {groups.length === 0 ? (
          <View style={{ alignItems: 'center', gap: 10, paddingVertical: 48 }}>
            <View
              style={{
                width: 72,
                height: 72,
                borderRadius: 36,
                backgroundColor: colors.primarySoft,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="clipboard-outline" size={32} color={colors.primary} />
            </View>
            <Text color={colors.textMuted} align="center">
              {t('portal:history.empty')}
            </Text>
            {active || q ? (
              <Button
                variant="secondary"
                size="sm"
                title={t('common:actions.clearAll')}
                onPress={() => {
                  setQ('');
                  setStatus('any');
                  setCycle('any');
                  setPeriod('any');
                }}
              />
            ) : null}
          </View>
        ) : (
          groups.map(([date, items], gi) => (
            <Reveal key={date} index={gi}>
              <Text
                variant="label"
                weight="bold"
                color={colors.textMuted}
                style={{ marginBottom: 8, paddingHorizontal: 4 }}
                singleLine
              >
                {dayLabel(date)}
              </Text>
              <GroupedList>
                {items.map((o) => {
                  const evening = false; // one morning cycle (DEC-057)
                  return (
                    <ListRow
                      key={o.id}
                      icon={evening ? 'moon' : 'sunny'}
                      iconBg={evening ? colors.infoSoft : colors.primarySoft}
                      iconColor={evening ? colors.info : colors.primaryAccent}
                      title={o.orderNumber ?? t('orders:status.DRAFT')}
                      subtitle={`${t(`common:cycle.${o.cycleCode}`)} · ${t('common:units.items', { count: o.lines.length })}`}
                      footer={
                        <View style={{ gap: 6 }}>
                          <Text weight="bold">{formatMoney(suppliedValue(o), lang)}</Text>
                          <OrderStateBadges order={toSummary(o)} align="start" />
                        </View>
                      }
                      onPress={() => router.push(orderHref(o.id))}
                    />
                  );
                })}
              </GroupedList>
            </Reveal>
          ))
        )}
      </ScrollView>

      {/* New order, in the thumb zone. */}
      <View style={{ position: 'absolute', right: 16, bottom: 16 }}>
        <PressableScale
          onPress={() => router.push('/orders/new')}
          accessibilityLabel={t('nav:newOrder')}
        >
          <LinearGradient
            colors={[colors.primaryAccent, colors.primary]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[
              {
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingLeft: 16,
                paddingRight: 20,
                height: 54,
                borderRadius: 27,
              },
              shadows.lg,
            ]}
          >
            <Ionicons name="add" size={24} color={colors.textOnPrimary} />
            <Text weight="bold" color={colors.textOnPrimary}>
              {t('nav:newOrder')}
            </Text>
          </LinearGradient>
        </PressableScale>
      </View>

      <Sheet
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title={t('mobile:orders.filters')}
      >
        <ChipGroup
          label={t('orders:fields.status')}
          value={status}
          onChange={setStatus}
          options={[
            { value: 'any', label: t('portal:history.allStatuses') },
            ...ORDER_STATUSES.map((s) => ({ value: s, label: t(`orders:status.${s}`) })),
          ]}
        />
        <ChipGroup
          label={t('mobile:orders.period')}
          value={period}
          onChange={setPeriod}
          options={[
            { value: 'any', label: t('portal:history.anyDate') },
            { value: 'upcoming', label: t('mobile:orders.upcoming') },
            { value: 'last7', label: t('mobile:orders.last7') },
            { value: 'last30', label: t('mobile:orders.last30') },
          ]}
        />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button
            variant="secondary"
            title={t('common:actions.clearAll')}
            style={{ flex: 1 }}
            onPress={() => {
              setStatus('any');
              setCycle('any');
              setPeriod('any');
            }}
          />
          <Button
            title={t('common:actions.apply')}
            style={{ flex: 1 }}
            onPress={() => setFiltersOpen(false)}
          />
        </View>
      </Sheet>
    </SafeAreaView>
  );
}

function ChipGroup<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
}) {
  return (
    <View style={{ gap: 8 }}>
      <Text variant="label" weight="bold">
        {label}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => onChange(o.value)}
              style={{
                paddingHorizontal: 14,
                height: 38,
                justifyContent: 'center',
                borderRadius: radii.full,
                backgroundColor: on ? colors.primary : colors.surface,
                borderWidth: 1,
                borderColor: on ? colors.primary : colors.primarySoftHover,
              }}
            >
              <Text
                variant="label"
                weight="bold"
                color={on ? colors.textOnPrimary : colors.primaryText}
              >
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

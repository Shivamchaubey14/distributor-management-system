import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { businessDateOf, type OrderStatus } from '@dms/domain';
import { formatBusinessDate, formatMoney, localized } from '@dms/i18n';
import { OrderStatusBadge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { Chip, RouteChips, SlotPicker, type Slot } from '@/components/staff/parts';
import { Text } from '@/components/ui';
import { suppliedValue } from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { distributorOf, routeOf, useAllOrders, type StaffOrder } from '@/lib/staff/dairy';
import { colors, radii } from '@/theme';

const STATUSES: OrderStatus[] = [
  'SUBMITTED',
  'CONFIRMED',
  'PROCESSING',
  'DISPATCHED',
  'DELIVERED',
  'CANCELLED',
  'REJECTED',
];

/** Every distributor's orders for a delivery (as the web admin's Orders), in the staff member's routes. */
export default function StaffOrdersScreen() {
  const { t } = useTranslation(['adminOrders', 'orders', 'mobile', 'nav', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const all = useAllOrders();
  const [slot, setSlot] = useState<Slot>({ date: businessDateOf(new Date()), cycle: 'ALL' });
  const [routeId, setRouteId] = useState<number | null>(null);
  const [status, setStatus] = useState<OrderStatus | 'ALL'>('ALL');
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();

  const list = useMemo(
    () =>
      all
        .filter((o) => staff.inScope(o.routeId))
        .filter(
          (o) =>
            o.deliveryDate === slot.date && (slot.cycle === 'ALL' || o.cycleCode === slot.cycle),
        )
        .filter((o) => routeId === null || o.routeId === routeId)
        .filter((o) => status === 'ALL' || o.status === status)
        .filter((o) => {
          if (!needle) return true;
          const d = distributorOf(o.distributorId);
          return (
            (o.orderNumber ?? '').toLowerCase().includes(needle) ||
            (d?.firmName ?? '').toLowerCase().includes(needle) ||
            (d?.code ?? '').toLowerCase().includes(needle)
          );
        })
        .sort(
          (a, b) => a.routeId - b.routeId || a.cycleCode.localeCompare(b.cycleCode) || a.id - b.id,
        ),
    [all, staff, slot, routeId, status, needle],
  );
  const groups = useMemo(() => {
    const m = new Map<number, StaffOrder[]>();
    for (const o of list) m.set(o.routeId, [...(m.get(o.routeId) ?? []), o]);
    return [...m.entries()];
  }, [list]);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 100 }}
        keyboardShouldPersistTaps="handled"
      >
        <View>
          <Text variant="title" weight="bold">
            {t('adminOrders:title')}
          </Text>
          <Text variant="caption" color={colors.textMuted}>
            {t('mobile:staff.results', { count: list.length })}
          </Text>
        </View>
        <SlotPicker value={slot} onChange={setSlot} allowAll />
        <RouteChips value={routeId} onChange={setRouteId} />
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 14,
            minHeight: 46,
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
            placeholder={t('mobile:staff.search')}
            placeholderTextColor={colors.textDisabled}
            accessibilityLabel={t('mobile:staff.search')}
            style={{ flex: 1, paddingVertical: 8, color: colors.text, fontSize: 15 }}
          />
          {q ? (
            <Pressable onPress={() => setQ('')} hitSlop={8} accessibilityRole="button">
              <Ionicons name="close-circle" size={18} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          <Chip
            label={t('adminOrders:allStatuses')}
            on={status === 'ALL'}
            onPress={() => setStatus('ALL')}
          />
          {STATUSES.map((s) => (
            <Chip
              key={s}
              label={t(`orders:status.${s}`)}
              on={status === s}
              onPress={() => setStatus(s)}
            />
          ))}
        </ScrollView>

        {groups.length === 0 ? (
          <View style={{ alignItems: 'center', gap: 8, paddingVertical: 36 }}>
            <Ionicons name="clipboard-outline" size={32} color={colors.textMuted} />
            <Text color={colors.textMuted}>
              {t('adminOrders:empty', { date: formatBusinessDate(slot.date, lang, 'long') })}
            </Text>
          </View>
        ) : (
          groups.map(([rid, items], gi) => {
            const r = routeOf(rid);
            return (
              <Reveal key={rid} index={gi} style={{ gap: 8 }}>
                <Text
                  variant="label"
                  weight="bold"
                  color={colors.textMuted}
                  style={{ paddingHorizontal: 4 }}
                >
                  {r ? localized(r.nameEn, r.nameHi, lang) : ''} ·{' '}
                  {t('adminOrders:demand.orderCount', { count: items.length })}
                </Text>
                <GroupedList>
                  {items.map((o) => {
                    const d = distributorOf(o.distributorId);
                    const evening = false; // one morning cycle (DEC-057)
                    return (
                      <PressableScale
                        key={`${o.distributorId}-${o.id}`}
                        onPress={() =>
                          router.push(`/staff-orders/${o.distributorId}-${o.id}` as Href)
                        }
                        accessibilityLabel={`${d?.firmName ?? ''} ${o.orderNumber ?? ''}`}
                      >
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 12,
                            padding: 14,
                          }}
                        >
                          <View
                            style={{
                              width: 40,
                              height: 40,
                              borderRadius: 12,
                              alignItems: 'center',
                              justifyContent: 'center',
                              backgroundColor: evening ? colors.infoSoft : colors.primarySoft,
                            }}
                          >
                            <Ionicons
                              name={evening ? 'moon' : 'sunny'}
                              size={20}
                              color={evening ? colors.info : colors.primaryAccent}
                            />
                          </View>
                          <View style={{ flex: 1, gap: 2 }}>
                            <Text weight="bold" numberOfLines={1}>
                              {d?.firmName}
                            </Text>
                            <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                              {d?.code} · {o.orderNumber}
                            </Text>
                            <View
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 8,
                                marginTop: 2,
                              }}
                            >
                              <OrderStatusBadge status={o.status} />
                              <Text variant="caption" weight="bold">
                                {formatMoney(suppliedValue(o), lang)}
                              </Text>
                            </View>
                          </View>
                          <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                        </View>
                      </PressableScale>
                    );
                  })}
                </GroupedList>
              </Reveal>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

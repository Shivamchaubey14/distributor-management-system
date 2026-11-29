import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { businessDateOf, fromPaise, sumPaise, toPaise } from '@dms/domain';
import { formatMoney, formatNumber, localized } from '@dms/i18n';
import { Badge, OrderStatusBadge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { Chip, Kpi, RouteChips, SlotPicker, type Slot } from '@/components/staff/parts';
import { Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { distributorOf, routeOf, useAllOrders, useDairy } from '@/lib/staff/dairy';
import { adjustment, cratesNeeded } from '@/lib/staff/load';
import { colors, radii } from '@/theme';

type Show = 'all' | 'toSend' | 'sent';

/**
 * Dispatch (DEC-048), as the web page: for one delivery, route by route, the
 * confirmed orders to load and send, what has gone, the crates to load, and
 * the extra charged or credit given where the dairy sends more or less.
 */
export default function DispatchScreen() {
  const { t } = useTranslation(['adminOrders', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const all = useAllOrders();
  const crates = useDairy((s) => s.crates);
  const [slot, setSlot] = useState<Slot>({ date: businessDateOf(new Date()), cycle: 'AM' });
  const [routeId, setRouteId] = useState<number | null>(null);
  const [show, setShow] = useState<Show>('all');
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();

  const slotOrders = useMemo(
    () =>
      all.filter(
        (o) =>
          staff.inScope(o.routeId) &&
          o.deliveryDate === slot.date &&
          o.cycleCode === slot.cycle &&
          (routeId === null || o.routeId === routeId),
      ),
    [all, staff, slot, routeId],
  );
  const loadable = slotOrders.filter((o) =>
    ['CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED'].includes(o.status),
  );
  const waiting = slotOrders.filter((o) => o.status === 'SUBMITTED');
  const isSent = (status: string) => status === 'DISPATCHED' || status === 'DELIVERED';
  const toSend = loadable.filter((o) => !isSent(o.status));
  const adj = loadable.map((o) =>
    adjustment(
      o.lines,
      Object.fromEntries(o.lines.map((l) => [l.productId, l.dispatchedQuantity ?? l.quantity])),
    ),
  );
  const extra = fromPaise(sumPaise(adj.map((a) => toPaise(a.extra))));
  const credit = fromPaise(sumPaise(adj.map((a) => toPaise(a.credit))));
  const list = loadable
    .filter((o) =>
      show === 'toSend' ? !isSent(o.status) : show === 'sent' ? isSent(o.status) : true,
    )
    .filter((o) => {
      if (!needle) return true;
      const d = distributorOf(o.distributorId);
      const r = routeOf(o.routeId);
      return [d?.firmName, d?.code, o.orderNumber, r?.nameEn].some((x) =>
        (x ?? '').toLowerCase().includes(needle),
      );
    })
    .sort(
      (a, b) =>
        Number(isSent(a.status)) - Number(isSent(b.status)) || a.routeId - b.routeId || a.id - b.id,
    );

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 100 }}
        keyboardShouldPersistTaps="handled"
      >
        <View>
          <Text variant="title" weight="bold">
            {t('adminOrders:dispatch.title')}
          </Text>
          <Text variant="caption" color={colors.textMuted}>
            {t('adminOrders:dispatch.orderCount', { count: loadable.length })}
          </Text>
        </View>
        <SlotPicker value={slot} onChange={setSlot} />
        <RouteChips value={routeId} onChange={setRouteId} />

        <Reveal index={0}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <Kpi
              icon="cube-outline"
              tone="warning"
              label={t('adminOrders:dispatch.tiles.toSend')}
              value={formatNumber(toSend.length, lang)}
            />
            <Kpi
              icon="bus-outline"
              tone="success"
              label={t('adminOrders:dispatch.tiles.sent')}
              value={formatNumber(loadable.length - toSend.length, lang)}
            />
            <Kpi
              icon="file-tray-stacked-outline"
              tone="info"
              label={t('adminOrders:dispatch.tiles.crates')}
              value={formatNumber(
                toSend.reduce((n, o) => n + cratesNeeded(o.lines), 0),
                lang,
              )}
            />
            <Kpi
              icon="swap-vertical-outline"
              label={t('adminOrders:dispatch.tiles.adjustments')}
              value={`${formatMoney(extra, lang, { compact: true })} / ${formatMoney(credit, lang, { compact: true })}`}
            />
          </View>
        </Reveal>

        {waiting.length ? (
          <View
            style={{
              flexDirection: 'row',
              gap: 8,
              padding: 12,
              borderRadius: radii.md,
              backgroundColor: colors.primarySoft,
            }}
          >
            <Ionicons name="hourglass-outline" size={18} color={colors.orangeText} />
            <Text variant="caption" weight="semibold" color={colors.orangeText} style={{ flex: 1 }}>
              {t('adminOrders:dispatch.waiting', {
                count: waiting.length,
                names: waiting.map((o) => distributorOf(o.distributorId)?.firmName).join(', '),
              })}
            </Text>
          </View>
        ) : null}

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
            placeholder={t('adminOrders:dispatch.search')}
            placeholderTextColor={colors.textDisabled}
            accessibilityLabel={t('adminOrders:dispatch.search')}
            style={{ flex: 1, paddingVertical: 8, color: colors.text, fontSize: 15 }}
          />
          {q ? (
            <Pressable onPress={() => setQ('')} hitSlop={8} accessibilityRole="button">
              <Ionicons name="close-circle" size={18} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['all', 'toSend', 'sent'] as Show[]).map((s) => (
            <Chip
              key={s}
              label={t(`adminOrders:dispatch.filter.${s}`)}
              on={show === s}
              onPress={() => setShow(s)}
            />
          ))}
        </View>

        {list.length === 0 ? (
          <View style={{ alignItems: 'center', gap: 8, paddingVertical: 32 }}>
            <Ionicons name="bus-outline" size={32} color={colors.textMuted} />
            <Text color={colors.textMuted} align="center">
              {loadable.length
                ? t('adminOrders:dispatch.noMatch')
                : t('adminOrders:dispatch.empty')}
            </Text>
          </View>
        ) : (
          <GroupedList>
            {list.map((o) => {
              const d = distributorOf(o.distributorId);
              const r = routeOf(o.routeId);
              const c = crates.find((x) => x.orderId === o.id);
              const sent = isSent(o.status);
              return (
                <PressableScale
                  key={`${o.distributorId}-${o.id}`}
                  onPress={() => router.push(`/dispatch-order/${o.distributorId}-${o.id}` as Href)}
                  accessibilityLabel={`${d?.firmName ?? ''} ${o.orderNumber ?? ''}`}
                >
                  <View
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
                  >
                    <View
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: 14,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: sent ? colors.successSoft : colors.primarySoft,
                      }}
                    >
                      <Ionicons
                        name={sent ? 'checkmark-done' : 'cube'}
                        size={21}
                        color={sent ? colors.success : colors.primary}
                      />
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text weight="bold" numberOfLines={1}>
                        {d?.firmName}
                      </Text>
                      <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                        {d?.code} · {r ? localized(r.nameEn, r.nameHi, lang) : ''} · {o.orderNumber}
                      </Text>
                      <View
                        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 }}
                      >
                        <OrderStatusBadge status={o.status} />
                        <Badge tone="info" icon="file-tray-stacked-outline">
                          {c?.given
                            ? t('adminOrders:dispatch.crates.givenShort', { count: c.given })
                            : t('adminOrders:dispatch.crateLoad', { count: cratesNeeded(o.lines) })}
                        </Badge>
                      </View>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                  </View>
                </PressableScale>
              );
            })}
          </GroupedList>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

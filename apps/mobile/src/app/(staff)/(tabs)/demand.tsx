import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { businessDateOf, splitCrates } from '@dms/domain';
import { formatNumber, localized } from '@dms/i18n';
import { GroupedList } from '@/components/home/list';
import { Reveal } from '@/components/motion';
import { ProductPicture } from '@/components/orders/quantity';
import { Kpi, RouteChips, SlotPicker, type Slot } from '@/components/staff/parts';
import { Segmented, Text } from '@/components/ui';
import { productById } from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { distributorOf, PRODUCT_ORDER, useAllOrders, useDairy } from '@/lib/staff/dairy';
import { cratesNeeded } from '@/lib/staff/load';
import { colors } from '@/theme';

const COUNTED = new Set(['SUBMITTED', 'CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED']);

/**
 * Demand sheet (as the web admin's, DEC-050): for one delivery, each product's
 * total in pieces and in crates, the orders counted, the crates to load and
 * the crates out and in, live as orders and dispatch change; or the same per
 * distributor. Drafts, cancelled and rejected orders are not counted.
 */
export default function DemandScreen() {
  const { t } = useTranslation(['adminOrders', 'mobile', 'ui']);
  const lang = useLang();
  const staff = useStaff();
  const all = useAllOrders();
  const crates = useDairy((s) => s.crates);
  const [slot, setSlot] = useState<Slot>({ date: businessDateOf(new Date()), cycle: 'AM' });
  const [routeId, setRouteId] = useState<number | null>(null);
  const [view, setView] = useState<'product' | 'distributor'>('product');

  const orders = useMemo(
    () =>
      all.filter(
        (o) =>
          COUNTED.has(o.status) &&
          staff.inScope(o.routeId) &&
          o.deliveryDate === slot.date &&
          (slot.cycle === 'ALL' || o.cycleCode === slot.cycle) &&
          (routeId === null || o.routeId === routeId),
      ),
    [all, staff, slot, routeId],
  );
  const products = useMemo(() => {
    const m = new Map<number, number>();
    for (const o of orders)
      for (const l of o.lines)
        m.set(l.productId, (m.get(l.productId) ?? 0) + (l.dispatchedQuantity ?? l.quantity));
    return [...m.entries()].sort(
      (a, b) => (PRODUCT_ORDER.get(a[0]) ?? 0) - (PRODUCT_ORDER.get(b[0]) ?? 0),
    );
  }, [orders]);
  const units = products.reduce((n, [, q]) => n + q, 0);
  const load = orders.reduce((n, o) => n + cratesNeeded(o.lines), 0);
  const out = orders.reduce((n, o) => n + (crates.find((c) => c.orderId === o.id)?.given ?? 0), 0);
  const back = orders.reduce(
    (n, o) => n + (crates.find((c) => c.orderId === o.id)?.takenBack ?? 0),
    0,
  );

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 100 }}>
        <View>
          <Text variant="title" weight="bold">
            {t('adminOrders:demand.title')}
          </Text>
          <Text variant="caption" color={colors.textMuted}>
            {t('adminOrders:demand.orderCount', { count: orders.length })}
          </Text>
        </View>
        <SlotPicker value={slot} onChange={setSlot} allowAll />
        <RouteChips value={routeId} onChange={setRouteId} />

        <Reveal index={0}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <Kpi
              icon="cube-outline"
              label={t('adminOrders:demand.total')}
              value={formatNumber(units, lang)}
            />
            <Kpi
              icon="file-tray-stacked-outline"
              tone="info"
              label={t('adminOrders:demand.dispatch.totalCrates')}
              value={formatNumber(load, lang)}
            />
            <Kpi
              icon="arrow-up-circle-outline"
              tone="warning"
              label={t('adminOrders:demand.dispatch.cratesOut')}
              value={formatNumber(out, lang)}
            />
            <Kpi
              icon="arrow-down-circle-outline"
              tone="success"
              label={t('adminOrders:demand.dispatch.cratesIn')}
              value={formatNumber(back, lang)}
            />
          </View>
        </Reveal>

        <Segmented
          value={view}
          onChange={setView}
          label={t('adminOrders:demand.title')}
          options={[
            { value: 'product', label: t('adminOrders:demand.product') },
            { value: 'distributor', label: t('adminOrders:demand.byDistributor') },
          ]}
        />

        {orders.length === 0 ? (
          <View style={{ alignItems: 'center', gap: 8, paddingVertical: 32 }}>
            <Ionicons name="list-outline" size={32} color={colors.textMuted} />
            <Text color={colors.textMuted}>{t('adminOrders:demand.empty')}</Text>
          </View>
        ) : view === 'product' ? (
          <Reveal index={1}>
            <GroupedList>
              {products.map(([pid, qty]) => {
                const p = productById(pid);
                if (!p) return <View key={pid} />;
                const per = p.unitsPerCrate;
                const split = per ? splitCrates(qty, per) : null;
                return (
                  <View
                    key={pid}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
                  >
                    <ProductPicture product={p} size={44} />
                    <View style={{ flex: 1 }}>
                      <Text weight="bold" numberOfLines={2}>
                        {localized(p.nameEn, p.nameHi, lang)} {p.packSize} {p.uom}
                      </Text>
                      <Text variant="caption" color={colors.textMuted}>
                        {p.sku}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text weight="bold">{formatNumber(qty, lang)}</Text>
                      {split ? (
                        <Text variant="caption" weight="semibold" color={colors.primaryText}>
                          {[
                            split.crates
                              ? t('ui:crateQty.crateCount', { count: split.crates })
                              : null,
                            split.pieces
                              ? t('ui:crateQty.pieceCount', { count: split.pieces })
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' + ')}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </GroupedList>
          </Reveal>
        ) : (
          <Reveal index={1}>
            <GroupedList>
              {orders.map((o) => {
                const d = distributorOf(o.distributorId);
                const c = crates.find((x) => x.orderId === o.id);
                return (
                  <View
                    key={`${o.distributorId}-${o.id}`}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text weight="bold" numberOfLines={1}>
                        {d?.firmName}
                      </Text>
                      <Text variant="caption" color={colors.textMuted}>
                        {d?.code} · {o.orderNumber}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text weight="bold">
                        {t('adminOrders:dispatch.crateLoad', { count: cratesNeeded(o.lines) })}
                      </Text>
                      {c ? (
                        <Text variant="caption" color={colors.textMuted}>
                          ↑{c.given} · ↓{c.takenBack}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </GroupedList>
          </Reveal>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

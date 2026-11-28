import type { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useEffect, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { DistributorDashboard, OrderSummary } from '@dms/contracts';
import { businessDateOf, toPaise } from '@dms/domain';
import { formatBusinessDate, formatMoney } from '@dms/i18n';
import { OrderStateBadges } from '@/components/badges';
import { BrandHeader } from '@/components/brand';
import { DeliveriesCarousel } from '@/components/home/deliveries';
import { BalanceHero, Greeting, QuickActionsRow } from '@/components/home/hero';
import { GroupedList, ListRow, SectionHeader } from '@/components/home/list';
import { LanguageSwitch } from '@/components/language-switch';
import { Reveal, Skeleton } from '@/components/motion';
import { Screen, Text } from '@/components/ui';
import { OrderWindowCard } from '@/components/order-window';
import { useHome } from '@/lib/demo-home';
import { orderHref } from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { colors } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

/**
 * Distributor home, laid out as a phone app rather than the web page: a
 * greeting, the balance hero, a row of quick actions, the next deliveries as
 * a swipeable carousel (each with its order counts), then grouped lists for
 * what needs attention and the latest orders. Same data and actions as the
 * web portal home (FR-DASH-01..06). Pull down to refresh.
 */
export default function HomeScreen() {
  const { t } = useTranslation(['portal']);
  const home = useHome();
  const now = useNow();
  const [refreshing, setRefreshing] = useState(false);
  const data = home.data;
  let i = 0;

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void home.refetch().finally(() => setRefreshing(false));
      }}
      contentStyle={{ gap: 22, paddingBottom: 28 }}
    >
      <Reveal index={i++}>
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

      <Reveal index={i++}>
        <Greeting today={data?.dashboard.today ?? businessDateOf(now)} profile={data?.profile} />
      </Reveal>

      {!data ? (
        <View style={{ gap: 16 }}>
          <Skeleton height={150} />
          <Skeleton height={86} />
          <Skeleton height={300} />
        </View>
      ) : (
        <>
          <Reveal index={i++}>
            {/* DEC-057: the live ordering window comes first. */}
            <OrderWindowCard />
          </Reveal>

          <Reveal index={i++}>
            <BalanceHero outstanding={data.account.outstanding} credit={data.account.credit} />
          </Reveal>

          <Reveal index={i++}>
            <QuickActionsRow />
          </Reveal>

          <Reveal index={i++}>
            <SectionHeader title={t('portal:home.nextDeliveries')} />
            <DeliveriesCarousel
              cycles={data.dashboard.cycles}
              counts={data.dashboard.statusCounts}
              now={now}
            />
          </Reveal>

          {data.dashboard.alerts.length > 0 ? (
            <Reveal index={i++}>
              <SectionHeader title={t('portal:home.alerts')} />
              <Attention alerts={data.dashboard.alerts} />
            </Reveal>
          ) : null}

          <Reveal index={i}>
            <SectionHeader
              title={t('portal:home.recent')}
              action={t('portal:home.allOrders')}
              onAction={() => router.navigate('/orders')}
            />
            <LatestOrders orders={data.dashboard.recentOrders} />
          </Reveal>
        </>
      )}
    </Screen>
  );
}

/** Ticks every 30 s so cutoff countdowns stay current. */
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

type AlertKind = DistributorDashboard['alerts'][number]['kind'];

const ALERTS: Record<AlertKind, { icon: IconName; to: Href }> = {
  DELIVERY_TO_ACCEPT: { icon: 'checkmark-done-outline', to: '/orders' },
  RETAILER_LOCATION_MISSING: {
    icon: 'location-outline',
    to: { pathname: '/retailers', params: { missing: '1' } },
  },
  DOCUMENT_EXPIRING: { icon: 'document-text-outline', to: '/profile' as Href },
  DOCUMENT_REJECTED: { icon: 'alert-circle-outline', to: '/profile' as Href },
  BANK_PENDING: { icon: 'business-outline', to: '/profile' as Href },
};

function Attention({ alerts }: { alerts: DistributorDashboard['alerts'] }) {
  const { t } = useTranslation('portal');
  return (
    <GroupedList>
      {alerts.map((a) => (
        <ListRow
          key={a.kind}
          icon={ALERTS[a.kind].icon}
          iconBg={colors.primarySoft}
          iconColor={colors.primary}
          title={t(`home.alert.${a.kind}`, { count: a.count })}
          onPress={() => router.navigate(ALERTS[a.kind].to)}
        />
      ))}
    </GroupedList>
  );
}

function LatestOrders({ orders }: { orders: OrderSummary[] }) {
  const { t } = useTranslation(['portal', 'orders', 'common']);
  const lang = useLang();
  if (orders.length === 0)
    return (
      <GroupedList>
        <ListRow icon="clipboard-outline" title={t('portal:home.noOrders')} />
      </GroupedList>
    );
  return (
    <GroupedList>
      {orders.map((o) => {
        const evening = false; // one morning cycle (DEC-057)
        return (
          <ListRow
            key={o.id}
            icon={evening ? 'moon' : 'sunny'}
            iconBg={evening ? colors.infoSoft : colors.primarySoft}
            iconColor={evening ? colors.info : colors.primaryAccent}
            title={o.orderNumber ?? t('orders:status.DRAFT')}
            subtitle={`${formatBusinessDate(o.deliveryDate, lang)} · ${t(`common:cycle.${o.deliveryCycle.code}`)}`}
            // Value, then badges, stacked: nothing competes for width on small phones.
            footer={
              <View style={{ gap: 6 }}>
                <OrderValue order={o} />
                <OrderStateBadges order={o} align="start" />
              </View>
            }
            onPress={() => router.push(orderHref(o.id))}
          />
        );
      })}
    </GroupedList>
  );
}

/** Value as supplied, with the ordered value struck through when they differ (DEC-049). */
function OrderValue({ order }: { order: OrderSummary }) {
  const lang = useLang();
  const changed = toPaise(order.billedTotal) !== toPaise(order.grandTotal);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
      <Text weight="bold" singleLine>
        {formatMoney(order.billedTotal, lang)}
      </Text>
      {changed ? (
        <Text
          variant="caption"
          color={colors.textMuted}
          singleLine
          style={{ textDecorationLine: 'line-through' }}
        >
          {formatMoney(order.grandTotal, lang)}
        </Text>
      ) : null}
    </View>
  );
}

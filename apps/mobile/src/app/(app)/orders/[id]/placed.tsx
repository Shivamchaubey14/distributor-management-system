import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatBusinessDate, formatDateTime, formatMoney } from '@dms/i18n';
import { Reveal } from '@/components/motion';
import { PaySheet } from '@/components/orders/pay-sheet';
import { Button, Text } from '@/components/ui';
import {
  ROUTE,
  actionsOf,
  cutoffOf,
  orderValue,
  paymentOf,
  useOrders,
  orderHref,
} from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { colors, radii, shadows } from '@/theme';

/**
 * Order placed (FR-ORD-09): number, delivery, value and until when it can be
 * changed. The payment sheet opens straight away, as on the web.
 */
export default function OrderPlacedScreen() {
  const { t } = useTranslation(['orders', 'portal', 'accounts', 'common']);
  const lang = useLang();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const order = useOrders((s) => s.orders.find((o) => o.id === Number(id)));
  const [paying, setPaying] = useState(false);
  const pop = useSharedValue(0);
  useEffect(() => {
    pop.value = withDelay(120, withSpring(1, { damping: 11, stiffness: 180 }));
    const timer = setTimeout(() => setPaying(true), 700);
    return () => clearTimeout(timer);
  }, [pop]);
  const badge = useAnimatedStyle(() => ({
    opacity: pop.value,
    transform: [{ scale: 0.6 + pop.value * 0.4 }],
  }));
  if (!order) return null;
  const pay = paymentOf(order);
  const unpaid = !!pay && pay.status !== 'PAID';
  const can = actionsOf(order);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          paddingTop: insets.top + 24,
          paddingBottom: insets.bottom + 24,
          gap: 18,
        }}
      >
        <Reveal index={0}>
          <View
            style={{
              alignItems: 'center',
              gap: 8,
              padding: 24,
              borderRadius: radii.lg + 10,
              backgroundColor: colors.primarySoft,
              borderWidth: 1,
              borderColor: colors.primarySoftHover,
              overflow: 'hidden',
            }}
          >
            <View
              pointerEvents="none"
              style={[
                styles.blob,
                { right: -50, top: -60, backgroundColor: 'rgba(239,106,23,0.12)' },
              ]}
            />
            <Animated.View style={badge}>
              <LinearGradient
                colors={[colors.primaryAccent, colors.primary]}
                style={[
                  {
                    width: 76,
                    height: 76,
                    borderRadius: 38,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderWidth: 6,
                    borderColor: 'rgba(255,255,255,0.75)',
                  },
                  shadows.md,
                ]}
              >
                <Ionicons name="checkmark" size={38} color={colors.textOnPrimary} />
              </LinearGradient>
            </Animated.View>
            <Text variant="title" weight="bold" quicksand align="center" style={{ marginTop: 6 }}>
              {t('orders:confirmation.title')}
            </Text>
            <Text color={colors.textMuted} align="center">
              {t('orders:confirmation.body', {
                number: order.orderNumber,
                cycle: t(`common:cycle.${order.cycleCode}`),
                date: formatBusinessDate(order.deliveryDate, lang, 'long'),
              })}
            </Text>
            {can.modify || can.cancel ? (
              <Pill icon="time-outline" tone="brand">
                {t('portal:placed.changeUntil', {
                  time: formatDateTime(cutoffOf(order.cycleCode, order.deliveryDate), lang),
                })}
              </Pill>
            ) : pay?.status === 'PAID' ? (
              <Pill icon="lock-closed-outline" tone="success">
                {t('portal:placed.paidLocked')}
              </Pill>
            ) : null}
          </View>
        </Reveal>

        <Reveal index={1}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <Tile
              wide
              icon="pricetag-outline"
              label={t('orders:fields.orderNumber')}
              value={order.orderNumber ?? ''}
            />
            <Tile
              icon="wallet-outline"
              label={t('orders:fields.orderValue')}
              value={formatMoney(orderValue(order), lang)}
            />
            <Tile icon="navigate-outline" label={t('orders:fields.route')} value={ROUTE.name} />
            <Tile
              icon="cube-outline"
              label={t('portal:placed.items')}
              value={t('common:units.items', { count: order.lines.length })}
            />
          </View>
        </Reveal>

        <Reveal index={2} style={{ gap: 10 }}>
          {unpaid ? (
            <Button
              icon="qr-code-outline"
              title={t('accounts:pay.open')}
              onPress={() => setPaying(true)}
            />
          ) : null}
          <Button
            variant={unpaid ? 'secondary' : 'primary'}
            icon="clipboard-outline"
            title={t('portal:placed.viewOrder')}
            onPress={() => router.replace(orderHref(order.id))}
          />
          <Button
            variant="secondary"
            icon="home-outline"
            title={t('portal:placed.home')}
            onPress={() => router.navigate('/home')}
          />
        </Reveal>
      </ScrollView>
      <PaySheet orderId={order.id} visible={paying} onClose={() => setPaying(false)} />
    </View>
  );
}

function Pill({
  icon,
  tone,
  children,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  tone: 'brand' | 'success';
  children: string;
}) {
  const fg = tone === 'success' ? colors.successText : colors.primaryText;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginTop: 6,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: radii.full,
        backgroundColor: 'rgba(255,255,255,0.85)',
        borderWidth: 1,
        borderColor: tone === 'success' ? colors.successBorder : colors.primarySoftHover,
      }}
    >
      <Ionicons name={icon} size={15} color={fg} />
      <Text variant="caption" weight="bold" color={fg} style={{ flexShrink: 1 }}>
        {children}
      </Text>
    </View>
  );
}

function Tile({
  icon,
  label,
  value,
  wide,
}: {
  wide?: boolean;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  value: string;
}) {
  return (
    <View
      style={[
        {
          flexBasis: wide ? '100%' : '47%',
          flexGrow: 1,
          flexDirection: 'row',
          gap: 10,
          padding: 14,
          borderRadius: radii.lg + 4,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.primarySoftHover,
        },
        shadows.sm,
      ]}
    >
      <LinearGradient
        colors={[colors.primaryAccent, colors.primary]}
        style={{
          width: 38,
          height: 38,
          borderRadius: 12,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name={icon} size={18} color={colors.textOnPrimary} />
      </LinearGradient>
      <View style={{ flex: 1 }}>
        <Text variant="caption" color={colors.textMuted} singleLine>
          {label}
        </Text>
        <Text weight="bold" singleLine>
          {value}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  blob: { position: 'absolute', width: 170, height: 170, borderRadius: 85 },
});

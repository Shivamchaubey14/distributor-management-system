/**
 * Next deliveries as a swipeable carousel: one cycle per card, the next card
 * peeking in from the edge, snapping into place, with page dots that follow
 * the swipe. Each card also carries that cycle's order counts.
 */
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import type { CycleCard as CycleData, DistributorDashboard } from '@dms/contracts';
import { formatBusinessDate, formatCountdown, formatMoney, localized } from '@dms/i18n';
import { OrderStatusBadge } from '@/components/badges';
import { Button, Text } from '@/components/ui';
import { orderHref } from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { colors, radii, shadows } from '@/theme';

type Counts = DistributorDashboard['statusCounts'][number];

const GAP = 12;
/** Screen padding on each side of the carousel (matches the Home content). */
const SIDE = 16;
/** How much of the next card shows, inviting a swipe. */
const PEEK = 28;

export function DeliveriesCarousel({
  cycles,
  counts,
  now,
}: {
  cycles: CycleData[];
  counts: Counts[];
  now: Date;
}) {
  const { width } = useWindowDimensions();
  const single = cycles.length === 1;
  const cardWidth = single ? width - SIDE * 2 : width - SIDE * 2 - PEEK;
  const scrollX = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollX.value = e.contentOffset.x;
  });
  return (
    <View style={{ gap: 12 }}>
      <Animated.ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={cardWidth + GAP}
        decelerationRate="fast"
        scrollEventThrottle={16}
        onScroll={onScroll}
        // Bleed to the screen edges so cards slide under the margin.
        style={{ marginHorizontal: -SIDE }}
        contentContainerStyle={{ paddingHorizontal: SIDE, gap: GAP }}
      >
        {cycles.map((c) => (
          <View key={c.cycleCode} style={{ width: cardWidth }}>
            <DeliveryCard
              cycle={c}
              counts={counts.find((x) => x.cycleCode === c.cycleCode)}
              now={now}
            />
          </View>
        ))}
      </Animated.ScrollView>
      {single ? null : (
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 6 }}>
          {cycles.map((c, i) => (
            <Dot key={c.cycleCode} index={i} scrollX={scrollX} step={cardWidth + GAP} />
          ))}
        </View>
      )}
    </View>
  );
}

/** Page dot: the current one stretches into a pill and turns orange. */
function Dot({
  index,
  scrollX,
  step,
}: {
  index: number;
  scrollX: SharedValue<number>;
  step: number;
}) {
  const style = useAnimatedStyle(() => {
    const d = Math.abs(scrollX.value / step - index);
    const on = Math.max(0, 1 - d);
    return {
      width: interpolate(on, [0, 1], [7, 22]),
      opacity: interpolate(on, [0, 1], [0.35, 1]),
    };
  });
  return (
    <Animated.View
      style={[{ height: 7, borderRadius: 4, backgroundColor: colors.primary }, style]}
    />
  );
}

/** One cycle: morning reads warm, evening cool. */
function DeliveryCard({ cycle, counts, now }: { cycle: CycleData; counts?: Counts; now: Date }) {
  const { t } = useTranslation(['ui', 'common', 'orders']);
  const lang = useLang();
  const evening = false; // one morning cycle (DEC-057)
  const tint = evening ? colors.info : colors.primaryAccent;
  // DEC-057: before the window opens, it says when it opens and placing waits.
  const opensAt = cycle.window?.opensAt ?? null;
  const notYetOpen = !!opensAt && now.getTime() < Date.parse(opensAt);
  const countdown =
    cycle.cutoffAt && !notYetOpen ? formatCountdown(cycle.cutoffAt, now, lang) : null;
  const opensIn = notYetOpen && opensAt ? formatCountdown(opensAt, now, lang) : null;
  const placed = cycle.state !== 'NOT_PLACED' && cycle.state !== 'DRAFT';
  const open = !!countdown;

  return (
    <View
      style={[
        {
          borderRadius: radii.lg + 8,
          borderWidth: 1,
          borderColor: evening ? colors.infoBorder : colors.primarySoftHover,
          backgroundColor: colors.surface,
          overflow: 'hidden',
          padding: 16,
          gap: 14,
        },
        shadows.sm,
      ]}
    >
      <LinearGradient
        colors={[evening ? colors.infoSoft : colors.primarySoft, colors.surface]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        locations={[0, 0.6]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <LinearGradient
          colors={evening ? ['#5B8FE8', colors.infoText] : [colors.primaryAccent, colors.primary]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{
            width: 44,
            height: 44,
            borderRadius: 14,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={evening ? 'moon' : 'sunny'} size={22} color={colors.textOnPrimary} />
        </LinearGradient>
        <View style={{ flex: 1 }}>
          <Text variant="subheading" weight="bold" singleLine>
            {localized(cycle.cycleNameEn, cycle.cycleNameHi, lang)}
          </Text>
          {cycle.deliveryDate ? (
            <Text variant="caption" color={colors.textMuted} singleLine>
              {t('ui:cycleCard.deliveryOn', {
                date: formatBusinessDate(cycle.deliveryDate, lang),
              })}
            </Text>
          ) : null}
          {/* Under the date, so the date keeps the full width on small phones. */}
          <View style={{ marginTop: 6 }}>
            <OrderStatusBadge status={cycle.state} />
          </View>
        </View>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Text variant="display" weight="bold" singleLine>
            {cycle.orderValue ? formatMoney(cycle.orderValue, lang) : '—'}
          </Text>
          <Text variant="caption" color={colors.textMuted} singleLine>
            {t('ui:cycleCard.submittedOfExpected', {
              submitted: cycle.submitted,
              expected: cycle.expected,
            })}
          </Text>
        </View>
      </View>

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          alignSelf: 'flex-start',
          maxWidth: '100%',
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: 5,
          borderRadius: radii.full,
          backgroundColor: open ? colors.surface : colors.surfaceHover,
          borderWidth: 1,
          borderColor: open ? colors.primarySoftHover : colors.border,
        }}
      >
        <Ionicons name="time-outline" size={15} color={open ? tint : colors.textMuted} />
        <Text
          variant="label"
          weight="bold"
          color={open ? colors.primaryText : colors.textMuted}
          singleLine
          style={{ flexShrink: 1 }}
        >
          {open
            ? t('common:time.cutoffIn', { duration: countdown })
            : opensIn
              ? t('common:time.opensIn', { duration: opensIn })
              : t('common:time.cutoffPassed')}
        </Text>
      </View>

      {counts ? (
        <View
          style={{
            flexDirection: 'row',
            borderRadius: radii.md + 2,
            backgroundColor: colors.surfaceMuted,
            borderWidth: 1,
            borderColor: colors.borderSubtle,
          }}
        >
          {(
            [
              ['pending', counts.pending, colors.orangeText],
              ['submitted', counts.submitted, colors.infoText],
              ['confirmed', counts.confirmed, colors.successText],
            ] as const
          ).map(([key, value, tone], i) => (
            <View
              key={key}
              style={{
                flex: 1,
                alignItems: 'center',
                paddingVertical: 8,
                borderLeftWidth: i === 0 ? 0 : 1,
                borderLeftColor: colors.borderSubtle,
              }}
            >
              <Text variant="heading" weight="bold" color={tone}>
                {value}
              </Text>
              <Text variant="caption" color={colors.textMuted} singleLine>
                {t(`orders:${key}Group`)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <Button
        variant={placed ? 'secondary' : 'primary'}
        title={placed ? t('ui:cycleCard.viewOrder') : t('ui:cycleCard.placeOrder')}
        disabled={!placed && !open}
        onPress={() =>
          cycle.orderId
            ? router.push(orderHref(cycle.orderId))
            : router.push({ pathname: '/orders/new', params: { cycle: cycle.cycleCode } })
        }
      />
    </View>
  );
}

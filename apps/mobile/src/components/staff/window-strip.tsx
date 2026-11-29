/**
 * The ordering window on the staff dashboard (DEC-057): for the delivery in
 * hand, open until 15:30 with a live countdown, or closed; tapping opens
 * Order windows, where staff keep it open for a distributor.
 */
import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { orderWindowOf } from '@dms/domain';
import { formatBusinessDate, formatClock, formatTime } from '@dms/i18n';
import { PressableScale } from '@/components/motion';
import { useTicker } from '@/components/order-window';
import { Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { deskDate, ruleNow, useWindowInputs } from '@/lib/order-windows';
import { colors, radii, shadows } from '@/theme';

export function StaffWindowStrip() {
  const { t } = useTranslation(['adminOrders', 'mobile']);
  const lang = useLang();
  useWindowInputs();
  const now = useTicker(1000);
  const date = deskDate(now);
  const w = orderWindowOf(date, ruleNow());
  const state = now < w.opensAt ? 'NOT_YET_OPEN' : now < w.cutoffAt ? 'OPEN' : 'CLOSED';
  const open = state === 'OPEN';
  return (
    <PressableScale
      onPress={() => router.push('/order-windows' as Href)}
      accessibilityLabel={t('adminOrders:windows.title')}
    >
      <View
        style={[
          {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            padding: 14,
            borderRadius: radii.lg + 4,
            borderWidth: 1,
            borderColor: open ? colors.primarySoftHover : colors.border,
            backgroundColor: open ? colors.primarySoft : colors.surface,
          },
          shadows.sm,
        ]}
      >
        <Ionicons
          name={open ? 'lock-open' : 'lock-closed'}
          size={22}
          color={open ? colors.primaryText : colors.textSecondary}
        />
        <View style={{ flex: 1, gap: 2 }}>
          <Text weight="bold" numberOfLines={1}>
            {t('adminOrders:windows.forDelivery', { date: formatBusinessDate(date, lang) })}
          </Text>
          <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
            {open
              ? t('adminOrders:windows.openUntil', {
                  time: formatTime(w.cutoffAt.toISOString(), lang),
                })
              : state === 'NOT_YET_OPEN'
                ? t('adminOrders:windows.opensAt', {
                    time: formatTime(w.opensAt.toISOString(), lang),
                  })
                : t('adminOrders:windows.closedAt', {
                    time: formatTime(w.cutoffAt.toISOString(), lang),
                  })}
          </Text>
        </View>
        {state !== 'CLOSED' ? (
          <Text
            weight="bold"
            color={open ? colors.primaryText : colors.text}
            accessibilityRole="timer"
          >
            {formatClock((open ? w.cutoffAt : w.opensAt).toISOString(), now)}
          </Text>
        ) : null}
        <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
      </View>
    </PressableScale>
  );
}

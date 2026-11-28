/**
 * The ordering window, live (DEC-057), in the app's card language: one
 * morning delivery, ordering open from midnight until 15:30 the day before.
 * While open, a ticking HH:MM:SS countdown to the close and a bar of the
 * window used (red in the last 30 minutes); when closed, when the next window
 * opens and the countdown to it. A window the dairy kept open says so.
 */
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { windowStateAt } from '@dms/domain';
import { formatBusinessDate, formatClock, formatTime } from '@dms/i18n';
import { Text } from '@/components/ui';
import { GOVIND_ID, ROUTE } from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { useWindowInputs, windowNow } from '@/lib/order-windows';
import { colors, radii, shadows } from '@/theme';

const URGENT_MS = 30 * 60_000;

/** The current time, ticking every `ms`. */
export function useTicker(ms = 1000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

/** Whether Govind Kumar may order now; checked every few seconds (cheap for long lists). */
export function useWindowOpenNow(): boolean {
  useWindowInputs();
  const now = useTicker(5000);
  const w = windowNow(GOVIND_ID, ROUTE.id, now);
  return !!w && windowStateAt(now, w.window) === 'OPEN';
}

/** Govind Kumar's window now, re-rendering every second and when the dairy changes it. */
export function useMyWindow() {
  useWindowInputs();
  const now = useTicker(1000);
  const w = windowNow(GOVIND_ID, ROUTE.id, now);
  const open = !!w && windowStateAt(now, w.window) === 'OPEN';
  return { now, w, open };
}

export function OrderWindowCard() {
  const { t } = useTranslation('mobile');
  const lang = useLang();
  const { now, w, open } = useMyWindow();
  if (!w) return null;
  const { opensAt, closesAt, deliveryDate, extended } = w.window;
  const left = closesAt.getTime() - now.getTime();
  const urgent = open && left <= URGENT_MS;
  const span = closesAt.getTime() - opensAt.getTime();
  const used = open && span > 0 ? Math.min(1, (now.getTime() - opensAt.getTime()) / span) : 1;
  const date = formatBusinessDate(deliveryDate, lang, 'long');
  const tone = open
    ? urgent
      ? {
          soft: colors.dangerSoft,
          border: colors.danger,
          ink: colors.dangerText,
          bar: colors.danger,
        }
      : {
          soft: colors.primarySoft,
          border: colors.primarySoftHover,
          ink: colors.primaryText,
          bar: colors.primary,
        }
    : {
        soft: colors.surfaceHover,
        border: colors.border,
        ink: colors.textSecondary,
        bar: colors.border,
      };

  return (
    <View
      accessibilityLiveRegion="polite"
      style={[
        {
          borderRadius: radii.lg + 6,
          borderWidth: 1,
          borderColor: tone.border,
          backgroundColor: colors.surface,
          overflow: 'hidden',
        },
        shadows.sm,
      ]}
    >
      <LinearGradient
        colors={[tone.soft, colors.surface]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        locations={[0, 0.8]}
        style={{ padding: 16, gap: 12 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: 14,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: tone.border,
            }}
          >
            <Ionicons
              name={open ? (urgent ? 'alarm' : 'lock-open') : 'lock-closed'}
              size={22}
              color={tone.ink}
            />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text weight="bold">
              {open ? t('window.openTitle', { date }) : t('window.closedTitle')}
            </Text>
            <Text
              variant="caption"
              color={open && extended ? colors.primaryText : colors.textMuted}
            >
              {open
                ? extended
                  ? t('window.extendedUntil', { time: formatTime(closesAt.toISOString(), lang) })
                  : t('window.closesAt', { time: formatTime(closesAt.toISOString(), lang) })
                : t('window.opensAt', { time: formatTime(opensAt.toISOString(), lang), date })}
            </Text>
          </View>
        </View>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <View style={{ gap: 2 }}>
            <Text variant="caption" weight="semibold" color={colors.textMuted}>
              {open ? t('window.closesIn') : t('window.opensIn')}
            </Text>
            <Text
              variant="display"
              weight="bold"
              color={tone.ink}
              accessibilityRole="timer"
              style={{ fontVariant: ['tabular-nums'] }}
            >
              {formatClock((open ? closesAt : opensAt).toISOString(), now)}
            </Text>
          </View>
        </View>
        {open ? (
          <View
            style={{
              height: 6,
              borderRadius: 3,
              backgroundColor: colors.surface,
              overflow: 'hidden',
            }}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <View
              style={{
                width: `${Math.round(used * 100)}%`,
                height: 6,
                borderRadius: 3,
                backgroundColor: tone.bar,
              }}
            />
          </View>
        ) : null}
      </LinearGradient>
    </View>
  );
}

/**
 * Small native charts for the Reports tab: drawn with views, animated with
 * Reanimated (bars grow in when the period changes), and readable without
 * colour alone (morning and evening also differ in lightness, and every
 * figure is written out next to its bar or in the day panel).
 */
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { fromPaise } from '@dms/domain';
import { formatBusinessDate, formatMoney } from '@dms/i18n';
import { Text } from '@/components/ui';
import type { DayBar } from '@/lib/demo-reports';
import { useLang } from '@/lib/i18n';
import { colors, radii } from '@/theme';

export const AM_COLOR = colors.primaryAccent;
export const PM_COLOR = colors.info;
const CHART_H = 150;

/** 0 → 1 each time `key` changes: bars grow from the baseline. */
export function useGrow(key: unknown) {
  const p = useSharedValue(0);
  useEffect(() => {
    p.value = 0;
    p.value = withTiming(1, { duration: 650, easing: Easing.out(Easing.cubic) });
  }, [key, p]);
  return p;
}

function Bar({
  am,
  pm,
  max,
  grow,
  selected,
  dim,
  onPress,
  label,
}: {
  am: number;
  pm: number;
  max: number;
  grow: SharedValue<number>;
  selected: boolean;
  dim: boolean;
  onPress: () => void;
  label: string;
}) {
  const amH = max ? (am / max) * CHART_H : 0;
  const pmH = max ? (pm / max) * CHART_H : 0;
  const amStyle = useAnimatedStyle(() => ({ height: amH * grow.value }));
  const pmStyle = useAnimatedStyle(() => ({ height: pmH * grow.value }));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      hitSlop={{ top: 8, bottom: 8 }}
      style={{ flex: 1, height: CHART_H, justifyContent: 'flex-end', alignItems: 'center' }}
    >
      <View
        style={{
          width: '72%',
          maxWidth: 26,
          minWidth: 4,
          justifyContent: 'flex-end',
          opacity: dim ? 0.35 : 1,
        }}
      >
        <Animated.View
          style={[
            {
              backgroundColor: PM_COLOR,
              borderTopLeftRadius: 4,
              borderTopRightRadius: 4,
            },
            pmStyle,
          ]}
        />
        <Animated.View
          style={[
            {
              backgroundColor: AM_COLOR,
              borderTopLeftRadius: pm ? 0 : 4,
              borderTopRightRadius: pm ? 0 : 4,
            },
            amStyle,
          ]}
        />
      </View>
    </Pressable>
  );
}

/** Order value per day, morning under evening; tap a bar for that day's figures. */
export function DayBars({ days }: { days: DayBar[] }) {
  const { t } = useTranslation(['mobile', 'common']);
  const lang = useLang();
  const [selected, setSelected] = useState<number | null>(null);
  const grow = useGrow(days.length + ':' + days[0]?.date);
  useEffect(() => setSelected(null), [days.length]);
  const max = Math.max(1, ...days.map((d) => d.am + d.pm));
  const money = (paise: number) => formatMoney(fromPaise(paise), lang);
  const pick = selected ?? null;
  const day = pick !== null ? days[pick] : null;
  const ticks = [0, Math.floor((days.length - 1) / 2), days.length - 1];

  return (
    <View style={{ gap: 10 }}>
      {/* The chosen day, or how to choose one. */}
      <View
        style={{
          minHeight: 54,
          padding: 10,
          borderRadius: radii.md,
          backgroundColor: day ? colors.primaryTint : colors.surfaceHover,
          justifyContent: 'center',
        }}
      >
        {day ? (
          <View style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
              <Text weight="bold">{formatBusinessDate(day.date, lang, 'long')}</Text>
              <Text weight="bold" color={colors.primaryText}>
                {day.am + day.pm ? money(day.am + day.pm) : t('mobile:reports.noOrdersDay')}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 14, flexWrap: 'wrap' }}>
              <Legend color={AM_COLOR} text={`${t('common:cycle.AM')}: ${money(day.am)}`} />
            </View>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name="hand-left-outline" size={16} color={colors.textMuted} />
            <Text variant="caption" color={colors.textMuted} style={{ flex: 1 }}>
              {t('mobile:reports.tapBar')}
            </Text>
          </View>
        )}
      </View>

      <View>
        <Text variant="caption" color={colors.textMuted} style={{ marginBottom: 4 }}>
          {formatMoney(fromPaise(max), lang, { compact: true })}
        </Text>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-end',
            gap: days.length > 10 ? 2 : 8,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
            borderTopWidth: 1,
            borderTopColor: colors.borderSubtle,
            borderStyle: 'dashed',
          }}
        >
          {days.map((d, i) => (
            <Bar
              key={d.date}
              am={d.am}
              pm={d.pm}
              max={max}
              grow={grow}
              selected={pick === i}
              dim={pick !== null && pick !== i}
              onPress={() => setSelected(pick === i ? null : i)}
              label={`${formatBusinessDate(d.date, lang)}: ${money(d.am + d.pm)}`}
            />
          ))}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
          {ticks.map((i, k) => (
            <Text
              key={k}
              variant="caption"
              color={colors.textMuted}
              style={{ flex: 1, textAlign: k === 0 ? 'left' : k === 1 ? 'center' : 'right' }}
            >
              {days[i] ? formatBusinessDate(days[i].date, lang).replace(/\s\d{4}$/, '') : ''}
            </Text>
          ))}
        </View>
      </View>
    </View>
  );
}

export function Legend({ color, text }: { color: string; text: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: color }} />
      <Text variant="caption" color={colors.textSecondary}>
        {text}
      </Text>
    </View>
  );
}

/** One row of a horizontal bar chart: label, value, bar that grows in. */
export function HBar({
  label,
  value,
  sub,
  fraction,
  color,
  grow,
  index = 0,
}: {
  label: string;
  value: string;
  sub?: string;
  fraction: number;
  color: string;
  grow: SharedValue<number>;
  index?: number;
}) {
  const w = useSharedValue(0);
  useEffect(() => {
    w.value = 0;
    w.value = withDelay(index * 70, withTiming(Math.max(0.02, fraction), { duration: 600 }));
  }, [fraction, index, w, grow]);
  const bar = useAnimatedStyle(() => ({ width: `${w.value * 100}%` }));
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
        <Text weight="semibold" numberOfLines={1} style={{ flex: 1 }}>
          {label}
        </Text>
        <Text weight="bold">{value}</Text>
      </View>
      <View
        style={{
          height: 10,
          borderRadius: 5,
          backgroundColor: colors.surfaceHover,
          overflow: 'hidden',
        }}
      >
        <Animated.View style={[{ height: 10, borderRadius: 5, backgroundColor: color }, bar]} />
      </View>
      {sub ? (
        <Text variant="caption" color={colors.textMuted}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

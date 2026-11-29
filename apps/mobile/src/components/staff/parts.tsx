/**
 * Pieces the staff screens share, in the distributor app's visual language:
 * pill chips, the delivery picker (a sliding segmented control for today or
 * tomorrow and a rounded cycle drop-down), route chips limited to the staff
 * member's routes, statistic cards and section titles.
 */
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { addDays, businessDateOf, type BusinessDate } from '@dms/domain';
import { localized } from '@dms/i18n';
import { PressableScale } from '@/components/motion';
import { Segmented, Text } from '@/components/ui';
import type { CycleCode } from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { colors, radii, shadows } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** A pill chip: brand orange when chosen, soft and quiet when not. */
export function Chip({
  label,
  on,
  onPress,
  icon,
}: {
  label: string;
  on: boolean;
  onPress: () => void;
  icon?: IconName;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 14,
        height: 36,
        borderRadius: radii.full,
        backgroundColor: on ? colors.primary : pressed ? colors.primarySoft : colors.surface,
        borderWidth: 1,
        borderColor: on ? colors.primary : colors.primarySoftHover,
      })}
    >
      {icon ? (
        <Ionicons name={icon} size={15} color={on ? colors.textOnPrimary : colors.primaryText} />
      ) : null}
      <Text
        variant="label"
        weight="bold"
        color={on ? colors.textOnPrimary : colors.textSecondary}
        singleLine
      >
        {label}
      </Text>
    </Pressable>
  );
}

export interface Slot {
  date: BusinessDate;
  cycle: CycleCode | 'ALL';
}

/**
 * Which delivery: today or tomorrow on the app's sliding segmented control,
 * on one soft card. There is one morning cycle (DEC-057), so no cycle picker;
 * `allowAll` is kept for callers and has no effect.
 */
export function SlotPicker({
  value,
  onChange,
  allowAll: _allowAll,
}: {
  value: Slot;
  onChange: (s: Slot) => void;
  allowAll?: boolean;
}) {
  const { t } = useTranslation(['mobile', 'common', 'dashboard']);
  const today = businessDateOf(new Date());
  const days = [
    { value: today, label: t('mobile:staff.today') },
    { value: addDays(today, 1), label: t('mobile:staff.tomorrow') },
  ];
  return (
    <View
      style={[
        {
          gap: 10,
          padding: 10,
          borderRadius: radii.lg + 8,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.borderSubtle,
        },
        shadows.sm,
      ]}
    >
      <Segmented
        value={value.date}
        onChange={(date) => onChange({ ...value, date })}
        label={t('dashboard:filters.date')}
        options={days}
      />
    </View>
  );
}

/** "All routes" plus each route the staff member may see (one route: no chips). */
export function RouteChips({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (id: number | null) => void;
}) {
  const { t } = useTranslation('mobile');
  const lang = useLang();
  const { routes } = useStaff();
  if (routes.length <= 1) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 2 }}
    >
      <Chip
        label={t('staff.allRoutes')}
        on={value === null}
        onPress={() => onChange(null)}
        icon="navigate-outline"
      />
      {routes.map((r) => (
        <Chip
          key={r.id}
          label={localized(r.nameEn, r.nameHi, lang)}
          on={value === r.id}
          onPress={() => onChange(r.id)}
        />
      ))}
    </ScrollView>
  );
}

type Tone = 'brand' | 'info' | 'success' | 'warning' | 'danger';

const TONES: Record<
  Tone,
  { soft: string; border: string; from: string; to: string; text: string }
> = {
  brand: {
    soft: colors.primarySoft,
    border: colors.primarySoftHover,
    from: colors.primaryAccent,
    to: colors.primary,
    text: colors.primaryText,
  },
  warning: {
    soft: colors.primarySoft,
    border: colors.primarySoftHover,
    from: colors.primaryAccent,
    to: colors.primary,
    text: colors.orangeText,
  },
  info: {
    soft: colors.infoSoft,
    border: colors.infoBorder,
    from: '#5B8FE8',
    to: colors.infoText,
    text: colors.infoText,
  },
  success: {
    soft: colors.successSoft,
    border: colors.successBorder,
    from: '#3FA66B',
    to: colors.successText,
    text: colors.successText,
  },
  danger: {
    soft: colors.dangerSoft,
    border: colors.danger,
    from: '#E0605A',
    to: colors.danger,
    text: colors.dangerText,
  },
};

/**
 * A statistic, styled as the distributor app's delivery cards: a tint that
 * fades into the card, a gradient icon tile, the value large, the title and
 * an optional supporting line. Pressable ones spring gently.
 */
export function Kpi({
  icon,
  label,
  value,
  hint,
  tone = 'brand',
  onPress,
  wide,
}: {
  icon: IconName;
  label: string;
  value: string;
  hint?: string;
  tone?: Tone;
  onPress?: () => void;
  /** Take the whole row (an odd last card). */
  wide?: boolean;
}) {
  const look = TONES[tone];
  const body = (
    <View
      style={[
        {
          flexGrow: 1,
          minHeight: 116,
          gap: 10,
          padding: 14,
          borderRadius: radii.lg + 6,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: look.border,
          overflow: 'hidden',
        },
        shadows.sm,
      ]}
    >
      <LinearGradient
        colors={[look.soft, colors.surface]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        locations={[0, 0.75]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <LinearGradient
          colors={[look.from, look.to]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{
            width: 38,
            height: 38,
            borderRadius: 12,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={icon} size={19} color={colors.textOnPrimary} />
        </LinearGradient>
        {onPress ? <Ionicons name="chevron-forward" size={16} color={look.text} /> : null}
      </View>
      <View style={{ gap: 2 }}>
        <Text variant="title" weight="bold" singleLine>
          {value}
        </Text>
        <Text variant="caption" weight="semibold" color={colors.textSecondary} numberOfLines={2}>
          {label}
        </Text>
        {hint ? (
          <Text variant="caption" color={look.text} singleLine>
            {hint}
          </Text>
        ) : null}
      </View>
    </View>
  );
  return (
    <View style={{ flexBasis: wide ? '100%' : '47%', flexGrow: 1 }}>
      {onPress ? (
        <PressableScale
          onPress={onPress}
          accessibilityLabel={`${label}: ${value}`}
          style={{ flexGrow: 1 }}
        >
          {body}
        </PressableScale>
      ) : (
        body
      )}
    </View>
  );
}

export function SectionTitle({
  children,
  right,
  hint,
}: {
  children: ReactNode;
  right?: ReactNode;
  hint?: string;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        gap: 8,
        paddingHorizontal: 4,
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="heading" weight="bold">
          {children}
        </Text>
        {hint ? (
          <Text variant="caption" color={colors.textMuted}>
            {hint}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
}

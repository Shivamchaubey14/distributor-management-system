/**
 * Native-style building blocks: a section header (title left, optional action
 * right) and a grouped list (one rounded surface, rows divided by hairlines),
 * as Android and iOS settings and banking apps lay out lists.
 */
import { Ionicons } from '@expo/vector-icons';
import { Children, type ComponentProps, type ReactNode } from 'react';
import { View } from 'react-native';
import { PressableScale } from '@/components/motion';
import { Text } from '@/components/ui';
import { colors, radii, shadows } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

export function SectionHeader({
  title,
  action,
  onAction,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingHorizontal: 4,
        marginBottom: 10,
      }}
    >
      <Text variant="heading" weight="bold" singleLine style={{ flexShrink: 1 }}>
        {title}
      </Text>
      {action && onAction ? (
        <PressableScale onPress={onAction} accessibilityRole="link">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, paddingVertical: 4 }}>
            <Text variant="label" weight="bold" color={colors.primaryText} singleLine>
              {action}
            </Text>
            <Ionicons name="chevron-forward" size={15} color={colors.primaryText} />
          </View>
        </PressableScale>
      ) : null}
    </View>
  );
}

/** One rounded surface; its rows are separated by hairlines. */
export function GroupedList({ children }: { children: ReactNode }) {
  const rows = Children.toArray(children);
  return (
    <View
      style={[
        {
          borderRadius: radii.lg + 4,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.borderSubtle,
          overflow: 'hidden',
        },
        shadows.sm,
      ]}
    >
      {rows.map((row, i) => (
        <View
          key={i}
          style={i === 0 ? undefined : { borderTopWidth: 1, borderTopColor: colors.borderSubtle }}
        >
          {row}
        </View>
      ))}
    </View>
  );
}

/** A tappable list row: leading icon tile, text, optional trailing content, chevron. */
export function ListRow({
  icon,
  iconColor = colors.primary,
  iconBg = colors.primaryTint,
  title,
  subtitle,
  trailing,
  footer,
  onPress,
  accessibilityLabel,
}: {
  icon: IconName;
  iconColor?: string;
  iconBg?: string;
  title: string;
  subtitle?: string;
  trailing?: ReactNode;
  /** A line under the text spanning the row, e.g. badges. */
  footer?: ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  return (
    <PressableScale onPress={onPress} accessibilityLabel={accessibilityLabel ?? title}>
      <View style={{ flexDirection: 'row', gap: 12, paddingHorizontal: 14, paddingVertical: 13 }}>
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 12,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: iconBg,
          }}
        >
          <Ionicons name={icon} size={20} color={iconColor} />
        </View>
        <View style={{ flex: 1, gap: 2, justifyContent: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text weight="bold" singleLine style={{ flex: 1 }}>
              {title}
            </Text>
            {trailing}
          </View>
          {subtitle ? (
            <Text variant="caption" color={colors.textMuted} singleLine>
              {subtitle}
            </Text>
          ) : null}
          {footer ? <View style={{ marginTop: 6 }}>{footer}</View> : null}
        </View>
        {onPress ? (
          <View style={{ justifyContent: 'center' }}>
            <Ionicons name="chevron-forward" size={16} color={colors.textDisabled} />
          </View>
        ) : null}
      </View>
    </PressableScale>
  );
}

/**
 * The frame every PIN screen shares: logo, a round badge, the title and hint,
 * a message line (errors in red), the keypad, and room for a link below.
 */
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { BrandHeader } from '@/components/brand';
import { Reveal } from '@/components/motion';
import { Screen, Text } from '@/components/ui';
import { colors, shadows } from '@/theme';

export function PinScreen({
  icon,
  title,
  hint,
  message,
  error,
  top,
  children,
  footer,
  edges = ['top', 'bottom'],
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  hint?: string;
  message?: string | null;
  error?: boolean;
  /** Above the logo (a back button). */
  top?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** Under a ScreenHeader, leave the top inset to the header. */
  edges?: ('top' | 'bottom')[];
}) {
  return (
    <Screen edges={edges} contentStyle={{ gap: 20, alignItems: 'center', paddingBottom: 28 }}>
      {top ? <View style={{ alignSelf: 'stretch' }}>{top}</View> : null}
      <Reveal index={0} style={{ alignItems: 'center', gap: 18 }}>
        <View style={{ alignSelf: 'center' }}>
          <BrandHeader width={150} />
        </View>
        <LinearGradient
          colors={[colors.primaryAccent, colors.primary]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[
            {
              width: 64,
              height: 64,
              borderRadius: 32,
              alignItems: 'center',
              justifyContent: 'center',
            },
            shadows.md,
          ]}
        >
          <Ionicons name={icon} size={30} color={colors.textOnPrimary} />
        </LinearGradient>
        <View style={{ alignItems: 'center', gap: 4, paddingHorizontal: 8 }}>
          <Text variant="title" quicksand align="center">
            {title}
          </Text>
          {hint ? (
            <Text color={colors.textMuted} align="center">
              {hint}
            </Text>
          ) : null}
        </View>
      </Reveal>
      <View style={{ minHeight: 22 }}>
        {message ? (
          <Text
            variant="label"
            weight="semibold"
            color={error ? colors.dangerText : colors.successText}
            align="center"
            accessibilityRole="alert"
          >
            {message}
          </Text>
        ) : null}
      </View>
      <Reveal index={1}>{children}</Reveal>
      {footer ? <Reveal index={2}>{footer}</Reveal> : null}
    </Screen>
  );
}

/**
 * The mobile UI kit, matching the web's Saffron components: text in the type
 * scale, buttons (48 dp tall, the mobile size in DESIGN_SYSTEM.md), cards,
 * text fields, icon chips and the screen frame. Screens build from these and
 * never style raw colours.
 */
import { Ionicons } from '@expo/vector-icons';
import type { ComponentProps, ReactNode } from 'react';
import { forwardRef, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text as RNText,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextProps as RNTextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { useLang } from '@/lib/i18n';
import { colors, radii, shadows, textStyle, type TextVariant } from '@/theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

export interface TextProps extends RNTextProps {
  variant?: TextVariant;
  weight?: 'regular' | 'semibold' | 'bold';
  color?: string;
  align?: TextStyle['textAlign'];
  /**
   * Keep to one line: the text shrinks to fit (down to 75%) instead of
   * wrapping. Used for buttons, switches and short links, so Hindi labels,
   * which run longer than English, never break onto a second line.
   */
  singleLine?: boolean;
  /**
   * Quicksand Bold, the web's sign-in heading font ("Sign in", the welcome
   * headline). Hindi keeps Tiro Devanagari Hindi, which Quicksand lacks.
   */
  quicksand?: boolean;
}

export function Text({
  variant = 'body',
  weight,
  color,
  align,
  singleLine,
  quicksand,
  style,
  ...props
}: TextProps) {
  const lang = useLang();
  return (
    <RNText
      {...(singleLine
        ? { numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.75 }
        : null)}
      {...props}
      style={[
        textStyle(variant, lang, weight),
        color ? { color } : null,
        align ? { textAlign: align } : null,
        quicksand && lang !== 'hi' ? { fontFamily: 'Quicksand_700Bold' } : null,
        style,
      ]}
    />
  );
}

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';

const BUTTON: Record<ButtonVariant, { bg: string; fg: string; border?: string; pressed: string }> =
  {
    primary: { bg: colors.primary, fg: colors.textOnPrimary, pressed: colors.primaryHover },
    secondary: {
      bg: colors.primarySoft,
      fg: colors.primaryText,
      border: colors.primarySoftHover,
      pressed: colors.primarySoftHover,
    },
    outline: {
      bg: colors.surface,
      fg: colors.text,
      border: colors.borderStrong,
      pressed: colors.surfaceHover,
    },
    ghost: { bg: 'transparent', fg: colors.textSecondary, pressed: colors.surfaceHover },
    danger: { bg: colors.dangerText, fg: colors.textOnPrimary, pressed: colors.dangerHover },
  };

export interface ButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  title: string;
  variant?: ButtonVariant;
  icon?: IconName;
  loading?: boolean;
  size?: 'md' | 'sm';
  style?: StyleProp<ViewStyle>;
}

export function Button({
  title,
  variant = 'primary',
  icon,
  loading = false,
  size = 'md',
  disabled,
  style,
  ...props
}: ButtonProps) {
  const tone = BUTTON[variant];
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: loading }}
      disabled={off}
      {...props}
      style={({ pressed }) => [
        {
          minHeight: size === 'md' ? 48 : 40,
          paddingHorizontal: size === 'md' ? 20 : 14,
          borderRadius: radii.md,
          backgroundColor: pressed ? tone.pressed : tone.bg,
          borderWidth: tone.border ? 1 : 0,
          borderColor: tone.border,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          opacity: off && !loading ? 0.5 : 1,
        },
        variant === 'primary' && !off ? shadows.sm : null,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={tone.fg} />
      ) : icon ? (
        <Ionicons name={icon} size={18} color={tone.fg} />
      ) : null}
      <Text
        variant={size === 'md' ? 'subheading' : 'label'}
        weight="bold"
        color={tone.fg}
        singleLine
        style={{ flexShrink: 1 }}
      >
        {title}
      </Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Card and icon chip
// ---------------------------------------------------------------------------

export function Card({
  children,
  tone = 'plain',
  style,
}: {
  children: ReactNode;
  /** "soft" is the orange wash used for hero cards. */
  tone?: 'plain' | 'soft';
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        {
          backgroundColor: tone === 'soft' ? colors.primarySoft : colors.surface,
          borderRadius: radii.lg,
          borderWidth: 1,
          borderColor: tone === 'soft' ? colors.primarySoftHover : colors.border,
          padding: 16,
        },
        tone === 'plain' ? shadows.sm : null,
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** The orange gradient-style chip the web uses for icons. */
export function IconChip({ name, size = 44 }: { name: IconName; size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radii.lg,
        backgroundColor: colors.primaryAccent,
        alignItems: 'center',
        justifyContent: 'center',
        ...shadows.sm,
      }}
    >
      <Ionicons name={name} size={size * 0.48} color={colors.textOnPrimary} />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Text field
// ---------------------------------------------------------------------------

export interface FieldProps extends TextInputProps {
  label: string;
  helper?: string;
  error?: string | null;
  /** Fixed text before the input, e.g. "+91". */
  prefix?: string;
  /** Marks the field as required with a red star, as on the web. */
  required?: boolean;
  /** Something at the end of the box, e.g. a show-password button. */
  trailing?: ReactNode;
}

export const Field = forwardRef<ComponentRef<typeof TextInput>, FieldProps>(function Field(
  { label, helper, error, prefix, required, trailing, style, ...props },
  ref,
) {
  const lang = useLang();
  return (
    <View style={{ gap: 6 }}>
      <Text variant="label" color={colors.text}>
        {label}
        {required ? (
          <Text variant="label" color={colors.dangerText}>
            {' *'}
          </Text>
        ) : null}
      </Text>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 48,
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: error ? colors.danger : colors.borderInput,
          backgroundColor: colors.surface,
          paddingHorizontal: 14,
          gap: 8,
        }}
      >
        {prefix ? (
          <Text weight="semibold" color={colors.textMuted}>
            {prefix}
          </Text>
        ) : null}
        <TextInput
          ref={ref}
          placeholderTextColor={colors.textDisabled}
          accessibilityLabel={label}
          {...props}
          style={[
            textStyle('subheading', lang, 'semibold'),
            { flex: 1, paddingVertical: 10 },
            style,
          ]}
        />
        {trailing}
      </View>
      {error ? (
        <Text variant="caption" color={colors.dangerText} accessibilityRole="alert">
          {error}
        </Text>
      ) : helper ? (
        <Text variant="caption" color={colors.textMuted}>
          {helper}
        </Text>
      ) : null}
    </View>
  );
});

// ---------------------------------------------------------------------------
// Screen frame
// ---------------------------------------------------------------------------

export function Screen({
  children,
  scroll = true,
  edges = ['top'],
  contentStyle,
  refreshing,
  onRefresh,
}: {
  children: ReactNode;
  scroll?: boolean;
  edges?: Edge[];
  contentStyle?: StyleProp<ViewStyle>;
  /** Pull to refresh (scrolling screens only). */
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const body = [{ padding: 16, gap: 16 }, contentStyle];
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: colors.bg }}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={body}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={!!refreshing}
                onRefresh={onRefresh}
                colors={[colors.primary]}
                tintColor={colors.primary}
              />
            ) : undefined
          }
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[{ flex: 1 }, body]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

// Segmented switch with a sliding pill (Distributor / Dairy staff, English / हिन्दी).
export { Segmented } from './segmented';
export { Dropdown, type DropdownOption } from './dropdown';

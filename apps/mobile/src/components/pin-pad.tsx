/**
 * PIN entry for quick unlock: four dots that fill as digits are pressed, a
 * large phone-style keypad (thumb-sized keys), an optional fingerprint or face
 * key, and a shake when the PIN is wrong. Calls onComplete with the 4 digits.
 */
import { Ionicons } from '@expo/vector-icons';
import { forwardRef, useImperativeHandle, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Text } from '@/components/ui';
import { PIN_LENGTH } from '@/stores/unlock';
import { colors } from '@/theme';

export interface PinPadHandle {
  /** Shake and clear: the PIN was wrong or did not match. */
  reject: () => void;
  clear: () => void;
}

export const PinPad = forwardRef<
  PinPadHandle,
  {
    onComplete: (pin: string) => void;
    /** Shown in the bottom-left key when the phone has it set up. */
    biometric?: { icon: 'finger-print' | 'scan'; label: string; onPress: () => void } | null;
    disabled?: boolean;
  }
>(function PinPad({ onComplete, biometric, disabled }, ref) {
  const { t } = useTranslation('mobile');
  const [digits, setDigits] = useState('');
  const shake = useSharedValue(0);
  useImperativeHandle(ref, () => ({
    reject: () => {
      shake.value = withSequence(
        withTiming(-12, { duration: 50 }),
        withTiming(12, { duration: 50 }),
        withTiming(-8, { duration: 50 }),
        withTiming(8, { duration: 50 }),
        withTiming(0, { duration: 50 }),
      );
      setDigits('');
    },
    clear: () => setDigits(''),
  }));
  const dotsStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));

  const press = (d: string) => {
    if (disabled || digits.length >= PIN_LENGTH) return;
    const next = digits + d;
    setDigits(next);
    if (next.length === PIN_LENGTH) setTimeout(() => onComplete(next), 120);
  };

  return (
    <View style={{ alignItems: 'center', gap: 28 }}>
      <Animated.View
        accessibilityLabel={t('pin.entered', { count: digits.length, total: PIN_LENGTH })}
        style={[{ flexDirection: 'row', gap: 18 }, dotsStyle]}
      >
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <View
            key={i}
            style={{
              width: 16,
              height: 16,
              borderRadius: 8,
              borderWidth: 2,
              borderColor: colors.primary,
              backgroundColor: i < digits.length ? colors.primary : 'transparent',
            }}
          />
        ))}
      </Animated.View>
      <NumberPad
        onDigit={press}
        onDelete={() => setDigits((d) => d.slice(0, -1))}
        canDelete={digits.length > 0}
        disabled={disabled}
        extra={biometric}
      />
    </View>
  );
});

/**
 * The app's own number pad (PIN and one-time code): 1–9, 0, delete, and an
 * optional key bottom-left (fingerprint or face). Thumb-sized round keys, so
 * the phone's keyboard never has to open.
 */
export function NumberPad({
  onDigit,
  onDelete,
  canDelete,
  disabled,
  extra,
}: {
  onDigit: (d: string) => void;
  onDelete: () => void;
  canDelete: boolean;
  disabled?: boolean;
  extra?: {
    icon: React.ComponentProps<typeof Ionicons>['name'];
    label: string;
    onPress: () => void;
  } | null;
}) {
  const { t } = useTranslation('mobile');
  return (
    <View
      style={{
        width: 288,
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        rowGap: 14,
      }}
    >
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => (
        <Key key={k} label={k} onPress={() => onDigit(k)} disabled={disabled} />
      ))}
      {extra ? (
        <Key
          icon={extra.icon}
          label={extra.label}
          onPress={extra.onPress}
          disabled={disabled}
          quiet
        />
      ) : (
        <View style={{ width: 80, height: 72 }} />
      )}
      <Key label="0" onPress={() => onDigit('0')} disabled={disabled} />
      <Key
        icon="backspace-outline"
        label={t('pin.delete')}
        onPress={onDelete}
        disabled={disabled || !canDelete}
        quiet
      />
    </View>
  );
}

function Key({
  label,
  icon,
  onPress,
  disabled,
  quiet,
}: {
  label: string;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  onPress: () => void;
  disabled?: boolean;
  quiet?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 80,
        height: 72,
        borderRadius: 36,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: quiet
          ? pressed
            ? colors.primarySoft
            : 'transparent'
          : pressed
            ? colors.primarySoftHover
            : colors.surface,
        borderWidth: quiet ? 0 : 1,
        borderColor: colors.borderSubtle,
        opacity: disabled ? 0.4 : 1,
      })}
    >
      {icon ? (
        <Ionicons name={icon} size={28} color={colors.primary} />
      ) : (
        <Text variant="title" weight="bold">
          {label}
        </Text>
      )}
    </Pressable>
  );
}

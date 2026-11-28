import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable } from 'react-native';
import { Text } from '@/components/ui';
import { colors } from '@/theme';

/** Initials on a warm tile: who the shop is at a glance. */
export function ShopAvatar({
  name,
  inactive,
  size = 46,
}: {
  name: string;
  inactive?: boolean;
  size?: number;
}) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  return (
    <LinearGradient
      colors={
        inactive ? [colors.surfaceHover, colors.border] : [colors.primaryAccent, colors.primary]
      }
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.3,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text weight="bold" color={inactive ? colors.textSecondary : colors.textOnPrimary}>
        {initials}
      </Text>
    </LinearGradient>
  );
}

/** Tap to call opens the phone's dialer (FR-RET-08). */
export function CallButton({ mobile, name }: { mobile: string; name: string }) {
  const { t } = useTranslation('mobile');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('retailers.call', { name })}
      onPress={() => void Linking.openURL(`tel:${mobile}`)}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.successSoft : colors.surface,
        borderWidth: 1,
        borderColor: colors.successBorder,
      })}
    >
      <Ionicons name="call" size={20} color={colors.success} />
    </Pressable>
  );
}

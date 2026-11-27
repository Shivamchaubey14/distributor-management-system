import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/ui';
import { colors } from '@/theme';

/** Top bar for screens that open over the tabs: back, title (and a line under it), action. */
export function ScreenHeader({
  title,
  subtitle,
  right,
  fallback = '/orders',
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  /** Where Back goes when there is no screen to go back to. */
  fallback?: Href;
}) {
  const { t } = useTranslation('common');
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        paddingTop: insets.top,
        backgroundColor: colors.bg,
        borderBottomWidth: 1,
        borderBottomColor: colors.borderSubtle,
      }}
    >
      <View
        style={{
          minHeight: 60,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingHorizontal: 8,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('actions.back')}
          onPress={() => (router.canGoBack() ? router.back() : router.navigate(fallback))}
          hitSlop={6}
          style={({ pressed }) => ({
            width: 44,
            height: 44,
            borderRadius: 22,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pressed ? colors.primarySoft : 'transparent',
          })}
        >
          <Ionicons name="arrow-back" size={22} color={colors.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text variant="subheading" weight="bold" singleLine>
            {title}
          </Text>
          {subtitle ? (
            <Text variant="caption" color={colors.textMuted} singleLine>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {right}
      </View>
    </View>
  );
}

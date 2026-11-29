import Constants from 'expo-constants';
import { type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { BrandHeader } from '@/components/brand';
import { ScreenHeader } from '@/components/screen-header';
import { Text } from '@/components/ui';
import { colors, radii } from '@/theme';

/** About (FR-PRF-07): the app, its version, and what the demo keeps on the phone. */
export default function AboutScreen() {
  const { t } = useTranslation('mobile');
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title={t('about.title')} fallback={'/more' as Href} />
      <ScrollView contentContainerStyle={{ padding: 24, gap: 18, alignItems: 'center' }}>
        <BrandHeader width={200} />
        <View style={{ alignItems: 'center', gap: 4 }}>
          <Text variant="heading" weight="bold">
            {t('about.app')}
          </Text>
          <Text color={colors.textMuted}>
            {t('about.version', { version: Constants.expoConfig?.version ?? '1.0.0' })}
          </Text>
          <Text variant="caption" color={colors.textMuted} align="center">
            {t('about.made')}
          </Text>
        </View>
        <View
          style={{
            padding: 14,
            borderRadius: radii.md,
            backgroundColor: colors.primaryTint,
            alignSelf: 'stretch',
          }}
        >
          <Text variant="caption" color={colors.textSecondary} align="center">
            {t('about.data')}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

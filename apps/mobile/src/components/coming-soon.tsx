import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { Edge } from 'react-native-safe-area-context';
import { Card, IconChip, Screen, Text, type IconName } from '@/components/ui';
import { colors } from '@/theme';

/** A tab whose screen is not built yet: its title and a short note. */
export function ComingSoon({
  title,
  icon,
  edges = ['top'],
  showTitle = true,
}: {
  title: string;
  icon: IconName;
  /** Screens without the app header (e.g. registration) pass ['top', 'bottom']. */
  edges?: Edge[];
  /** False when a screen header already shows the title. */
  showTitle?: boolean;
}) {
  const { t } = useTranslation('mobile');
  return (
    <Screen edges={edges}>
      {showTitle ? <Text variant="title">{title}</Text> : null}
      <Card style={{ alignItems: 'center', gap: 12, paddingVertical: 32 }}>
        <IconChip name={icon} size={56} />
        <View style={{ gap: 4, alignItems: 'center' }}>
          <Text variant="subheading">{t('soon.title')}</Text>
          <Text color={colors.textMuted} align="center">
            {t('soon.body')}
          </Text>
        </View>
      </Card>
    </Screen>
  );
}

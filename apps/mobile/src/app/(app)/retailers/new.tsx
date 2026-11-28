import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { RetailerForm } from '@/components/retailers/retailer-form';
import { ScreenHeader } from '@/components/screen-header';
import { colors } from '@/theme';

/** Add a shop (FR-RET-04). */
export default function NewRetailerScreen() {
  const { t } = useTranslation('parties');
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title={t('retailers.add')} fallback="/retailers" />
      <RetailerForm retailer={null} />
    </View>
  );
}

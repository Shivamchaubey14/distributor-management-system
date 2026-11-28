import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { RetailerForm } from '@/components/retailers/retailer-form';
import { ScreenHeader } from '@/components/screen-header';
import { retailerHref, useRetailers } from '@/lib/demo-retailers';
import { colors } from '@/theme';

/** Edit a shop's details (FR-RET-04); its location is updated from the shop's page. */
export default function EditRetailerScreen() {
  const { t } = useTranslation('parties');
  const { id } = useLocalSearchParams<{ id: string }>();
  const retailer = useRetailers((s) => s.retailers.find((r) => r.id === Number(id)));
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={
          retailer ? t('retailers.editTitle', { name: retailer.shopName }) : t('retailers.notFound')
        }
        fallback={retailer ? retailerHref(retailer.id) : '/retailers'}
      />
      {retailer ? <RetailerForm retailer={retailer} /> : null}
    </View>
  );
}

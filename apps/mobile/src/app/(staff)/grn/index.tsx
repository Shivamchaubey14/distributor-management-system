import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { formatBusinessDate, formatDateTime } from '@dms/i18n';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { EmptyState } from '@/components/staff/admin';
import { Button, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { useGrns } from '@/lib/staff/grn';
import { colors } from '@/theme';

const GRN_TONE = { DRAFT: 'info', POSTED: 'success', CANCELLED: 'danger' } as const;

/** GRNs (DEC-059): every truck from the supplier, newest first; New GRN for the dispatcher. */
export default function StaffGrnListScreen() {
  const { t } = useTranslation(['stock', 'mobile']);
  const lang = useLang();
  const staff = useStaff();
  const grns = useGrns((s) => s.grns);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('stock:grn.title')}
        subtitle={t('mobile:grn.subtitle')}
        fallback={'/staff-more' as Href}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        {staff.can('grn.create') ? (
          <Button
            icon="add"
            title={t('stock:grn.new')}
            onPress={() => router.push('/grn/form' as Href)}
          />
        ) : null}
        {staff.can('stock.view') ? (
          <Button
            variant="secondary"
            icon="file-tray-stacked-outline"
            title={t('stock:register.title')}
            onPress={() => router.push('/stock-register' as Href)}
          />
        ) : null}
        {grns.length === 0 ? (
          <EmptyState icon="document-text-outline" title={t('stock:grn.empty')} />
        ) : (
          <Reveal index={0}>
            <GroupedList>
              {grns.map((g) => (
                <PressableScale
                  key={g.id}
                  onPress={() => router.push(`/grn/${g.id}` as Href)}
                  accessibilityLabel={g.grnNumber}
                >
                  <View
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
                  >
                    <View
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: 12,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: colors.primarySoft,
                      }}
                    >
                      <Ionicons name="bus" size={20} color={colors.primaryAccent} />
                    </View>
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text weight="bold" numberOfLines={1}>
                        {g.grnNumber}
                      </Text>
                      <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                        {g.transporterName} · {g.vehicleNo} · {formatDateTime(g.receivedAt, lang)}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Badge tone={GRN_TONE[g.status]}>{t(`stock:status.${g.status}`)}</Badge>
                        <Text
                          variant="caption"
                          weight="semibold"
                          color={colors.textSecondary}
                          singleLine
                          style={{ flexShrink: 1 }}
                        >
                          {t('mobile:grn.crateLine', {
                            net: g.totals.netCrates,
                            returned: g.totals.returnedCrates,
                          })}{' '}
                          · {formatBusinessDate(g.stockDate, lang)}
                        </Text>
                      </View>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                  </View>
                </PressableScale>
              ))}
            </GroupedList>
          </Reveal>
        )}
      </ScrollView>
    </View>
  );
}

import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { formatIndianMobile } from '@dms/domain';
import { formatDateTime } from '@dms/i18n';
import { Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { DistributorStatusBadge, EmptyState } from '@/components/staff/admin';
import { Button, Segmented, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useDistributors } from '@/lib/staff/dairy';
import { detailsOf, useParties } from '@/lib/staff/parties';
import { colors, radii, shadows } from '@/theme';

type View_ = 'PENDING_APPROVAL' | 'REJECTED';

/** Applications waiting for review, oldest first (FR-AUTH-13), and the rejected ones. */
export default function StaffRegistrationsScreen() {
  const { t } = useTranslation(['parties', 'mobile', 'common']);
  const lang = useLang();
  const all = useDistributors();
  const docs = useParties((s) => s.documents);
  const [view, setView] = useState<View_>('PENDING_APPROVAL');
  const list = useMemo(
    () =>
      all
        .filter((d) => d.status === view)
        .map((d) => ({ d, info: detailsOf(d) }))
        .sort((a, b) => a.info.submittedAt.localeCompare(b.info.submittedAt)),
    [all, view],
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('parties:registrations.title')}
        subtitle={t('mobile:manage.registrationsHint')}
        fallback={'/staff-more' as Href}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        <Segmented
          value={view}
          onChange={(v) => setView(v as View_)}
          options={[
            { value: 'PENDING_APPROVAL', label: t('parties:registrations.tabs.pending') },
            { value: 'REJECTED', label: t('parties:registrations.tabs.rejected') },
          ]}
        />
        {list.length === 0 ? (
          <EmptyState
            icon="document-text-outline"
            title={
              view === 'PENDING_APPROVAL'
                ? t('parties:registrations.empty')
                : t('parties:registrations.emptyRejected')
            }
          />
        ) : (
          list.map(({ d, info }, i) => {
            const mine = docs.filter((x) => x.distributorId === d.id);
            const toCheck = mine.filter((x) => x.status === 'PENDING').length;
            return (
              <Reveal key={d.id} index={i}>
                <View
                  style={[
                    {
                      borderRadius: radii.lg + 6,
                      backgroundColor: colors.surface,
                      borderWidth: 1,
                      borderColor:
                        view === 'PENDING_APPROVAL' ? colors.primarySoftHover : colors.borderSubtle,
                      overflow: 'hidden',
                      padding: 16,
                      gap: 12,
                    },
                    shadows.sm,
                  ]}
                >
                  {view === 'PENDING_APPROVAL' ? (
                    <LinearGradient
                      colors={[colors.primarySoft, colors.surface]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 0, y: 1 }}
                      locations={[0, 0.7]}
                      style={{ position: 'absolute', inset: 0 }}
                      pointerEvents="none"
                    />
                  ) : null}
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text variant="subheading" weight="bold">
                        {d.firmName}
                      </Text>
                      <Text variant="caption" color={colors.textMuted}>
                        {d.ownerName}
                      </Text>
                    </View>
                    <DistributorStatusBadge status={d.status} />
                  </View>
                  <View style={{ gap: 6 }}>
                    <Line icon="call-outline" text={formatIndianMobile(d.mobile)} />
                    <Line icon="location-outline" text={`${info.city}, ${info.district}`} />
                    <Line
                      icon="time-outline"
                      text={`${t('parties:registrations.submitted')} ${formatDateTime(info.submittedAt, lang)}`}
                    />
                    <Line
                      icon="document-attach-outline"
                      text={t('mobile:manage.docsLine', { count: mine.length, toCheck })}
                    />
                  </View>
                  {d.statusReason ? (
                    <View
                      style={{
                        borderRadius: radii.md,
                        backgroundColor: colors.dangerSoft,
                        padding: 10,
                      }}
                    >
                      <Text variant="caption" weight="semibold" color={colors.dangerText}>
                        {d.statusReason}
                      </Text>
                    </View>
                  ) : null}
                  <Button
                    variant={view === 'PENDING_APPROVAL' ? 'primary' : 'secondary'}
                    icon={view === 'PENDING_APPROVAL' ? 'arrow-forward' : 'eye-outline'}
                    title={
                      view === 'PENDING_APPROVAL'
                        ? t('parties:registrations.review')
                        : t('common:actions.view')
                    }
                    onPress={() => router.push(`/distributors/${d.id}` as Href)}
                  />
                </View>
              </Reveal>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

function Line({
  icon,
  text,
}: {
  icon: 'call-outline' | 'location-outline' | 'time-outline' | 'document-attach-outline';
  text: string;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Ionicons name={icon} size={16} color={colors.textMuted} />
      <Text variant="caption" weight="semibold" color={colors.textSecondary} style={{ flex: 1 }}>
        {text}
      </Text>
    </View>
  );
}

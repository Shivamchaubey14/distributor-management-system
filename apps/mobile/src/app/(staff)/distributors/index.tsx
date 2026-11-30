import { router, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { formatIndianMobile, type DistributorStatus } from '@dms/domain';
import { localized } from '@dms/i18n';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { ShopAvatar } from '@/components/retailers/parts';
import { ScreenHeader } from '@/components/screen-header';
import { DistributorStatusBadge, EmptyState, SearchBox } from '@/components/staff/admin';
import { Chip, RouteChips } from '@/components/staff/parts';
import { Button, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { routeOf, useDistributors } from '@/lib/staff/dairy';
import { detailsOf } from '@/lib/staff/parties';
import { colors } from '@/theme';
import { Ionicons } from '@expo/vector-icons';

const STATUSES: DistributorStatus[] = [
  'ACTIVE',
  'PENDING_APPROVAL',
  'SUSPENDED',
  'INACTIVE',
  'REJECTED',
];

/**
 * Every distributor and applicant (as the web admin's Distributors): search,
 * route and status, then open one. Applicants have no route yet, so every
 * staff member sees them; approved ones only on the staff member's routes.
 */
export default function StaffDistributorsScreen() {
  const { t } = useTranslation(['parties', 'mobile', 'nav']);
  const lang = useLang();
  const staff = useStaff();
  const all = useDistributors();
  const [routeId, setRouteId] = useState<number | null>(null);
  const [status, setStatus] = useState<DistributorStatus | 'ALL'>('ALL');
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();

  const visible = useMemo(
    () => all.filter((d) => d.routeId === null || staff.inScope(d.routeId)),
    [all, staff],
  );
  const list = useMemo(
    () =>
      visible
        .filter((d) => routeId === null || d.routeId === routeId)
        .filter((d) => status === 'ALL' || d.status === status)
        .filter((d) => {
          if (!needle) return true;
          const city = detailsOf(d).city;
          return [d.firmName, d.ownerName, d.code ?? '', d.mobile, city].some((x) =>
            x.toLowerCase().includes(needle),
          );
        })
        .sort((a, b) => a.firmName.localeCompare(b.firmName)),
    [visible, routeId, status, needle],
  );
  const count = (s: DistributorStatus) => visible.filter((d) => d.status === s).length;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('parties:distributors.title')}
        subtitle={t('mobile:manage.distributorCount', { count: list.length })}
        fallback={'/staff-more' as Href}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        {staff.can('distributors.create') ? (
          <Button
            icon="person-add-outline"
            title={t('parties:distributors.add')}
            onPress={() => router.push('/distributors/form' as Href)}
          />
        ) : null}
        <SearchBox value={q} onChange={setQ} placeholder={t('mobile:manage.searchDistributors')} />
        <RouteChips value={routeId} onChange={setRouteId} />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          <Chip
            label={t('mobile:manage.allStatuses')}
            on={status === 'ALL'}
            onPress={() => setStatus('ALL')}
          />
          {STATUSES.filter((s) => count(s) > 0 || s === status).map((s) => (
            <Chip
              key={s}
              label={`${t(`parties:distributorStatus.${s}`)} · ${count(s)}`}
              on={status === s}
              onPress={() => setStatus(s)}
            />
          ))}
        </ScrollView>

        {list.length === 0 ? (
          <EmptyState icon="people-outline" title={t('mobile:manage.noDistributors')} />
        ) : (
          <Reveal index={0}>
            <GroupedList>
              {list.map((d) => {
                const r = d.routeId ? routeOf(d.routeId) : undefined;
                const off = d.status !== 'ACTIVE';
                return (
                  <PressableScale
                    key={d.id}
                    onPress={() => router.push(`/distributors/${d.id}` as Href)}
                    accessibilityLabel={d.firmName}
                  >
                    <View
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
                    >
                      <ShopAvatar name={d.firmName} inactive={off} size={44} />
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text weight="bold" numberOfLines={1}>
                          {d.firmName}
                        </Text>
                        <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                          {[d.code, d.ownerName, formatIndianMobile(d.mobile)]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 8,
                            marginTop: 2,
                          }}
                        >
                          <DistributorStatusBadge status={d.status} />
                          {r ? (
                            <Text
                              variant="caption"
                              color={colors.textMuted}
                              singleLine
                              style={{ flexShrink: 1 }}
                            >
                              {localized(r.nameEn, r.nameHi, lang)}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                      <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                    </View>
                  </PressableScale>
                );
              })}
            </GroupedList>
          </Reveal>
        )}
      </ScrollView>
    </View>
  );
}

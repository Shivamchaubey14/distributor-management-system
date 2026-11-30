import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { ShopAvatar } from '@/components/retailers/parts';
import { ScreenHeader } from '@/components/screen-header';
import { EmptyState, SearchBox } from '@/components/staff/admin';
import { Chip, RouteChips } from '@/components/staff/parts';
import { Dropdown, Text } from '@/components/ui';
import { useStaff } from '@/lib/staff/access';
import { useDistributors } from '@/lib/staff/dairy';
import { useAllRetailers } from '@/lib/staff/retailers';
import { colors } from '@/theme';

type Filter = 'ALL' | 'ACTIVE' | 'INACTIVE' | 'MISSING';

/**
 * Every distributor's shops (as the web admin's Retailers), on the staff
 * member's routes: search, route, distributor, status or location missing.
 */
export default function StaffShopsScreen() {
  const { t } = useTranslation(['parties', 'mobile', 'common']);
  const staff = useStaff();
  const all = useAllRetailers();
  const distributors = useDistributors();
  const [routeId, setRouteId] = useState<number | null>(null);
  const [distributorId, setDistributorId] = useState('ALL');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();

  const visible = useMemo(() => all.filter((r) => staff.inScope(r.routeId)), [all, staff]);
  const list = useMemo(
    () =>
      visible
        .filter((r) => routeId === null || r.routeId === routeId)
        .filter((r) => distributorId === 'ALL' || r.distributorId === Number(distributorId))
        .filter((r) =>
          filter === 'ALL'
            ? true
            : filter === 'MISSING'
              ? r.latitude === null
              : r.status === filter,
        )
        .filter((r) =>
          !needle
            ? true
            : [r.shopName, r.ownerName ?? '', r.code, r.mobile, r.distributorName ?? ''].some((x) =>
                x.toLowerCase().includes(needle),
              ),
        )
        .sort((a, b) => a.shopName.localeCompare(b.shopName)),
    [visible, routeId, distributorId, filter, needle],
  );
  const owners = distributors
    .filter((d) => d.status === 'ACTIVE' && d.routeId !== null && staff.inScope(d.routeId))
    .filter((d) => routeId === null || d.routeId === routeId)
    .sort((a, b) => a.firmName.localeCompare(b.firmName));
  const count = (f: Filter) =>
    f === 'MISSING'
      ? visible.filter((r) => r.latitude === null).length
      : visible.filter((r) => f === 'ALL' || r.status === f).length;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('parties:retailers.title')}
        subtitle={t('mobile:manage.shopCount', { count: list.length })}
        fallback={'/staff-more' as Href}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <SearchBox value={q} onChange={setQ} placeholder={t('mobile:manage.searchShops')} />
        <RouteChips
          value={routeId}
          onChange={(v) => {
            setRouteId(v);
            setDistributorId('ALL');
          }}
        />
        <Dropdown
          label={t('parties:retailers.columns.distributor')}
          value={distributorId}
          onChange={setDistributorId}
          options={[
            { value: 'ALL', label: t('parties:retailers.allDistributors'), icon: 'people-outline' },
            ...owners.map((d) => ({ value: String(d.id), label: d.firmName })),
          ]}
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          <Chip
            label={`${t('mobile:manage.allStatuses')} · ${count('ALL')}`}
            on={filter === 'ALL'}
            onPress={() => setFilter('ALL')}
          />
          <Chip
            label={`${t('mobile:retailers.statusActive')} · ${count('ACTIVE')}`}
            on={filter === 'ACTIVE'}
            onPress={() => setFilter('ACTIVE')}
          />
          <Chip
            label={`${t('mobile:retailers.statusInactive')} · ${count('INACTIVE')}`}
            on={filter === 'INACTIVE'}
            onPress={() => setFilter('INACTIVE')}
          />
          <Chip
            icon="location-outline"
            label={`${t('parties:retailers.missingLocation')} · ${count('MISSING')}`}
            on={filter === 'MISSING'}
            onPress={() => setFilter('MISSING')}
          />
        </ScrollView>

        {list.length === 0 ? (
          <EmptyState icon="storefront-outline" title={t('mobile:manage.noShops')} />
        ) : (
          <Reveal index={0}>
            <GroupedList>
              {list.map((r) => (
                <PressableScale
                  key={r.id}
                  onPress={() => router.push(`/shops/${r.id}` as Href)}
                  accessibilityLabel={r.shopName}
                >
                  <View
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
                  >
                    <ShopAvatar name={r.shopName} inactive={r.status !== 'ACTIVE'} size={44} />
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text weight="bold" numberOfLines={1}>
                        {r.shopName}
                      </Text>
                      <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                        {r.code} · {r.distributorName}
                      </Text>
                      <View
                        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 }}
                      >
                        <Badge tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}>
                          {r.status === 'ACTIVE'
                            ? t('mobile:retailers.statusActive')
                            : t('mobile:retailers.statusInactive')}
                        </Badge>
                        {r.latitude === null ? (
                          <Badge tone="warning" icon="location-outline">
                            {t('parties:retailers.missingLocation')}
                          </Badge>
                        ) : null}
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

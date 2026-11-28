import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, RefreshControl, ScrollView, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Retailer } from '@dms/contracts';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { CallButton, ShopAvatar } from '@/components/retailers/parts';
import { Button, Text } from '@/components/ui';
import { NEW_RETAILER, retailerHref, retailerStats, useRetailers } from '@/lib/demo-retailers';
import { colors, radii, shadows } from '@/theme';

type Tile = 'all' | 'ACTIVE' | 'INACTIVE' | 'missing';
type IconName = ComponentProps<typeof Ionicons>['name'];

/**
 * My retailers (FR-RET-01..03, -08): four tiles that filter when tapped,
 * search by shop, owner, code or mobile, the shops as a grouped list with a
 * call button on each, and Add retailer in the thumb zone. Home's "location
 * missing" alert opens this with that tile chosen.
 */
export default function RetailersScreen() {
  const { t } = useTranslation(['parties', 'mobile', 'common']);
  const params = useLocalSearchParams<{ missing?: string }>();
  const retailers = useRetailers((s) => s.retailers);
  const [q, setQ] = useState('');
  const [tile, setTile] = useState<Tile>(params.missing ? 'missing' : 'all');
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    if (params.missing) setTile('missing');
  }, [params.missing]);

  const needle = q.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  const searched = useMemo(
    () =>
      retailers.filter(
        (r) =>
          !needle ||
          r.shopName.toLowerCase().includes(needle) ||
          (r.ownerName ?? '').toLowerCase().includes(needle) ||
          r.code.toLowerCase().includes(needle) ||
          (digits.length >= 3 && r.mobile.includes(digits)),
      ),
    [retailers, needle, digits],
  );
  const stats = retailerStats(searched);
  const list = searched
    .filter((r) =>
      tile === 'missing' ? r.latitude === null : tile === 'all' ? true : r.status === tile,
    )
    .sort(
      (a, b) =>
        (a.status === b.status ? 0 : a.status === 'ACTIVE' ? -1 : 1) ||
        a.shopName.localeCompare(b.shopName),
    );

  const tiles: {
    key: Tile;
    label: string;
    value: number;
    icon: IconName;
    fg: string;
    bg: string;
  }[] = [
    {
      key: 'all',
      label: t('parties:retailers.tiles.total'),
      value: stats.total,
      icon: 'storefront',
      fg: colors.infoText,
      bg: colors.infoSoft,
    },
    {
      key: 'ACTIVE',
      label: t('common:status.active'),
      value: stats.active,
      icon: 'checkmark-circle',
      fg: colors.successText,
      bg: colors.successSoft,
    },
    {
      key: 'INACTIVE',
      label: t('common:status.inactive'),
      value: stats.inactive,
      icon: 'pause-circle',
      fg: colors.textSecondary,
      bg: colors.surfaceHover,
    },
    {
      key: 'missing',
      label: t('parties:retailers.tiles.missing'),
      value: stats.missingLocation,
      icon: 'location',
      fg: colors.orangeText,
      bg: colors.primarySoft,
    },
  ];

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        stickyHeaderIndices={[1]}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 100 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              setTimeout(() => setRefreshing(false), 500);
            }}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
      >
        <View style={{ paddingHorizontal: 16, paddingTop: 12, gap: 14 }}>
          <View>
            <Text variant="title" weight="bold" singleLine>
              {t('parties:retailers.portalTitle')}
            </Text>
            <Text variant="caption" color={colors.textMuted} singleLine>
              {t('mobile:retailers.results', { count: list.length })}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {tiles.map((x) => {
              const on = tile === x.key;
              return (
                <PressableScale
                  key={x.key}
                  style={{ flexBasis: '47%', flexGrow: 1 }}
                  onPress={() => setTile(on && x.key !== 'all' ? 'all' : x.key)}
                  accessibilityLabel={`${x.label}: ${x.value}`}
                >
                  <View
                    accessibilityState={{ selected: on }}
                    style={[
                      {
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 10,
                        padding: 12,
                        borderRadius: radii.lg + 4,
                        backgroundColor: on ? colors.primaryTint : colors.surface,
                        borderWidth: on ? 2 : 1,
                        borderColor: on ? colors.primary : colors.borderSubtle,
                      },
                      shadows.sm,
                    ]}
                  >
                    <View
                      style={{
                        width: 38,
                        height: 38,
                        borderRadius: 12,
                        backgroundColor: x.bg,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Ionicons name={x.icon} size={20} color={x.fg} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text variant="heading" weight="bold">
                        {x.value}
                      </Text>
                      <Text variant="caption" color={colors.textMuted} singleLine>
                        {x.label}
                      </Text>
                    </View>
                  </View>
                </PressableScale>
              );
            })}
          </View>
        </View>

        {/* Search stays at the top while the list scrolls under it. */}
        <View style={{ backgroundColor: colors.bg, paddingHorizontal: 16, paddingVertical: 12 }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 14,
              minHeight: 48,
              borderRadius: radii.lg + 4,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          >
            <Ionicons name="search" size={18} color={colors.textMuted} />
            <TextInput
              value={q}
              onChangeText={setQ}
              placeholder={t('parties:retailers.searchPlaceholder')}
              placeholderTextColor={colors.textDisabled}
              accessibilityLabel={t('parties:retailers.searchPlaceholder')}
              style={{ flex: 1, paddingVertical: 10, color: colors.text, fontSize: 15 }}
            />
            {q ? (
              <Pressable onPress={() => setQ('')} hitSlop={8} accessibilityRole="button">
                <Ionicons name="close-circle" size={18} color={colors.textMuted} />
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={{ paddingHorizontal: 16 }}>
          {list.length === 0 ? (
            <View style={{ alignItems: 'center', gap: 10, paddingVertical: 40 }}>
              <View
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: 36,
                  backgroundColor: colors.primarySoft,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="storefront-outline" size={32} color={colors.primary} />
              </View>
              <Text color={colors.textMuted} align="center">
                {retailers.length ? t('mobile:retailers.empty') : t('mobile:retailers.emptyAll')}
              </Text>
              {q || tile !== 'all' ? (
                <Button
                  variant="secondary"
                  size="sm"
                  title={t('common:actions.clearAll')}
                  onPress={() => {
                    setQ('');
                    setTile('all');
                  }}
                />
              ) : null}
            </View>
          ) : (
            <Reveal index={0}>
              <GroupedList>
                {list.map((r) => (
                  <RetailerRow key={r.id} retailer={r} />
                ))}
              </GroupedList>
            </Reveal>
          )}
        </View>
      </ScrollView>

      <View style={{ position: 'absolute', right: 16, bottom: 16 }}>
        <PressableScale
          onPress={() => router.push(NEW_RETAILER)}
          accessibilityLabel={t('parties:retailers.add')}
        >
          <LinearGradient
            colors={[colors.primaryAccent, colors.primary]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[
              {
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingLeft: 16,
                paddingRight: 20,
                height: 54,
                borderRadius: 27,
              },
              shadows.lg,
            ]}
          >
            <Ionicons name="add" size={24} color={colors.textOnPrimary} />
            <Text weight="bold" color={colors.textOnPrimary} singleLine>
              {t('parties:retailers.add')}
            </Text>
          </LinearGradient>
        </PressableScale>
      </View>
    </SafeAreaView>
  );
}

function RetailerRow({ retailer: r }: { retailer: Retailer }) {
  const { t } = useTranslation(['parties', 'mobile', 'common']);
  const inactive = r.status === 'INACTIVE';
  return (
    <PressableScale onPress={() => router.push(retailerHref(r.id))} accessibilityLabel={r.shopName}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
        <ShopAvatar name={r.shopName} inactive={inactive} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            weight="bold"
            numberOfLines={1}
            color={inactive ? colors.textSecondary : colors.text}
          >
            {r.shopName}
          </Text>
          <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
            {[r.id < 0 ? t('mobile:offline.waitingShop') : r.code, r.ownerName]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {r.locality ? (
            <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
              {[r.locality, r.city].filter(Boolean).join(', ')}
            </Text>
          ) : null}
          {inactive || r.latitude === null ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
              {inactive ? <Badge tone="neutral">{t('common:status.inactive')}</Badge> : null}
              {r.latitude === null ? (
                <Badge tone="warning" icon="location-outline">
                  {t('parties:retailers.missingLocation')}
                </Badge>
              ) : null}
            </View>
          ) : null}
        </View>
        <CallButton mobile={r.mobile} name={r.shopName} />
      </View>
    </PressableScale>
  );
}

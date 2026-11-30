import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { formatMoney, localized } from '@dms/i18n';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { ProductPicture } from '@/components/orders/quantity';
import { ScreenHeader } from '@/components/screen-header';
import { EmptyState, SearchBox } from '@/components/staff/admin';
import { Chip } from '@/components/staff/parts';
import { Button, Text } from '@/components/ui';
import { resolvePrice, useCatalogue, useLiveProducts } from '@/lib/catalogue-live';
import { productLabel } from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { colors } from '@/theme';

type Filter = 'ALL' | 'AVAILABLE' | 'UNAVAILABLE' | 'INACTIVE';

/**
 * Everything distributors can order (as the web admin's Products): search,
 * category and availability; open one to change availability, ordering rules
 * and prices.
 */
export default function StaffProductsScreen() {
  const { t } = useTranslation(['catalogue', 'mobile']);
  const lang = useLang();
  const products = useLiveProducts();
  const canManage = useStaff().can('products.manage');
  const categories = useCatalogue((s) => s.categories);
  const prices = useCatalogue((s) => s.prices);
  const [category, setCategory] = useState<number | null>(null);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();

  const list = useMemo(
    () =>
      products
        .filter((p) => category === null || p.categoryId === category)
        .filter((p) =>
          filter === 'ALL'
            ? true
            : filter === 'INACTIVE'
              ? !p.isActive
              : p.isActive && p.isAvailable === (filter === 'AVAILABLE'),
        )
        .filter(
          (p) =>
            !needle ||
            p.nameEn.toLowerCase().includes(needle) ||
            (p.nameHi ?? '').includes(q.trim()) ||
            p.sku.toLowerCase().includes(needle),
        ),
    [products, category, filter, needle, q],
  );
  const count = (f: Filter) =>
    products.filter((p) =>
      f === 'ALL'
        ? true
        : f === 'INACTIVE'
          ? !p.isActive
          : p.isActive && p.isAvailable === (f === 'AVAILABLE'),
    ).length;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('catalogue:products.title')}
        subtitle={t('mobile:manage.productCount', { count: list.length })}
        fallback={'/staff-more' as Href}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        {canManage ? (
          <Button
            icon="add"
            title={t('catalogue:products.add')}
            onPress={() => router.push('/products/new' as Href)}
          />
        ) : null}
        <SearchBox
          value={q}
          onChange={setQ}
          placeholder={t('catalogue:products.searchPlaceholder')}
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          <Chip
            label={t('catalogue:products.allCategories')}
            on={category === null}
            onPress={() => setCategory(null)}
          />
          {categories.map((c) => (
            <Chip
              key={c.id}
              label={localized(c.nameEn, c.nameHi, lang)}
              on={category === c.id}
              onPress={() => setCategory(c.id)}
            />
          ))}
        </ScrollView>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          {(['ALL', 'AVAILABLE', 'UNAVAILABLE', 'INACTIVE'] as Filter[]).map((f) => (
            <Chip
              key={f}
              label={`${
                f === 'ALL'
                  ? t('mobile:manage.allStatuses')
                  : f === 'AVAILABLE'
                    ? t('catalogue:products.available')
                    : f === 'UNAVAILABLE'
                      ? t('catalogue:products.unavailable')
                      : t('mobile:manage.inactive')
              } · ${count(f)}`}
              on={filter === f}
              onPress={() => setFilter(f)}
            />
          ))}
        </ScrollView>
        {list.length === 0 ? (
          <EmptyState icon="cube-outline" title={t('mobile:manage.noProducts')} />
        ) : (
          <Reveal index={0}>
            <GroupedList>
              {list.map((p) => {
                const base = resolvePrice(prices, p.id, { distributorId: null, routeId: null });
                return (
                  <PressableScale
                    key={p.id}
                    onPress={() => router.push(`/products/${p.id}` as Href)}
                    accessibilityLabel={`${p.nameEn} ${productLabel(p)}`}
                  >
                    <View
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 }}
                    >
                      <ProductPicture product={p} size={52} />
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text weight="bold" numberOfLines={1}>
                          {localized(p.nameEn, p.nameHi, lang)}
                        </Text>
                        <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                          {productLabel(p)} · {p.sku} ·{' '}
                          {base ? formatMoney(base.price, lang) : t('catalogue:products.noPrice')}
                        </Text>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                          {!p.isActive ? (
                            <Badge tone="neutral">{t('mobile:manage.inactive')}</Badge>
                          ) : p.isAvailable ? (
                            <Badge tone="success">{t('catalogue:products.available')}</Badge>
                          ) : (
                            <Badge tone="warning">{t('catalogue:products.unavailable')}</Badge>
                          )}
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

import { router, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { PriceScope } from '@dms/domain';
import { formatDateTime, formatMoney, localized } from '@dms/i18n';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { EmptyState, SearchBox } from '@/components/staff/admin';
import { Chip } from '@/components/staff/parts';
import { PriceSheet } from '@/components/staff/price-sheet';
import { Button, Segmented, Text } from '@/components/ui';
import { inForce, useCatalogue, useLiveProducts, type PriceRow } from '@/lib/catalogue-live';
import { productLabel } from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { colors } from '@/theme';

type Tab = 'current' | 'history';

/**
 * Prices (as the web admin's Prices): what is charged now at each level, and
 * the history with what is scheduled; Add price for a product, a route or a
 * distributor. Importing from Excel stays on the web.
 */
export default function StaffPricesScreen() {
  const { t } = useTranslation(['catalogue', 'mobile']);
  const lang = useLang();
  const staff = useStaff();
  const prices = useCatalogue((s) => s.prices);
  const products = useLiveProducts();
  const [tab, setTab] = useState<Tab>('current');
  const [level, setLevel] = useState<PriceScope | 'ALL'>('ALL');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const needle = q.trim().toLowerCase();
  const now = Date.now();

  const rows = useMemo(() => {
    const byId = new Map(products.map((p) => [p.id, p]));
    return prices
      .filter((r) => (tab === 'current' ? inForce(r, now) : !inForce(r, now)))
      .filter((r) => level === 'ALL' || r.scope === level)
      .filter((r) => {
        if (!needle) return true;
        const p = byId.get(r.productId);
        return [p?.nameEn ?? '', p?.sku ?? '', r.scopeLabel ?? ''].some((x) =>
          x.toLowerCase().includes(needle),
        );
      })
      .map((r) => ({ r, p: byId.get(r.productId) }))
      .sort((a, b) =>
        tab === 'current'
          ? (a.p?.sortOrder ?? 0) - (b.p?.sortOrder ?? 0) || a.r.scope.localeCompare(b.r.scope)
          : b.r.effectiveFrom.localeCompare(a.r.effectiveFrom),
      );
  }, [prices, products, tab, level, needle, now]);
  const state = (r: PriceRow) =>
    inForce(r, now) ? 'current' : Date.parse(r.effectiveFrom) > now ? 'scheduled' : 'ended';

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('catalogue:prices.title')}
        subtitle={t('mobile:manage.priceCount', { count: rows.length })}
        fallback={'/staff-more' as Href}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <Text variant="caption" color={colors.textMuted}>
          {t('catalogue:prices.description')}
        </Text>
        {staff.can('prices.manage') ? (
          <Button icon="add" title={t('catalogue:prices.add')} onPress={() => setAdding(true)} />
        ) : null}
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'current', label: t('mobile:manage.pricesNow') },
            { value: 'history', label: t('mobile:manage.pricesOther') },
          ]}
        />
        <SearchBox
          value={q}
          onChange={setQ}
          placeholder={t('catalogue:prices.searchPlaceholder')}
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          <Chip
            label={t('catalogue:prices.allLevels')}
            on={level === 'ALL'}
            onPress={() => setLevel('ALL')}
          />
          {(['BASE', 'ROUTE', 'DISTRIBUTOR'] as PriceScope[]).map((s) => (
            <Chip
              key={s}
              label={t(`catalogue:prices.scope.${s}`)}
              on={level === s}
              onPress={() => setLevel(s)}
            />
          ))}
        </ScrollView>
        {rows.length === 0 ? (
          <EmptyState icon="pricetags-outline" title={t('mobile:manage.noPrices')} />
        ) : (
          <Reveal index={0}>
            <GroupedList>
              {rows.slice(0, 200).map(({ r, p }) => (
                <PressableScale
                  key={r.id}
                  onPress={() => router.push(`/products/${r.productId}` as Href)}
                  accessibilityLabel={p?.nameEn ?? ''}
                >
                  <View
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
                  >
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text weight="bold" numberOfLines={1}>
                        {p ? `${localized(p.nameEn, p.nameHi, lang)} · ${productLabel(p)}` : ''}
                      </Text>
                      <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                        {t(`catalogue:prices.scope.${r.scope}`)}
                        {r.scopeLabel ? ` · ${r.scopeLabel}` : ''} ·{' '}
                        {t('catalogue:prices.fromShort')} {formatDateTime(r.effectiveFrom, lang)}
                      </Text>
                      {tab === 'history' ? (
                        <Badge tone={state(r) === 'scheduled' ? 'info' : 'neutral'}>
                          {t(`catalogue:prices.state.${state(r)}`)}
                        </Badge>
                      ) : null}
                    </View>
                    <Text weight="bold">{formatMoney(r.price, lang)}</Text>
                  </View>
                </PressableScale>
              ))}
            </GroupedList>
          </Reveal>
        )}
        <Text variant="caption" color={colors.textMuted} align="center">
          {t('mobile:manage.importOnWeb')}
        </Text>
      </ScrollView>
      <PriceSheet visible={adding} onClose={() => setAdding(false)} />
    </View>
  );
}

import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { fromPaise, sumPaise, toPaise } from '@dms/domain';
import { formatBusinessDate, formatMoney } from '@dms/i18n';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { EmptyState, SearchBox } from '@/components/staff/admin';
import { Chip, RouteChips } from '@/components/staff/parts';
import { Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { useAccounts } from '@/lib/staff/accounts';
import { useDistributors } from '@/lib/staff/dairy';
import { colors, radii } from '@/theme';

/**
 * Every distributor's account (as the web admin's Accounts): what is
 * outstanding, the last payment, and only those with dues if wanted.
 */
export default function StaffAccountsScreen() {
  const { t } = useTranslation(['accounts', 'mobile']);
  const lang = useLang();
  const staff = useStaff();
  const accounts = useAccounts();
  const distributors = useDistributors();
  const [routeId, setRouteId] = useState<number | null>(null);
  const [owing, setOwing] = useState(false);
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();

  const rows = useMemo(
    () =>
      distributors
        .filter((d) => d.status === 'ACTIVE' && d.routeId !== null && staff.inScope(d.routeId))
        .filter((d) => routeId === null || d.routeId === routeId)
        .filter(
          (d) =>
            !needle ||
            [d.firmName, d.ownerName, d.code ?? ''].some((x) => x.toLowerCase().includes(needle)),
        )
        .map((d) => ({ d, a: accounts.get(d.id) }))
        .filter(({ a }) => !owing || (a && toPaise(a.totals.outstanding) > 0))
        .sort(
          (x, y) =>
            toPaise(y.a?.totals.outstanding ?? '0') - toPaise(x.a?.totals.outstanding ?? '0'),
        ),
    [distributors, staff, routeId, needle, accounts, owing],
  );
  const due = fromPaise(
    sumPaise(rows.map(({ a }) => Math.max(0, toPaise(a?.totals.outstanding ?? '0')))),
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('accounts:adminTitle')}
        subtitle={t('mobile:manage.distributorCount', { count: rows.length })}
        fallback={'/staff-more' as Href}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            padding: 16,
            borderRadius: radii.lg + 4,
            backgroundColor: colors.primarySoft,
          }}
        >
          <Ionicons name="wallet" size={26} color={colors.primary} />
          <View style={{ flex: 1 }}>
            <Text variant="caption" weight="semibold" color={colors.textSecondary}>
              {t('mobile:manage.totalDue')}
            </Text>
            <Text variant="title" weight="bold">
              {formatMoney(due, lang)}
            </Text>
          </View>
        </View>
        <SearchBox value={q} onChange={setQ} placeholder={t('accounts:search')} />
        <RouteChips value={routeId} onChange={setRouteId} />
        <View style={{ flexDirection: 'row' }}>
          <Chip
            icon="alert-circle-outline"
            label={t('accounts:owingOnly')}
            on={owing}
            onPress={() => setOwing(!owing)}
          />
        </View>
        {rows.length === 0 ? (
          <EmptyState icon="wallet-outline" title={t('mobile:manage.noDistributors')} />
        ) : (
          <Reveal index={0}>
            <GroupedList>
              {rows.map(({ d, a }) => {
                const out = toPaise(a?.totals.outstanding ?? '0');
                return (
                  <PressableScale
                    key={d.id}
                    onPress={() => router.push(`/accounts/${d.id}` as Href)}
                    accessibilityLabel={d.firmName}
                  >
                    <View
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text weight="bold" numberOfLines={1}>
                          {d.firmName}
                        </Text>
                        <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                          {d.code} ·{' '}
                          {a?.lastPayment
                            ? t('mobile:manage.lastPaid', {
                                date: formatBusinessDate(a.lastPayment, lang),
                              })
                            : t('accounts:never')}
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text
                          weight="bold"
                          color={out > 0 ? colors.dangerText : colors.successText}
                        >
                          {formatMoney(fromPaise(Math.abs(out)), lang)}
                        </Text>
                        <Text variant="caption" color={colors.textMuted}>
                          {out > 0
                            ? t('accounts:totals.outstanding')
                            : t('accounts:totals.advance')}
                        </Text>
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

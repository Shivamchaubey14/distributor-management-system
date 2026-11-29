/**
 * A shop edit made offline that the server refused as out of date
 * (VERSION_CONFLICT, ARCHITECTURE §7: the server wins): the shop as it is now
 * on the server next to the person's change, field by field, so they can apply
 * their change on top of it or discard it.
 */
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Button, Text } from '@/components/ui';
import { retailers } from '@/lib/api';
import type { RetailerInput } from '@/lib/demo-retailers';
import { reapplyOnTop, type OutboxItem } from '@/lib/offline/outbox';
import { colors, radii } from '@/theme';

const FIELDS: [keyof RetailerInput, string][] = [
  ['shopName', 'parties:retailers.columns.shop'],
  ['ownerName', 'parties:retailers.fields.owner'],
  ['mobile', 'parties:distributors.columns.mobile'],
  ['altMobile', 'parties:distributors.fields.altMobile'],
  ['address', 'parties:distributors.fields.address1'],
  ['locality', 'parties:distributors.fields.locality'],
  ['city', 'parties:distributors.fields.city'],
  ['pincode', 'parties:distributors.fields.pincode'],
];

export function OfflineConflict({ item, online }: { item: OutboxItem; online: boolean }) {
  const { t } = useTranslation(['mobile', 'parties']);
  const p = item.payload as unknown as { id: number; input: RetailerInput };
  const now = useQuery({
    queryKey: ['conflict-shop', p.id],
    enabled: online,
    queryFn: () => retailers.get(p.id),
  });
  if (!now.data) return null;
  const shop = now.data as unknown as Record<string, string | null> & { version: number };
  const differs = FIELDS.filter(([k]) => (shop[k] ?? '') !== (p.input[k] ?? ''));
  return (
    <View
      style={{
        gap: 8,
        padding: 12,
        borderRadius: radii.md,
        backgroundColor: colors.dangerSoft,
        borderWidth: 1,
        borderColor: colors.dangerBorder,
      }}
    >
      <Text weight="bold" color={colors.dangerText}>
        {t('mobile:offline.conflict.title')}
      </Text>
      <Text variant="caption" color={colors.dangerText}>
        {t('mobile:offline.conflict.body')}
      </Text>
      {differs.map(([k, label]) => (
        <View key={k} style={{ gap: 2 }}>
          <Text variant="caption" weight="bold">
            {t(label as 'parties:retailers.columns.shop')}
          </Text>
          <Text variant="caption">
            {t('mobile:offline.conflict.now')}: {shop[k] ?? '—'}
          </Text>
          <Text variant="caption" weight="semibold">
            {t('mobile:offline.conflict.yours')}: {p.input[k] ?? '—'}
          </Text>
        </View>
      ))}
      <Button
        size="sm"
        icon="git-merge-outline"
        title={t('mobile:offline.conflict.applyMine')}
        disabled={!online}
        onPress={() => void reapplyOnTop(item.id, shop.version)}
      />
    </View>
  );
}

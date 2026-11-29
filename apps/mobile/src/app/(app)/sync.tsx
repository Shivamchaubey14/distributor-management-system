/**
 * The sync centre (NFR-OFF-04): what was done without a connection and waits
 * to be sent, what is being sent, and what the server refused (with its reason
 * in the person's language). Each can be tried again or discarded; a refused
 * item is never retried by itself.
 */
import { Ionicons } from '@expo/vector-icons';
import { type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { formatBusinessDate, formatDateTime } from '@dms/i18n';
import type { BusinessDate } from '@dms/domain';
import { Badge } from '@/components/badges';
import { OfflineConflict } from '@/components/offline-conflict';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { Button, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useNetwork } from '@/lib/offline/network';
import { discardItem, retryItem, syncNow, useOutbox, type OutboxItem } from '@/lib/offline/outbox';
import { colors, radii } from '@/theme';

const TONE = { PENDING: 'warning', SENDING: 'info', FAILED: 'danger' } as const;
const ICON = {
  'order.place': 'cart-outline',
  'crates.return': 'cube-outline',
  'retailer.add': 'storefront-outline',
  'retailer.update': 'create-outline',
  'retailer.location': 'location-outline',
} as const;

export default function SyncCentreScreen() {
  const { t } = useTranslation(['mobile', 'common', 'errors']);
  const lang = useLang();
  const items = useOutbox((s) => s.items);
  const online = useNetwork((s) => s.online);
  const [syncing, setSyncing] = useState(false);
  const [discarding, setDiscarding] = useState<OutboxItem | null>(null);

  const label = (item: OutboxItem) => {
    const p = item.payload as {
      slot?: { date: BusinessDate };
      quantity?: number;
      name?: string;
    };
    switch (item.type) {
      case 'order.place':
        return t('mobile:offline.types.order', {
          date: p.slot ? formatBusinessDate(p.slot.date, lang) : '',
        });
      case 'crates.return':
        return t('mobile:offline.types.crateReturn', {
          count: p.quantity ?? 0,
          shop: p.name ?? '',
        });
      case 'retailer.add':
        return t('mobile:offline.types.retailerAdd', { name: p.name ?? '' });
      case 'retailer.update':
        return t('mobile:offline.types.retailerEdit', { name: p.name ?? '' });
      default:
        return t('mobile:offline.types.location', { name: p.name ?? '' });
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('mobile:offline.centre.title')}
        subtitle={t('mobile:offline.centre.subtitle')}
        fallback={'/more' as Href}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }}>
        {items.length === 0 ? (
          <View style={{ alignItems: 'center', gap: 10, paddingVertical: 40 }}>
            <Ionicons name="checkmark-done-circle-outline" size={44} color={colors.success} />
            <Text color={colors.textMuted} align="center">
              {t('mobile:offline.centre.empty')}
            </Text>
          </View>
        ) : (
          <Button
            icon="sync-outline"
            title={t('mobile:offline.centre.syncNow')}
            disabled={!online}
            loading={syncing}
            onPress={async () => {
              setSyncing(true);
              await syncNow().finally(() => setSyncing(false));
            }}
          />
        )}
        {items.map((item) => {
          const waitsFor = item.dependsOn && items.some((x) => x.id === item.dependsOn);
          return (
            <View
              key={item.id}
              style={{
                gap: 8,
                padding: 14,
                borderRadius: radii.lg,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: item.status === 'FAILED' ? colors.dangerBorder : colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Ionicons name={ICON[item.type]} size={22} color={colors.primary} />
                <Text weight="bold" style={{ flex: 1 }}>
                  {label(item)}
                </Text>
                <Badge tone={TONE[item.status]}>{t(`mobile:offline.status.${item.status}`)}</Badge>
              </View>
              <Text variant="caption" color={colors.textMuted}>
                {t('mobile:offline.centre.queuedAt', {
                  time: formatDateTime(item.createdAt, lang),
                })}
                {item.lastTriedAt
                  ? ` · ${t('mobile:offline.centre.lastTried', { time: formatDateTime(item.lastTriedAt, lang) })}`
                  : ''}
              </Text>
              {waitsFor ? (
                <Text variant="caption" color={colors.textMuted}>
                  {t('mobile:offline.centre.waitsFor')}
                </Text>
              ) : null}
              {item.status === 'FAILED' && item.lastError ? (
                <Text variant="caption" color={colors.dangerText}>
                  {t(`errors:${item.lastError}` as 'errors:INTERNAL_ERROR')}
                </Text>
              ) : null}
              {item.type === 'retailer.update' && item.lastError === 'VERSION_CONFLICT' ? (
                <OfflineConflict item={item} online={online} />
              ) : null}
              {item.type === 'order.place' && item.status !== 'FAILED' ? (
                <Text variant="caption" color={colors.warningText}>
                  {t('mobile:offline.queued.body')}
                </Text>
              ) : null}
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {item.status === 'FAILED' ? (
                  <View style={{ flex: 1 }}>
                    <Button
                      size="sm"
                      icon="refresh"
                      title={t('mobile:offline.centre.retry')}
                      disabled={!online}
                      onPress={() => void retryItem(item.id)}
                    />
                  </View>
                ) : null}
                <View style={{ flex: 1 }}>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="trash-outline"
                    title={t('mobile:offline.centre.discard')}
                    disabled={item.status === 'SENDING'}
                    onPress={() => setDiscarding(item)}
                  />
                </View>
              </View>
            </View>
          );
        })}
      </ScrollView>
      <Sheet
        visible={discarding !== null}
        onClose={() => setDiscarding(null)}
        title={t('mobile:offline.centre.discardTitle')}
        subtitle={t('mobile:offline.centre.discardBody')}
      >
        <Button
          variant="danger"
          title={t('mobile:offline.centre.discard')}
          onPress={() => {
            if (discarding) void discardItem(discarding.id);
            setDiscarding(null);
          }}
        />
        <Button
          variant="ghost"
          title={t('common:actions.cancel')}
          onPress={() => setDiscarding(null)}
        />
      </Sheet>
    </View>
  );
}

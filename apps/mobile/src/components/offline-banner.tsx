/**
 * The offline banner (NFR-OFF-01, DESIGN_SYSTEM OfflineBanner): slim, at the
 * top, warning colours. Offline: when the data was last refreshed (prices may
 * have changed since) and what waits to be sent; online with items waiting or
 * refused: how many. Tapping it opens the sync centre. With the API only.
 *
 * The screens below it keep their own safe area: the banner takes the top
 * inset, and tells the screens under it that none is left.
 */
import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatTime } from '@dms/i18n';
import { Text } from '@/components/ui';
import { LIVE } from '@/lib/api';
import { useLang } from '@/lib/i18n';
import { useNetwork } from '@/lib/offline/network';
import { useOutboxCounts } from '@/lib/offline/outbox';
import { colors } from '@/theme';

export function OfflineBanner({
  children,
  prices = false,
}: {
  children: ReactNode;
  prices?: boolean;
}) {
  const { t } = useTranslation('mobile');
  const lang = useLang();
  const insets = useSafeAreaInsets();
  const online = useNetwork((s) => s.online);
  const at = useNetwork((s) => s.lastSyncedAt);
  const { waiting, failed } = useOutboxCounts();
  const show = LIVE && (!online || waiting > 0 || failed > 0);
  const parts = [
    !online
      ? at
        ? t('offline.banner.offline', { time: formatTime(at, lang) })
        : t('offline.banner.offlineNever')
      : null,
    waiting ? t('offline.banner.pending', { count: waiting }) : null,
    failed ? t('offline.banner.failed', { count: failed }) : null,
  ].filter(Boolean);
  // The same tree whether or not the banner shows, so the screens below never remount.
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {show ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLiveRegion="polite"
          // The sync centre lists what waits (only the distributor app queues changes).
          onPress={() => (waiting || failed ? router.push('/sync' as Href) : undefined)}
          style={{
            paddingTop: insets.top + 6,
            paddingBottom: 6,
            paddingHorizontal: 16,
            backgroundColor: failed ? colors.dangerSoft : colors.warningSoft,
            borderBottomWidth: 1,
            borderBottomColor: failed ? colors.dangerBorder : colors.warningBorder,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Ionicons
            name={online ? 'sync-outline' : 'cloud-offline-outline'}
            size={16}
            color={failed ? colors.dangerText : colors.warningText}
          />
          <View style={{ flex: 1 }}>
            <Text
              variant="caption"
              weight="semibold"
              color={failed ? colors.dangerText : colors.warningText}
            >
              {parts.join(' · ')}
            </Text>
            {!online && prices ? (
              <Text variant="caption" color={colors.warningText}>
                {t('offline.banner.indicative')}
              </Text>
            ) : null}
          </View>
          <Ionicons
            name="chevron-forward"
            size={16}
            color={failed ? colors.dangerText : colors.warningText}
          />
        </Pressable>
      ) : null}
      <SafeAreaInsetsContext.Provider value={show ? { ...insets, top: 0 } : insets}>
        <View style={{ flex: 1 }}>{children}</View>
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}

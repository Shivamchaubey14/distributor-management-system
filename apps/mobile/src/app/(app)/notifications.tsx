import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { formatDateTime, localized } from '@dms/i18n';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { toast } from '@/components/toast';
import { Text } from '@/components/ui';
import {
  sortedInbox,
  useLiveInbox,
  useNotifications,
  type DemoNotification,
  type NotificationKind,
} from '@/lib/demo-notifications';
import { useLang } from '@/lib/i18n';
import { colors, radii } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

const LOOK: Record<NotificationKind, { icon: IconName; color: string; bg: string }> = {
  ORDER: { icon: 'cube-outline', color: colors.primary, bg: colors.primarySoft },
  PAYMENT: { icon: 'wallet-outline', color: colors.success, bg: colors.successSoft },
  REMINDER: { icon: 'alarm-outline', color: colors.orangeText, bg: colors.primarySoft },
  CRATES: { icon: 'swap-vertical', color: colors.info, bg: colors.infoSoft },
  DOCUMENT: { icon: 'document-text-outline', color: colors.success, bg: colors.successSoft },
  ANNOUNCEMENT: { icon: 'megaphone-outline', color: colors.info, bg: colors.infoSoft },
};

/** Inbox (FR-NTF-01, -03): unread first, tap to open what it is about, mark all read. */
export default function NotificationsScreen() {
  const { t } = useTranslation(['notifications', 'mobile']);
  useLiveInbox();
  const items = useNotifications((s) => s.items);
  const markRead = useNotifications((s) => s.markRead);
  const markAllRead = useNotifications((s) => s.markAllRead);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const unread = items.filter((n) => !n.read).length;
  const list = sortedInbox(items).filter((n) => filter === 'all' || !n.read);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('notifications:title')}
        subtitle={
          unread
            ? t('mobile:more.notificationsHint', { count: unread })
            : t('mobile:more.notificationsNone')
        }
        fallback={'/more' as Href}
        right={
          unread ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('notifications:markAllRead')}
              onPress={() => {
                markAllRead();
                toast(t('notifications:allRead'));
              }}
              hitSlop={6}
              style={({ pressed }) => ({
                width: 44,
                height: 44,
                borderRadius: 22,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: pressed ? colors.primarySoft : 'transparent',
              })}
            >
              <Ionicons name="checkmark-done" size={22} color={colors.primary} />
            </Pressable>
          ) : null
        }
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(
            [
              ['all', t('notifications:all')],
              ['unread', `${t('notifications:unread')}${unread ? ` · ${unread}` : ''}`],
            ] as const
          ).map(([v, label]) => {
            const on = filter === v;
            return (
              <Pressable
                key={v}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => setFilter(v)}
                style={{
                  paddingHorizontal: 16,
                  height: 38,
                  justifyContent: 'center',
                  borderRadius: radii.full,
                  backgroundColor: on ? colors.primary : colors.surface,
                  borderWidth: 1,
                  borderColor: on ? colors.primary : colors.primarySoftHover,
                }}
              >
                <Text
                  variant="label"
                  weight="bold"
                  color={on ? colors.textOnPrimary : colors.primaryText}
                  singleLine
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {list.length === 0 ? (
          <View style={{ alignItems: 'center', gap: 10, paddingVertical: 48 }}>
            <View
              style={{
                width: 72,
                height: 72,
                borderRadius: 36,
                backgroundColor: colors.successSoft,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="checkmark-done" size={32} color={colors.success} />
            </View>
            <Text color={colors.textMuted}>
              {filter === 'unread' ? t('notifications:emptyUnread') : t('notifications:empty')}
            </Text>
          </View>
        ) : (
          <Reveal index={0}>
            <GroupedList>
              {list.map((n) => (
                <Item
                  key={n.id}
                  item={n}
                  onPress={() => {
                    markRead(n.id);
                    if (n.link) router.push(n.link);
                  }}
                />
              ))}
            </GroupedList>
          </Reveal>
        )}
      </ScrollView>
    </View>
  );
}

function Item({ item: n, onPress }: { item: DemoNotification; onPress: () => void }) {
  const { t } = useTranslation('notifications');
  const lang = useLang();
  const look = LOOK[n.kind];
  const title = localized(n.titleEn, n.titleHi, lang);
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={n.read ? title : `${t('unreadMark')}: ${title}`}
    >
      <View
        style={{
          flexDirection: 'row',
          gap: 12,
          padding: 14,
          backgroundColor: n.read ? 'transparent' : colors.primaryTint,
        }}
      >
        <View
          style={{
            width: 42,
            height: 42,
            borderRadius: 14,
            backgroundColor: look.bg,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={look.icon} size={21} color={look.color} />
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text weight="bold" style={{ flex: 1 }} numberOfLines={2}>
              {title}
            </Text>
            {n.read ? null : (
              <View
                style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colors.primary }}
              />
            )}
          </View>
          <Text variant="caption" color={colors.textSecondary}>
            {localized(n.bodyEn, n.bodyHi, lang)}
          </Text>
          <Text variant="caption" color={colors.textMuted}>
            {formatDateTime(n.at, lang)}
          </Text>
        </View>
      </View>
    </PressableScale>
  );
}

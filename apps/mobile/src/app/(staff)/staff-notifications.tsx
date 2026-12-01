import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { formatDateTime, localized } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { EmptyState, InfoRow } from '@/components/staff/admin';
import { Chip, SectionTitle } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Field, Segmented, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useMasters } from '@/lib/masters-live';
import { useStaff } from '@/lib/staff/access';
import { liveRoutes, useDistributors } from '@/lib/staff/dairy';
import {
  recipientsOf,
  sendAnnouncement,
  sendAnnouncementLive,
  useStaffNotifications,
  type AnnounceTarget,
} from '@/lib/staff/staff-notifications';
import { colors, radii } from '@/theme';

type Tab = 'inbox' | 'announcements';

/**
 * Staff notifications (as the web admin's Notifications): the inbox, unread
 * first, each opening what it is about; and announcements to all
 * distributors, some routes or chosen distributors, in English and Hindi
 * (announcements.send), with what was sent earlier.
 */
export default function StaffNotificationsScreen() {
  const { t } = useTranslation(['notifications', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const items = useStaffNotifications((s) => s.items);
  const announcements = useStaffNotifications((s) => s.announcements);
  const markRead = useStaffNotifications((s) => s.markRead);
  const markAllRead = useStaffNotifications((s) => s.markAllRead);
  const routes = liveRoutes(useMasters((s) => s.rows.routes)).filter((r) => r.isActive);
  const distributors = useDistributors().filter((d) => d.status === 'ACTIVE');
  const canAnnounce = staff.can('announcements.send');
  const [tab, setTab] = useState<Tab>('inbox');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [titleEn, setTitleEn] = useState('');
  const [titleHi, setTitleHi] = useState('');
  const [bodyEn, setBodyEn] = useState('');
  const [bodyHi, setBodyHi] = useState('');
  const [target, setTarget] = useState<AnnounceTarget>('ALL');
  const [ids, setIds] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const list = [...items]
    .filter((n) => !unreadOnly || !n.read)
    .sort((a, b) => Number(a.read) - Number(b.read) || b.at.localeCompare(a.at));
  const reach = recipientsOf(target, ids).length;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title={t('notifications:title')} fallback={'/staff-more' as Href} />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        {canAnnounce ? (
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'inbox', label: t('notifications:tabs.inbox') },
              { value: 'announcements', label: t('notifications:tabs.announcements') },
            ]}
          />
        ) : null}

        {tab === 'inbox' ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Chip
                label={t('notifications:all')}
                on={!unreadOnly}
                onPress={() => setUnreadOnly(false)}
              />
              <Chip
                label={t('notifications:unread')}
                on={unreadOnly}
                onPress={() => setUnreadOnly(true)}
              />
              <View style={{ flex: 1 }} />
              {items.some((n) => !n.read) ? (
                <Button
                  size="sm"
                  variant="ghost"
                  title={t('notifications:markAllRead')}
                  onPress={() => {
                    markAllRead();
                    toast(t('notifications:allRead'));
                  }}
                />
              ) : null}
            </View>
            {list.length === 0 ? (
              <EmptyState
                icon="notifications-off-outline"
                title={unreadOnly ? t('notifications:emptyUnread') : t('notifications:empty')}
              />
            ) : (
              <Reveal index={0}>
                <GroupedList>
                  {list.map((n) => (
                    <PressableScale
                      key={n.id}
                      onPress={() => {
                        markRead(n.id);
                        if (n.link) router.push(n.link);
                      }}
                      accessibilityLabel={n.titleEn}
                    >
                      <View style={{ flexDirection: 'row', gap: 12, padding: 14 }}>
                        <View
                          style={{
                            width: 10,
                            height: 10,
                            marginTop: 6,
                            borderRadius: 5,
                            backgroundColor: n.read ? 'transparent' : colors.primary,
                          }}
                        />
                        <View style={{ flex: 1, gap: 3 }}>
                          <Text weight={n.read ? 'semibold' : 'bold'}>
                            {localized(n.titleEn, n.titleHi, lang)}
                          </Text>
                          <Text variant="caption" color={colors.textSecondary}>
                            {localized(n.bodyEn, n.bodyHi, lang)}
                          </Text>
                          <Text variant="caption" color={colors.textMuted}>
                            {formatDateTime(n.at, lang)}
                          </Text>
                        </View>
                        {n.link ? (
                          <Ionicons name="chevron-forward" size={16} color={colors.textDisabled} />
                        ) : null}
                      </View>
                    </PressableScale>
                  ))}
                </GroupedList>
              </Reveal>
            )}
          </>
        ) : (
          <>
            <SectionTitle>{t('notifications:announce.title')}</SectionTitle>
            <View
              style={{
                gap: 12,
                padding: 14,
                borderRadius: radii.lg + 4,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.borderSubtle,
              }}
            >
              <Field
                label={t('notifications:announce.titleEn')}
                required
                value={titleEn}
                onChangeText={setTitleEn}
                maxLength={120}
              />
              <Field
                label={t('notifications:announce.titleHi')}
                required
                value={titleHi}
                onChangeText={setTitleHi}
                maxLength={120}
              />
              <Field
                label={t('notifications:announce.bodyEn')}
                required
                multiline
                value={bodyEn}
                onChangeText={setBodyEn}
                maxLength={500}
              />
              <Field
                label={t('notifications:announce.bodyHi')}
                required
                multiline
                value={bodyHi}
                onChangeText={setBodyHi}
                maxLength={500}
              />
              <Text variant="label">{t('notifications:announce.to')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {(['ALL', 'ROUTES', 'DISTRIBUTORS'] as AnnounceTarget[]).map((k) => (
                  <Chip
                    key={k}
                    label={t(`notifications:announce.targets.${k}`)}
                    on={target === k}
                    onPress={() => {
                      setTarget(k);
                      setIds([]);
                    }}
                  />
                ))}
              </View>
              {target !== 'ALL' ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {(target === 'ROUTES'
                    ? routes.map((r) => ({ id: r.id, label: localized(r.nameEn, r.nameHi, lang) }))
                    : distributors.map((d) => ({ id: d.id, label: d.firmName }))
                  ).map((o) => {
                    const on = ids.includes(o.id);
                    return (
                      <Chip
                        key={o.id}
                        label={o.label}
                        on={on}
                        onPress={() => setIds(on ? ids.filter((x) => x !== o.id) : [...ids, o.id])}
                      />
                    );
                  })}
                </View>
              ) : null}
              <Text variant="caption" weight="semibold" color={colors.textSecondary}>
                {t('notifications:announce.recipients', { count: reach })}
              </Text>
              {error ? (
                <Text variant="caption" color={colors.dangerText} accessibilityRole="alert">
                  {error}
                </Text>
              ) : null}
              <Button
                icon="megaphone-outline"
                title={t('notifications:announce.send')}
                onPress={async () => {
                  const input = { titleEn, titleHi, bodyEn, bodyHi, target, targetIds: ids };
                  const res = LIVE
                    ? await sendAnnouncementLive(input)
                    : sendAnnouncement(input, staff.name);
                  if (res === 'MISSING') return setError(t('notifications:announce.missing'));
                  if (typeof res === 'string')
                    return setError(t(`errors:${res}` as 'errors:INTERNAL_ERROR'));
                  toast(t('notifications:announce.sent', { count: res }));
                  setTitleEn('');
                  setTitleHi('');
                  setBodyEn('');
                  setBodyHi('');
                  setIds([]);
                  setError(null);
                }}
              />
            </View>
            <SectionTitle>{t('notifications:announce.history')}</SectionTitle>
            {announcements.length === 0 ? (
              <Text color={colors.textMuted}>{t('notifications:announce.none')}</Text>
            ) : (
              <GroupedList>
                {announcements.map((a) => (
                  <InfoRow
                    key={a.id}
                    label={`${formatDateTime(a.at, lang)} · ${a.by} · ${t('notifications:announce.recipients', { count: a.recipients.length })}`}
                    value={
                      <View style={{ gap: 2 }}>
                        <Text weight="bold">{localized(a.titleEn, a.titleHi, lang)}</Text>
                        <Text variant="caption" color={colors.textSecondary}>
                          {localized(a.bodyEn, a.bodyHi, lang)}
                        </Text>
                      </View>
                    }
                  />
                ))}
              </GroupedList>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

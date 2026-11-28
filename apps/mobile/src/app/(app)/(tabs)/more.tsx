import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { LinearGradient } from 'expo-linear-gradient';
import { router, type Href } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { formatMoney } from '@dms/i18n';
import { useOutboxCounts } from '@/lib/offline/outbox';
import { LIVE } from '@/lib/api';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { LanguageSwitch } from '@/components/language-switch';
import { PressableScale, Reveal } from '@/components/motion';
import { Sheet } from '@/components/sheet';
import { Button, Screen, Text } from '@/components/ui';
import { buildAccount, useOrders } from '@/lib/demo-orders';
import { useLiveInbox, useNotifications } from '@/lib/demo-notifications';
import { BUSINESS } from '@/lib/demo-profile';
import { heldBalance, useRetailers } from '@/lib/demo-retailers';
import { useLang } from '@/lib/i18n';
import { PushGroup, SecurityGroup } from '@/components/settings-groups';
import { signOutEverywhere } from '@/lib/sign-out';
import { colors, radii, shadows } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

/**
 * More (FR-PRF-01..08): who is signed in, then everything that is not a tab,
 * as grouped rows with live hints (crates held, outstanding, unread), the
 * language switch, and sign out behind a confirmation.
 */
export default function MoreScreen() {
  const { t } = useTranslation(['nav', 'mobile', 'common']);
  const lang = useLang();
  const orders = useOrders((s) => s.orders);
  const accountPayments = useOrders((s) => s.accountPayments);
  useLiveInbox();
  const unread = useNotifications((s) => s.items.filter((n) => !n.read).length);
  const held = useRetailers((s) => heldBalance(s.moves));
  const outstanding = buildAccount(orders, accountPayments).outstanding;
  const [confirm, setConfirm] = useState(false);
  // Offline (4.7): what waits to be sent; signing out would delete it (NFR-OFF-06).
  const outbox = useOutboxCounts();
  const unsent = outbox.waiting + outbox.failed;

  return (
    <Screen contentStyle={{ gap: 18, paddingBottom: 28 }}>
      <Reveal index={0}>
        <Text variant="title" weight="bold">
          {t('nav:more')}
        </Text>
      </Reveal>

      <Reveal index={1}>
        <PressableScale
          onPress={() => router.push('/profile' as Href)}
          accessibilityLabel={BUSINESS.firmName}
        >
          <LinearGradient
            colors={[colors.primaryAccent, colors.primary, colors.primaryActive]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[{ borderRadius: radii.lg + 10, padding: 18, overflow: 'hidden' }, shadows.md]}
          >
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                right: -40,
                top: -50,
                width: 160,
                height: 160,
                borderRadius: 80,
                backgroundColor: 'rgba(255,255,255,0.12)',
              }}
            />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <View
                style={{
                  width: 58,
                  height: 58,
                  borderRadius: 29,
                  backgroundColor: 'rgba(255,255,255,0.95)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text variant="heading" weight="bold" color={colors.primaryText}>
                  {BUSINESS.ownerName
                    .split(' ')
                    .map((w) => w[0])
                    .join('')
                    .slice(0, 2)}
                </Text>
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="subheading" weight="bold" color={colors.textOnPrimary} singleLine>
                  {BUSINESS.ownerName}
                </Text>
                <Text color="rgba(255,255,255,0.92)" singleLine>
                  {BUSINESS.firmName}
                </Text>
                <Text variant="caption" color="rgba(255,255,255,0.85)" singleLine>
                  {BUSINESS.code} · {BUSINESS.routes[0]?.name}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={22} color={colors.textOnPrimary} />
            </View>
          </LinearGradient>
        </PressableScale>
      </Reveal>

      <Reveal index={2}>
        <Group title={t('mobile:more.groups.business')}>
          <Row
            icon="cube-outline"
            title={t('mobile:more.crates')}
            hint={t('mobile:more.cratesHint')}
            trailing={<Badge tone="info">{String(held)}</Badge>}
            to="/crates"
          />
          <Row
            icon="sparkles-outline"
            title={t('mobile:more.assistant')}
            hint={t('mobile:more.assistantHint')}
            to="/assistant"
          />
          <Row
            icon="wallet-outline"
            title={t('mobile:more.account')}
            hint={t('mobile:more.accountHint')}
            trailing={
              Number(outstanding) > 0 ? (
                <Badge tone="warning">{formatMoney(outstanding, lang, { compact: true })}</Badge>
              ) : null
            }
            to="/account"
          />
        </Group>
      </Reveal>

      <Reveal index={3}>
        <Group title={t('mobile:more.groups.account')}>
          <Row
            icon="notifications-outline"
            title={t('mobile:more.notifications')}
            hint={
              unread
                ? t('mobile:more.notificationsHint', { count: unread })
                : t('mobile:more.notificationsNone')
            }
            trailing={
              unread ? (
                <View
                  style={{
                    minWidth: 24,
                    height: 24,
                    paddingHorizontal: 6,
                    borderRadius: 12,
                    backgroundColor: colors.primary,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text variant="caption" weight="bold" color={colors.textOnPrimary}>
                    {unread}
                  </Text>
                </View>
              ) : null
            }
            to="/notifications"
          />
          {LIVE ? (
            <Row
              icon="sync-outline"
              title={t('mobile:offline.centre.title')}
              hint={
                outbox.failed
                  ? t('mobile:offline.banner.failed', { count: outbox.failed })
                  : outbox.waiting
                    ? t('mobile:offline.banner.pending', { count: outbox.waiting })
                    : t('mobile:offline.centre.empty')
              }
              to="/sync"
            />
          ) : null}
          <Row
            icon="business-outline"
            title={t('mobile:more.profile')}
            hint={t('mobile:more.profileHint')}
            to="/profile"
          />
          <Row
            icon="help-buoy-outline"
            title={t('mobile:more.support')}
            hint={t('mobile:more.supportHint')}
            to="/support"
          />
        </Group>
      </Reveal>

      <Reveal index={4} style={{ gap: 18 }}>
        <SecurityGroup />
        <PushGroup />
      </Reveal>

      <Reveal index={5}>
        <Group title={t('mobile:more.groups.app')}>
          <View style={{ padding: 14, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <RowIcon icon="language" />
              <Text weight="bold" style={{ flex: 1 }}>
                {t('mobile:more.language')}
              </Text>
            </View>
            <LanguageSwitch size="md" />
          </View>
          <Row icon="information-circle-outline" title={t('mobile:more.about')} to="/about" />
        </Group>
      </Reveal>

      <Reveal index={6} style={{ gap: 10 }}>
        <Button
          variant="secondary"
          icon="log-out-outline"
          title={t('mobile:more.signOut')}
          onPress={() => setConfirm(true)}
        />
        <Text variant="caption" color={colors.textMuted} align="center">
          {t('mobile:more.version', { version: Constants.expoConfig?.version ?? '1.0.0' })}
        </Text>
      </Reveal>

      <Sheet
        visible={confirm}
        onClose={() => setConfirm(false)}
        title={unsent ? t('mobile:offline.signOutTitle') : t('mobile:more.signOutTitle')}
        subtitle={
          unsent ? t('mobile:offline.signOutBody', { count: unsent }) : t('mobile:more.signOutBody')
        }
      >
        <Button
          variant="danger"
          icon="log-out-outline"
          title={unsent ? t('mobile:offline.signOutAnyway') : t('mobile:more.signOut')}
          onPress={() => {
            setConfirm(false);
            signOutEverywhere();
            router.replace('/login');
          }}
        />
        <Button
          variant="ghost"
          title={t('common:actions.cancel')}
          onPress={() => setConfirm(false)}
        />
      </Sheet>
    </Screen>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <Text variant="label" weight="bold" color={colors.textMuted} style={{ paddingHorizontal: 4 }}>
        {title}
      </Text>
      <GroupedList>{children}</GroupedList>
    </View>
  );
}

function RowIcon({ icon }: { icon: IconName }) {
  return (
    <View
      style={{
        width: 40,
        height: 40,
        borderRadius: 12,
        backgroundColor: colors.primarySoft,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Ionicons name={icon} size={20} color={colors.primary} />
    </View>
  );
}

function Row({
  icon,
  title,
  hint,
  trailing,
  to,
}: {
  icon: IconName;
  title: string;
  hint?: string;
  trailing?: React.ReactNode;
  to: string;
}) {
  return (
    <PressableScale onPress={() => router.push(to as Href)} accessibilityLabel={title}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
        <RowIcon icon={icon} />
        <View style={{ flex: 1 }}>
          <Text weight="bold" numberOfLines={1}>
            {title}
          </Text>
          {hint ? (
            <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
              {hint}
            </Text>
          ) : null}
        </View>
        {trailing}
        <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
      </View>
    </PressableScale>
  );
}

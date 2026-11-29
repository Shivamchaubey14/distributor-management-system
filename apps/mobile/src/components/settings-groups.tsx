/**
 * More → Security (FR-AUTH-08, FR-PRF-05) and Phone notifications
 * (FR-NTF-02, -04): Change PIN, the fingerprint or face switch, Lock now;
 * notifications on this phone, cutoff reminders and a test notification.
 */
import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Switch, View } from 'react-native';
import { GroupedList } from '@/components/home/list';
import { PressableScale } from '@/components/motion';
import { toast } from '@/components/toast';
import { Text } from '@/components/ui';
import { biometricKind, checkBiometrics, type BiometricKind } from '@/lib/biometrics';
import { inExpoGo, notifyNow, pushSupported, usePush } from '@/lib/push';
import { usePlatform } from '@/lib/staff/platform';
import { useUnlock } from '@/stores/unlock';
import { colors } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

const track = { true: colors.primary, false: colors.borderStrong };

export function SecurityGroup() {
  const { t } = useTranslation('mobile');
  const bio = useUnlock((s) => s.biometrics);
  const setBio = useUnlock((s) => s.setBiometrics);
  const lock = useUnlock((s) => s.lock);
  const [kind, setKind] = useState<BiometricKind>(null);
  useEffect(() => {
    void biometricKind().then(setKind);
  }, []);
  const bioTitle = t(`security.bio_${kind ?? 'fingerprint'}`);
  return (
    <Group title={t('security.group')}>
      <Row
        icon="keypad-outline"
        title={t('security.changePin')}
        hint={t('security.changePinHint')}
        onPress={() => router.push('/change-pin' as Href)}
        chevron
      />
      <Row
        icon={kind === 'face' ? 'scan-outline' : 'finger-print-outline'}
        title={bioTitle}
        hint={kind ? undefined : t('security.bioNone')}
        trailing={
          <Switch
            value={bio && !!kind}
            disabled={!kind}
            accessibilityLabel={bioTitle}
            onValueChange={async (on) => {
              if (!on) {
                setBio(false);
                return;
              }
              if (await checkBiometrics(t('pin.bioPrompt'), t('pin.bioLater'))) setBio(true);
            }}
            trackColor={track}
            thumbColor={colors.surface}
          />
        }
      />
      <Row
        icon="lock-closed-outline"
        title={t('security.lockNow')}
        onPress={() => {
          lock();
          router.replace('/unlock');
        }}
      />
    </Group>
  );
}

export function PushGroup() {
  const { t } = useTranslation('mobile');
  const reminderMinutes = usePlatform((s) => s.settings.ordering.cutoffReminderMinutes);
  const enabled = usePush((s) => s.enabled);
  const reminders = usePush((s) => s.reminders);
  const denied = usePush((s) => s.denied);
  const enable = usePush((s) => s.enable);
  const disable = usePush((s) => s.disable);
  const setReminders = usePush((s) => s.setReminders);
  const note = !pushSupported
    ? t('push.notOnWeb')
    : denied
      ? t('push.denied')
      : enabled && inExpoGo
        ? t('push.needsBuild')
        : null;
  return (
    <Group title={t('push.group')}>
      <Row
        icon="notifications-outline"
        title={t('push.enable')}
        hint={t('push.enableHint')}
        trailing={
          <Switch
            value={enabled}
            disabled={!pushSupported}
            accessibilityLabel={t('push.enable')}
            onValueChange={(on) => void (on ? enable() : disable())}
            trackColor={track}
            thumbColor={colors.surface}
          />
        }
      />
      <Row
        icon="alarm-outline"
        title={t('push.reminders')}
        hint={t('push.remindersHint', { minutes: reminderMinutes })}
        trailing={
          <Switch
            value={enabled && reminders}
            disabled={!enabled}
            accessibilityLabel={t('push.reminders')}
            onValueChange={setReminders}
            trackColor={track}
            thumbColor={colors.surface}
          />
        }
      />
      {enabled ? (
        <Row
          icon="paper-plane-outline"
          title={t('push.test')}
          onPress={() => {
            void notifyNow(t('push.testTitle'), t('push.testBody'));
            toast(t('push.testTitle'));
          }}
        />
      ) : null}
      {note ? (
        <View
          style={{ flexDirection: 'row', gap: 10, padding: 14, backgroundColor: colors.infoSoft }}
        >
          <Ionicons name="information-circle-outline" size={18} color={colors.infoText} />
          <View style={{ flex: 1, gap: 6 }}>
            <Text variant="caption" weight="semibold" color={colors.infoText}>
              {note}
            </Text>
            {denied ? (
              <Text
                variant="caption"
                weight="bold"
                color={colors.primaryText}
                onPress={() => void Linking.openSettings()}
                accessibilityRole="link"
              >
                {t('push.openSettings')}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
    </Group>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <Text variant="label" weight="bold" color={colors.textMuted} style={{ paddingHorizontal: 4 }}>
        {title}
      </Text>
      <GroupedList>{children}</GroupedList>
    </View>
  );
}

function Row({
  icon,
  title,
  hint,
  trailing,
  onPress,
  chevron,
}: {
  icon: IconName;
  title: string;
  hint?: string;
  trailing?: ReactNode;
  onPress?: () => void;
  chevron?: boolean;
}) {
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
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
      <View style={{ flex: 1 }}>
        <Text weight="bold">{title}</Text>
        {hint ? (
          <Text variant="caption" color={colors.textMuted}>
            {hint}
          </Text>
        ) : null}
      </View>
      {trailing}
      {chevron ? <Ionicons name="chevron-forward" size={18} color={colors.textMuted} /> : null}
    </View>
  );
  return onPress ? (
    <PressableScale onPress={onPress} accessibilityLabel={title}>
      {body}
    </PressableScale>
  ) : (
    body
  );
}

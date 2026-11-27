import { Redirect, router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable } from 'react-native';
import { PinPad, type PinPadHandle } from '@/components/pin-pad';
import { PinScreen } from '@/components/pin-screen';
import { toast } from '@/components/toast';
import { Text } from '@/components/ui';
import { biometricKind, checkBiometrics, type BiometricKind } from '@/lib/biometrics';
import { signOutEverywhere } from '@/lib/sign-out';
import { PROFILE } from '@/lib/demo-orders';
import { useSession } from '@/stores/session';
import { MAX_PIN_ATTEMPTS, useUnlock } from '@/stores/unlock';
import { colors } from '@/theme';

/**
 * Quick unlock at every start (FR-AUTH-08): the phone's fingerprint or face
 * when turned on (asked for straight away), or the 4-digit PIN. Five wrong
 * PINs end the session; the next sign-in needs a fresh OTP.
 */
export default function UnlockScreen() {
  const { t } = useTranslation('mobile');
  const session = useSession((s) => s.session);
  const locked = useUnlock((s) => s.locked);
  const failed = useUnlock((s) => s.failed);
  const bioOn = useUnlock((s) => s.biometrics);
  const verify = useUnlock((s) => s.verify);
  const unlock = useUnlock((s) => s.unlock);
  const [kind, setKind] = useState<BiometricKind>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pad = useRef<PinPadHandle>(null);

  const tryBiometrics = useCallback(async () => {
    if (await checkBiometrics(t('pin.bioPrompt'), t('common:actions.cancel'))) {
      unlock();
      router.replace('/home');
    }
  }, [t, unlock]);

  useEffect(() => {
    void biometricKind().then((k) => {
      setKind(k);
      if (k && bioOn) void tryBiometrics();
    });
  }, [bioOn, tryBiometrics]);

  if (!session) return <Redirect href="/login" />;
  if (!locked) return <Redirect href="/home" />;

  const blocked = () => {
    signOutEverywhere();
    toast(t('pin.blocked'), 'error');
    router.replace('/login');
  };

  return (
    <PinScreen
      icon="lock-closed"
      title={`${t('pin.unlockTitle')}, ${session.name ?? PROFILE.fullName}`}
      hint={t('pin.unlockHint')}
      message={message}
      error
      footer={
        <Pressable accessibilityRole="button" onPress={blocked} hitSlop={8}>
          <Text weight="semibold" color={colors.primaryText} align="center">
            {t('pin.forgot')}
          </Text>
        </Pressable>
      }
    >
      <PinPad
        ref={pad}
        disabled={busy}
        biometric={
          kind && bioOn
            ? {
                icon: kind === 'face' ? 'scan' : 'finger-print',
                label: t(`pin.useBio_${kind}`),
                onPress: () => void tryBiometrics(),
              }
            : null
        }
        onComplete={async (pin) => {
          setBusy(true);
          const r = await verify(pin);
          setBusy(false);
          if (r === 'ok') {
            router.replace('/home');
            return;
          }
          pad.current?.reject();
          if (r === 'blocked') {
            blocked();
            return;
          }
          setMessage(t('pin.wrong', { count: MAX_PIN_ATTEMPTS - failed - 1 }));
        }}
      />
    </PinScreen>
  );
}

import { router, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PinPad, type PinPadHandle } from '@/components/pin-pad';
import { PinScreen } from '@/components/pin-screen';
import { ScreenHeader } from '@/components/screen-header';
import { toast } from '@/components/toast';
import { signOutEverywhere } from '@/lib/sign-out';
import { MAX_PIN_ATTEMPTS, useUnlock } from '@/stores/unlock';
import { View } from 'react-native';
import { colors } from '@/theme';

/** Change PIN (FR-PRF-05): the current PIN, then the new one twice. Wrong current PINs count. */
export default function ChangePinScreen() {
  const { t } = useTranslation('mobile');
  const verify = useUnlock((s) => s.verify);
  const setPin = useUnlock((s) => s.setPin);
  const failed = useUnlock((s) => s.failed);
  const [step, setStep] = useState<'current' | 'new' | 'confirm'>('current');
  const [next, setNext] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const pad = useRef<PinPadHandle>(null);
  const title =
    step === 'current'
      ? t('pin.currentTitle')
      : step === 'new'
        ? t('pin.newTitle')
        : t('pin.confirmTitle');

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title={t('pin.changeTitle')} fallback={'/more' as Href} />
      <PinScreen icon="keypad" title={title} message={message} error edges={['bottom']}>
        <PinPad
          ref={pad}
          onComplete={async (pin) => {
            if (step === 'current') {
              const r = await verify(pin);
              if (r === 'ok') {
                setMessage(null);
                pad.current?.clear();
                setStep('new');
              } else if (r === 'blocked') {
                signOutEverywhere();
                toast(t('pin.blocked'), 'error');
                router.replace('/login');
              } else {
                pad.current?.reject();
                setMessage(t('pin.wrong', { count: MAX_PIN_ATTEMPTS - failed - 1 }));
              }
              return;
            }
            if (step === 'new') {
              setNext(pin);
              pad.current?.clear();
              setStep('confirm');
              return;
            }
            if (pin !== next) {
              pad.current?.reject();
              setMessage(t('pin.mismatch'));
              setStep('new');
              return;
            }
            await setPin(pin);
            toast(t('pin.changed'));
            if (router.canGoBack()) router.back();
            else router.replace('/more' as Href);
          }}
        />
      </PinScreen>
    </View>
  );
}

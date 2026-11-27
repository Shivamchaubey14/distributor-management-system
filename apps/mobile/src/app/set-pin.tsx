import { Redirect, router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { PinPad, type PinPadHandle } from '@/components/pin-pad';
import { PinScreen } from '@/components/pin-screen';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui';
import { biometricKind, checkBiometrics, type BiometricKind } from '@/lib/biometrics';
import { useSession } from '@/stores/session';
import { useUnlock } from '@/stores/unlock';

/**
 * Right after the first OTP sign-in on this phone (Q-05, WORKFLOWS §2 step 5):
 * set a 4-digit PIN, typed twice, then offer the phone's fingerprint or face
 * unlock when it is set up.
 */
export default function SetPinScreen() {
  const { t } = useTranslation('mobile');
  const session = useSession((s) => s.session);
  const setPin = useUnlock((s) => s.setPin);
  const setBiometrics = useUnlock((s) => s.setBiometrics);
  const [step, setStep] = useState<'create' | 'confirm' | 'bio'>('create');
  const [first, setFirst] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [kind, setKind] = useState<BiometricKind>(null);
  const pad = useRef<PinPadHandle>(null);

  useEffect(() => {
    void biometricKind().then(setKind);
  }, []);

  if (!session) return <Redirect href="/login" />;
  const done = () => router.replace('/home');

  if (step === 'bio' && kind)
    return (
      <PinScreen
        icon={kind === 'face' ? 'scan' : 'finger-print'}
        title={t(`pin.bioTitle_${kind}`)}
        hint={t('pin.bioHint')}
      >
        <View style={{ width: 300, gap: 12 }}>
          <Button
            icon={kind === 'face' ? 'scan' : 'finger-print'}
            title={t('pin.bioOn')}
            onPress={async () => {
              if (await checkBiometrics(t('pin.bioPrompt'), t('pin.bioLater'))) setBiometrics(true);
              done();
            }}
          />
          <Button variant="ghost" title={t('pin.bioLater')} onPress={done} />
        </View>
      </PinScreen>
    );

  return (
    <PinScreen
      icon="keypad"
      title={step === 'create' ? t('pin.createTitle') : t('pin.confirmTitle')}
      hint={step === 'create' ? t('pin.createHint') : t('pin.confirmHint')}
      message={message}
      error
    >
      <PinPad
        ref={pad}
        onComplete={async (pin) => {
          if (step === 'create') {
            setFirst(pin);
            setMessage(null);
            pad.current?.clear();
            setStep('confirm');
            return;
          }
          if (pin !== first) {
            setMessage(t('pin.mismatch'));
            pad.current?.reject();
            setFirst('');
            setStep('create');
            return;
          }
          await setPin(pin);
          toast(t('pin.set'));
          if (kind) setStep('bio');
          else done();
        }}
      />
    </PinScreen>
  );
}

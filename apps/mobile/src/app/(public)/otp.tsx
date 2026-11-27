import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { formatIndianMobile } from '@dms/domain';
import { LanguageSwitch } from '@/components/language-switch';
import { NumberPad } from '@/components/pin-pad';
import { PinScreen } from '@/components/pin-screen';
import { toast } from '@/components/toast';
import { Button, Text } from '@/components/ui';
import { apiErrorText, auth, deviceInfo, keepTokens, LIVE, sessionFromPrincipal } from '@/lib/api';
import { DEMO_OTP, useSession } from '@/stores/session';
import { colors, radii, shadows } from '@/theme';

const LENGTH = 6;
const RESEND_AFTER = 30;

/**
 * Sign-in, step 2: the 6-digit code (FR-AUTH-02), in the same frame as the
 * PIN screens: logo, round badge, title, where the code went (with Change),
 * six boxes that pop as digits arrive, and the app's own number pad, so the
 * phone's keyboard never opens. The code is checked as the sixth digit lands;
 * resend after 30 s. The demo accepts 123456.
 */
export default function OtpScreen() {
  const { t } = useTranslation(['auth', 'mobile']);
  // A distributor's code (mobile), or a staff member's second step (challengeId, masked mobile).
  const {
    mobile = '',
    challengeId,
    masked,
  } = useLocalSearchParams<{ mobile: string; challengeId?: string; masked?: string }>();
  const signIn = useSession((s) => s.signIn);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(RESEND_AFTER);
  const shake = useSharedValue(0);

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  const wrong = (message: string) => {
    setError(message);
    setCode('');
    shake.value = withSequence(
      withTiming(-10, { duration: 50 }),
      withTiming(10, { duration: 50 }),
      withTiming(-6, { duration: 50 }),
      withTiming(0, { duration: 50 }),
    );
  };

  const verifyLive = async (value: string) => {
    setBusy(true);
    try {
      const r = challengeId
        ? await auth.staffSecondFactor(challengeId, value)
        : await auth.verifyOtp(mobile, value, await deviceInfo());
      if (r.kind === 'registration') {
        // A number not registered yet: the application continues with this token.
        router.replace({
          pathname: '/register',
          params: { mobile, registrationToken: r.registrationToken },
        });
        return;
      }
      if (r.kind !== 'session') return;
      await keepTokens(r.tokens);
      signIn(sessionFromPrincipal(r.principal));
      router.replace(r.principal.userType === 'STAFF' ? ('/dashboard' as never) : '/home');
    } catch (err) {
      wrong(apiErrorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  const verify = (value: string) => {
    if (value.length < LENGTH) return;
    if (LIVE) {
      void verifyLive(value);
      return;
    }
    setBusy(true);
    // Stands in for POST /auth/otp/verify in the demo.
    setTimeout(() => {
      setBusy(false);
      if (value !== DEMO_OTP) return wrong(t('mobile:otp.wrong', { code: DEMO_OTP }));
      signIn({ kind: 'distributor', login: mobile, name: null, subtitle: null });
      router.replace('/home');
    }, 400);
  };

  const press = (d: string) => {
    if (busy || code.length >= LENGTH) return;
    const next = code + d;
    setCode(next);
    setError(null);
    // A moment to see the last digit land before it is checked.
    if (next.length === LENGTH) setTimeout(() => verify(next), 120);
  };

  const boxesStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));
  const shown = masked ?? `+91 ${formatIndianMobile(mobile)}`;

  return (
    <PinScreen
      icon="chatbubble-ellipses"
      title={t('auth:otp.title')}
      hint={t('mobile:otp.validFor')}
      message={error}
      error
      top={
        <View style={{ alignItems: 'flex-end' }}>
          <LanguageSwitch />
        </View>
      }
      footer={
        <View style={{ width: 288, gap: 14 }}>
          <Resend
            wait={wait}
            onResend={() => {
              const sent = () => {
                setWait(RESEND_AFTER);
                setCode('');
                setError(null);
                toast(t('auth:otp.resent'));
              };
              // A staff member's second step starts again from the password.
              if (LIVE && challengeId) {
                router.back();
                return;
              }
              if (LIVE)
                auth
                  .requestOtp(mobile)
                  .then(sent, (err: unknown) => toast(apiErrorText(t, err), 'error'));
              else sent();
            }}
          />
          {LIVE ? null : (
            <View
              style={{
                flexDirection: 'row',
                gap: 8,
                padding: 12,
                borderRadius: radii.md,
                borderWidth: 1,
                borderStyle: 'dashed',
                borderColor: colors.borderStrong,
              }}
            >
              <Ionicons
                name="information-circle-outline"
                size={18}
                color={colors.primaryText}
                style={{ marginTop: 1 }}
              />
              <Text variant="caption" color={colors.textMuted} style={{ flex: 1 }}>
                <Text variant="caption" weight="bold" color={colors.text}>
                  {t('auth:demo.label')}
                </Text>{' '}
                {t('mobile:otp.demo', { code: DEMO_OTP })}
              </Text>
            </View>
          )}
        </View>
      }
    >
      <View style={{ alignItems: 'center', gap: 22 }}>
        {/* Where the code went, with Change right next to it. */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingLeft: 14,
            paddingRight: 4,
            paddingVertical: 4,
            borderRadius: radii.full,
            backgroundColor: colors.primarySoft,
          }}
        >
          <Ionicons name="phone-portrait-outline" size={16} color={colors.primary} />
          <Text variant="label" color={colors.textSecondary} singleLine>
            {t('mobile:otp.sentTo')}{' '}
            <Text variant="label" weight="bold" color={colors.text}>
              {shown}
            </Text>
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('auth:otp.changeNumber')}
            onPress={() => router.back()}
            hitSlop={8}
            style={({ pressed }) => ({
              width: 32,
              height: 32,
              borderRadius: 16,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: pressed ? colors.primarySoftHover : colors.surface,
            })}
          >
            <Ionicons name="create-outline" size={16} color={colors.primaryText} />
          </Pressable>
        </View>

        <Animated.View
          accessibilityLabel={t('auth:otp.groupLabel')}
          style={[{ width: 288, flexDirection: 'row', gap: 8 }, boxesStyle]}
        >
          {Array.from({ length: LENGTH }, (_, i) => (
            <Box key={i} digit={code[i]} active={!busy && i === code.length} error={!!error} />
          ))}
        </Animated.View>
        <View style={{ height: 20, justifyContent: 'center' }}>
          {busy ? <ActivityIndicator color={colors.primary} /> : null}
        </View>

        <NumberPad
          onDigit={press}
          onDelete={() => {
            setCode((c) => c.slice(0, -1));
            setError(null);
          }}
          canDelete={code.length > 0}
          disabled={busy}
        />
      </View>
    </PinScreen>
  );
}

/** One digit box: pops when its digit arrives, glows while it is the next to fill. */
function Box({ digit, active, error }: { digit?: string; active: boolean; error: boolean }) {
  const scale = useSharedValue(1);
  useEffect(() => {
    if (digit) {
      scale.value = withSequence(
        withTiming(1.12, { duration: 90 }),
        withSpring(1, { damping: 12 }),
      );
    }
  }, [digit, scale]);
  const pop = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Animated.View
      style={[
        {
          flex: 1,
          aspectRatio: 0.82,
          maxWidth: 54,
          borderRadius: radii.md + 2,
          borderWidth: active ? 2 : 1,
          borderColor: error
            ? colors.danger
            : active
              ? colors.primary
              : digit
                ? colors.primarySoftHover
                : colors.borderInput,
          backgroundColor: digit ? colors.primaryTint : colors.surface,
          alignItems: 'center',
          justifyContent: 'center',
        },
        active ? shadows.sm : null,
        pop,
      ]}
    >
      <Text variant="title" weight="bold" color={colors.primaryText}>
        {digit ?? ''}
      </Text>
    </Animated.View>
  );
}

/** Resend after 30 s, with a bar that fills while waiting (FR-AUTH-02). */
function Resend({ wait, onResend }: { wait: number; onResend: () => void }) {
  const { t } = useTranslation('auth');
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withTiming(1 - wait / RESEND_AFTER, { duration: 900 });
  }, [wait, progress]);
  const bar = useAnimatedStyle(() => ({ width: `${progress.value * 100}%` }));
  if (wait <= 0)
    return <Button variant="ghost" icon="refresh" title={t('otp.resend')} onPress={onResend} />;
  return (
    <View style={{ gap: 8, alignItems: 'center' }}>
      <Text variant="caption" weight="semibold" color={colors.textMuted}>
        {t('otp.resendIn', { seconds: wait })}
      </Text>
      <View
        style={{
          alignSelf: 'stretch',
          height: 4,
          borderRadius: 2,
          backgroundColor: colors.surfaceHover,
          overflow: 'hidden',
        }}
      >
        <Animated.View
          style={[{ height: 4, borderRadius: 2, backgroundColor: colors.primary }, bar]}
        />
      </View>
    </View>
  );
}

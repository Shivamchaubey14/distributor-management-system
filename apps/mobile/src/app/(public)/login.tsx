import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyboardAvoidingView, Platform, Pressable, View } from 'react-native';
import { mobileInputSchema } from '@dms/contracts';
import { normaliseIndianMobile } from '@dms/domain';
import { translateValidation } from '@dms/i18n';
import { BrandHeader } from '@/components/brand';
import { LanguageSwitch } from '@/components/language-switch';
import { Button, Field, Screen, Segmented, Text } from '@/components/ui';
import { apiErrorText, auth, deviceInfo, keepTokens, LIVE, sessionFromPrincipal } from '@/lib/api';
import { primaryRole, staffSignIn, usePlatform } from '@/lib/staff/platform';
import { DEMO_OTP, DEMO_PASSWORD, DEMO_STAFF, useSession } from '@/stores/session';
import { colors, radii } from '@/theme';

type Who = 'distributor' | 'staff';

/**
 * Sign in, as on the web (FR-AUTH-01, FR-AUTH-05): distributors with their
 * mobile number and a one-time code, dairy staff with email or mobile and a
 * password.
 */
export default function LoginScreen() {
  const { t } = useTranslation(['auth', 'mobile']);
  const [who, setWho] = useState<Who>('distributor');

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Screen edges={['top', 'bottom']} contentStyle={{ gap: 20 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <BrandHeader width={150} />
          <LanguageSwitch />
        </View>

        <View style={{ gap: 6, marginTop: 12 }}>
          <Text variant="title" quicksand>
            {t('auth:login.title')}
          </Text>
          <Text color={colors.textMuted}>{t('auth:login.subtitle')}</Text>
        </View>

        <Segmented<Who>
          label={t('auth:login.title')}
          value={who}
          onChange={setWho}
          options={[
            { value: 'distributor', label: t('auth:login.distributorTab') },
            { value: 'staff', label: t('auth:login.staffTab') },
          ]}
        />

        {who === 'distributor' ? <DistributorForm /> : <StaffForm />}
      </Screen>
    </KeyboardAvoidingView>
  );
}

function DistributorForm() {
  const { t, i18n } = useTranslation(['auth', 'mobile']);
  const [mobile, setMobile] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const parsed = mobileInputSchema.safeParse(mobile);
    if (!parsed.success) {
      setError(translateValidation(i18n, parsed.error.issues[0]?.message ?? 'validation.invalid'));
      return;
    }
    if (LIVE) {
      // The API sends the code by SMS (FR-AUTH-01).
      setBusy(true);
      try {
        await auth.requestOtp(parsed.data);
      } catch (err) {
        setError(apiErrorText(t, err));
        return;
      } finally {
        setBusy(false);
      }
    }
    router.push({ pathname: '/otp', params: { mobile: parsed.data } });
  };

  return (
    <View style={{ gap: 20 }}>
      <Field
        label={t('auth:mobile.label')}
        required
        helper={t('auth:mobile.helper')}
        placeholder={t('auth:mobile.placeholder')}
        prefix="+91"
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        maxLength={14}
        value={mobile}
        onChangeText={(v) => {
          setMobile(v);
          setError(null);
        }}
        onSubmitEditing={() => void submit()}
        returnKeyType="send"
        error={error}
      />
      <Button title={t('auth:mobile.sendOtp')} loading={busy} onPress={() => void submit()} />
      {/* One line in both languages: the link is part of the same line of text. */}
      <Text color={colors.textMuted} align="center" singleLine>
        {t('auth:login.newDistributor')}{' '}
        <Text
          weight="bold"
          color={colors.primaryText}
          accessibilityRole="link"
          onPress={() => router.push('/register')}
          suppressHighlighting
        >
          {t('auth:login.registerHere')}
        </Text>
      </Text>
      {LIVE ? null : <DemoNote body={t('mobile:login.demo', { code: DEMO_OTP })} />}
    </View>
  );
}

function StaffForm() {
  const { t } = useTranslation(['auth', 'errors', 'mobile']);
  const signIn = useSession((s) => s.signIn);
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const id = login.trim().toLowerCase();
    if (!id || !password) {
      setError(t('errors:VALIDATION_FAILED'));
      return;
    }
    setBusy(true);
    if (LIVE) {
      void (async () => {
        try {
          const r = await auth.staffLogin(id, password, await deviceInfo());
          if (r.kind === 'secondFactor') {
            // A code goes to the staff member's mobile; the code screen finishes the sign-in.
            router.push({
              pathname: '/otp',
              params: { challengeId: r.challengeId, masked: r.maskedMobile },
            });
            return;
          }
          await keepTokens(r.tokens);
          signIn(sessionFromPrincipal(r.principal));
          router.replace('/dashboard' as Href);
        } catch (err) {
          setError(apiErrorText(t, err));
        } finally {
          setBusy(false);
        }
      })();
      return;
    }
    // The demo: the staff accounts kept on the phone.
    setTimeout(() => {
      setBusy(false);
      const mobile = normaliseIndianMobile(id);
      // The dairy's staff users (Users on the phone or web): deactivated ones cannot sign in.
      const found = staffSignIn(mobile ?? id);
      if (found === 'NOT_FOUND' || password !== DEMO_PASSWORD) {
        setError(t('errors:INVALID_CREDENTIALS'));
        return;
      }
      if (found === 'INACTIVE') {
        setError(t('errors:ACCOUNT_INACTIVE'));
        return;
      }
      const { roles } = usePlatform.getState();
      const role = primaryRole(found, roles);
      signIn({
        kind: 'staff',
        login: found.email,
        name: found.fullName,
        subtitle: roles.find((r) => r.code === role)?.nameEn ?? role,
        role,
        routeIds: [...found.routeIds],
      });
      router.replace('/dashboard' as Href);
    }, 400);
  };

  return (
    <View style={{ gap: 20 }}>
      <Field
        label={t('auth:staff.login')}
        required
        placeholder="admin@shwetdhara.test"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        autoComplete="username"
        textContentType="username"
        value={login}
        onChangeText={(v) => {
          setLogin(v);
          setError(null);
        }}
        returnKeyType="next"
      />
      <Field
        label={t('auth:staff.password')}
        required
        secureTextEntry={!show}
        autoCapitalize="none"
        autoComplete="password"
        textContentType="password"
        value={password}
        onChangeText={(v) => {
          setPassword(v);
          setError(null);
        }}
        onSubmitEditing={submit}
        returnKeyType="go"
        error={error}
        trailing={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={show ? t('auth:staff.hidePassword') : t('auth:staff.showPassword')}
            onPress={() => setShow((s) => !s)}
            hitSlop={10}
          >
            <Ionicons
              name={show ? 'eye-off-outline' : 'eye-outline'}
              size={22}
              color={colors.textMuted}
            />
          </Pressable>
        }
      />
      <Button title={t('auth:staff.submit')} loading={busy} onPress={submit} />
      {LIVE ? null : (
        <DemoNote
          body={t('auth:demo.staff', {
            emails: DEMO_STAFF.map((u) => u.email).join(', '),
            password: DEMO_PASSWORD,
          })}
        />
      )}
    </View>
  );
}

/** The dashed demo box from the web sign-in page. */
function DemoNote({ body }: { body: string }) {
  const { t } = useTranslation('auth');
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 8,
        padding: 12,
        borderRadius: radii.md,
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: colors.borderStrong,
        backgroundColor: colors.surface,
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
          {t('demo.label')}
        </Text>{' '}
        {body}
      </Text>
    </View>
  );
}

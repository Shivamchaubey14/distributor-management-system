/**
 * Distributor registration (FR-AUTH-12, milestone 4.1), as on the web: the
 * mobile is verified first (sign-in with the code gives a registration token
 * for a number not registered yet), then three steps (business, address,
 * documents and terms). Submitting starts an applicant session, the documents
 * are uploaded with it, and the application's status screen follows.
 *
 * Needs the API; on the demo data registration is not available.
 */
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyboardAvoidingView, Platform, Pressable, View } from 'react-native';
import { registrationSchema } from '@dms/contracts';
import { formatIndianMobile } from '@dms/domain';
import { localized, translateValidation } from '@dms/i18n';
import { ComingSoon } from '@/components/coming-soon';
import { Sheet } from '@/components/sheet';
import { Button, Card, Field, Screen, Text } from '@/components/ui';
import { apiErrorText, auth, deviceInfo, keepTokens, LIVE, sessionFromPrincipal } from '@/lib/api';
import type { DocFile } from '@/lib/demo-profile';
import { useLang } from '@/lib/i18n';
import { formFile, pickDocument, type PickSource } from '@/lib/pick-document';
import { useSession } from '@/stores/session';
import { colors, radii } from '@/theme';

const STEPS = [
  { key: 'business', fields: ['firmName', 'ownerName', 'email', 'altMobile', 'gstin', 'pan'] },
  {
    key: 'address',
    fields: [
      'addressLine1',
      'addressLine2',
      'locality',
      'city',
      'district',
      'state',
      'pincode',
      'preferredRouteText',
    ],
  },
  { key: 'documents', fields: [] },
] as const;

type Key = (typeof STEPS)[number]['fields'][number];
const REQUIRED: Key[] = [
  'firmName',
  'ownerName',
  'addressLine1',
  'city',
  'district',
  'state',
  'pincode',
];

/** "31-03-2027" or "31/03/2027" as a business date; null when it is not a real date. */
function expiryOf(text: string): string | null {
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text.trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

const mb = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export default function RegisterScreen() {
  const { t } = useTranslation('auth');
  const { mobile = '', registrationToken } = useLocalSearchParams<{
    mobile?: string;
    registrationToken?: string;
  }>();
  if (!LIVE)
    return (
      <ComingSoon title={t('login.registerHere')} icon="person-add" edges={['top', 'bottom']} />
    );
  if (!registrationToken) return <Start />;
  return <ApplicationForm mobile={mobile} token={registrationToken} />;
}

/** Without a verified mobile: verify it first (the sign-in screen sends the code). */
function Start() {
  const { t } = useTranslation('auth');
  return (
    <Screen edges={['top', 'bottom']}>
      <Card>
        <Text variant="title">{t('register.startTitle')}</Text>
        <Text color={colors.textMuted}>{t('register.startSubtitle')}</Text>
      </Card>
      <Button
        icon="arrow-forward"
        title={t('register.next')}
        onPress={() => router.replace('/login')}
      />
      <Button
        variant="ghost"
        title={`${t('register.haveAccount')} ${t('register.signIn')}`}
        onPress={() => router.replace('/login')}
      />
    </Screen>
  );
}

function ApplicationForm({ mobile, token }: { mobile: string; token: string }) {
  const { t, i18n } = useTranslation(['auth', 'mobile', 'errors', 'common']);
  const lang = useLang();
  const signIn = useSession((s) => s.signIn);
  const idempotencyKey = useRef(Crypto.randomUUID());
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<Record<Key, string>>(() => ({
    firmName: '',
    ownerName: '',
    email: '',
    altMobile: '',
    gstin: '',
    pan: '',
    addressLine1: '',
    addressLine2: '',
    locality: '',
    city: '',
    district: '',
    state: 'Uttar Pradesh',
    pincode: '',
    preferredRouteText: '',
  }));
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [accepted, setAccepted] = useState(false);
  const [docs, setDocs] = useState<Record<number, { file: DocFile; expiry: string }>>({});
  const [docErrors, setDocErrors] = useState<Record<number, string>>({});
  const [choosing, setChoosing] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const config = useQuery({
    queryKey: ['config', 'public'],
    queryFn: () => auth.publicConfig(),
    staleTime: Infinity,
  });
  const types = config.data?.documentTypes ?? [];

  // Empty optional inputs are sent as undefined, so optional validators pass.
  const cleaned = () =>
    Object.fromEntries(
      Object.entries(values).map(([k, v]) => [k, v.trim() === '' ? undefined : v.trim()]),
    ) as Record<Key, string | undefined>;

  /** Check some fields; returns the ones with a problem (and shows them). */
  const checkFields = (fields: readonly Key[]): Key[] => {
    const pick = Object.fromEntries(fields.map((f) => [f, true])) as Record<Key, true>;
    const parsed = registrationSchema.pick(pick).safeParse(cleaned());
    const next: Partial<Record<Key, string>> = {};
    if (!parsed.success)
      for (const issue of parsed.error.issues) {
        const k = issue.path[0] as Key;
        next[k] ??= translateValidation(i18n, issue.message ?? 'validation.invalid');
      }
    setErrors(next);
    return Object.keys(next) as Key[];
  };

  const checkDocs = () => {
    const next: Record<number, string> = {};
    for (const type of types) {
      const picked = docs[type.id];
      if (type.isMandatory && !picked) next[type.id] = t('auth:register.documentRequired');
      else if (picked && type.hasExpiry && !expiryOf(picked.expiry))
        next[type.id] = t('auth:register.expiryRequired');
    }
    setDocErrors(next);
    return Object.keys(next).length === 0;
  };

  const choose = async (typeId: number, source: PickSource) => {
    setChoosing(null);
    const r = await pickDocument(source);
    if (!r) return;
    if ('problem' in r) {
      setDocErrors((e) => ({
        ...e,
        [typeId]:
          r.problem === 'TOO_BIG'
            ? t('mobile:documents.tooBig', { size: mb(r.size ?? 0) })
            : r.problem === 'CAMERA_DENIED'
              ? t('mobile:documents.cameraDenied')
              : t('mobile:documents.badType'),
      }));
      return;
    }
    setDocErrors((e) => ({ ...e, [typeId]: '' }));
    setDocs((d) => ({ ...d, [typeId]: { file: r.file, expiry: d[typeId]?.expiry ?? '' } }));
  };

  const submit = async () => {
    const docsOk = checkDocs();
    const bad = checkFields([...STEPS[0].fields, ...STEPS[1].fields]);
    if (bad.length) {
      // Back to the first step with a problem.
      setStep(bad.some((k) => (STEPS[0].fields as readonly Key[]).includes(k)) ? 0 : 1);
      return;
    }
    if (!docsOk || !accepted) return;
    setServerError(null);
    setSending(true);
    try {
      const res = await auth.submitRegistration(
        {
          ...cleaned(),
          registrationToken: token,
          acceptTerms: true,
          device: await deviceInfo(),
        } as Parameters<typeof auth.submitRegistration>[0],
        idempotencyKey.current,
      );
      await keepTokens(res.tokens);
      // The documents go with the new applicant session; one that fails is asked for later.
      const picked = Object.entries(docs);
      const failed: string[] = [];
      for (const [index, [typeId, doc]] of picked.entries()) {
        setProgress(t('auth:register.uploading', { current: index + 1, total: picked.length }));
        try {
          await auth.uploadRegistrationDocument(
            formFile(doc.file),
            Number(typeId),
            expiryOf(doc.expiry),
          );
        } catch {
          failed.push(doc.file.name);
        }
      }
      signIn(sessionFromPrincipal(res.principal));
      router.replace({ pathname: '/application', params: { failed: failed.join(', ') } } as Href);
    } catch (err) {
      setServerError(apiErrorText(t, err));
    } finally {
      setSending(false);
      setProgress(null);
    }
  };

  const field = (k: Key, extra: Partial<React.ComponentProps<typeof Field>> = {}) => (
    <Field
      key={k}
      label={t(`auth:register.${k === 'preferredRouteText' ? 'preferredRoute' : k}`)}
      value={values[k]}
      onChangeText={(v) => setValues((s) => ({ ...s, [k]: v }))}
      error={errors[k]}
      required={REQUIRED.includes(k)}
      {...extra}
    />
  );

  const last = step === STEPS.length - 1;
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Screen edges={['top', 'bottom']}>
        <View style={{ gap: 4 }}>
          <Text variant="title">{t('auth:register.title')}</Text>
          {mobile ? (
            <Text color={colors.textMuted}>
              {t('auth:register.verifiedAs', { mobile: `+91 ${formatIndianMobile(mobile)}` })}
            </Text>
          ) : null}
        </View>

        <View
          accessibilityLabel={t('auth:register.progress')}
          style={{ flexDirection: 'row', gap: 8 }}
        >
          {STEPS.map((s, i) => (
            <View
              key={s.key}
              style={{
                flex: 1,
                paddingVertical: 8,
                borderRadius: radii.full,
                alignItems: 'center',
                backgroundColor: i <= step ? colors.primary : colors.surface,
                borderWidth: 1,
                borderColor: i <= step ? colors.primary : colors.border,
              }}
            >
              <Text
                variant="caption"
                weight="bold"
                color={i <= step ? colors.textOnPrimary : colors.textMuted}
              >
                {i + 1}. {t(`auth:register.steps.${s.key}`)}
              </Text>
            </View>
          ))}
        </View>

        {step === 0 ? (
          <Card>
            {field('firmName', { autoCapitalize: 'words', maxLength: 150 })}
            {field('ownerName', { autoCapitalize: 'words', maxLength: 120 })}
            {field('email', { keyboardType: 'email-address', autoCapitalize: 'none' })}
            {field('altMobile', { keyboardType: 'phone-pad', prefix: '+91', maxLength: 11 })}
            {field('pan', { autoCapitalize: 'characters', maxLength: 10 })}
            {field('gstin', { autoCapitalize: 'characters', maxLength: 15 })}
          </Card>
        ) : step === 1 ? (
          <Card>
            {field('addressLine1')}
            {field('addressLine2')}
            {field('locality')}
            {field('city', { autoCapitalize: 'words' })}
            {field('district', { autoCapitalize: 'words' })}
            {field('state', { autoCapitalize: 'words' })}
            {field('pincode', { keyboardType: 'number-pad', maxLength: 6 })}
            {field('preferredRouteText', { helper: t('auth:register.preferredRouteHelper') })}
          </Card>
        ) : (
          <>
            <Text variant="caption" color={colors.textMuted}>
              {t('auth:register.documentsHint')}
            </Text>
            {types.map((type) => {
              const picked = docs[type.id];
              return (
                <Card key={type.id}>
                  <Text weight="bold">
                    {localized(type.nameEn, type.nameHi, lang)}
                    {type.isMandatory ? ' *' : ''}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Ionicons
                      name={picked ? 'document-attach' : 'document-outline'}
                      size={20}
                      color={picked ? colors.primary : colors.textMuted}
                    />
                    <Text
                      style={{ flex: 1 }}
                      numberOfLines={1}
                      color={picked ? colors.text : colors.textMuted}
                    >
                      {picked ? picked.file.name : t('auth:register.noFile')}
                    </Text>
                    {picked ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('auth:register.removeFile', {
                          name: picked.file.name,
                        })}
                        hitSlop={8}
                        onPress={() =>
                          setDocs((d) => {
                            const next = { ...d };
                            delete next[type.id];
                            return next;
                          })
                        }
                      >
                        <Ionicons name="close-circle" size={22} color={colors.textMuted} />
                      </Pressable>
                    ) : null}
                  </View>
                  <Button
                    variant="secondary"
                    icon="cloud-upload-outline"
                    title={picked ? t('auth:register.replaceFile') : t('auth:register.chooseFile')}
                    onPress={() => setChoosing(type.id)}
                  />
                  {picked && type.hasExpiry ? (
                    <Field
                      label={t('auth:register.expiryDate')}
                      required
                      placeholder="31-03-2027"
                      keyboardType="numbers-and-punctuation"
                      value={picked.expiry}
                      onChangeText={(v) =>
                        setDocs((d) => ({ ...d, [type.id]: { ...d[type.id]!, expiry: v } }))
                      }
                    />
                  ) : null}
                  {docErrors[type.id] ? (
                    <Text variant="caption" color={colors.danger}>
                      {docErrors[type.id]}
                    </Text>
                  ) : null}
                </Card>
              );
            })}
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: accepted }}
              onPress={() => setAccepted((a) => !a)}
              style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}
            >
              <Ionicons
                name={accepted ? 'checkbox' : 'square-outline'}
                size={24}
                color={accepted ? colors.primary : colors.textMuted}
              />
              <Text style={{ flex: 1 }}>{t('auth:register.acceptTerms')}</Text>
            </Pressable>
          </>
        )}

        {serverError ? (
          <Text color={colors.danger} accessibilityRole="alert">
            {serverError}
          </Text>
        ) : null}
        {progress ? <Text color={colors.textMuted}>{progress}</Text> : null}

        <View style={{ flexDirection: 'row', gap: 10 }}>
          {step > 0 ? (
            <View style={{ flex: 1 }}>
              <Button
                variant="secondary"
                title={t('auth:register.back')}
                disabled={sending}
                onPress={() => setStep((s) => s - 1)}
              />
            </View>
          ) : null}
          <View style={{ flex: 1 }}>
            <Button
              title={last ? t('auth:register.submit') : t('auth:register.next')}
              loading={sending}
              disabled={last && !accepted}
              onPress={() => {
                if (last) void submit();
                else if (checkFields(STEPS[step]!.fields).length === 0) setStep((s) => s + 1);
              }}
            />
          </View>
        </View>
      </Screen>

      <Sheet
        visible={choosing !== null}
        onClose={() => setChoosing(null)}
        title={t('auth:register.chooseFile')}
      >
        <Button
          icon="camera-outline"
          title={t('mobile:documents.takePhoto')}
          onPress={() => void choose(choosing!, 'camera')}
        />
        <Button
          variant="secondary"
          icon="images-outline"
          title={t('mobile:documents.choosePhoto')}
          onPress={() => void choose(choosing!, 'gallery')}
        />
        <Button
          variant="secondary"
          icon="document-text-outline"
          title={t('mobile:documents.choosePdf')}
          onPress={() => void choose(choosing!, 'pdf')}
        />
        <Button
          variant="ghost"
          title={t('common:actions.back')}
          onPress={() => setChoosing(null)}
        />
      </Sheet>
    </KeyboardAvoidingView>
  );
}

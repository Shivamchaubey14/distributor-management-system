/**
 * The applicant's view (FR-AUTH-12), as on the web: their application under
 * review, or not approved with the dairy's reason; documents that could not
 * be uploaded; the dairy's contact; sign-out. When the dairy approves it,
 * the app opens for ordering (the session is read again).
 */
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, View } from 'react-native';
import { businessDateOf, formatIndianMobile } from '@dms/domain';
import { formatBusinessDate } from '@dms/i18n';
import { Button, Card, Screen, Text } from '@/components/ui';
import { apiErrorText, auth, sessionFromPrincipal } from '@/lib/api';
import { useLang } from '@/lib/i18n';
import { signOutEverywhere } from '@/lib/sign-out';
import { useSession } from '@/stores/session';
import { colors } from '@/theme';

export default function ApplicationScreen() {
  const { t } = useTranslation(['auth', 'errors']);
  const lang = useLang();
  const { failed } = useLocalSearchParams<{ failed?: string }>();
  const status = useQuery({ queryKey: ['my-registration'], queryFn: () => auth.myRegistration() });
  const config = useQuery({
    queryKey: ['config', 'public'],
    queryFn: () => auth.publicConfig(),
    staleTime: Infinity,
  });
  const app = status.data;

  // Approved: read the session again (now a distributor) and open the app.
  useEffect(() => {
    if (app?.status !== 'ACTIVE') return;
    void auth.me().then((p) => {
      useSession.getState().signIn(sessionFromPrincipal(p));
      router.replace('/');
    });
  }, [app?.status]);

  const rejected = app?.status === 'REJECTED';
  const steps = [
    { key: 'submitted', done: !!app },
    { key: 'review', done: app?.status === 'ACTIVE' || rejected },
    { key: 'approved', done: app?.status === 'ACTIVE' },
  ] as const;
  const phone = config.data?.support.phone ?? null;

  return (
    <Screen
      edges={['top', 'bottom']}
      refreshing={status.isFetching}
      onRefresh={() => void status.refetch()}
    >
      <Text variant="title">{t('application.title')}</Text>

      {failed ? (
        <Card>
          <Text color={colors.danger}>{t('application.uploadFailed', { files: failed })}</Text>
        </Card>
      ) : null}

      {status.isError ? (
        <Text color={colors.danger} accessibilityRole="alert">
          {apiErrorText(t, status.error)}
        </Text>
      ) : null}

      {app ? (
        <>
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Ionicons
                name={rejected ? 'close-circle' : 'time'}
                size={28}
                color={rejected ? colors.danger : colors.primary}
              />
              <Text variant="title" style={{ flex: 1 }}>
                {rejected ? t('application.rejectedTitle') : t('application.pendingTitle')}
              </Text>
            </View>
            <Text color={colors.textMuted}>
              {rejected ? t('application.rejectedBody') : t('application.pendingBody')}
            </Text>
            {rejected && app.rejectionReason ? (
              <Text>
                <Text weight="bold">{t('application.reason')}: </Text>
                {app.rejectionReason}
              </Text>
            ) : null}
          </Card>

          <Card>
            {steps.map((s) => (
              <View key={s.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Ionicons
                  name={s.done ? 'checkmark-circle' : 'ellipse-outline'}
                  size={22}
                  color={s.done ? colors.success : colors.textMuted}
                />
                <Text color={s.done ? colors.text : colors.textMuted}>
                  {t(`application.steps.${s.key}`)}
                </Text>
              </View>
            ))}
          </Card>

          <Card>
            <Row label={t('application.firm')} value={app.firmName} />
            <Row label={t('application.owner')} value={app.ownerName} />
            <Row
              label={t('application.submitted')}
              value={formatBusinessDate(businessDateOf(new Date(app.submittedAt)), lang, 'long')}
            />
            <Row label={t('application.documents')} value={String(app.documentsUploaded)} />
          </Card>
        </>
      ) : null}

      {phone ? (
        <Button
          variant="secondary"
          icon="call-outline"
          title={`${t('application.help')} · +91 ${formatIndianMobile(phone)}`}
          onPress={() => void Linking.openURL(`tel:${phone}`)}
        />
      ) : null}
      <Button
        variant="ghost"
        icon="log-out-outline"
        title={t('application.logout')}
        onPress={() => {
          signOutEverywhere();
          router.replace('/login');
        }}
      />
    </Screen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
      <Text color={colors.textMuted}>{label}</Text>
      <Text weight="semibold" style={{ flexShrink: 1, textAlign: 'right' }}>
        {value}
      </Text>
    </View>
  );
}

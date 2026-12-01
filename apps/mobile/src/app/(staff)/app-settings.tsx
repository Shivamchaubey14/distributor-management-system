import type { Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { AppSettings } from '@dms/contracts';
import { normaliseIndianMobile } from '@dms/domain';
import { LIVE } from '@/lib/api';
import { saveSettingsLive } from '@/lib/staff/live-admin';
import { ScreenHeader } from '@/components/screen-header';
import { Chip, SectionTitle } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Field, Text } from '@/components/ui';
import { useStaff } from '@/lib/staff/access';
import { saveSettings, usePlatform } from '@/lib/staff/platform';
import { colors, radii } from '@/theme';

type Num = { section: 'otp' | 'ordering' | 'crates'; key: string; label: string; helper: string };

/**
 * System settings (as the web admin's Settings, settings.manage): sign-in
 * codes, ordering, crates, app versions and the support contacts distributors
 * see. Saved together, with the web's ranges, and recorded in the audit log.
 * The distributor app follows the support contacts, the crate back-dating and
 * the cutoff reminder at once.
 */
export default function StaffSettingsScreen() {
  const { t } = useTranslation(['administration', 'mobile', 'common', 'masters']);
  const staff = useStaff();
  const saved = usePlatform((s) => s.settings);
  const [s, setS] = useState<AppSettings>(saved);
  const [error, setError] = useState<string | null>(null);
  const readOnly = !staff.can('settings.manage');
  const dirty = JSON.stringify(s) !== JSON.stringify(saved);

  const numbers: Num[] = [
    {
      section: 'otp',
      key: 'ttlSeconds',
      label: 'otp.ttl',
      helper: t('administration:settings.seconds', { min: 60, max: 900 }),
    },
    {
      section: 'otp',
      key: 'resendAfterSeconds',
      label: 'otp.resend',
      helper: t('administration:settings.seconds', { min: 15, max: 300 }),
    },
    {
      section: 'otp',
      key: 'maxSendsPerHour',
      label: 'otp.maxSends',
      helper: t('administration:settings.range', { min: 1, max: 20 }),
    },
    {
      section: 'otp',
      key: 'maxAttempts',
      label: 'otp.maxAttempts',
      helper: t('administration:settings.range', { min: 1, max: 10 }),
    },
    {
      section: 'ordering',
      key: 'maxOpenDates',
      label: 'ordering.openDates',
      helper: t('administration:settings.ordering.openDatesHelper'),
    },
    {
      section: 'ordering',
      key: 'horizonDays',
      label: 'ordering.horizon',
      helper: t('administration:settings.range', { min: 1, max: 30 }),
    },
    {
      section: 'ordering',
      key: 'cutoffReminderMinutes',
      label: 'ordering.reminder',
      helper: t('administration:settings.ordering.reminderHelper'),
    },
    {
      section: 'crates',
      key: 'backdateDays',
      label: 'crates.backdate',
      helper: t('administration:settings.range', { min: 0, max: 30 }),
    },
  ];
  const num = (n: Num) => (
    <Field
      key={n.key}
      label={t(`administration:settings.${n.label}`)}
      helper={n.helper}
      keyboardType="number-pad"
      editable={!readOnly}
      value={String((s[n.section] as Record<string, number | boolean>)[n.key])}
      onChangeText={(v) =>
        setS({ ...s, [n.section]: { ...s[n.section], [n.key]: Number(v.replace(/\D/g, '') || 0) } })
      }
    />
  );
  const card = (children: React.ReactNode) => (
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
      {children}
    </View>
  );
  const section = (
    key: 'otp' | 'ordering' | 'crates' | 'app' | 'support',
    body: React.ReactNode,
  ) => (
    <View key={key} style={{ gap: 10 }}>
      <SectionTitle hint={t(`administration:settings.${key}.hint`)}>
        {t(`administration:settings.${key}.title`)}
      </SectionTitle>
      {card(body)}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title={t('administration:settings.title')} fallback={'/staff-more' as Href} />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <Text variant="caption" color={colors.textMuted}>
          {t('administration:settings.description')}
        </Text>
        {section(
          'ordering',
          <>
            {numbers.filter((n) => n.section === 'ordering').map(num)}
            <Field
              label={t('administration:settings.ordering.windowOpens')}
              helper={`${t('administration:settings.ordering.windowOpensHelper')} · HH:MM`}
              keyboardType="numbers-and-punctuation"
              maxLength={5}
              editable={!readOnly}
              value={s.ordering.windowOpensAt ?? '00:00'}
              onChangeText={(v) => setS({ ...s, ordering: { ...s.ordering, windowOpensAt: v } })}
            />
          </>,
        )}
        {section(
          'crates',
          <>
            {numbers.filter((n) => n.section === 'crates').map(num)}
            <Text variant="label">{t('administration:settings.crates.verification')}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Chip
                label={t('masters:yes')}
                on={s.crates.verificationRequired}
                onPress={() =>
                  !readOnly && setS({ ...s, crates: { ...s.crates, verificationRequired: true } })
                }
              />
              <Chip
                label={t('masters:no')}
                on={!s.crates.verificationRequired}
                onPress={() =>
                  !readOnly && setS({ ...s, crates: { ...s.crates, verificationRequired: false } })
                }
              />
            </View>
            <Text variant="caption" color={colors.textMuted}>
              {t('administration:settings.crates.verificationHelper')}
            </Text>
          </>,
        )}
        {section(
          'support',
          <>
            <Field
              label={t('administration:settings.support.phone')}
              prefix="+91"
              keyboardType="phone-pad"
              editable={!readOnly}
              value={(s.support.phone ?? '').replace('+91', '')}
              onChangeText={(v) =>
                setS({
                  ...s,
                  support: {
                    ...s.support,
                    phone: v ? `+91${v.replace(/\D/g, '').slice(0, 10)}` : null,
                  },
                })
              }
            />
            <Field
              label={t('administration:settings.support.whatsapp')}
              prefix="+91"
              keyboardType="phone-pad"
              editable={!readOnly}
              value={(s.support.whatsapp ?? '').replace('+91', '')}
              onChangeText={(v) =>
                setS({
                  ...s,
                  support: {
                    ...s.support,
                    whatsapp: v ? `+91${v.replace(/\D/g, '').slice(0, 10)}` : null,
                  },
                })
              }
            />
            <Field
              label={t('administration:settings.support.email')}
              keyboardType="email-address"
              autoCapitalize="none"
              editable={!readOnly}
              value={s.support.email ?? ''}
              onChangeText={(v) => setS({ ...s, support: { ...s.support, email: v || null } })}
            />
            <Field
              label={t('administration:settings.support.hoursEn')}
              placeholder={t('administration:settings.support.hoursExample')}
              editable={!readOnly}
              value={s.support.hoursEn ?? ''}
              onChangeText={(v) => setS({ ...s, support: { ...s.support, hoursEn: v || null } })}
            />
            <Field
              label={t('administration:settings.support.hoursHi')}
              editable={!readOnly}
              value={s.support.hoursHi ?? ''}
              onChangeText={(v) => setS({ ...s, support: { ...s.support, hoursHi: v || null } })}
            />
          </>,
        )}
        {section('otp', numbers.filter((n) => n.section === 'otp').map(num))}
        {section(
          'app',
          <>
            <Field
              label={t('administration:settings.app.android')}
              editable={!readOnly}
              value={s.app.minAndroidVersion}
              onChangeText={(v) => setS({ ...s, app: { ...s.app, minAndroidVersion: v } })}
            />
            <Field
              label={t('administration:settings.app.ios')}
              editable={!readOnly}
              value={s.app.minIosVersion}
              onChangeText={(v) => setS({ ...s, app: { ...s.app, minIosVersion: v } })}
            />
          </>,
        )}
        {error ? (
          <Text variant="caption" color={colors.dangerText} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
        {!readOnly ? (
          <>
            <Button
              icon="checkmark"
              title={t('administration:settings.save')}
              disabled={!dirty}
              onPress={async () => {
                const phones = [s.support.phone, s.support.whatsapp].filter(Boolean) as string[];
                if (phones.some((p) => !normaliseIndianMobile(p)))
                  return setError(t('mobile:manage.badMobile'));
                const e = LIVE ? await saveSettingsLive(s) : saveSettings(s, staff.name);
                if (e)
                  return setError(
                    e === 'RANGE'
                      ? t('mobile:manage.outOfRange')
                      : t(`errors:${e as string}` as 'errors:INTERNAL_ERROR'),
                  );
                setError(null);
                toast(t('administration:settings.saved'));
              }}
            />
            {dirty ? (
              <Button
                variant="ghost"
                title={t('administration:settings.discard')}
                onPress={() => {
                  setS(saved);
                  setError(null);
                }}
              />
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

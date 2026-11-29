import { Ionicons } from '@expo/vector-icons';
import { type Href } from 'expo-router';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, ScrollView, View } from 'react-native';
import { formatIndianMobile } from '@dms/domain';
import { formatBusinessDate, localized } from '@dms/i18n';
import { Badge } from '@/components/badges';
import { Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { Button, Text } from '@/components/ui';
import { DocumentSheet } from '@/components/document-sheet';
import { PressableScale } from '@/components/motion';
import { BANK, BUSINESS, useDocuments, type Verification } from '@/lib/demo-profile';
import { usePlatform } from '@/lib/staff/platform';
import { useLang } from '@/lib/i18n';
import { colors, radii, shadows } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

const TONE: Record<Verification, 'success' | 'info' | 'danger' | 'neutral'> = {
  VERIFIED: 'success',
  PENDING: 'info',
  REJECTED: 'danger',
  EXPIRED: 'neutral',
};

/**
 * Business details (FR-PRF-01..03, as the web portal's More): the firm, its
 * route, documents with status and expiry, and the bank account, masked.
 * Read-only in release 1: changes go through the dairy (Q-12).
 */
export default function ProfileScreen() {
  const { t } = useTranslation(['mobile', 'parties']);
  const lang = useLang();
  const documents = useDocuments((s) => s.documents);
  const supportPhone = usePlatform((s) => s.settings.support.phone);
  const [openDoc, setOpenDoc] = useState<number | null>(null);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('mobile:profile.title')}
        subtitle={BUSINESS.firmName}
        fallback={'/more' as Href}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }}>
        <Reveal index={0}>
          <View
            style={{
              flexDirection: 'row',
              gap: 10,
              padding: 12,
              borderRadius: radii.md,
              backgroundColor: colors.infoSoft,
            }}
          >
            <Ionicons name="information-circle-outline" size={20} color={colors.infoText} />
            <Text variant="caption" weight="semibold" color={colors.infoText} style={{ flex: 1 }}>
              {t('mobile:profile.changeNote')}
            </Text>
          </View>
        </Reveal>

        <Reveal index={1}>
          <Card icon="business-outline" title={BUSINESS.firmName}>
            <Line
              icon="person-outline"
              label={t('mobile:profile.owner')}
              value={BUSINESS.ownerName}
            />
            <Line icon="pricetag-outline" label={t('mobile:profile.code')} value={BUSINESS.code} />
            <Line
              icon="call-outline"
              label={t('parties:distributors.columns.mobile')}
              value={formatIndianMobile(BUSINESS.mobile)}
            />
            <Line
              icon="mail-outline"
              label={t('parties:distributors.fields.email')}
              value={BUSINESS.email}
            />
            <Line
              icon="receipt-outline"
              label={t('parties:distributors.fields.gstin')}
              value={BUSINESS.gstin}
            />
            <Line
              icon="card-outline"
              label={t('parties:distributors.fields.pan')}
              value={BUSINESS.panMasked}
            />
            <Line
              icon="home-outline"
              label={t('parties:distributors.fields.address')}
              value={BUSINESS.address}
            />
            <Line
              icon="calendar-outline"
              label={t('mobile:profile.since')}
              value={formatBusinessDate(BUSINESS.approvedAt, lang, 'long')}
            />
          </Card>
        </Reveal>

        <Reveal index={2}>
          <Card icon="navigate-outline" title={t('mobile:profile.routes')}>
            {BUSINESS.routes.map((r) => (
              <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text weight="bold" style={{ flex: 1 }}>
                  {r.name}
                </Text>
                <Text variant="caption" color={colors.textMuted}>
                  {r.code}
                </Text>
                {r.primary ? <Badge tone="info">{t('mobile:profile.primary')}</Badge> : null}
              </View>
            ))}
          </Card>
        </Reveal>

        <Reveal index={3}>
          <Card icon="document-text-outline" title={t('mobile:profile.documents')}>
            {documents.map((d) => (
              <PressableScale
                key={d.id}
                onPress={() => setOpenDoc(d.id)}
                accessibilityLabel={localized(d.nameEn, d.nameHi, lang)}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    paddingVertical: 2,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text weight="semibold">{localized(d.nameEn, d.nameHi, lang)}</Text>
                    {d.expiryDate ? (
                      <Text variant="caption" color={colors.textMuted}>
                        {t('parties:documents.validUntil')} {formatBusinessDate(d.expiryDate, lang)}
                      </Text>
                    ) : null}
                  </View>
                  <Badge tone={TONE[d.status]}>{t(`parties:verification.${d.status}`)}</Badge>
                  <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                </View>
              </PressableScale>
            ))}
          </Card>
        </Reveal>

        <Reveal index={4}>
          <Card icon="card-outline" title={t('mobile:profile.bank')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text weight="bold">{BANK.bankName}</Text>
                <Text variant="caption" color={colors.textMuted}>
                  {BANK.branchName} · {BANK.ifsc}
                </Text>
              </View>
              <Badge tone={TONE[BANK.status]}>{t(`parties:verification.${BANK.status}`)}</Badge>
            </View>
            <Line
              icon="person-outline"
              label={t('mobile:profile.owner')}
              value={BANK.accountHolder}
            />
            <Line
              icon="keypad-outline"
              label={t('mobile:profile.accountNumber')}
              value={BANK.accountNumberMasked}
            />
          </Card>
        </Reveal>

        <Reveal index={5}>
          <Button
            variant="secondary"
            icon="call-outline"
            title={t('mobile:profile.call')}
            onPress={() => void Linking.openURL(`tel:${supportPhone ?? ''}`)}
          />
        </Reveal>
      </ScrollView>
      <DocumentSheet
        doc={documents.find((d) => d.id === openDoc) ?? null}
        onClose={() => setOpenDoc(null)}
      />
    </View>
  );
}

function Card({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <View
      style={[
        {
          gap: 12,
          padding: 16,
          borderRadius: radii.lg + 4,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.borderSubtle,
        },
        shadows.sm,
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View
          style={{
            width: 30,
            height: 30,
            borderRadius: 10,
            backgroundColor: colors.primarySoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={icon} size={16} color={colors.primary} />
        </View>
        <Text variant="subheading" weight="bold" style={{ flex: 1 }} numberOfLines={1}>
          {title}
        </Text>
      </View>
      {children}
    </View>
  );
}

function Line({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 12 }}>
      <Ionicons name={icon} size={18} color={colors.primaryAccent} style={{ marginTop: 2 }} />
      <View style={{ flex: 1 }}>
        <Text variant="caption" color={colors.textMuted}>
          {label}
        </Text>
        <Text weight="semibold">{value}</Text>
      </View>
    </View>
  );
}

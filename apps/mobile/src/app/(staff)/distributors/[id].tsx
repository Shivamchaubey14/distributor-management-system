import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, ScrollView, View } from 'react-native';
import { formatIndianMobile } from '@dms/domain';
import { formatBusinessDate, formatDateTime, localized } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { liveApprove, liveReject, liveSetStatus } from '@/lib/staff/live-staff';
import { GroupedList } from '@/components/home/list';
import { Reveal } from '@/components/motion';
import { CallButton, ShopAvatar } from '@/components/retailers/parts';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import {
  DistributorStatusBadge,
  ButtonRow,
  InfoRow,
  ReasonSheet,
  VerificationBadge,
} from '@/components/staff/admin';
import { Chip, SectionTitle } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { routeOf, useDistributors } from '@/lib/staff/dairy';
import { audit } from '@/lib/staff/platform';
import {
  approveDistributor,
  detailsOf,
  rejectDistributor,
  reviewDocument,
  setDistributorStatus,
  useDocumentsOf,
  useParties,
  type PartyDocument,
} from '@/lib/staff/parties';
import { colors, radii, shadows } from '@/theme';

type Ask = 'REJECT' | 'SUSPENDED' | 'INACTIVE' | 'ACTIVE' | 'BANK_REJECT' | null;

/**
 * One distributor for staff (as the web admin's distributor page): who they
 * are, approve or reject an application, suspend, deactivate or reactivate,
 * the business details, documents to verify, the bank account and what staff
 * changed. Each action only for the roles allowed it.
 */
export default function StaffDistributorScreen() {
  const { t } = useTranslation(['parties', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const { id } = useLocalSearchParams<{ id: string }>();
  const d = useDistributors().find((x) => x.id === Number(id));
  const docs = useDocumentsOf(Number(id));
  const banks = useParties((s) => s.banks);
  const bank = banks.find((b) => b.distributorId === Number(id));
  const allEvents = useParties((s) => s.events);
  const events = allEvents.filter((e) => e.distributorId === Number(id));
  const reviewBank = useParties((s) => s.reviewBank);
  const [ask, setAsk] = useState<Ask>(null);
  const [approving, setApproving] = useState(false);
  const [route, setRoute] = useState<number | null>(null);
  const [doc, setDoc] = useState<PartyDocument | null>(null);
  const [docReject, setDocReject] = useState(false);
  const [reveal, setReveal] = useState(false);

  if (!d || (d.routeId !== null && !staff.inScope(d.routeId)))
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader
          title={t('parties:distributors.notFound')}
          fallback={'/distributors' as Href}
        />
        <Text color={colors.textMuted} align="center" style={{ marginTop: 40 }}>
          {d ? t('mobile:manage.notOnYourRoutes') : t('parties:distributors.notFound')}
        </Text>
      </View>
    );

  const info = detailsOf(d);
  const r = d.routeId ? routeOf(d.routeId) : undefined;
  const pending = d.status === 'PENDING_APPROVAL';
  const canStatus = staff.can('distributors.status');
  const docName = (x: PartyDocument) => localized(x.nameEn, x.nameHi, lang);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={d.firmName}
        subtitle={d.code ?? undefined}
        fallback={'/distributors' as Href}
        right={
          staff.can('distributors.update') && !pending ? (
            <Button
              size="sm"
              variant="ghost"
              icon="create-outline"
              title={t('mobile:manage.edit')}
              onPress={() => router.push(`/distributors/form?id=${d.id}` as Href)}
            />
          ) : undefined
        }
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 40 }}>
        <Reveal index={0}>
          <View
            style={[
              {
                borderRadius: radii.lg + 6,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.borderSubtle,
                padding: 16,
                gap: 12,
              },
              shadows.sm,
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <ShopAvatar name={d.firmName} inactive={d.status !== 'ACTIVE'} size={52} />
              <View style={{ flex: 1, gap: 3 }}>
                <Text variant="subheading" weight="bold">
                  {d.firmName}
                </Text>
                <Text variant="caption" color={colors.textMuted}>
                  {d.ownerName} · {formatIndianMobile(d.mobile)}
                </Text>
                <DistributorStatusBadge status={d.status} />
              </View>
              <CallButton mobile={d.mobile} name={d.ownerName} />
            </View>
            {d.statusReason ? (
              <View
                style={{ borderRadius: radii.md, backgroundColor: colors.dangerSoft, padding: 10 }}
              >
                <Text variant="caption" weight="semibold" color={colors.dangerText}>
                  {t('parties:distributors.reason', { reason: d.statusReason })}
                </Text>
              </View>
            ) : null}
            {pending && staff.can('distributors.approve') ? (
              <ButtonRow>
                <Button
                  variant="secondary"
                  icon="close"
                  title={t('parties:registrations.reject')}
                  onPress={() => setAsk('REJECT')}
                />
                <Button
                  icon="checkmark"
                  title={t('parties:registrations.approve')}
                  onPress={() => {
                    setRoute(staff.routes.length === 1 ? staff.routes[0]!.id : null);
                    setApproving(true);
                  }}
                />
              </ButtonRow>
            ) : null}
            {d.status === 'ACTIVE' && canStatus ? (
              <ButtonRow>
                <Button
                  variant="secondary"
                  icon="pause-circle-outline"
                  title={t('parties:distributors.actions.suspend')}
                  onPress={() => setAsk('SUSPENDED')}
                />
                <Button
                  variant="secondary"
                  icon="remove-circle-outline"
                  title={t('parties:distributors.actions.deactivate')}
                  onPress={() => setAsk('INACTIVE')}
                />
              </ButtonRow>
            ) : null}
            {(d.status === 'SUSPENDED' || d.status === 'INACTIVE') && canStatus ? (
              <Button
                icon="refresh"
                title={t('parties:distributors.actions.reactivate')}
                onPress={() => setAsk('ACTIVE')}
              />
            ) : null}
          </View>
        </Reveal>

        <Reveal index={1} style={{ gap: 10 }}>
          <SectionTitle>{t('parties:distributors.sections.business')}</SectionTitle>
          <GroupedList>
            <InfoRow
              label={t('parties:distributors.fields.route')}
              value={
                r ? localized(r.nameEn, r.nameHi, lang) : t('parties:distributors.fields.noRoute')
              }
            />
            {info.email ? (
              <InfoRow label={t('parties:distributors.fields.email')} value={info.email} />
            ) : null}
            <InfoRow label={t('parties:distributors.fields.gstin')} value={info.gstin ?? '—'} />
            <InfoRow label={t('parties:distributors.fields.pan')} value={info.panMasked} />
            <InfoRow
              label={t('parties:distributors.fields.address')}
              value={info.address}
              right={
                info.latitude !== null ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('parties:distributors.openMap')}
                    hitSlop={6}
                    onPress={() =>
                      void Linking.openURL(
                        `https://www.google.com/maps/search/?api=1&query=${info.latitude},${info.longitude}`,
                      )
                    }
                  >
                    <Ionicons name="map-outline" size={22} color={colors.primary} />
                  </Pressable>
                ) : undefined
              }
            />
            <InfoRow
              label={t('parties:distributors.fields.applied')}
              value={formatDateTime(info.submittedAt, lang)}
            />
            {d.approvedAt ? (
              <InfoRow
                label={t('parties:distributors.fields.approved')}
                value={formatDateTime(d.approvedAt, lang)}
              />
            ) : null}
          </GroupedList>
        </Reveal>

        <Reveal index={2} style={{ gap: 10 }}>
          <SectionTitle hint={t('mobile:manage.docsHint')}>
            {t('parties:distributors.tabs.documents')}
          </SectionTitle>
          {docs.length === 0 ? (
            <Text color={colors.textMuted}>{t('parties:documents.empty')}</Text>
          ) : (
            <GroupedList>
              {docs.map((x) => (
                <Pressable
                  key={x.key}
                  accessibilityRole="button"
                  accessibilityLabel={docName(x)}
                  onPress={() => setDoc(x)}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    padding: 14,
                    backgroundColor: pressed ? colors.surfaceHover : undefined,
                  })}
                >
                  <Ionicons name="document-text-outline" size={22} color={colors.primary} />
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text weight="bold" singleLine>
                      {docName(x)}
                    </Text>
                    <VerificationBadge status={x.status} />
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={colors.textDisabled} />
                </Pressable>
              ))}
            </GroupedList>
          )}
        </Reveal>

        <Reveal index={3} style={{ gap: 10 }}>
          <SectionTitle>{t('parties:distributors.tabs.bank')}</SectionTitle>
          {!bank ? (
            <Text color={colors.textMuted}>{t('parties:bank.empty')}</Text>
          ) : (
            <GroupedList>
              <InfoRow
                label={bank.bankName}
                value={`${bank.branchName} · ${bank.ifsc}`}
                right={<VerificationBadge status={bank.status} />}
              />
              <InfoRow label={t('parties:bank.holder')} value={bank.holder} />
              <InfoRow
                label={t('parties:bank.number')}
                value={reveal ? bank.number : bank.numberMasked}
                right={
                  staff.can('distributors.bank.reveal') && !reveal ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('parties:bank.reveal')}
                      hitSlop={6}
                      onPress={() => {
                        setReveal(true);
                        audit({
                          actor: staff.name,
                          action: 'bank.reveal',
                          entityType: 'bank_account',
                          entityId: d.code ?? String(d.id),
                          before: null,
                          after: null,
                        });
                        toast(t('parties:bank.revealNote'));
                      }}
                    >
                      <Ionicons name="eye-outline" size={22} color={colors.primary} />
                    </Pressable>
                  ) : undefined
                }
              />
              {bank.remarks ? (
                <InfoRow label={t('parties:documents.remarks')} value={bank.remarks} />
              ) : null}
              {bank.status === 'PENDING' && staff.can('distributors.bank.verify') ? (
                <ButtonRow padded>
                  <Button
                    variant="secondary"
                    title={t('parties:documents.reject')}
                    onPress={() => setAsk('BANK_REJECT')}
                  />
                  <Button
                    icon="checkmark"
                    title={t('parties:documents.verify')}
                    accessibilityLabel={t('parties:bank.verify')}
                    onPress={() => {
                      reviewBank(d.id, 'VERIFIED', null);
                      audit({
                        actor: staff.name,
                        action: 'bank.verified',
                        entityType: 'bank_account',
                        entityId: d.code ?? String(d.id),
                        before: { status: 'PENDING' },
                        after: { status: 'VERIFIED' },
                      });
                      toast(t('mobile:manage.bankVerified'));
                    }}
                  />
                </ButtonRow>
              ) : null}
            </GroupedList>
          )}
        </Reveal>

        {events.length ? (
          <Reveal index={4} style={{ gap: 10 }}>
            <SectionTitle>{t('parties:distributors.tabs.activity')}</SectionTitle>
            <GroupedList>
              {events.map((e, i) => (
                <InfoRow
                  key={i}
                  label={`${formatDateTime(e.at, lang)} · ${e.by}`}
                  value={
                    <View style={{ gap: 4 }}>
                      <DistributorStatusBadge status={e.status} />
                      {e.reason ? <Text variant="caption">{e.reason}</Text> : null}
                    </View>
                  }
                />
              ))}
            </GroupedList>
          </Reveal>
        ) : null}
      </ScrollView>

      <Sheet
        visible={approving}
        onClose={() => setApproving(false)}
        title={t('parties:registrations.approveTitle', { name: d.firmName })}
        subtitle={t('parties:registrations.approveBody')}
      >
        <Text variant="label">{t('parties:distributors.fields.route')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {staff.routes.map((x) => (
            <Chip
              key={x.id}
              label={localized(x.nameEn, x.nameHi, lang)}
              on={route === x.id}
              onPress={() => setRoute(x.id)}
            />
          ))}
        </View>
        {docs.some((x) => x.status === 'PENDING') ? (
          <Text variant="caption" color={colors.orangeText}>
            {t('mobile:manage.docsStillPending')}
          </Text>
        ) : null}
        <Button
          icon="checkmark"
          title={t('parties:registrations.approve')}
          disabled={route === null}
          onPress={async () => {
            const code = LIVE
              ? await liveApprove(d.id, route)
              : approveDistributor(d.id, route, staff.name);
            setApproving(false);
            if (code.startsWith('SD'))
              toast(t('parties:registrations.toast.approved', { name: d.firmName, code }));
            else if (LIVE) toast(t(`errors:${code}`), 'error');
          }}
        />
        <Button
          variant="ghost"
          title={t('common:actions.cancel')}
          onPress={() => setApproving(false)}
        />
      </Sheet>

      <ReasonSheet
        visible={ask === 'REJECT'}
        title={t('parties:registrations.rejectTitle', { name: d.firmName })}
        body={t('parties:registrations.rejectBody')}
        label={t('parties:registrations.rejectReason')}
        confirmLabel={t('parties:registrations.reject')}
        onClose={() => setAsk(null)}
        onConfirm={async (reason) => {
          const err = LIVE
            ? await liveReject(d.id, reason)
            : rejectDistributor(d.id, reason, staff.name);
          setAsk(null);
          if (err && LIVE) toast(t(`errors:${err}`), 'error');
          else toast(t('parties:registrations.toast.rejected', { name: d.firmName }));
        }}
      />
      <ReasonSheet
        visible={ask === 'SUSPENDED' || ask === 'INACTIVE' || ask === 'ACTIVE'}
        title={
          ask === 'ACTIVE'
            ? t('parties:distributors.reactivateTitle', { name: d.firmName })
            : ask === 'SUSPENDED'
              ? t('parties:distributors.suspendTitle', { name: d.firmName })
              : t('parties:distributors.deactivateTitle', { name: d.firmName })
        }
        body={ask === 'ACTIVE' ? undefined : t('parties:distributors.statusBody')}
        label={
          ask === 'ACTIVE'
            ? t('parties:distributors.reactivateNote')
            : t('parties:distributors.statusReason')
        }
        required={ask !== 'ACTIVE'}
        danger={ask !== 'ACTIVE'}
        confirmLabel={
          ask === 'ACTIVE'
            ? t('parties:distributors.actions.reactivate')
            : ask === 'SUSPENDED'
              ? t('parties:distributors.actions.suspend')
              : t('parties:distributors.actions.deactivate')
        }
        onClose={() => setAsk(null)}
        onConfirm={async (reason) => {
          const to = ask as 'ACTIVE' | 'SUSPENDED' | 'INACTIVE';
          setAsk(null);
          const err = LIVE
            ? await liveSetStatus(d.id, to, reason || null)
            : setDistributorStatus(d.id, to, reason || null, staff.name);
          if (err && LIVE) toast(t(`errors:${err}`), 'error');
          else if (!err)
            toast(
              t('parties:distributors.toast.status', {
                name: d.firmName,
                status: t(`parties:distributorStatus.${to}`),
              }),
            );
        }}
      />
      <ReasonSheet
        visible={ask === 'BANK_REJECT'}
        title={t('parties:bank.rejectTitle')}
        body={t('parties:bank.rejectBody')}
        label={t('parties:documents.remarks')}
        confirmLabel={t('parties:documents.reject')}
        onClose={() => setAsk(null)}
        onConfirm={(remarks) => {
          reviewBank(d.id, 'REJECTED', remarks);
          audit({
            actor: staff.name,
            action: 'bank.rejected',
            entityType: 'bank_account',
            entityId: d.code ?? String(d.id),
            before: { status: 'PENDING' },
            after: { status: 'REJECTED', remarks },
          });
          setAsk(null);
          toast(t('mobile:manage.bankRejected'));
        }}
      />

      <Sheet
        visible={!!doc && !docReject}
        onClose={() => setDoc(null)}
        title={doc ? docName(doc) : undefined}
        subtitle={d.firmName}
      >
        {doc ? (
          <>
            <GroupedList>
              <InfoRow
                label={t('mobile:manage.status')}
                value={<VerificationBadge status={doc.status} />}
              />
              {doc.numberMasked ? (
                <InfoRow label={t('parties:documents.number')} value={doc.numberMasked} />
              ) : null}
              <InfoRow
                label={t('parties:documents.uploaded')}
                value={formatBusinessDate(doc.uploadedAt, lang, 'long')}
              />
              {doc.expiryDate ? (
                <InfoRow
                  label={t('parties:documents.validUntil')}
                  value={formatBusinessDate(doc.expiryDate, lang, 'long')}
                />
              ) : null}
              {doc.remarks ? (
                <InfoRow label={t('parties:documents.remarks')} value={doc.remarks} />
              ) : null}
            </GroupedList>
            {doc.status === 'PENDING' && staff.can('distributors.documents.verify') ? (
              <ButtonRow>
                <Button
                  variant="secondary"
                  icon="close"
                  title={t('parties:documents.reject')}
                  onPress={() => setDocReject(true)}
                />
                <Button
                  icon="checkmark"
                  title={t('parties:documents.verify')}
                  onPress={() => {
                    reviewDocument(doc, 'VERIFIED', null, staff.name);
                    toast(t('parties:documents.toast.verified', { name: docName(doc) }));
                    setDoc(null);
                  }}
                />
              </ButtonRow>
            ) : null}
            <Button
              variant="ghost"
              title={t('common:actions.close')}
              onPress={() => setDoc(null)}
            />
          </>
        ) : null}
      </Sheet>
      <ReasonSheet
        visible={docReject}
        title={doc ? t('parties:documents.rejectTitle', { name: docName(doc) }) : ''}
        body={t('parties:documents.rejectBody')}
        label={t('parties:documents.remarks')}
        confirmLabel={t('parties:documents.reject')}
        onClose={() => setDocReject(false)}
        onConfirm={(remarks) => {
          if (doc) {
            reviewDocument(doc, 'REJECTED', remarks, staff.name);
            toast(t('parties:documents.toast.rejected', { name: docName(doc) }));
          }
          setDocReject(false);
          setDoc(null);
        }}
      />
    </View>
  );
}

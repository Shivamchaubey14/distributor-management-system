import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { formatBusinessDate, formatDateTime } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { Reveal } from '@/components/motion';
import { SignaturePad, SignatureRow } from '@/components/orders/signature-pad';
import { ScreenHeader } from '@/components/screen-header';
import { InfoRow, ReasonSheet } from '@/components/staff/admin';
import { Kpi, SectionTitle } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { cancelGrn, cancelGrnLive, signGrn, signGrnLive, useGrns } from '@/lib/staff/grn';
import { shareGrnPdf } from '@/lib/staff/grn-pdf';
import { colors } from '@/theme';

const TONE = { DRAFT: 'info', POSTED: 'success', CANCELLED: 'danger' } as const;

/**
 * One GRN on the phone: the truck, what was received, returns, empty crates
 * and remarks; Download PDF (the GRN book's layout) to share or save; a
 * draft can be edited and posted; cancel with a reason (grn.cancel).
 */
export default function StaffGrnScreen() {
  const { t } = useTranslation(['stock', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const { id } = useLocalSearchParams<{ id: string }>();
  const g = useGrns((s) => s.grns.find((x) => x.id === Number(id)));
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [signing, setSigning] = useState(false);
  const [savingSign, setSavingSign] = useState(false);

  if (!g)
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader title={t('mobile:manage.notFound')} fallback={'/grn' as Href} />
      </View>
    );

  const pdf = async () => {
    setBusy(true);
    try {
      await shareGrnPdf(g, (k, o) => t(k as never, o as never) as unknown as string);
    } catch {
      toast(t('stock:grn.pdfFailed'), 'error');
    } finally {
      setBusy(false);
    }
  };
  // DEC-075: the receiver signs a GRN not yet signed (or a draft); replacing a
  // posted GRN's signature is for an administrator.
  const canSign =
    staff.can('grn.create') &&
    g.status !== 'CANCELLED' &&
    (!g.receiverSignature || g.status === 'DRAFT' || staff.can('grn.cancel'));
  const sign = async (path: string) => {
    setSavingSign(true);
    const err = LIVE
      ? await signGrnLive(g.id, path)
      : signGrn(g.id, path, staff.name, staff.can('grn.cancel'));
    setSavingSign(false);
    if (err)
      return toast(t(`errors:${err === 'STATUS' ? 'INVALID_STATUS_TRANSITION' : err}`), 'error');
    setSigning(false);
    toast(t('stock:grn.toast.signed', { number: g.grnNumber }));
  };
  const qty = (c: number, p: number) =>
    [c ? t('stock:crates', { count: c }) : '', p ? t('stock:pieces', { count: p }) : '']
      .filter(Boolean)
      .join(' + ');

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={g.grnNumber}
        subtitle={`${g.transporterName} · ${g.vehicleNo}`}
        fallback={'/grn' as Href}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}>
        <Reveal index={0} style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Badge tone={TONE[g.status]}>{t(`stock:status.${g.status}`)}</Badge>
            <Text variant="caption" color={colors.textMuted}>
              {t('stock:grn.stockFor', { date: formatBusinessDate(g.stockDate, lang) })} ·{' '}
              {formatDateTime(g.receivedAt, lang)}
            </Text>
          </View>
          <Button
            icon="download-outline"
            title={t('stock:grn.downloadPdf')}
            disabled={busy}
            onPress={() => void pdf()}
          />
          {g.status === 'DRAFT' && staff.can('grn.create') ? (
            <Button
              variant="secondary"
              icon="create-outline"
              title={t('stock:grn.editPost')}
              onPress={() => router.push(`/grn/form?id=${g.id}` as Href)}
            />
          ) : null}
        </Reveal>

        <Reveal index={1}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            <Kpi
              icon="water"
              label={t('stock:grn.totals.milk')}
              value={String(g.totals.milkCrates)}
            />
            <Kpi
              icon="cube"
              tone="info"
              label={t('stock:grn.totals.product')}
              value={String(g.totals.productCrates)}
            />
            <Kpi
              icon="layers"
              tone="success"
              label={t('stock:grn.totals.net')}
              value={String(g.totals.netCrates)}
            />
            <Kpi
              icon="return-down-back"
              tone={g.totals.returnedCrates ? 'danger' : 'success'}
              label={t('stock:grn.totals.returned')}
              value={String(g.totals.returnedCrates)}
            />
          </View>
        </Reveal>

        <Reveal index={2} style={{ gap: 10 }}>
          <SectionTitle>{t('stock:grn.truck')}</SectionTitle>
          <GroupedList>
            <InfoRow label={t('stock:grn.supplier')} value={g.supplierName} />
            <InfoRow label={t('stock:grn.transporter')} value={g.transporterName} />
            <InfoRow label={t('stock:grn.vehicle')} value={g.vehicleNo} />
            <InfoRow label={t('stock:grn.emptyCrates')} value={String(g.emptyCratesSent)} />
          </GroupedList>
        </Reveal>

        <Reveal index={3} style={{ gap: 10 }}>
          <SectionTitle>{t('stock:grn.goods')}</SectionTitle>
          <GroupedList>
            {g.lines.map((l, i) => (
              <InfoRow
                key={i}
                label={l.productId === null ? t('stock:grn.extras') : ''}
                value={l.name}
                right={
                  <Text weight="bold" color={colors.primaryText}>
                    {qty(l.crates, l.pieces)}
                  </Text>
                }
              />
            ))}
          </GroupedList>
        </Reveal>

        {g.returns.length ? (
          <Reveal index={4} style={{ gap: 10 }}>
            <SectionTitle>{t('stock:grn.returnsTitle', { supplier: g.supplierName })}</SectionTitle>
            <GroupedList>
              {g.returns.map((r, i) => (
                <InfoRow
                  key={i}
                  label={r.reason}
                  value={r.name}
                  right={
                    <Text weight="bold" color={colors.dangerText}>
                      {qty(r.crates, r.pieces)}
                    </Text>
                  }
                />
              ))}
            </GroupedList>
          </Reveal>
        ) : null}

        {g.remarks || g.cancelReason ? (
          <GroupedList>
            {g.remarks ? <InfoRow label={t('stock:grn.remarks')} value={g.remarks} /> : null}
            {g.cancelReason ? (
              <InfoRow
                label={t('stock:doc.cancelledBy', { name: g.cancelledBy ?? '', reason: '' })}
                value={g.cancelReason}
              />
            ) : null}
          </GroupedList>
        ) : null}

        {g.status !== 'CANCELLED' || g.receiverSignature ? (
          <Reveal index={5} style={{ gap: 10 }}>
            <SectionTitle>{t('stock:grn.receiverSign')}</SectionTitle>
            <SignatureRow
              path={g.receiverSignature}
              at={g.receiverSignedAt}
              by={g.receiverSignedBy}
              signed={t('stock:grn.receiverSigned')}
              missing={t('stock:grn.receiverNotSigned')}
            />
            {canSign ? (
              <Button
                variant="secondary"
                icon="create-outline"
                title={g.receiverSignature ? t('stock:grn.signAgain') : t('stock:grn.signReceiver')}
                onPress={() => setSigning(true)}
              />
            ) : null}
          </Reveal>
        ) : null}

        {g.status !== 'CANCELLED' && staff.can('grn.cancel') ? (
          <Button
            variant="danger"
            icon="close-circle-outline"
            title={t('stock:grn.cancel')}
            onPress={() => setCancelling(true)}
          />
        ) : null}
      </ScrollView>

      <SignaturePad
        visible={signing}
        title={`${t('stock:grn.receiverSign')} · ${g.grnNumber}`}
        hint={t('stock:grn.signBody')}
        busy={savingSign}
        onCancel={() => setSigning(false)}
        onSave={(path) => void sign(path)}
      />

      <ReasonSheet
        visible={cancelling}
        title={t('stock:grn.cancelTitle', { number: g.grnNumber })}
        body={t('stock:grn.cancelBody')}
        label={t('stock:grn.cancelReason')}
        confirmLabel={t('stock:grn.cancel')}
        onClose={() => setCancelling(false)}
        onConfirm={async (reason) => {
          setCancelling(false);
          const err = LIVE
            ? await cancelGrnLive(g.id, reason)
            : cancelGrn(g.id, reason, staff.name);
          if (!err) toast(t('stock:grn.toast.cancelled', { number: g.grnNumber }));
          else if (LIVE) toast(t(`errors:${err}`), 'error');
        }}
      />
    </View>
  );
}

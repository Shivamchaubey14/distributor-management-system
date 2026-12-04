import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { SIGNATURE_BOX, type DispatchSlip, type SlipSigner } from '@dms/contracts';
import { formatDateTime, localized } from '@dms/i18n';
import { Badge } from '@/components/badges';
import { SignaturePad, SignatureRow } from '@/components/orders/signature-pad';
import { useCrateText } from '@/components/orders/quantity';
import { toast } from '@/components/toast';
import { Button, Text } from '@/components/ui';
import { slipCrates } from '@/lib/dispatch-slip-html';
import { shareDispatchSlipPdf } from '@/lib/dispatch-slip-pdf';
import { useLang } from '@/lib/i18n';
import { reportError } from '@/lib/report-errors';
import { useStaff } from '@/lib/staff/access';
import type { StaffOrder } from '@/lib/staff/dairy';
import { liveSignSlip } from '@/lib/staff/live-staff';
import { colors, radii, shadows } from '@/theme';

/**
 * The vehicles an order goes out on, for the dispatcher (DEC-071): each
 * dispatch slip with what it carries, the slip as PDF, and two signatures:
 * the driver's (DEC-072, the dispatcher hands the phone over) and the
 * dispatcher's own (DEC-073). They print above "Driver" and "Dispatcher".
 * Once the order is dispatched nothing signed can be changed by the
 * dispatcher (a signature still missing can be added); administrators
 * (orders.dispatched.edit) still can. Slips are issued on the web.
 */
export function VehicleSlips({ order }: { order: StaffOrder }) {
  const { t } = useTranslation('adminOrders');
  const staff = useStaff();
  const slips = (order.dispatchSlips ?? []).filter((s) => s.status === 'ISSUED');
  const open = order.status !== 'DELIVERED' && !order.acceptedAt;
  const locked = order.status === 'DISPATCHED' && !staff.can('orders.dispatched.edit');
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name="bus-outline" size={20} color={colors.primaryAccent} />
        <Text variant="heading" weight="bold">
          {t('dispatch.slip.vehiclesTitle')}
        </Text>
      </View>
      {slips.length && locked && open ? (
        <View
          style={{
            flexDirection: 'row',
            gap: 8,
            padding: 12,
            borderRadius: radii.md,
            backgroundColor: colors.infoSoft,
          }}
        >
          <Ionicons name="lock-closed-outline" size={16} color={colors.infoText} />
          <Text variant="caption" weight="semibold" color={colors.infoText} style={{ flex: 1 }}>
            {t('dispatch.slip.locked')}
          </Text>
        </View>
      ) : null}
      {slips.length === 0 ? (
        <Text variant="caption" color={colors.textMuted}>
          {t('dispatch.slip.vehiclesNone')}
        </Text>
      ) : (
        slips.map((s) => <SlipCard key={s.id} order={order} slip={s} open={open} locked={locked} />)
      )}
    </View>
  );
}

function SlipCard({
  order,
  slip,
  open,
  locked,
}: {
  order: StaffOrder;
  slip: DispatchSlip;
  /** Not yet delivered or accepted: signatures can still be taken. */
  open: boolean;
  /** Dispatched, and this user may not change it: only missing signatures can be added. */
  locked: boolean;
}) {
  const { t } = useTranslation(['adminOrders', 'stock', 'errors']);
  const lang = useLang();
  const staff = useStaff();
  const crateText = useCrateText();
  const [signing, setSigning] = useState<SlipSigner | null>(null);
  const [saving, setSaving] = useState(false);
  const [making, setMaking] = useState(false);

  const save = async (path: string) => {
    if (!signing) return;
    setSaving(true);
    const err = await liveSignSlip(order, slip.id, path, signing);
    setSaving(false);
    if (err) {
      toast(
        err === 'NETWORK' ? t('adminOrders:dispatch.slip.signFailed') : t(`errors:${err}`),
        'error',
      );
      return;
    }
    setSigning(null);
    toast(t('adminOrders:dispatch.slip.signSaved', { number: slip.slipNumber }));
  };
  const pdf = async () => {
    setMaking(true);
    try {
      await shareDispatchSlipPdf(
        slip,
        lang,
        (k, o) => t(k as never, o as never) as unknown as string,
      );
    } catch (err) {
      console.warn('dispatch slip PDF failed', err);
      reportError(err);
      toast(t('adminOrders:dispatch.slip.failed'), 'error');
    } finally {
      setMaking(false);
    }
  };
  // A signature can be taken while the slip is open; once dispatched, only if it is still missing.
  const mayTake = (has: boolean) => open && (!locked || !has);

  return (
    <View
      accessibilityLabel={t('adminOrders:dispatch.slip.slipLabel', { number: slip.slipNumber })}
      style={[
        {
          gap: 10,
          padding: 14,
          borderRadius: radii.lg + 4,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.borderSubtle,
        },
        shadows.sm,
      ]}
    >
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <Text weight="bold">{`${slip.vehicleNo} · ${slip.transporterName}`}</Text>
          <Text variant="caption" color={colors.textMuted}>
            {`${slip.slipNumber} · ${formatDateTime(slip.issuedAt, lang)}`}
          </Text>
        </View>
        <Badge tone="info">
          {t('adminOrders:dispatch.slip.crates', { count: slipCrates(slip).net })}
        </Badge>
      </View>
      {slip.lines.map((l) => (
        <View
          key={l.lineId}
          style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}
        >
          <Text variant="caption" style={{ flex: 1 }}>
            {`${localized(l.nameEn, l.nameHi, lang)} ${l.packLabel}`}
          </Text>
          <Text variant="caption" weight="bold">
            {crateText(l.quantity, l.unitsPerCrate) ??
              t('adminOrders:dispatch.pieces', { count: l.quantity })}
          </Text>
        </View>
      ))}

      <SignatureRow
        path={slip.driverSignature}
        at={slip.driverSignedAt}
        signed={t('adminOrders:dispatch.slip.driverSigned')}
        missing={t('adminOrders:dispatch.slip.driverNotSigned')}
      />
      <SignatureRow
        path={slip.dispatcherSignature}
        at={slip.dispatcherSignedAt}
        by={slip.dispatcherSignedBy}
        signed={t('adminOrders:dispatch.slip.dispatcherSigned')}
        missing={t('adminOrders:dispatch.slip.dispatcherNotSigned')}
      />

      {mayTake(Boolean(slip.driverSignature)) ? (
        <Button
          title={
            slip.driverSignature
              ? `${t('adminOrders:dispatch.slip.signAgain')} · ${t('stock:doc.driver')}`
              : t('adminOrders:dispatch.slip.signDriver')
          }
          icon="create-outline"
          onPress={() => setSigning('DRIVER')}
        />
      ) : null}
      {mayTake(Boolean(slip.dispatcherSignature)) ? (
        <Button
          title={
            slip.dispatcherSignature
              ? `${t('adminOrders:dispatch.slip.signAgain')} · ${t('stock:doc.dispatcher')}`
              : t('adminOrders:dispatch.slip.signDispatcher')
          }
          icon="create-outline"
          onPress={() => setSigning('DISPATCHER')}
        />
      ) : null}
      <Button
        title={t('adminOrders:dispatch.slip.download')}
        icon="download-outline"
        loading={making}
        onPress={() => void pdf()}
      />

      <SignaturePad
        visible={signing !== null}
        title={
          signing === 'DISPATCHER'
            ? `${t('adminOrders:dispatch.slip.signDispatcherTitle')} · ${slip.vehicleNo}`
            : `${t('adminOrders:dispatch.slip.signTitle')} · ${slip.vehicleNo}`
        }
        hint={
          signing === 'DISPATCHER'
            ? t('adminOrders:dispatch.slip.signDispatcherHint', { name: staff.name })
            : t('adminOrders:dispatch.slip.signHint', { name: slip.transporterName })
        }
        busy={saving}
        onCancel={() => setSigning(null)}
        onSave={(path) => void save(path)}
      />
    </View>
  );
}

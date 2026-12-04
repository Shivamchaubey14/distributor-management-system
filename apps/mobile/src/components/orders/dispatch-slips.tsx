import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { DispatchSlip } from '@dms/contracts';
import { formatDateTime, localized } from '@dms/i18n';
import { Badge } from '@/components/badges';
import { useCrateText } from '@/components/orders/quantity';
import { toast } from '@/components/toast';
import { Button, Text } from '@/components/ui';
import { shareDispatchSlipPdf } from '@/lib/dispatch-slip-pdf';
import { useLang } from '@/lib/i18n';
import { reportError } from '@/lib/report-errors';
import { colors, radii } from '@/theme';

/** Crates of a line: a part crate still needs a crate (DEC-046). */
const cratesOf = (s: DispatchSlip) =>
  s.lines.reduce((n, l) => n + (l.unitsPerCrate ? Math.ceil(l.quantity / l.unitsPerCrate) : 0), 0);

/**
 * DEC-071: the vehicles the delivery came on, one dispatch slip each, with
 * what each one carries. While the delivery waits to be accepted it sits right
 * under "Did this delivery arrive?" so the distributor can check it first.
 * Each slip downloads as the PDF the dispatcher hands over.
 */
export function DispatchSlips({
  slips,
  awaiting,
}: {
  slips: readonly DispatchSlip[];
  awaiting: boolean;
}) {
  const { t } = useTranslation('adminOrders');
  const issued = slips.filter((s) => s.status === 'ISSUED');
  if (issued.length === 0) return null;
  return (
    <View
      accessibilityLabel={t('dispatch.slip.forDistributor')}
      style={{
        gap: 12,
        padding: 16,
        borderRadius: radii.lg + 4,
        backgroundColor: colors.surface,
        borderWidth: awaiting ? 2 : 1,
        borderColor: awaiting ? colors.warningBorder : colors.border,
      }}
    >
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
        <Ionicons name="bus-outline" size={22} color={colors.primaryAccent} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="subheading" weight="bold">
            {t('dispatch.slip.forDistributor')}
          </Text>
          {awaiting ? (
            <Text variant="caption" color={colors.textSecondary}>
              {t('dispatch.slip.forDistributorHint')}
            </Text>
          ) : null}
        </View>
      </View>
      {issued.map((s) => (
        <Slip key={s.id} slip={s} />
      ))}
    </View>
  );
}

function Slip({ slip }: { slip: DispatchSlip }) {
  const { t } = useTranslation(['adminOrders', 'stock']);
  const lang = useLang();
  const crateText = useCrateText();
  const [busy, setBusy] = useState(false);
  const pdf = async () => {
    setBusy(true);
    try {
      await shareDispatchSlipPdf(
        slip,
        lang,
        (k, o) => t(k as never, o as never) as unknown as string,
      );
    } catch (err) {
      // Kept in System health (DEC-070), so a failure on a phone can be looked into.
      console.warn('dispatch slip PDF failed', err);
      reportError(err);
      toast(t('adminOrders:dispatch.slip.failed'), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <View
      accessibilityLabel={t('dispatch.slip.slipLabel', { number: slip.slipNumber })}
      style={{
        gap: 8,
        padding: 12,
        borderRadius: radii.md,
        backgroundColor: colors.primaryTint,
      }}
    >
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <Text weight="bold">{`${slip.vehicleNo} · ${slip.transporterName}`}</Text>
          <Text variant="caption" color={colors.textMuted}>
            {`${slip.slipNumber} · ${formatDateTime(slip.issuedAt, lang)}`}
          </Text>
        </View>
        <Badge tone="info">{t('dispatch.slip.crates', { count: cratesOf(slip) })}</Badge>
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
            {crateText(l.quantity, l.unitsPerCrate) ?? t('dispatch.pieces', { count: l.quantity })}
          </Text>
        </View>
      ))}
      <Button
        title={t('adminOrders:dispatch.slip.download')}
        icon="download-outline"
        loading={busy}
        onPress={() => void pdf()}
      />
    </View>
  );
}

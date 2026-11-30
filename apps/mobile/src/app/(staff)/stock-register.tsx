import { Ionicons } from '@expo/vector-icons';
import type { Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { addDays, businessDateOf, type StockRow } from '@dms/domain';
import { formatBusinessDate, localized } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { GroupedList } from '@/components/home/list';
import { Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { EmptyState } from '@/components/staff/admin';
import { Chip } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Field, Segmented, Text } from '@/components/ui';
import { liveProduct } from '@/lib/catalogue-live';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { useDairy } from '@/lib/staff/dairy';
import { adjustStock, adjustStockLive, stockFor, useGrns, useLiveStock } from '@/lib/staff/grn';
import { useOrders } from '@/lib/demo-orders';
import { colors, radii } from '@/theme';

const COLS = ['opening', 'received', 'sold', 'returned', 'adjusted'] as const;

/**
 * The stock register on the phone (DEC-059): per product for a day, opening
 * (the day before's closing), received on posted GRNs, sold to distributors,
 * returned to the supplier, corrections and closing, in crates or pieces.
 * Below zero is red: a receipt may be missing. stock.adjust corrects.
 */
export default function StaffStockScreen() {
  const { t } = useTranslation(['stock', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  // Re-render when receipts, corrections or orders change.
  useGrns((s) => s.grns);
  useGrns((s) => s.adjustments);
  useOrders((s) => s.orders);
  useDairy((s) => s.others);
  const today = businessDateOf(new Date());
  const [date, setDate] = useState(today);
  // With the API: the day's register, read from it (no-op on the demo).
  useLiveStock(date);
  const [unit, setUnit] = useState<'crates' | 'pieces'>('crates');
  const [adjusting, setAdjusting] = useState<StockRow | null>(null);
  const rows = stockFor(date).filter(
    (r) => r.opening || r.received || r.sold || r.returned || r.adjusted || r.closing,
  );
  const posted = useGrns(
    (s) => s.grns.filter((g) => g.status === 'POSTED' && g.stockDate === date).length,
  );

  const show = (r: StockRow, v: number) => {
    const per = liveProduct(r.productId)?.unitsPerCrate ?? null;
    if (unit === 'pieces' || !per) return t('stock:pieces', { count: v });
    const abs = Math.abs(v);
    const c = Math.floor(abs / per);
    const p = abs % per;
    return `${v < 0 ? '−' : ''}${[c ? t('stock:crates', { count: c }) : '', p ? t('stock:pieces', { count: p }) : ''].filter(Boolean).join(' + ') || '0'}`;
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('stock:register.title')}
        subtitle={formatBusinessDate(date, lang, 'long')}
        fallback={'/grn' as Href}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          {[-2, -1, 0, 1].map((n) => {
            const d = addDays(today, n);
            return (
              <Chip
                key={n}
                label={
                  n === 0
                    ? t('mobile:staff.today')
                    : n === 1
                      ? t('mobile:staff.tomorrow')
                      : formatBusinessDate(d, lang)
                }
                on={date === d}
                onPress={() => setDate(d)}
              />
            );
          })}
        </ScrollView>
        <Segmented
          value={unit}
          onChange={setUnit}
          options={[
            { value: 'crates', label: t('stock:register.in.crates') },
            { value: 'pieces', label: t('stock:register.in.pieces') },
          ]}
        />
        {!posted ? (
          <View
            style={{ padding: 12, borderRadius: radii.md, backgroundColor: colors.primarySoft }}
          >
            <Text variant="caption" weight="semibold" color={colors.orangeText}>
              {t('stock:register.noGrn')}
            </Text>
          </View>
        ) : null}
        {rows.length === 0 ? (
          <EmptyState icon="file-tray-outline" title={t('stock:register.empty')} />
        ) : (
          <Reveal index={0}>
            <GroupedList>
              {rows.map((r) => {
                const p = liveProduct(r.productId);
                const low = r.closing < 0;
                return (
                  <View
                    key={r.productId}
                    style={{
                      padding: 14,
                      gap: 8,
                      backgroundColor: low ? colors.dangerSoft : undefined,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text weight="bold" style={{ flex: 1 }} numberOfLines={2}>
                        {p ? `${localized(p.nameEn, p.nameHi, lang)} ${p.packSize} ${p.uom}` : ''}
                      </Text>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text variant="caption" color={colors.textMuted}>
                          {t('stock:register.cols.closing')}
                        </Text>
                        <Text weight="bold" color={low ? colors.dangerText : colors.text}>
                          {show(r, r.closing)}
                        </Text>
                      </View>
                      {staff.can('stock.adjust') ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t('stock:register.adjustFor', {
                            name: p?.nameEn ?? '',
                          })}
                          hitSlop={6}
                          onPress={() => setAdjusting(r)}
                        >
                          <Ionicons name="options-outline" size={20} color={colors.primary} />
                        </Pressable>
                      ) : null}
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                      {COLS.filter((c) => c === 'opening' || r[c] !== 0).map((c) => (
                        <Text key={c} variant="caption" color={colors.textSecondary}>
                          {t(`stock:register.cols.${c}`)}:{' '}
                          <Text variant="caption" weight="bold">
                            {show(r, r[c])}
                          </Text>
                        </Text>
                      ))}
                    </View>
                  </View>
                );
              })}
            </GroupedList>
          </Reveal>
        )}
        <Text variant="caption" color={colors.textMuted}>
          {t('stock:register.formula')}
        </Text>
      </ScrollView>
      <AdjustSheet row={adjusting} date={date} onClose={() => setAdjusting(null)} />
    </View>
  );
}

function AdjustSheet({
  row,
  date,
  onClose,
}: {
  row: StockRow | null;
  date: string;
  onClose: () => void;
}) {
  const { t } = useTranslation(['stock', 'common']);
  const staff = useStaff();
  const [sign, setSign] = useState<'ADD' | 'REMOVE'>('ADD');
  const [crates, setCrates] = useState('');
  const [pieces, setPieces] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!row) return null;
  const p = liveProduct(row.productId);
  const per = p?.unitsPerCrate ?? 1;
  const total = (sign === 'ADD' ? 1 : -1) * ((Number(crates) || 0) * per + (Number(pieces) || 0));
  return (
    <Sheet
      visible={!!row}
      onClose={onClose}
      title={t('stock:register.adjustTitle', {
        name: `${p?.nameEn ?? ''} ${p?.packSize ?? ''} ${p?.uom ?? ''}`,
      })}
      subtitle={t('stock:register.adjustBody')}
    >
      <Segmented
        value={sign}
        onChange={setSign}
        options={[
          { value: 'ADD', label: t('stock:register.add') },
          { value: 'REMOVE', label: t('stock:register.remove') },
        ]}
      />
      {p?.unitsPerCrate ? (
        <Field
          label={t('stock:grn.cr')}
          keyboardType="number-pad"
          value={crates}
          onChangeText={(v) => setCrates(v.replace(/\D/g, ''))}
        />
      ) : null}
      <Field
        label={t('stock:grn.pc')}
        keyboardType="number-pad"
        value={pieces}
        onChangeText={(v) => setPieces(v.replace(/\D/g, ''))}
      />
      <Field
        label={t('stock:register.reason')}
        required
        value={reason}
        onChangeText={setReason}
        maxLength={255}
        error={error}
      />
      <Button
        icon="checkmark"
        title={t('common:actions.save')}
        onPress={async () => {
          if (!total) return setError(t('stock:register.needQty'));
          if (!reason.trim()) return setError(t('stock:grn.reasonNeeded'));
          if (LIVE) {
            const err = await adjustStockLive({
              date,
              productId: row.productId,
              pieces: total,
              reason,
            });
            if (err) return setError(t(`errors:${err}`));
          } else adjustStock({ date, productId: row.productId, pieces: total, reason }, staff.name);
          toast(t('stock:register.adjusted'));
          setCrates('');
          setPieces('');
          setReason('');
          setError(null);
          onClose();
        }}
      />
      <Button variant="ghost" title={t('common:actions.cancel')} onPress={onClose} />
    </Sheet>
  );
}

import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { addDays, businessDateOf } from '@dms/domain';
import { formatBusinessDate, localized } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { SignaturePad, SignatureRow } from '@/components/orders/signature-pad';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { SearchBox } from '@/components/staff/admin';
import { Chip, SectionTitle } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Field, Text } from '@/components/ui';
import { useCatalogue, useLiveProducts } from '@/lib/catalogue-live';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import {
  DEFAULT_SUPPLIER,
  expectedFor,
  productName,
  saveGrn,
  GRN_ERRORS,
  saveGrnLive,
  useGrns,
  useLiveExpected,
  type GrnError,
} from '@/lib/staff/grn';
import { colors, radii, shadows } from '@/theme';

type Qty = { crates: string; pieces: string };
type Ret = { productId: number; crates: string; pieces: string; reason: string };
const num = (s: string) => (/^\d{1,5}$/.test(s.trim()) ? Number(s.trim()) : 0);
const ist = (d = new Date()) => new Date(d.getTime() + 330 * 60_000).toISOString();

/**
 * Record a GRN on the phone (grn.create), as in the GRN book: the truck,
 * crates received per product (starting from what distributors ordered),
 * items written in, goods returned to the supplier with the reason, empty
 * crates sent back and remarks. Save a draft while unloading, then post it.
 */
export default function StaffGrnFormScreen() {
  const { t } = useTranslation(['stock', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const draft = useGrns((s) => s.grns.find((g) => g.id === Number(id) && g.status === 'DRAFT'));
  const products = useLiveProducts().filter((p) => p.isActive);
  const categories = useCatalogue((s) => s.categories);
  const today = businessDateOf(new Date());
  const [stockDate, setStockDate] = useState(draft?.stockDate ?? today);
  const [time, setTime] = useState((draft ? ist(new Date(draft.receivedAt)) : ist()).slice(11, 16));
  const [supplier, setSupplier] = useState(draft?.supplierName ?? DEFAULT_SUPPLIER);
  const [transporter, setTransporter] = useState(draft?.transporterName ?? '');
  const [vehicle, setVehicle] = useState(draft?.vehicleNo ?? '');
  // With the API: what was ordered for the delivery, read from it (no-op on the demo).
  useLiveExpected(stockDate);
  useLiveExpected(today);
  const expected = useMemo(() => expectedFor(stockDate), [stockDate]);
  const [qty, setQty] = useState<Record<number, Qty>>(() =>
    draft
      ? Object.fromEntries(
          draft.lines
            .filter((l) => l.productId !== null)
            .map((l) => [
              l.productId!,
              {
                crates: l.crates ? String(l.crates) : '',
                pieces: l.pieces ? String(l.pieces) : '',
              },
            ]),
        )
      : Object.fromEntries(
          [...expectedFor(today).entries()]
            .filter(([, e]) => e.crates > 0)
            .map(([pid, e]) => [pid, { crates: String(e.crates), pieces: '' }]),
        ),
  );
  const [extras, setExtras] = useState<{ name: string; crates: string }[]>(
    draft?.lines
      .filter((l) => l.productId === null)
      .map((l) => ({ name: l.name, crates: String(l.crates) })) ?? [],
  );
  const [returns, setReturns] = useState<Ret[]>(
    draft?.returns.map((r) => ({
      productId: r.productId!,
      crates: r.crates ? String(r.crates) : '',
      pieces: r.pieces ? String(r.pieces) : '',
      reason: r.reason,
    })) ?? [],
  );
  const [empty, setEmpty] = useState(draft ? String(draft.emptyCratesSent) : '');
  const [remarks, setRemarks] = useState(draft?.remarks ?? '');
  // DEC-075: the receiver signs while the GRN is recorded.
  const [signature, setSignature] = useState<string | null>(draft?.receiverSignature ?? null);
  const [signing, setSigning] = useState(false);
  const [q, setQ] = useState('');
  const [onlyFilled, setOnlyFilled] = useState(false);
  const [picking, setPicking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isMilk = (categoryId: number) =>
    categories.find((c) => c.id === categoryId)?.code === 'MILK';
  const milk = products
    .filter((p) => isMilk(p.categoryId))
    .reduce((n, p) => n + num(qty[p.id]?.crates ?? ''), 0);
  const other =
    products
      .filter((p) => !isMilk(p.categoryId))
      .reduce((n, p) => n + num(qty[p.id]?.crates ?? ''), 0) +
    extras.reduce((n, e) => n + num(e.crates), 0);
  const returned = returns.reduce((n, r) => n + num(r.crates), 0);
  const needle = q.trim().toLowerCase();
  const shown = products.filter(
    (p) =>
      (!needle || productName(p.id).toLowerCase().includes(needle)) &&
      (!onlyFilled || num(qty[p.id]?.crates ?? '') + num(qty[p.id]?.pieces ?? '') > 0),
  );

  const errorText = (e: GrnError) =>
    ({
      TRANSPORTER: t('stock:grn.needTruck'),
      VEHICLE: t('validation:vehicleNo'),
      EMPTY: t('stock:grn.needGoods'),
      EXTRA_NAME: t('mobile:manage.fillRequired'),
      RETURN_REASON: t('stock:grn.needReturnReason'),
      STATUS: t('mobile:manage.notFound'),
    })[e];
  const save = async (post: boolean) => {
    const input = {
      stockDate,
      receivedAt: new Date(
        `${today}T${/^\d{2}:\d{2}$/.test(time) ? time : '00:00'}:00+05:30`,
      ).toISOString(),
      supplierName: supplier,
      transporterName: transporter,
      vehicleNo: vehicle,
      lines: [
        ...Object.entries(qty).map(([pid, v]) => ({
          productId: Number(pid),
          crates: num(v.crates),
          pieces: num(v.pieces),
        })),
        ...extras.map((e) => ({
          productId: null,
          name: e.name,
          crates: num(e.crates),
          pieces: 0,
        })),
      ],
      returns: returns.map((r) => ({
        productId: r.productId,
        crates: num(r.crates),
        pieces: num(r.pieces),
        reason: r.reason,
      })),
      emptyCratesSent: num(empty),
      remarks,
      // Sent only when signed afresh; a draft's earlier signature otherwise stays.
      receiverSignature: signature && signature !== draft?.receiverSignature ? signature : null,
    };
    const res = LIVE
      ? await saveGrnLive(input, post, draft?.id)
      : saveGrn(input, post, staff.name, draft?.id);
    setConfirming(false);
    if (typeof res === 'string')
      return setError(GRN_ERRORS.includes(res) ? errorText(res as GrnError) : t(`errors:${res}`));
    toast(
      post
        ? t('stock:grn.toast.posted', { number: res.grnNumber })
        : t('stock:grn.toast.saved', { number: res.grnNumber }),
    );
    router.replace(`/grn/${res.id}` as Href);
  };
  const box = (children: React.ReactNode) => (
    <View
      style={[
        {
          gap: 12,
          padding: 14,
          borderRadius: radii.lg + 4,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.borderSubtle,
        },
        shadows.sm,
      ]}
    >
      {children}
    </View>
  );
  const small = (value: string, onChange: (v: string) => void, label: string, width = 62) => (
    <TextInput
      value={value}
      onChangeText={(v) => onChange(v.replace(/\D/g, '').slice(0, 5))}
      keyboardType="number-pad"
      placeholder={label}
      placeholderTextColor={colors.textDisabled}
      accessibilityLabel={label}
      style={{
        width,
        height: 40,
        borderRadius: radii.md,
        borderWidth: 1,
        borderColor: value ? colors.primary : colors.borderInput,
        backgroundColor: colors.surface,
        textAlign: 'center',
        fontSize: 16,
        fontWeight: '700',
        color: colors.text,
      }}
    />
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={draft ? t('stock:grn.editTitle', { number: draft.grnNumber }) : t('stock:grn.new')}
        subtitle={t('mobile:grn.formSub')}
        fallback={'/grn' as Href}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 170 }}
        keyboardShouldPersistTaps="handled"
      >
        <SectionTitle>{t('stock:grn.truck')}</SectionTitle>
        {box(
          <>
            <Field
              label={t('stock:grn.supplier')}
              required
              value={supplier}
              onChangeText={setSupplier}
              maxLength={120}
            />
            <Field
              label={t('stock:grn.transporter')}
              required
              value={transporter}
              onChangeText={setTransporter}
              maxLength={120}
            />
            <Field
              label={t('stock:grn.vehicle')}
              helper={t('stock:grn.vehicleHelper')}
              required
              autoCapitalize="characters"
              value={vehicle}
              onChangeText={(v) => setVehicle(v.toUpperCase())}
              maxLength={14}
            />
            <Text variant="label">{t('stock:grn.stockDate')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {[-1, 0, 1].map((n) => {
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
                    on={stockDate === d}
                    onPress={() => setStockDate(d)}
                  />
                );
              })}
            </View>
            <Field
              label={t('stock:grn.receivedTime')}
              helper="HH:MM"
              keyboardType="numbers-and-punctuation"
              value={time}
              onChangeText={setTime}
              maxLength={5}
              trailing={
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setTime(ist().slice(11, 16))}
                  hitSlop={6}
                >
                  <Text variant="label" weight="bold" color={colors.primaryText}>
                    {t('stock:grn.now')}
                  </Text>
                </Pressable>
              }
            />
          </>,
        )}

        <SectionTitle hint={t('stock:grn.goodsHint')}>{t('stock:grn.goods')}</SectionTitle>
        <SearchBox value={q} onChange={setQ} placeholder={t('stock:grn.filter')} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Chip
            label={t('mobile:grn.allProducts')}
            on={!onlyFilled}
            onPress={() => setOnlyFilled(false)}
          />
          <Chip
            label={t('mobile:grn.filledOnly')}
            on={onlyFilled}
            onPress={() => setOnlyFilled(true)}
          />
        </View>
        {box(
          shown.map((p) => {
            const v = qty[p.id] ?? { crates: '', pieces: '' };
            const e = expected.get(p.id);
            const set = (patch: Partial<Qty>) =>
              setQty((all) => ({ ...all, [p.id]: { ...v, ...patch } }));
            return (
              <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ flex: 1, gap: 1 }}>
                  <Text weight="semibold" numberOfLines={2}>
                    {localized(p.nameEn, p.nameHi, lang)} {p.packSize} {p.uom}
                  </Text>
                  <Text variant="caption" color={e ? colors.primaryText : colors.textMuted}>
                    {e
                      ? t('stock:grn.ordered', { count: e.crates })
                      : p.unitsPerCrate
                        ? t('stock:grn.perCrate', { n: p.unitsPerCrate })
                        : t('stock:grn.notOrdered')}
                  </Text>
                </View>
                {small(v.crates, (x) => set({ crates: x }), t('stock:grn.cr'))}
                {small(v.pieces, (x) => set({ pieces: x }), t('stock:grn.pc'), 50)}
              </View>
            );
          }),
        )}

        <SectionTitle>{t('stock:grn.extras')}</SectionTitle>
        {box(
          <>
            {extras.map((x, i) => (
              <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <TextInput
                  value={x.name}
                  onChangeText={(v) =>
                    setExtras((all) => all.map((y, j) => (j === i ? { ...y, name: v } : y)))
                  }
                  placeholder={t('stock:grn.extraName')}
                  placeholderTextColor={colors.textDisabled}
                  accessibilityLabel={t('stock:grn.extraName')}
                  style={{
                    flex: 1,
                    height: 40,
                    borderRadius: radii.md,
                    borderWidth: 1,
                    borderColor: colors.borderInput,
                    paddingHorizontal: 10,
                    color: colors.text,
                    fontSize: 15,
                  }}
                />
                {small(
                  x.crates,
                  (v) => setExtras((all) => all.map((y, j) => (j === i ? { ...y, crates: v } : y))),
                  t('stock:grn.cr'),
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('stock:grn.remove')}
                  hitSlop={6}
                  onPress={() => setExtras((all) => all.filter((_, j) => j !== i))}
                >
                  <Ionicons name="trash-outline" size={20} color={colors.dangerText} />
                </Pressable>
              </View>
            ))}
            <Button
              variant="secondary"
              size="sm"
              icon="add"
              title={t('stock:grn.addExtra')}
              onPress={() => setExtras((x) => [...x, { name: '', crates: '' }])}
            />
          </>,
        )}

        <SectionTitle hint={t('stock:grn.returnsHint')}>
          {t('stock:grn.returnsTitle', { supplier })}
        </SectionTitle>
        {box(
          <>
            {returns.map((r, i) => {
              const set = (patch: Partial<Ret>) =>
                setReturns((all) => all.map((y, j) => (j === i ? { ...y, ...patch } : y)));
              return (
                <View
                  key={i}
                  style={{
                    gap: 8,
                    paddingBottom: 8,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.borderSubtle,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text weight="semibold" style={{ flex: 1 }} numberOfLines={2}>
                      {productName(r.productId)}
                    </Text>
                    {small(r.crates, (v) => set({ crates: v }), t('stock:grn.cr'))}
                    {small(r.pieces, (v) => set({ pieces: v }), t('stock:grn.pc'), 50)}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('stock:grn.remove')}
                      hitSlop={6}
                      onPress={() => setReturns((all) => all.filter((_, j) => j !== i))}
                    >
                      <Ionicons name="trash-outline" size={20} color={colors.dangerText} />
                    </Pressable>
                  </View>
                  <TextInput
                    value={r.reason}
                    onChangeText={(v) => set({ reason: v })}
                    placeholder={t('stock:grn.returnReason')}
                    placeholderTextColor={colors.textDisabled}
                    accessibilityLabel={t('stock:grn.returnReason')}
                    maxLength={255}
                    style={{
                      height: 40,
                      borderRadius: radii.md,
                      borderWidth: 1,
                      borderColor: colors.borderInput,
                      paddingHorizontal: 10,
                      color: colors.text,
                      fontSize: 15,
                    }}
                  />
                </View>
              );
            })}
            <Button
              variant="secondary"
              size="sm"
              icon="return-down-back-outline"
              title={t('stock:grn.addReturn')}
              onPress={() => setPicking(true)}
            />
          </>,
        )}

        {box(
          <>
            <Field
              label={t('stock:grn.emptyCrates')}
              helper={t('stock:grn.emptyCratesHelper')}
              keyboardType="number-pad"
              value={empty}
              onChangeText={(v) => setEmpty(v.replace(/\D/g, ''))}
            />
            <Field
              label={t('stock:grn.remarks')}
              helper={t('stock:grn.remarksHelper')}
              multiline
              value={remarks}
              onChangeText={setRemarks}
              maxLength={1000}
            />
          </>,
        )}

        <SectionTitle hint={t('stock:grn.receiverSignHelper')}>
          {t('stock:grn.receiverSign')}
        </SectionTitle>
        {box(
          <>
            <SignatureRow
              path={signature}
              at={null}
              by={signature ? staff.name : null}
              signed={t('stock:grn.receiverSigned')}
              missing={t('stock:grn.receiverNotSigned')}
            />
            <Button
              variant="secondary"
              icon="create-outline"
              title={signature ? t('stock:grn.signAgain') : t('stock:grn.signReceiver')}
              onPress={() => setSigning(true)}
            />
          </>,
        )}
      </ScrollView>

      {/* Totals stay in view, as the book's TOTAL rows. */}
      <View
        style={[
          {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            paddingHorizontal: 16,
            paddingTop: 10,
            paddingBottom: Math.max(insets.bottom, 10) + 4,
            backgroundColor: colors.surface,
            borderTopWidth: 1,
            borderTopColor: colors.borderSubtle,
            gap: 8,
          },
          shadows.md,
        ]}
      >
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          {(
            [
              ['milk', milk],
              ['product', other],
              ['net', milk + other],
              ['returned', returned],
            ] as const
          ).map(([k, v]) => (
            <View key={k} style={{ alignItems: 'center', flex: 1 }}>
              <Text variant="heading" weight="bold">
                {v}
              </Text>
              <Text variant="caption" color={colors.textMuted} singleLine>
                {t(`stock:grn.totals.${k}`)}
              </Text>
            </View>
          ))}
        </View>
        {error ? (
          <Text variant="caption" color={colors.dangerText} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Button
              variant="secondary"
              title={t('stock:grn.saveDraft')}
              onPress={() => save(false)}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              icon="checkmark-done"
              title={t('mobile:grn.post')}
              onPress={() => setConfirming(true)}
            />
          </View>
        </View>
      </View>

      <Sheet
        visible={picking}
        onClose={() => setPicking(false)}
        title={t('stock:grn.addReturn')}
        subtitle={t('stock:grn.returnsHint')}
      >
        <ScrollView style={{ maxHeight: 420 }}>
          {products.map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              onPress={() => {
                setReturns((x) => [...x, { productId: p.id, crates: '', pieces: '', reason: '' }]);
                setPicking(false);
              }}
              style={({ pressed }) => ({
                paddingVertical: 12,
                paddingHorizontal: 6,
                backgroundColor: pressed ? colors.surfaceHover : undefined,
                borderBottomWidth: 1,
                borderBottomColor: colors.borderSubtle,
              })}
            >
              <Text weight="semibold">{productName(p.id)}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </Sheet>

      <SignaturePad
        visible={signing}
        title={t('stock:grn.receiverSign')}
        hint={t('stock:grn.signBody')}
        onCancel={() => setSigning(false)}
        onSave={(path) => {
          setSignature(path);
          setSigning(false);
        }}
      />

      <Sheet
        visible={confirming}
        onClose={() => setConfirming(false)}
        title={t('stock:grn.postTitle')}
        subtitle={t('stock:grn.postBody', { net: milk + other, returned })}
      >
        <Button icon="checkmark-done" title={t('mobile:grn.post')} onPress={() => save(true)} />
        <Button
          variant="ghost"
          title={t('common:actions.cancel')}
          onPress={() => setConfirming(false)}
        />
      </Sheet>
    </View>
  );
}

import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatMoney, localized } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { liveDispatch } from '@/lib/staff/live-staff';
import { Badge, OrderStatusBadge } from '@/components/badges';
import { ProductPicture, ProductQuantity, Stepper } from '@/components/orders/quantity';
import { ScreenHeader } from '@/components/screen-header';
import { VehicleSlips } from '@/components/staff/vehicle-slips';
import { toast } from '@/components/toast';
import { Button, Text } from '@/components/ui';
import { productById } from '@/lib/demo-orders';
import { heldBalance, useRetailers } from '@/lib/demo-retailers';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import {
  cratesFor,
  dispatchOrder,
  distributorOf,
  routeOf,
  useAllOrders,
  useDairy,
} from '@/lib/staff/dairy';
import { adjustment, cratesNeeded } from '@/lib/staff/load';
import { colors, radii, shadows } from '@/theme';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro bundles images through require.
const CRATE = require('../../../../assets/brand/crate.png');

/**
 * Dispatch one order (DEC-048): what to send of each product (more or less
 * than ordered, with a reason that the distributor sees), the crates given
 * with the load and the empty crates taken back, then Save or Mark dispatched.
 * A delivered order can no longer be changed here, nor a dispatched one by
 * the dispatcher (DEC-073: administrators still can).
 */
export default function DispatchOrderScreen() {
  const { t } = useTranslation(['adminOrders', 'mobile', 'common', 'orders']);
  const lang = useLang();
  const insets = useSafeAreaInsets();
  const staff = useStaff();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [did, oid] = (id ?? '').split('-').map(Number);
  const o = useAllOrders().find((x) => x.distributorId === did && x.id === oid);
  useDairy((s) => s.crates); // re-render when crates change
  const held = useRetailers((s) => heldBalance(s.moves));
  const [sent, setSent] = useState<Record<number, number>>(() =>
    Object.fromEntries(
      (o?.lines ?? []).map((l) => [l.productId, l.dispatchedQuantity ?? l.quantity]),
    ),
  );
  const existing = o ? cratesFor(o.id) : { given: 0, takenBack: 0 };
  // Crates given follow the load until the dispatcher changes the figure (or it was recorded before).
  const [givenSet, setGivenSet] = useState<number | null>(existing.given || null);
  const [takenBack, setTakenBack] = useState(existing.takenBack);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!o || !staff.inScope(o.routeId) || !staff.can('orders.dispatch'))
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader title={t('adminOrders:dispatch.title')} fallback={'/dispatch' as Href} />
        <Text color={colors.textMuted} align="center" style={{ marginTop: 40 }}>
          {t('mobile:staff.notOnYourRoutes')}
        </Text>
      </View>
    );

  const d = distributorOf(o.distributorId);
  const r = routeOf(o.routeId);
  const delivered = o.status === 'DELIVERED';
  const locked = delivered || (o.status === 'DISPATCHED' && !staff.can('orders.dispatched.edit'));
  const changed = o.lines.some((l) => (sent[l.productId] ?? l.quantity) !== l.quantity);
  const adj = adjustment(o.lines, sent);
  const needed = cratesNeeded(o.lines, sent);
  const given = givenSet ?? needed;
  const setGiven = (n: number) => setGivenSet(n);
  // The reason given when what was sent last changed (read-only once delivered).
  const recorded =
    [...o.history].reverse().find((e) => e.event === 'DISPATCH_CHANGED')?.reason ?? null;

  const save = async (markDispatched: boolean) => {
    const input = { sent, reason: reason.trim() || null, markDispatched, given, takenBack };
    const err = LIVE ? await liveDispatch(o, input) : dispatchOrder(o, input, staff.name);
    if (err === 'REASON_REQUIRED') {
      setError(t('mobile:staff.reasonNeeded'));
      return;
    }
    if (err) {
      toast(t(`errors:${err}`), 'error');
      return;
    }
    toast(
      markDispatched
        ? t('adminOrders:dispatch.dispatched', { order: o.orderNumber })
        : t('adminOrders:dispatch.saved', { order: o.orderNumber }),
    );
    if (router.canGoBack()) router.back();
    else router.replace('/dispatch' as Href);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={d?.firmName ?? ''}
        subtitle={`${o.orderNumber} · ${r ? localized(r.nameEn, r.nameHi, lang) : ''}`}
        fallback={'/dispatch' as Href}
      />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 24 }}
        >
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <OrderStatusBadge status={o.status} />
            <Badge tone="info" icon="file-tray-stacked-outline">
              {t('adminOrders:dispatch.crateLoad', { count: needed })}
            </Badge>
          </View>
          {locked ? (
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
                {delivered
                  ? t('adminOrders:dispatch.delivered')
                  : t('adminOrders:dispatch.slip.lockedOrder')}
              </Text>
            </View>
          ) : null}

          {LIVE ? <VehicleSlips order={o} /> : null}

          <Text variant="heading" weight="bold">
            {t('adminOrders:dispatch.sendTitle')}
          </Text>
          {o.lines.map((l) => {
            const p = productById(l.productId);
            if (!p) return null;
            const q = sent[l.productId] ?? l.quantity;
            const diff = q !== l.quantity;
            const name = `${localized(p.nameEn, p.nameHi, lang)} ${p.packSize} ${p.uom}`;
            return (
              <View
                key={l.productId}
                style={[
                  {
                    gap: 10,
                    padding: 14,
                    borderRadius: radii.lg + 4,
                    backgroundColor: colors.surface,
                    borderWidth: diff ? 2 : 1,
                    borderColor: diff ? colors.info : colors.borderSubtle,
                  },
                  shadows.sm,
                ]}
              >
                <View style={{ flexDirection: 'row', gap: 12 }}>
                  <ProductPicture product={p} size={48} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text weight="bold" numberOfLines={2}>
                      {name}
                    </Text>
                    <Text variant="caption" color={colors.textMuted}>
                      {t('mobile:staff.orderedLabel', { qty: l.quantity })} ·{' '}
                      {formatMoney(l.unitPrice, lang)}
                    </Text>
                    {diff ? (
                      <Badge tone="info" icon="swap-horizontal">
                        {t('mobile:staff.changed')}
                      </Badge>
                    ) : null}
                  </View>
                </View>
                {locked ? (
                  <Text weight="bold">
                    {t('mobile:staff.sentLabel')}: {q}
                  </Text>
                ) : (
                  <ProductQuantity
                    product={p}
                    name={name}
                    value={q}
                    onChange={(v) => setSent((s) => ({ ...s, [l.productId]: v }))}
                  />
                )}
              </View>
            );
          })}

          {changed ? (
            <View
              style={{
                gap: 10,
                padding: 14,
                borderRadius: radii.lg + 4,
                backgroundColor: colors.primarySoft,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text>{t('adminOrders:dispatch.extraCharge')}</Text>
                <Text weight="bold">{formatMoney(adj.extra, lang)}</Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text>{t('adminOrders:dispatch.credit')}</Text>
                <Text weight="bold" color={colors.successText}>
                  {formatMoney(adj.credit, lang)}
                </Text>
              </View>
              <Text variant="caption" color={colors.textMuted}>
                {t('adminOrders:dispatch.accountNote')}
              </Text>
              {locked ? (
                recorded ? (
                  <Text color={colors.textSecondary}>
                    {t('adminOrders:dispatch.reason')}: {recorded}
                  </Text>
                ) : null
              ) : (
                <>
                  <Text variant="label">
                    {t('adminOrders:dispatch.reason')}
                    <Text variant="label" color={colors.dangerText}>
                      {' *'}
                    </Text>
                  </Text>
                  <TextInput
                    value={reason}
                    onChangeText={(v) => {
                      setReason(v);
                      setError(null);
                    }}
                    placeholder={t('adminOrders:dispatch.reasonPlaceholder')}
                    placeholderTextColor={colors.textDisabled}
                    multiline
                    maxLength={255}
                    accessibilityLabel={t('adminOrders:dispatch.reason')}
                    style={{
                      minHeight: 64,
                      padding: 12,
                      borderRadius: radii.md,
                      borderWidth: 1,
                      borderColor: error ? colors.danger : colors.borderInput,
                      backgroundColor: colors.surface,
                      color: colors.text,
                      textAlignVertical: 'top',
                      fontSize: 15,
                    }}
                  />
                  {error ? <Text color={colors.dangerText}>{error}</Text> : null}
                </>
              )}
            </View>
          ) : null}

          {staff.can('crates.dairy') ? (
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
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Image source={CRATE} style={{ width: 52, height: 36 }} resizeMode="contain" />
                <View style={{ flex: 1 }}>
                  <Text variant="subheading" weight="bold">
                    {t('adminOrders:dispatch.crates.title')}
                  </Text>
                  <Text variant="caption" color={colors.textMuted}>
                    {t('adminOrders:dispatch.crates.hint')}
                  </Text>
                </View>
              </View>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text weight="bold">{t('adminOrders:dispatch.crates.given')}</Text>
                  <Text variant="caption" color={colors.textMuted}>
                    {t('mobile:staff.suggested', { count: needed })}
                  </Text>
                </View>
                <Stepper
                  value={given}
                  onChange={setGiven}
                  labels={{
                    increase: t('ui:stepper.increase', {
                      name: t('adminOrders:dispatch.crates.given'),
                    }),
                    decrease: t('ui:stepper.decrease', {
                      name: t('adminOrders:dispatch.crates.given'),
                    }),
                    quantity: t('adminOrders:dispatch.crates.given'),
                  }}
                />
              </View>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text weight="bold">{t('adminOrders:dispatch.crates.takenBack')}</Text>
                  <Text variant="caption" color={colors.textMuted}>
                    {t('adminOrders:dispatch.crates.takeHint')}
                  </Text>
                </View>
                <Stepper
                  value={takenBack}
                  onChange={setTakenBack}
                  labels={{
                    increase: t('ui:stepper.increase', {
                      name: t('adminOrders:dispatch.crates.takenBack'),
                    }),
                    decrease: t('ui:stepper.decrease', {
                      name: t('adminOrders:dispatch.crates.takenBack'),
                    }),
                    quantity: t('adminOrders:dispatch.crates.takenBack'),
                  }}
                />
              </View>
              {o.distributorId === 1 ? (
                <Text variant="caption" weight="semibold" color={colors.primaryText}>
                  {t('adminOrders:dispatch.crates.balance')}:{' '}
                  {held - existing.given + existing.takenBack + given - takenBack}
                </Text>
              ) : null}
            </View>
          ) : null}
        </ScrollView>
        {locked ? null : (
          <View
            style={{
              flexDirection: 'row',
              gap: 10,
              paddingHorizontal: 16,
              paddingTop: 12,
              paddingBottom: Math.max(insets.bottom, 12),
              backgroundColor: colors.surface,
              borderTopWidth: 1,
              borderTopColor: colors.borderSubtle,
            }}
          >
            <Button
              variant="secondary"
              title={t('mobile:staff.saveDispatch')}
              style={{ flex: 1 }}
              onPress={() => save(false)}
            />
            {o.status !== 'DISPATCHED' ? (
              <Button
                icon="bus"
                title={t('adminOrders:dispatch.markDispatched')}
                style={{ flex: 1.4 }}
                onPress={() => save(true)}
              />
            ) : null}
          </View>
        )}
      </KeyboardAvoidingView>
    </View>
  );
}

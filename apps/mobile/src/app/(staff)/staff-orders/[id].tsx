import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, ScrollView, TextInput, View } from 'react-native';
import { allowedOrderActions, fromPaise, lineTotal, toPaise, type OrderAction } from '@dms/domain';
import { formatBusinessDate, formatDateTime, formatMoney, localized } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { liveStaffAction } from '@/lib/staff/live-staff';
import { Badge, OrderStatusBadge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { Reveal } from '@/components/motion';
import { ProductPicture, useCrateText } from '@/components/orders/quantity';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { toast } from '@/components/toast';
import { Button, Text } from '@/components/ui';
import {
  beforeCutoff,
  cutoffOf,
  gstIncluded,
  orderValue,
  productById,
  suppliedValue,
} from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import {
  distributorOf,
  routeOf,
  staffAction,
  useAllOrders,
  type StaffOrder,
} from '@/lib/staff/dairy';
import { colors, radii, shadows } from '@/theme';

/** Which permission each staff action needs (as the web's staff order handlers). */
const NEEDS: Partial<Record<OrderAction, Parameters<ReturnType<typeof useStaff>['can']>[0]>> = {
  CONFIRM: 'orders.confirm',
  REJECT: 'orders.reject',
  START_PROCESSING: 'orders.fulfil',
  DELIVER: 'orders.fulfil',
  CANCEL: 'orders.fulfil',
};
const WITH_REASON: OrderAction[] = ['REJECT', 'CANCEL'];
/** The usual next step first, the ones that stop an order last. */
const ORDER_OF: OrderAction[] = ['CONFIRM', 'START_PROCESSING', 'DELIVER', 'REJECT', 'CANCEL'];

/**
 * One order for staff (as the web admin's order page): the distributor, the
 * delivery, the lines with what was sent, totals, the timeline with who and
 * why, and the actions this role may take in this state. Reject and cancel
 * need a reason, which the distributor sees.
 */
export default function StaffOrderScreen() {
  const { t } = useTranslation(['adminOrders', 'orders', 'mobile', 'common', 'portal']);
  const lang = useLang();
  const staff = useStaff();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [did, oid] = (id ?? '').split('-').map(Number);
  const o = useAllOrders().find((x) => x.distributorId === did && x.id === oid);
  const [asking, setAsking] = useState<OrderAction | null>(null);

  if (!o || !staff.inScope(o.routeId))
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader title={t('portal:detail.notFound')} fallback={'/all-orders' as Href} />
        <Text color={colors.textMuted} align="center" style={{ marginTop: 40 }}>
          {o ? t('mobile:staff.notOnYourRoutes') : t('portal:detail.notFound')}
        </Text>
      </View>
    );

  const d = distributorOf(o.distributorId);
  const r = routeOf(o.routeId);
  const open = beforeCutoff(o);
  const actions = allowedOrderActions(o.status, 'STAFF', open)
    .filter((a) => {
      if (a === 'DISPATCH') return false; // done on the Dispatch screen
      const need = NEEDS[a];
      return need ? staff.can(need) : false;
    })
    .sort((a, b) => ORDER_OF.indexOf(a) - ORDER_OF.indexOf(b));
  const canDispatch =
    staff.can('orders.dispatch') && ['CONFIRMED', 'PROCESSING', 'DISPATCHED'].includes(o.status);

  const run = async (action: OrderAction, reason?: string) => {
    // With the API its state machine, cutoff and permissions decide.
    const r = LIVE
      ? await liveStaffAction(o, action, reason)
      : staffAction(o, action, staff.name, reason);
    if (!r.ok) {
      toast(t(`errors:${r.code}`), 'error');
      return false;
    }
    toast(
      t('adminOrders:detail.moved', { number: o.orderNumber, status: t(`orders:status.${r.to}`) }),
    );
    return true;
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={o.orderNumber ?? ''}
        subtitle={`${formatBusinessDate(o.deliveryDate, lang, 'long')} · ${t(`common:cycle.${o.cycleCode}`)}`}
        fallback={'/all-orders' as Href}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }}>
        <Reveal index={0}>
          <View
            style={[
              {
                gap: 12,
                padding: 16,
                borderRadius: radii.lg + 8,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.primarySoftHover,
              },
              shadows.sm,
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Text variant="subheading" weight="bold">
                  {d?.firmName}
                </Text>
                <Text variant="caption" color={colors.textMuted}>
                  {d?.code} · {d?.ownerName} · {r ? localized(r.nameEn, r.nameHi, lang) : ''}
                </Text>
              </View>
              {d ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('mobile:staff.call', { name: d.firmName })}
                  onPress={() => void Linking.openURL(`tel:${d.mobile}`)}
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderWidth: 1,
                    borderColor: colors.successBorder,
                  }}
                >
                  <Ionicons name="call" size={20} color={colors.success} />
                </Pressable>
              ) : null}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <OrderStatusBadge status={o.status} />
              <Badge tone={open ? 'warning' : 'neutral'} icon="time-outline">
                {open
                  ? t('adminOrders:detail.cutoffAt', {
                      time: formatDateTime(cutoffOf(o.cycleCode, o.deliveryDate), lang),
                    })
                  : t('adminOrders:detail.cutoffPassed', {
                      time: formatDateTime(cutoffOf(o.cycleCode, o.deliveryDate), lang),
                    })}
              </Badge>
            </View>
            <Text variant="display" weight="bold">
              {formatMoney(suppliedValue(o), lang)}
            </Text>
            {o.rejectReason || o.cancelReason ? (
              <Text color={colors.dangerText}>
                {t('orders:fields.reason')}: {o.rejectReason ?? o.cancelReason}
              </Text>
            ) : null}
          </View>
        </Reveal>

        <Reveal index={1} style={{ gap: 10 }}>
          <Text variant="heading" weight="bold" style={{ paddingHorizontal: 4 }}>
            {t('mobile:staff.actions')}
          </Text>
          {actions.length === 0 && !canDispatch ? (
            <Text color={colors.textMuted} style={{ paddingHorizontal: 4 }}>
              {t('mobile:staff.noActions')}
            </Text>
          ) : null}
          {canDispatch ? (
            <Button
              icon="bus-outline"
              title={t('mobile:staff.openDispatch')}
              onPress={() => router.push(`/dispatch-order/${o.distributorId}-${o.id}` as Href)}
            />
          ) : null}
          {actions.map((a) => (
            <Button
              key={a}
              variant={
                a === 'REJECT' || a === 'CANCEL'
                  ? 'danger'
                  : a === 'CONFIRM'
                    ? 'primary'
                    : 'secondary'
              }
              icon={
                a === 'CONFIRM'
                  ? 'checkmark-done'
                  : a === 'REJECT'
                    ? 'close-circle-outline'
                    : a === 'CANCEL'
                      ? 'ban-outline'
                      : a === 'DELIVER'
                        ? 'checkmark-circle-outline'
                        : 'construct-outline'
              }
              title={t(`orders:action.${a}`)}
              onPress={() => (WITH_REASON.includes(a) ? setAsking(a) : void run(a))}
            />
          ))}
        </Reveal>

        <Reveal index={2}>
          <Lines o={o} />
        </Reveal>
        <Reveal index={3}>
          <Timeline o={o} />
        </Reveal>
      </ScrollView>

      <ReasonSheet
        action={asking}
        number={o.orderNumber ?? ''}
        onClose={() => setAsking(null)}
        onConfirm={async (reason) => {
          if (asking && (await run(asking, reason))) setAsking(null);
        }}
      />
    </View>
  );
}

function Lines({ o }: { o: StaffOrder }) {
  const { t } = useTranslation(['portal', 'orders', 'mobile']);
  const lang = useLang();
  const crateText = useCrateText();
  const changed = toPaise(orderValue(o)) !== toPaise(suppliedValue(o));
  return (
    <View style={{ gap: 10 }}>
      <Text variant="heading" weight="bold" style={{ paddingHorizontal: 4 }}>
        {t('portal:detail.lines', { count: o.lines.length })}
      </Text>
      <GroupedList>
        {o.lines.map((l) => {
          const p = productById(l.productId);
          if (!p) return <View key={l.productId} />;
          const sent = l.dispatchedQuantity;
          return (
            <View key={l.productId} style={{ flexDirection: 'row', gap: 12, padding: 14 }}>
              <ProductPicture product={p} size={44} />
              <View style={{ flex: 1, gap: 1 }}>
                <Text weight="bold" numberOfLines={2}>
                  {localized(p.nameEn, p.nameHi, lang)} {p.packSize} {p.uom}
                </Text>
                <Text variant="caption" color={colors.textMuted}>
                  {l.quantity} × {formatMoney(l.unitPrice, lang)}
                  {p.unitsPerCrate ? ` · ${crateText(l.quantity, p.unitsPerCrate)}` : ''}
                </Text>
                {sent !== null && sent !== l.quantity ? (
                  <Text variant="caption" weight="bold" color={colors.infoText}>
                    {t('portal:detail.sent')}: {sent}
                  </Text>
                ) : null}
              </View>
              <Text weight="bold">
                {formatMoney(fromPaise(lineTotal(sent ?? l.quantity, toPaise(l.unitPrice))), lang)}
              </Text>
            </View>
          );
        })}
      </GroupedList>
      <View
        style={{ gap: 4, padding: 14, borderRadius: radii.lg, backgroundColor: colors.primarySoft }}
      >
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text>{t('orders:fields.orderedValue')}</Text>
          <Text weight="bold">{formatMoney(orderValue(o), lang)}</Text>
        </View>
        {changed ? (
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text>{t('orders:fields.netPayable')}</Text>
            <Text weight="bold" color={colors.primaryText}>
              {formatMoney(suppliedValue(o), lang)}
            </Text>
          </View>
        ) : null}
        <Text variant="caption" color={colors.textMuted}>
          {t('orders:fields.gstIncluded', { amount: formatMoney(gstIncluded(o), lang) })}
        </Text>
      </View>
    </View>
  );
}

function Timeline({ o }: { o: StaffOrder }) {
  const { t } = useTranslation(['orders', 'mobile', 'portal']);
  const lang = useLang();
  const d = distributorOf(o.distributorId);
  const events = [...o.history].reverse();
  return (
    <View style={{ gap: 10 }}>
      <Text variant="heading" weight="bold" style={{ paddingHorizontal: 4 }}>
        {t('orders:timeline')}
      </Text>
      <GroupedList>
        {events.map((e, i) => (
          <View key={i} style={{ gap: 4, padding: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {e.event === 'DISPATCH_CHANGED' ? (
                <Badge tone="info" icon="swap-horizontal">
                  {t('mobile:staff.changed')}
                </Badge>
              ) : e.event === 'ACCEPTED' ? (
                <Badge tone="success" icon="checkmark-done-outline">
                  {t('orders:acceptance.timeline')}
                </Badge>
              ) : (
                <OrderStatusBadge status={e.status} />
              )}
            </View>
            <Text variant="caption" color={colors.textMuted}>
              {e.by === 'system'
                ? t('mobile:staff.system')
                : e.by === 'you'
                  ? (d?.ownerName ?? '')
                  : (e.name ?? t('mobile:staff.byDairy'))}{' '}
              · {formatDateTime(e.at, lang)}
            </Text>
            {e.reason ? (
              <Text variant="caption" color={colors.textSecondary}>
                {t('mobile:staff.reasonLabel')}: {e.reason}
              </Text>
            ) : null}
          </View>
        ))}
      </GroupedList>
    </View>
  );
}

function ReasonSheet({
  action,
  number,
  onClose,
  onConfirm,
}: {
  action: OrderAction | null;
  number: string;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const { t } = useTranslation(['adminOrders', 'orders', 'mobile', 'common']);
  const [reason, setReason] = useState('');
  const [error, setError] = useState(false);
  if (!action) return null;
  return (
    <Sheet
      visible={!!action}
      onClose={onClose}
      title={t('adminOrders:detail.reasonTitle', { action: t(`orders:action.${action}`), number })}
      subtitle={
        action === 'REJECT'
          ? t('adminOrders:detail.rejectBody')
          : t('adminOrders:detail.cancelBody')
      }
    >
      <Text variant="label">
        {t('mobile:staff.reasonLabel')}
        <Text variant="label" color={colors.dangerText}>
          {' *'}
        </Text>
      </Text>
      <TextInput
        value={reason}
        onChangeText={(v) => {
          setReason(v);
          setError(false);
        }}
        multiline
        maxLength={255}
        accessibilityLabel={t('mobile:staff.reasonLabel')}
        style={{
          minHeight: 80,
          padding: 12,
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: error ? colors.danger : colors.borderInput,
          color: colors.text,
          textAlignVertical: 'top',
          fontSize: 15,
        }}
      />
      {error ? <Text color={colors.dangerText}>{t('mobile:staff.reasonNeeded')}</Text> : null}
      <Button
        variant="danger"
        title={t(`orders:action.${action}`)}
        onPress={() => {
          if (!reason.trim()) {
            setError(true);
            return;
          }
          onConfirm(reason.trim());
          setReason('');
        }}
      />
      <Button variant="ghost" title={t('common:actions.back')} onPress={onClose} />
    </Sheet>
  );
}

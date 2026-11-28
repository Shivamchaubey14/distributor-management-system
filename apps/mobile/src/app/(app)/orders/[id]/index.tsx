import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, TextInput, View } from 'react-native';
import { fromPaise, lineTotal, toPaise } from '@dms/domain';
import { formatBusinessDate, formatDateTime, formatMoney, localized } from '@dms/i18n';
import { OrderStateBadges, OrderStatusBadge, Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { Reveal } from '@/components/motion';
import { DispatchSlips } from '@/components/orders/dispatch-slips';
import { PaySheet } from '@/components/orders/pay-sheet';
import { ProductPicture, useCrateText } from '@/components/orders/quantity';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { Button, Text } from '@/components/ui';
import {
  PROFILE,
  ROUTE,
  actionsOf,
  cutoffOf,
  gstIncluded,
  orderValue,
  paymentOf,
  productById,
  suppliedValue,
  useOrders,
  type DemoEvent,
  type DemoOrder,
  placedHref,
} from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { useCart } from '@/stores/cart';
import { colors, radii, shadows } from '@/theme';

/**
 * One order (FR-ORD-13): its state and value at the top, what to do next
 * (accept the delivery, pay), the products, totals and the timeline, with
 * the actions the order allows at the bottom.
 */
export default function OrderDetailScreen() {
  const { t } = useTranslation(['portal', 'orders', 'common']);
  const lang = useLang();
  // pay=1: opened from the assistant's Pay button (DEC-074), the payment sheet opens at once.
  const { id, pay } = useLocalSearchParams<{ id: string; pay?: string }>();
  const order = useOrders((s) => s.orders.find((o) => o.id === Number(id)));
  const [sheet, setSheet] = useState<'cancel' | 'delete' | 'accept' | 'pay' | null>(
    pay === '1' ? 'pay' : null,
  );

  if (!order)
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader title={t('portal:detail.notFound')} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          <Ionicons name="document-outline" size={40} color={colors.textMuted} />
          <Text color={colors.textMuted}>{t('portal:detail.notFound')}</Text>
        </View>
      </View>
    );

  const can = actionsOf(order);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={order.orderNumber ?? t('portal:detail.draftTitle')}
        subtitle={`${formatBusinessDate(order.deliveryDate, lang, 'long')} · ${t(`common:cycle.${order.cycleCode}`)}`}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }}>
        <Reveal index={0}>
          <Summary order={order} />
        </Reveal>
        {can.accept ? (
          <Reveal index={1}>
            <AcceptCard onAccept={() => setSheet('accept')} />
          </Reveal>
        ) : null}
        {order.dispatchSlips?.length ? (
          <Reveal index={1}>
            <DispatchSlips slips={order.dispatchSlips} awaiting={can.accept} />
          </Reveal>
        ) : null}
        {paymentOf(order) ? (
          <Reveal index={2}>
            <PaymentCard order={order} onPay={() => setSheet('pay')} />
          </Reveal>
        ) : null}
        <Reveal index={3}>
          <Lines order={order} />
        </Reveal>
        <Reveal index={4}>
          <Timeline order={order} />
        </Reveal>
        <Reveal index={5}>
          <Actions
            order={order}
            onCancel={() => setSheet('cancel')}
            onDelete={() => setSheet('delete')}
          />
        </Reveal>
      </ScrollView>

      <CancelSheet order={order} visible={sheet === 'cancel'} onClose={() => setSheet(null)} />
      <DeleteSheet order={order} visible={sheet === 'delete'} onClose={() => setSheet(null)} />
      <AcceptSheet order={order} visible={sheet === 'accept'} onClose={() => setSheet(null)} />
      <PaySheet orderId={order.id} visible={sheet === 'pay'} onClose={() => setSheet(null)} />
    </View>
  );
}

// ---------------------------------------------------------------------------

function Summary({ order }: { order: DemoOrder }) {
  const { t } = useTranslation(['portal', 'orders', 'common']);
  const lang = useLang();
  const can = actionsOf(order);
  const supplied = suppliedValue(order);
  const ordered = orderValue(order);
  const changed = toPaise(supplied) !== toPaise(ordered);
  const quantity = order.lines.reduce((n, l) => n + l.quantity, 0);
  const paid = paymentOf(order)?.status === 'PAID';
  return (
    <View
      style={[
        {
          gap: 14,
          padding: 18,
          borderRadius: radii.lg + 8,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.primarySoftHover,
          overflow: 'hidden',
        },
        shadows.sm,
      ]}
    >
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          right: -40,
          top: -50,
          width: 150,
          height: 150,
          borderRadius: 75,
          backgroundColor: colors.primaryTint,
        }}
      />
      <OrderStateBadges order={{ ...toBadgeOrder(order) }} align="start" />
      <View>
        <Text variant="caption" color={colors.textMuted}>
          {changed ? t('orders:fields.netPayable') : t('orders:fields.orderValue')}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text variant="display" weight="bold" singleLine>
            {formatMoney(supplied, lang)}
          </Text>
          {changed ? (
            <Text
              color={colors.textMuted}
              style={{ textDecorationLine: 'line-through' }}
              singleLine
            >
              {formatMoney(ordered, lang)}
            </Text>
          ) : null}
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 }}>
        <Fact
          icon="calendar-outline"
          label={t('orders:fields.deliveryDate')}
          value={formatBusinessDate(order.deliveryDate, lang)}
        />
        <Fact
          icon="sunny-outline"
          label={t('orders:fields.cycle')}
          value={t(`common:cycle.${order.cycleCode}`)}
        />
        <Fact icon="navigate-outline" label={t('orders:fields.route')} value={ROUTE.name} />
        <Fact
          icon="cube-outline"
          label={t('portal:placed.items')}
          value={`${t('common:units.items', { count: order.lines.length })} · ${quantity}`}
        />
      </View>
      {can.modify || can.cancel ? (
        <Note icon="time-outline" tone="brand">
          {t('portal:placed.changeUntil', {
            time: formatDateTime(cutoffOf(order.cycleCode, order.deliveryDate), lang),
          })}
        </Note>
      ) : order.status === 'CONFIRMED' && paid ? (
        <Note icon="lock-closed-outline" tone="success">
          {t('portal:placed.paidLocked')}
        </Note>
      ) : null}
      {order.cancelReason || order.rejectReason ? (
        <Note icon="information-circle-outline" tone="neutral">
          {`${t('orders:fields.reason')}: ${order.cancelReason ?? order.rejectReason}`}
        </Note>
      ) : null}
    </View>
  );
}

/** Badges read an OrderSummary; give them the fields they use. */
const toBadgeOrder = (o: DemoOrder) =>
  ({
    status: o.status,
    acceptedAt: o.acceptedAt,
    payment: paymentOf(o),
  }) as Parameters<typeof OrderStateBadges>[0]['order'];

function Fact({
  icon,
  label,
  value,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  value: string;
}) {
  return (
    <View style={{ width: '50%', flexDirection: 'row', gap: 8, paddingRight: 8 }}>
      <Ionicons name={icon} size={18} color={colors.primaryAccent} style={{ marginTop: 2 }} />
      <View style={{ flex: 1 }}>
        <Text variant="caption" color={colors.textMuted} singleLine>
          {label}
        </Text>
        <Text weight="bold" singleLine>
          {value}
        </Text>
      </View>
    </View>
  );
}

function Note({
  icon,
  tone,
  children,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  tone: 'brand' | 'success' | 'neutral';
  children: string;
}) {
  const bg =
    tone === 'success'
      ? colors.successSoft
      : tone === 'brand'
        ? colors.primaryTint
        : colors.surfaceHover;
  const fg =
    tone === 'success'
      ? colors.successText
      : tone === 'brand'
        ? colors.primaryText
        : colors.textSecondary;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        padding: 10,
        borderRadius: radii.md,
        backgroundColor: bg,
      }}
    >
      <Ionicons name={icon} size={16} color={fg} />
      <Text variant="caption" weight="bold" color={fg} style={{ flex: 1 }}>
        {children}
      </Text>
    </View>
  );
}

/** D-14: once dispatched, ask whether the delivery arrived. */
function AcceptCard({ onAccept }: { onAccept: () => void }) {
  const { t } = useTranslation('orders');
  return (
    <View
      style={{
        gap: 12,
        padding: 16,
        borderRadius: radii.lg + 4,
        backgroundColor: colors.primarySoft,
        borderWidth: 1,
        borderColor: colors.primarySoftHover,
      }}
    >
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: 14,
            backgroundColor: colors.surface,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="checkmark-done" size={22} color={colors.primary} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="subheading" weight="bold">
            {t('acceptance.waitingTitle')}
          </Text>
          <Text variant="caption" color={colors.textSecondary}>
            {t('acceptance.waitingBody')}
          </Text>
        </View>
      </View>
      <Button icon="checkmark" title={t('acceptance.accept')} onPress={onAccept} />
    </View>
  );
}

function PaymentCard({ order, onPay }: { order: DemoOrder; onPay: () => void }) {
  const { t } = useTranslation(['orders', 'accounts']);
  const lang = useLang();
  const p = paymentOf(order)!;
  const left = fromPaise(toPaise(p.due) - toPaise(p.paid));
  const line =
    p.status === 'PAID'
      ? t('orders:payment.paidLine', { date: p.paidOn ? formatBusinessDate(p.paidOn, lang) : '' })
      : p.status === 'PART_PAID'
        ? t('orders:payment.partLine', {
            paid: formatMoney(p.paid, lang),
            left: formatMoney(left, lang),
          })
        : t('orders:payment.pendingLine', { amount: formatMoney(p.due, lang) });
  const tone = p.status === 'PAID' ? 'success' : p.status === 'PART_PAID' ? 'pending' : 'danger';
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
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
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 14,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: p.status === 'PAID' ? colors.successSoft : colors.primarySoft,
        }}
      >
        <Ionicons
          name={p.status === 'PAID' ? 'checkmark-circle' : 'wallet-outline'}
          size={22}
          color={p.status === 'PAID' ? colors.success : colors.primary}
        />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Badge tone={tone}>{t(`orders:payment.${p.status}`)}</Badge>
        <Text variant="caption" color={colors.textSecondary}>
          {line}
        </Text>
      </View>
      {p.status === 'PAID' ? null : (
        <Button size="sm" icon="qr-code-outline" title={t('accounts:pay.open')} onPress={onPay} />
      )}
    </View>
  );
}

function Lines({ order }: { order: DemoOrder }) {
  const { t } = useTranslation(['portal', 'orders']);
  const lang = useLang();
  const crateText = useCrateText();
  return (
    <View style={{ gap: 10 }}>
      <Text variant="heading" weight="bold" style={{ paddingHorizontal: 4 }}>
        {t('portal:detail.lines', { count: order.lines.length })}
      </Text>
      <GroupedList>
        {order.lines.map((l) => {
          const p = productById(l.productId);
          if (!p) return <View key={l.productId} />;
          const sent = l.dispatchedQuantity;
          return (
            <View key={l.productId} style={{ flexDirection: 'row', gap: 12, padding: 14 }}>
              <ProductPicture product={p} size={48} />
              <View style={{ flex: 1, gap: 1 }}>
                <Text weight="bold" numberOfLines={2}>
                  {localized(p.nameEn, p.nameHi, lang)}
                </Text>
                <Text variant="caption" color={colors.textMuted}>
                  {`${p.packSize} ${p.uom}`} · {l.quantity} × {formatMoney(l.unitPrice, lang)}
                </Text>
                {p.unitsPerCrate ? (
                  <Text variant="caption" weight="semibold" color={colors.primaryText}>
                    {crateText(l.quantity, p.unitsPerCrate)}
                  </Text>
                ) : null}
                {sent !== null && sent !== l.quantity ? (
                  <Text variant="caption" weight="bold" color={colors.infoText}>
                    {`${t('portal:detail.sent')}: ${sent}`}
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
      <Totals order={order} />
    </View>
  );
}

function Totals({ order }: { order: DemoOrder }) {
  const { t } = useTranslation('orders');
  const lang = useLang();
  const ordered = orderValue(order);
  const supplied = suppliedValue(order);
  const changed = toPaise(ordered) !== toPaise(supplied);
  return (
    <View
      style={{
        gap: 8,
        padding: 16,
        borderRadius: radii.lg + 4,
        backgroundColor: colors.primarySoft,
        borderWidth: 1,
        borderColor: colors.primarySoftHover,
      }}
    >
      <Row label={t('fields.orderedValue')} value={formatMoney(ordered, lang)} strong={!changed} />
      {changed ? (
        <Row label={t('fields.netPayable')} value={formatMoney(supplied, lang)} strong />
      ) : null}
      <Text variant="caption" color={colors.textMuted}>
        {t('fields.gstIncluded', { amount: formatMoney(gstIncluded(order), lang) })}
      </Text>
    </View>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
      <Text
        weight={strong ? 'bold' : 'regular'}
        color={strong ? colors.text : colors.textSecondary}
      >
        {label}
      </Text>
      <Text
        variant={strong ? 'heading' : 'body'}
        weight="bold"
        color={strong ? colors.primaryText : colors.text}
      >
        {value}
      </Text>
    </View>
  );
}

/** Every step, newest first (FR-ORD-11). */
function Timeline({ order }: { order: DemoOrder }) {
  const { t } = useTranslation(['orders', 'portal']);
  const lang = useLang();
  const events = [...order.history].reverse();
  const by = (e: DemoEvent) =>
    e.by === 'system'
      ? t('portal:detail.system')
      : e.by === 'you'
        ? PROFILE.fullName
        : 'Shwetdhara';
  return (
    <View style={{ gap: 10 }}>
      <Text variant="heading" weight="bold" style={{ paddingHorizontal: 4 }}>
        {t('orders:timeline')}
      </Text>
      <View
        style={[
          {
            padding: 16,
            borderRadius: radii.lg + 4,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.borderSubtle,
          },
          shadows.sm,
        ]}
      >
        {events.map((e, i) => {
          const last = i === events.length - 1;
          return (
            <View key={i} style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ alignItems: 'center', width: 24 }}>
                <View
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 12,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: i === 0 ? colors.primary : colors.primarySoft,
                  }}
                >
                  <Ionicons
                    name={e.event === 'CHANGED' ? 'create' : 'checkmark'}
                    size={13}
                    color={i === 0 ? colors.textOnPrimary : colors.primary}
                  />
                </View>
                {last ? null : (
                  <View style={{ flex: 1, width: 2, backgroundColor: colors.primarySoftHover }} />
                )}
              </View>
              <View style={{ flex: 1, gap: 4, paddingBottom: last ? 0 : 16 }}>
                {e.event === 'CHANGED' ? (
                  <Text weight="bold">{t('portal:detail.changed', { revision: e.revision })}</Text>
                ) : e.event === 'ACCEPTED' ? (
                  <Badge tone="success" icon="checkmark-done-outline">
                    {t('orders:acceptance.timeline')}
                  </Badge>
                ) : (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    <OrderStatusBadge status={e.status} />
                    {e.event === 'PAID_CONFIRMED' ? (
                      <Text variant="caption" weight="bold" color={colors.successText}>
                        {t('portal:detail.paidConfirmed')}
                      </Text>
                    ) : null}
                  </View>
                )}
                <Text variant="caption" color={colors.textMuted}>
                  {by(e)} · {formatDateTime(e.at, lang)}
                </Text>
                {e.reason ? (
                  <Text variant="caption" color={colors.textSecondary}>
                    {`${t('orders:fields.reason')}: ${e.reason}`}
                  </Text>
                ) : null}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function Actions({
  order,
  onCancel,
  onDelete,
}: {
  order: DemoOrder;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation(['orders', 'portal', 'errors']);
  const can = actionsOf(order);
  const submitDraft = useOrders((s) => s.submitDraft);
  const cart = useCart();
  const change = () => {
    cart.load(
      { cycle: order.cycleCode, date: order.deliveryDate },
      Object.fromEntries(order.lines.map((l) => [l.productId, l.quantity])),
      { orderId: order.id, orderNumber: order.orderNumber },
    );
    router.push({ pathname: '/orders/new', params: { edit: String(order.id) } });
  };
  const repeat = () => {
    // The delivery is chosen again; only the products carry over.
    useCart.setState({
      slot: null,
      editing: null,
      lines: Object.fromEntries(order.lines.map((l) => [l.productId, l.quantity])),
    });
    router.push('/orders/new');
  };
  return (
    <View style={{ gap: 10 }}>
      {can.submit ? (
        <Button
          icon="send"
          title={t('orders:action.SUBMIT')}
          onPress={async () => {
            const r = await submitDraft(order.id);
            if ('error' in r) return;
            router.replace(placedHref(order.id));
          }}
        />
      ) : null}
      {can.modify ? (
        <Button
          variant={can.submit ? 'secondary' : 'primary'}
          icon="create-outline"
          title={t('orders:action.MODIFY')}
          onPress={change}
        />
      ) : null}
      {order.status !== 'DRAFT' ? (
        <Button
          variant="secondary"
          icon="repeat"
          title={t('portal:detail.repeat')}
          onPress={repeat}
        />
      ) : null}
      {can.cancel ? (
        <Button
          variant="ghost"
          icon="close-circle-outline"
          title={t('orders:action.CANCEL')}
          onPress={onCancel}
        />
      ) : null}
      {can.deleteDraft ? (
        <Button
          variant="ghost"
          icon="trash-outline"
          title={t('orders:action.DELETE_DRAFT')}
          onPress={onDelete}
        />
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------

function CancelSheet({
  order,
  visible,
  onClose,
}: {
  order: DemoOrder;
  visible: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation(['portal', 'orders', 'common']);
  const cancel = useOrders((s) => s.cancel);
  const [reason, setReason] = useState('');
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={t('portal:detail.cancelTitle', { number: order.orderNumber ?? '' })}
      subtitle={t('portal:detail.cancelBody')}
    >
      <View style={{ gap: 6 }}>
        <Text variant="label">{t('portal:detail.cancelReason')}</Text>
        <TextInput
          value={reason}
          onChangeText={setReason}
          multiline
          maxLength={255}
          style={{
            minHeight: 80,
            padding: 12,
            borderRadius: radii.md,
            borderWidth: 1,
            borderColor: colors.borderInput,
            color: colors.text,
            textAlignVertical: 'top',
            fontSize: 15,
          }}
        />
      </View>
      <Button
        variant="danger"
        title={t('orders:action.CANCEL')}
        onPress={async () => {
          await cancel(order.id, reason.trim() || null);
          setReason('');
          onClose();
        }}
      />
      <Button variant="ghost" title={t('common:actions.back')} onPress={onClose} />
    </Sheet>
  );
}

function DeleteSheet({
  order,
  visible,
  onClose,
}: {
  order: DemoOrder;
  visible: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation(['portal', 'orders', 'common']);
  const remove = useOrders((s) => s.deleteDraft);
  return (
    <Sheet visible={visible} onClose={onClose} title={t('portal:detail.deleteTitle')}>
      <Button
        variant="danger"
        title={t('orders:action.DELETE_DRAFT')}
        onPress={() => {
          onClose();
          router.replace('/orders');
          void remove(order.id);
        }}
      />
      <Button variant="ghost" title={t('common:actions.back')} onPress={onClose} />
    </Sheet>
  );
}

function AcceptSheet({
  order,
  visible,
  onClose,
}: {
  order: DemoOrder;
  visible: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation(['orders', 'common']);
  const accept = useOrders((s) => s.accept);
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={t('orders:acceptance.confirmTitle', { number: order.orderNumber ?? '' })}
      subtitle={t('orders:acceptance.confirmBody')}
    >
      <Button
        icon="checkmark"
        title={t('orders:acceptance.accept')}
        onPress={async () => {
          await accept(order.id);
          onClose();
        }}
      />
      <Button variant="ghost" title={t('common:actions.back')} onPress={onClose} />
    </Sheet>
  );
}

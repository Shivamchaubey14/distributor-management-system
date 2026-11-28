/**
 * Pay the dairy, as the web "Make the payment" window (DEC-041): the amount,
 * the business's UPI QR, the three steps and the reference to quote. Until a
 * payment provider confirms payments by itself (DEC-043), the demo button
 * stands in for the provider; the receipt then shows. Used for one order
 * (PaySheet) and for the whole account (PaymentSheet with the account amount).
 */
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, View } from 'react-native';
import { formatMoney } from '@dms/i18n';
import { Sheet } from '@/components/sheet';
import { Button, Text } from '@/components/ui';
import { orderHref, paymentOf, useOrders } from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { announce } from '@/lib/events';
import { colors, radii } from '@/theme';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro bundles images through require.
const QR = require('../../../assets/brand/upi-qr.jpg');

export function PaymentSheet({
  visible,
  onClose,
  amount,
  reference,
  forLabel,
  paidLine,
  onPaid,
}: {
  visible: boolean;
  onClose: () => void;
  /** Rupees to pay, "1234.50". */
  amount: string;
  /** What to write in the payment note. */
  reference: string;
  /** The line under the amount ("For order …", "Towards your account"). */
  forLabel: string;
  /** The receipt's line once paid. */
  paidLine: string;
  /** The provider has confirmed: record the payment. */
  onPaid: () => void;
}) {
  const { t } = useTranslation(['accounts', 'orders']);
  const lang = useLang();
  const [state, setState] = useState<'pay' | 'waiting' | 'paid'>('pay');
  const [paidAmount, setPaidAmount] = useState('0.00');
  useEffect(() => {
    if (visible) setState('pay');
  }, [visible]);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={state === 'paid' ? t('pay.receivedTitle') : t('pay.title')}
      subtitle={state === 'paid' ? t('pay.receivedHint') : t('pay.hint')}
    >
      {state === 'paid' ? (
        <View style={{ alignItems: 'center', gap: 12 }}>
          <View
            style={{
              width: 72,
              height: 72,
              borderRadius: 36,
              backgroundColor: colors.successSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="checkmark-circle" size={44} color={colors.success} />
          </View>
          <Text variant="display" weight="bold">
            {formatMoney(paidAmount, lang)}
          </Text>
          <Text weight="semibold" color={colors.successText} align="center">
            {paidLine}
          </Text>
          <Text color={colors.textMuted} align="center">
            {t('pay.accountUpdated')}
          </Text>
          <Button title={t('pay.done')} onPress={onClose} style={{ alignSelf: 'stretch' }} />
        </View>
      ) : (
        <>
          <View
            style={{
              alignItems: 'center',
              gap: 4,
              padding: 14,
              borderRadius: radii.lg + 4,
              backgroundColor: colors.primarySoft,
            }}
          >
            <Text variant="label" color={colors.textMuted}>
              {t('pay.amount')}
            </Text>
            <Text variant="display" weight="bold" color={colors.primaryText}>
              {formatMoney(amount, lang)}
            </Text>
            <Text variant="caption" color={colors.textMuted}>
              {forLabel}
            </Text>
          </View>
          <View style={{ alignItems: 'center' }}>
            <View
              style={{
                padding: 10,
                borderRadius: radii.lg,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.border,
              }}
            >
              <Image
                source={QR}
                accessibilityLabel={t('pay.qrAlt', { amount: formatMoney(amount, lang) })}
                style={{ width: 200, height: 200 }}
                resizeMode="contain"
              />
            </View>
          </View>
          {[
            t('pay.step1'),
            t('pay.step2', { amount: formatMoney(amount, lang) }),
            `${t('pay.step3')} ${reference}`,
          ].map((text, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
              <View
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 12,
                  backgroundColor: colors.primary,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text variant="caption" weight="bold" color={colors.textOnPrimary}>
                  {i + 1}
                </Text>
              </View>
              <Text style={{ flex: 1 }}>{text}</Text>
            </View>
          ))}
          {state === 'waiting' ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                padding: 12,
                borderRadius: radii.md,
                backgroundColor: colors.infoSoft,
              }}
            >
              <Ionicons name="hourglass-outline" size={18} color={colors.infoText} />
              <View style={{ flex: 1 }}>
                <Text weight="bold" color={colors.infoText}>
                  {t('pay.waiting')}
                </Text>
                <Text variant="caption" color={colors.infoText}>
                  {t('pay.waitingHint')}
                </Text>
              </View>
            </View>
          ) : null}
          <Button
            title={t('pay.simulate')}
            icon="flash-outline"
            variant="secondary"
            onPress={() => {
              setState('waiting');
              setTimeout(() => {
                setPaidAmount(amount);
                onPaid();
                setState('paid');
              }, 900);
            }}
            loading={state === 'waiting'}
          />
          <Button variant="ghost" title={t('pay.later')} onPress={onClose} />
          <Text variant="caption" color={colors.textMuted} align="center">
            {t('pay.afterwards')}
          </Text>
        </>
      )}
    </Sheet>
  );
}

/** Pay what is left on one order. */
export function PaySheet({
  orderId,
  visible,
  onClose,
}: {
  orderId: number;
  visible: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation('accounts');
  const order = useOrders((s) => s.orders.find((o) => o.id === orderId));
  const pay = useOrders((s) => s.pay);
  // Keep the amount while the receipt shows (the order is paid by then).
  const [paidAmount, setPaidAmount] = useState<string | null>(null);
  useEffect(() => {
    if (visible) setPaidAmount(null);
  }, [visible]);
  if (!order) return null;
  const payment = paymentOf(order);
  const left = payment ? (Number(payment.due) - Number(payment.paid)).toFixed(2) : '0.00';
  const reference = order.orderNumber ?? '';
  return (
    <PaymentSheet
      visible={visible}
      onClose={onClose}
      amount={paidAmount ?? left}
      reference={reference}
      forLabel={`${t('pay.forOrder')} ${reference}`}
      paidLine={t('pay.orderPaid', { number: reference })}
      onPaid={() => {
        setPaidAmount(left);
        pay(order.id);
        announce(
          'PAYMENT',
          'paid',
          { en: { amount: formatMoney(left, 'en') }, hi: { amount: formatMoney(left, 'hi') } },
          orderHref(order.id),
        );
      }}
    />
  );
}

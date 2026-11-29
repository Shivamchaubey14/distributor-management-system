import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useMemo, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { fromPaise } from '@dms/domain';
import { formatBusinessDate, formatMoney } from '@dms/i18n';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { PaymentSheet } from '@/components/orders/pay-sheet';
import { ScreenHeader } from '@/components/screen-header';
import { toast } from '@/components/toast';
import { Button, Text } from '@/components/ui';
import {
  buildAccount,
  buildStatement,
  orderHref,
  useOrders,
  type StatementEntry,
} from '@/lib/demo-orders';
import { BUSINESS } from '@/lib/demo-profile';
import { useLang } from '@/lib/i18n';
import { announce } from '@/lib/events';
import { colors, radii, shadows } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];
const PAGE = 20;

/**
 * My account (FR-ACC, as the web portal): what is outstanding with Pay now,
 * billed, short-supply credit and paid, then the running statement, newest
 * first, each line opening its order.
 */
export default function AccountScreen() {
  const { t } = useTranslation(['accounts', 'mobile']);
  const lang = useLang();
  const orders = useOrders((s) => s.orders);
  const accountPayments = useOrders((s) => s.accountPayments);
  const payAccount = useOrders((s) => s.payAccount);
  const totals = buildAccount(orders, accountPayments);
  const statement = useMemo(
    () => buildStatement(orders, accountPayments, new Date()).reverse(),
    [orders, accountPayments],
  );
  const [shown, setShown] = useState(PAGE);
  // pay=1: opened from the assistant's Pay button (DEC-074), the payment sheet opens at once.
  const { pay } = useLocalSearchParams<{ pay?: string }>();
  const [paying, setPaying] = useState(pay === '1' && Number(totals.outstanding) > 0);
  const [payAmount, setPayAmount] = useState(pay === '1' ? totals.outstanding : '0.00');
  const owed = Number(totals.outstanding);
  const advance = owed < 0;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title={t('accounts:title')} fallback={'/more' as Href} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }}>
        <Reveal index={0}>
          <LinearGradient
            colors={[colors.primaryAccent, colors.primary, colors.primaryActive]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[
              { borderRadius: radii.lg + 10, padding: 20, gap: 12, overflow: 'hidden' },
              shadows.md,
            ]}
          >
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                right: -50,
                top: -60,
                width: 180,
                height: 180,
                borderRadius: 90,
                backgroundColor: 'rgba(255,255,255,0.12)',
              }}
            />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="wallet-outline" size={18} color={colors.textOnPrimary} />
              <Text weight="semibold" color="rgba(255,255,255,0.92)">
                {advance ? t('accounts:totals.advance') : t('accounts:totals.outstanding')}
              </Text>
            </View>
            <Text variant="display" weight="bold" color={colors.textOnPrimary} singleLine>
              {formatMoney(Math.abs(owed).toFixed(2), lang)}
            </Text>
            {owed > 0 ? (
              <PressableScale
                onPress={() => {
                  setPayAmount(totals.outstanding);
                  setPaying(true);
                }}
                accessibilityLabel={t('mobile:account.payNow')}
                style={{ alignSelf: 'flex-start' }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingHorizontal: 16,
                    height: 44,
                    borderRadius: 22,
                    backgroundColor: colors.surface,
                  }}
                >
                  <Ionicons name="qr-code-outline" size={18} color={colors.primary} />
                  <Text weight="bold" color={colors.primaryText} singleLine>
                    {t('mobile:account.payNow')}
                  </Text>
                </View>
              </PressableScale>
            ) : (
              <Text color="rgba(255,255,255,0.9)">{t('mobile:account.nothingDue')}</Text>
            )}
          </LinearGradient>
        </Reveal>

        <Reveal index={1}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Total
              label={t('accounts:totals.billed')}
              hint={t('accounts:totalsHint.billed')}
              value={totals.billed}
            />
            <Total
              label={t('accounts:totals.credit')}
              hint={t('accounts:totalsHint.credit')}
              value={totals.credit}
            />
            <Total
              label={t('accounts:totals.paid')}
              hint={t('accounts:totalsHint.paid')}
              value={totals.paid}
            />
          </View>
        </Reveal>

        <Reveal index={2} style={{ gap: 10 }}>
          <Text variant="heading" weight="bold" style={{ paddingHorizontal: 4 }}>
            {t('accounts:statement')}
          </Text>
          <GroupedList>
            {statement.slice(0, shown).map((e, i) => (
              <EntryRow key={`${e.kind}-${e.date}-${i}`} entry={e} />
            ))}
          </GroupedList>
          {statement.length > shown ? (
            <Button
              variant="secondary"
              title={t('notifications:older')}
              onPress={() => setShown((n) => n + PAGE)}
            />
          ) : null}
        </Reveal>
      </ScrollView>

      <PaymentSheet
        visible={paying}
        onClose={() => setPaying(false)}
        amount={payAmount}
        reference={BUSINESS.code}
        forLabel={t('mobile:account.forAccount')}
        paidLine={t('mobile:account.paidToast', { amount: formatMoney(payAmount, lang) })}
        onPaid={async () => {
          const paid = await payAccount();
          announce(
            'PAYMENT',
            'paid',
            { en: { amount: formatMoney(paid, 'en') }, hi: { amount: formatMoney(paid, 'hi') } },
            '/account' as Href,
          );
          toast(t('mobile:account.paidToast', { amount: formatMoney(paid, lang) }));
        }}
      />
    </View>
  );
}

function Total({ label, hint, value }: { label: string; hint: string; value: string }) {
  const lang = useLang();
  return (
    <View
      accessibilityLabel={`${label}: ${formatMoney(value, lang)}. ${hint}`}
      style={[
        {
          flex: 1,
          gap: 4,
          padding: 12,
          borderRadius: radii.lg + 4,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.borderSubtle,
        },
        shadows.sm,
      ]}
    >
      <Text variant="caption" color={colors.textMuted} numberOfLines={2}>
        {label}
      </Text>
      <Text weight="bold" singleLine>
        {formatMoney(value, lang, { compact: true })}
      </Text>
    </View>
  );
}

const LOOK: Record<StatementEntry['kind'], { icon: IconName; color: string; bg: string }> = {
  BROUGHT_FORWARD: {
    icon: 'archive-outline',
    color: colors.textSecondary,
    bg: colors.surfaceHover,
  },
  BILL: { icon: 'receipt-outline', color: colors.primary, bg: colors.primarySoft },
  CREDIT: { icon: 'return-down-back-outline', color: colors.info, bg: colors.infoSoft },
  PAYMENT: { icon: 'checkmark-circle-outline', color: colors.success, bg: colors.successSoft },
};

function EntryRow({ entry: e }: { entry: StatementEntry }) {
  const { t } = useTranslation(['accounts', 'mobile']);
  const lang = useLang();
  const look = LOOK[e.kind];
  const order = e.kind === 'BROUGHT_FORWARD' ? null : e.order;
  const text =
    e.kind === 'BROUGHT_FORWARD'
      ? t('mobile:account.broughtForward')
      : e.kind === 'BILL'
        ? t('accounts:entry.bill', { number: e.order.orderNumber })
        : e.kind === 'CREDIT'
          ? t('accounts:entry.credit', { count: e.shortUnits, number: e.order.orderNumber })
          : t('accounts:entry.payment', { mode: t(`accounts:mode.${e.mode}`) });
  const minus = e.kind === 'CREDIT' || e.kind === 'PAYMENT';
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 12,
          backgroundColor: look.bg,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name={look.icon} size={20} color={look.color} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text weight="semibold" numberOfLines={2}>
          {text}
        </Text>
        <Text variant="caption" color={colors.textMuted}>
          {formatBusinessDate(e.date, lang)}
          {e.kind === 'PAYMENT' && e.order?.orderNumber ? ` · ${e.order.orderNumber}` : ''}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text weight="bold" color={minus ? colors.successText : colors.text}>
          {minus ? '−' : ''}
          {formatMoney(fromPaise(e.amount), lang)}
        </Text>
        <Text variant="caption" color={colors.textMuted}>
          {formatMoney(fromPaise(e.balance), lang)}
        </Text>
      </View>
    </View>
  );
  return order ? (
    <PressableScale onPress={() => router.push(orderHref(order.id))} accessibilityLabel={text}>
      {body}
    </PressableScale>
  ) : (
    body
  );
}

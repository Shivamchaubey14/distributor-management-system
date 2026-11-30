import { useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import {
  addDays,
  businessDateOf,
  fromPaise,
  PAYMENT_MODES,
  toPaise,
  type PaymentMode,
} from '@dms/domain';
import { formatBusinessDate, formatMoney } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { liveRecordPayment } from '@/lib/staff/live-staff';
import { GroupedList } from '@/components/home/list';
import { Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { InfoRow } from '@/components/staff/admin';
import { Chip, Kpi, SectionTitle } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Field, Text } from '@/components/ui';
import type { StatementEntry } from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { recordPayment, useAccounts, useStatement } from '@/lib/staff/accounts';
import { useDistributors } from '@/lib/staff/dairy';
import { colors } from '@/theme';

const AMOUNT = /^\d{1,7}(\.\d{1,2})?$/;

/**
 * One distributor's account (as the web admin's account page): the totals,
 * the running statement newest first, and Record payment for money received
 * outside the app.
 */
export default function StaffAccountScreen() {
  const { t } = useTranslation(['accounts', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const { id } = useLocalSearchParams<{ id: string }>();
  const did = Number(id);
  const d = useDistributors().find((x) => x.id === did);
  const a = useAccounts().get(did);
  const statement = useStatement(did);
  const [paying, setPaying] = useState(false);

  if (!d || !a || d.routeId === null || !staff.inScope(d.routeId))
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader title={t('accounts:adminTitle')} fallback={'/accounts' as Href} />
        <Text color={colors.textMuted} align="center" style={{ marginTop: 40 }}>
          {t('mobile:manage.notOnYourRoutes')}
        </Text>
      </View>
    );

  const out = toPaise(a.totals.outstanding);
  const money = (v: string) => formatMoney(v, lang);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={d.firmName}
        subtitle={d.code ?? undefined}
        fallback={'/accounts' as Href}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 40 }}>
        <Reveal index={0} style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            <Kpi
              wide
              icon="wallet"
              tone={out > 0 ? 'danger' : 'success'}
              label={out > 0 ? t('accounts:totals.outstanding') : t('accounts:totals.advance')}
              value={money(fromPaise(Math.abs(out)))}
              hint={
                a.lastPayment
                  ? t('mobile:manage.lastPaid', { date: formatBusinessDate(a.lastPayment, lang) })
                  : t('accounts:never')
              }
            />
            <Kpi
              icon="receipt"
              tone="info"
              label={t('accounts:totals.billed')}
              value={money(a.totals.billed)}
            />
            <Kpi
              icon="checkmark-circle"
              tone="success"
              label={t('accounts:totals.paid')}
              value={money(a.totals.paid)}
            />
            <Kpi
              wide
              icon="remove-circle"
              tone="brand"
              label={t('accounts:totals.credit')}
              value={money(a.totals.credit)}
            />
          </View>
          {staff.can('accounts.payments.record') ? (
            <Button
              icon="cash-outline"
              title={t('accounts:record')}
              onPress={() => setPaying(true)}
            />
          ) : null}
        </Reveal>

        <Reveal index={1} style={{ gap: 10 }}>
          <SectionTitle>{t('accounts:statement')}</SectionTitle>
          <GroupedList>
            {[...statement].reverse().map((e, i) => (
              <Entry key={i} e={e} />
            ))}
          </GroupedList>
        </Reveal>
      </ScrollView>

      <PaymentSheet
        visible={paying}
        name={d.firmName}
        outstanding={a.totals.outstanding}
        onClose={() => setPaying(false)}
        onSave={async (input) => {
          const e = LIVE
            ? await liveRecordPayment(did, input)
            : recordPayment(did, input, staff.name);
          if (e) return e;
          setPaying(false);
          toast(t('accounts:payment.saved', { amount: money(input.amount) }));
          return null;
        }}
      />
    </View>
  );
}

function Entry({ e }: { e: StatementEntry }) {
  const { t } = useTranslation(['accounts', 'mobile']);
  const lang = useLang();
  const minus = e.kind === 'CREDIT' || e.kind === 'PAYMENT';
  const text =
    e.kind === 'BROUGHT_FORWARD'
      ? t('mobile:account.broughtForward')
      : e.kind === 'BILL'
        ? t('accounts:entry.bill', { number: e.order.orderNumber })
        : e.kind === 'CREDIT'
          ? t('accounts:entry.credit', { count: e.shortUnits, number: e.order.orderNumber })
          : t('accounts:entry.payment', { mode: t(`accounts:mode.${e.mode}`) });
  const extra =
    e.kind === 'PAYMENT'
      ? [
          e.reference ? t('accounts:entry.reference', { reference: e.reference }) : null,
          e.recordedBy ? t('accounts:entry.recordedBy', { name: e.recordedBy }) : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : '';
  return (
    <InfoRow
      label={`${formatBusinessDate(e.date, lang)}${extra ? ` · ${extra}` : ''}`}
      value={text}
      right={
        <View style={{ alignItems: 'flex-end' }}>
          <Text weight="bold" color={minus ? colors.successText : colors.text}>
            {minus ? '− ' : ''}
            {formatMoney(fromPaise(e.amount), lang)}
          </Text>
          <Text variant="caption" color={colors.textMuted}>
            {formatMoney(fromPaise(e.balance), lang)}
          </Text>
        </View>
      }
    />
  );
}

function PaymentSheet({
  visible,
  name,
  outstanding,
  onClose,
  onSave,
}: {
  visible: boolean;
  name: string;
  outstanding: string;
  onClose: () => void;
  onSave: (input: {
    amount: string;
    mode: PaymentMode;
    date: string;
    reference: string | null;
  }) => string | null | Promise<string | null>;
}) {
  const { t } = useTranslation(['accounts', 'mobile', 'common']);
  const lang = useLang();
  const today = businessDateOf(new Date());
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<PaymentMode>('CASH');
  const [back, setBack] = useState(0);
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setAmount('');
    setReference('');
    setBack(0);
    setError(null);
    onClose();
  };
  return (
    <Sheet
      visible={visible}
      onClose={close}
      title={t('accounts:payment.title', { name })}
      subtitle={`${t('accounts:totals.outstanding')}: ${formatMoney(outstanding, lang)}`}
    >
      <Field
        label={t('accounts:payment.amount')}
        required
        value={amount}
        onChangeText={(v) => {
          setAmount(v.replace(/[^\d.]/g, ''));
          setError(null);
        }}
        keyboardType="decimal-pad"
        prefix="₹"
        error={error}
      />
      <Text variant="label">{t('accounts:payment.mode')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {PAYMENT_MODES.map((m) => (
          <Chip
            key={m}
            label={t(`accounts:mode.${m}`)}
            on={mode === m}
            onPress={() => setMode(m)}
          />
        ))}
      </View>
      <Text variant="label">{t('accounts:payment.date')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {[0, 1, 2, 3].map((n) => (
          <Chip
            key={n}
            label={n === 0 ? t('mobile:staff.today') : formatBusinessDate(addDays(today, -n), lang)}
            on={back === n}
            onPress={() => setBack(n)}
          />
        ))}
      </View>
      {mode !== 'CASH' ? (
        <Field
          label={t('accounts:payment.reference')}
          value={reference}
          onChangeText={setReference}
          autoCapitalize="characters"
          maxLength={40}
        />
      ) : null}
      <Button
        icon="checkmark"
        title={t('accounts:record')}
        onPress={async () => {
          if (!AMOUNT.test(amount) || toPaise(amount) <= 0)
            return setError(t('mobile:manage.badAmount'));
          const e = await onSave({
            amount,
            mode,
            date: addDays(today, -back),
            reference: reference || null,
          });
          // The demo's own checks are about the amount; the API's refusals have their own text.
          if (e)
            setError(
              e === 'AMOUNT' || e === 'FUTURE_DATE'
                ? t('mobile:manage.badAmount')
                : t(`errors:${e}`),
            );
          else {
            setAmount('');
            setReference('');
            setBack(0);
          }
        }}
      />
      <Button variant="ghost" title={t('common:actions.cancel')} onPress={close} />
    </Sheet>
  );
}

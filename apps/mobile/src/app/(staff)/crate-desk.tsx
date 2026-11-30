import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { formatBusinessDate, formatNumber, localized } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { liveDeskMove, liveVerifyReturn } from '@/lib/staff/live-staff';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { Stepper } from '@/components/orders/quantity';
import { ShopAvatar } from '@/components/retailers/parts';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { ButtonRow, EmptyState, SearchBox } from '@/components/staff/admin';
import { Chip } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Dropdown, Segmented, Text } from '@/components/ui';
import { useRetailers, type CrateMove } from '@/lib/demo-retailers';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { GOVIND, routeOf, useDistributors } from '@/lib/staff/dairy';
import {
  heldBy,
  recordDeskMove,
  useCratesHeld,
  useReturnsToVerify,
  type DairyKind,
} from '@/lib/staff/crates';
import { colors, radii } from '@/theme';

type Tab = 'VERIFY' | 'BALANCES';

/**
 * The crate desk (as the web admin's Crates): returns from shops to check,
 * what each distributor holds, and crates sent, brought back or adjusted.
 */
export default function StaffCrateDeskScreen() {
  const { t } = useTranslation(['crates', 'mobile', 'common', 'parties']);
  const lang = useLang();
  const staff = useStaff();
  const distributors = useDistributors();
  const held = useCratesHeld();
  const toVerify = useReturnsToVerify();
  const shops = useRetailers((s) => s.retailers);
  const canVerify = staff.can('crates.verify');
  const [tab, setTab] = useState<Tab>(canVerify ? 'VERIFY' : 'BALANCES');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<CrateMove | null>(null);
  const [recording, setRecording] = useState(false);
  const needle = q.trim().toLowerCase();

  // Returns are only Govind Kumar's in the demo, so they need his route.
  const verifyList = staff.inScope(1) ? toVerify : [];
  const rows = useMemo(
    () =>
      distributors
        .filter((d) => d.status === 'ACTIVE' && d.routeId !== null && staff.inScope(d.routeId))
        .filter(
          (d) =>
            !needle ||
            d.firmName.toLowerCase().includes(needle) ||
            (d.code ?? '').toLowerCase().includes(needle),
        )
        .map((d) => ({ d, n: heldBy(held, d.id) }))
        .sort((a, b) => b.n - a.n),
    [distributors, staff, held, needle],
  );
  const total = rows.reduce((s, r) => s + r.n, 0);
  const shopName = (id: number | null) => shops.find((s) => s.id === id)?.shopName ?? '';
  const canRecord = staff.can('crates.dairy') || staff.can('crates.adjust');

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('crates:admin.title')}
        subtitle={t('mobile:manage.cratesSub')}
        fallback={'/staff-more' as Href}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        {canRecord ? (
          <Button
            icon="add-circle-outline"
            title={t('mobile:manage.recordCrates')}
            onPress={() => setRecording(true)}
          />
        ) : null}
        {canVerify ? (
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'VERIFY', label: t('mobile:manage.toVerify', { count: verifyList.length }) },
              { value: 'BALANCES', label: t('crates:admin.tabs.balances') },
            ]}
          />
        ) : null}

        {tab === 'VERIFY' ? (
          verifyList.length === 0 ? (
            <EmptyState icon="checkmark-done-outline" title={t('mobile:manage.nothingToVerify')} />
          ) : (
            <Reveal index={0} style={{ gap: 8 }}>
              <Text variant="caption" color={colors.textMuted} style={{ paddingHorizontal: 4 }}>
                {t('mobile:manage.verifyHint')}
              </Text>
              <GroupedList>
                {verifyList.map((m) => (
                  <PressableScale
                    key={m.id}
                    onPress={() => setOpen(m)}
                    accessibilityLabel={`${m.number} ${shopName(m.retailerId)}`}
                  >
                    <View
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
                    >
                      <ShopAvatar name={shopName(m.retailerId)} size={42} />
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text weight="bold" numberOfLines={1}>
                          {shopName(m.retailerId)}
                        </Text>
                        <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                          {m.number} · {formatBusinessDate(m.date, lang)} · Govind Kumar Traders
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text variant="subheading" weight="bold">
                          {formatNumber(m.quantity, lang)}
                        </Text>
                        <Text variant="caption" color={colors.textMuted}>
                          {t('mobile:manage.crates')}
                        </Text>
                      </View>
                    </View>
                  </PressableScale>
                ))}
              </GroupedList>
            </Reveal>
          )
        ) : (
          <Reveal index={0} style={{ gap: 10 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                padding: 16,
                borderRadius: radii.lg + 4,
                backgroundColor: colors.primarySoft,
              }}
            >
              <Ionicons name="cube" size={26} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text variant="caption" weight="semibold" color={colors.textSecondary}>
                  {t('mobile:manage.cratesOut')}
                </Text>
                <Text variant="title" weight="bold">
                  {formatNumber(total, lang)}
                </Text>
              </View>
            </View>
            <SearchBox value={q} onChange={setQ} placeholder={t('crates:balances.search')} />
            <GroupedList>
              {rows.map(({ d, n }) => {
                const r = d.routeId ? routeOf(d.routeId) : undefined;
                return (
                  <Pressable
                    key={d.id}
                    accessibilityRole="button"
                    onPress={() =>
                      staff.can('distributors.view')
                        ? router.push(`/distributors/${d.id}` as Href)
                        : undefined
                    }
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      padding: 14,
                      backgroundColor: pressed ? colors.surfaceHover : undefined,
                    })}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text weight="bold" numberOfLines={1}>
                        {d.firmName}
                      </Text>
                      <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                        {d.code} · {r ? localized(r.nameEn, r.nameHi, lang) : ''}
                      </Text>
                    </View>
                    <Text
                      variant="subheading"
                      weight="bold"
                      color={n < 0 ? colors.dangerText : colors.text}
                    >
                      {formatNumber(n, lang)}
                    </Text>
                  </Pressable>
                );
              })}
            </GroupedList>
          </Reveal>
        )}
      </ScrollView>

      <VerifySheet
        move={open}
        shop={shopName(open?.retailerId ?? null)}
        onClose={() => setOpen(null)}
      />
      <RecordSheet visible={recording} onClose={() => setRecording(false)} />
    </View>
  );
}

function VerifySheet({
  move,
  shop,
  onClose,
}: {
  move: CrateMove | null;
  shop: string;
  onClose: () => void;
}) {
  const { t } = useTranslation(['crates', 'mobile', 'common']);
  const verify = useRetailers((s) => s.verifyCrates);
  const [counted, setCounted] = useState(0);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState(false);
  const [last, setLast] = useState<number | null>(null);
  if (move && last !== move.id) {
    setLast(move.id);
    setCounted(move.quantity);
    setRemarks('');
    setError(false);
  }
  if (!move) return null;
  const corrected = counted !== move.quantity;
  const decide = async (decision: 'VERIFIED' | 'REJECTED') => {
    if ((decision === 'REJECTED' || corrected) && !remarks.trim()) return setError(true);
    const done = LIVE
      ? await liveVerifyReturn(move, decision, counted, remarks)
      : verify(move.id, decision, counted, remarks);
    if (!done) {
      if (LIVE) toast(t('errors:INTERNAL_ERROR'), 'error');
      return;
    }
    toast(
      decision === 'VERIFIED'
        ? t('crates:verify.verified', { number: move.number })
        : t('crates:verify.rejected', { number: move.number }),
    );
    onClose();
  };
  const name = t('crates:record.crates');
  return (
    <Sheet
      visible={!!move}
      onClose={onClose}
      title={t('crates:verify.title', { number: move.number })}
      subtitle={t('crates:verify.hint', { shop, distributor: 'Govind Kumar Traders' })}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <View style={{ flex: 1 }}>
          <Text weight="bold">{t('mobile:manage.counted')}</Text>
          <Text variant="caption" color={colors.textMuted}>
            {t('crates:verify.recorded', { count: move.quantity })}
          </Text>
        </View>
        <Stepper
          value={counted}
          onChange={setCounted}
          labels={{
            increase: t('crates:lines.increase', { name }),
            decrease: t('crates:lines.decrease', { name }),
            quantity: t('crates:verify.counted', { name }),
          }}
        />
      </View>
      <Text variant="label">{t('crates:verify.remarks')}</Text>
      <TextInput
        value={remarks}
        onChangeText={(v) => {
          setRemarks(v);
          setError(false);
        }}
        multiline
        maxLength={255}
        accessibilityLabel={t('crates:verify.remarks')}
        style={{
          minHeight: 70,
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: error ? colors.danger : colors.borderInput,
          backgroundColor: colors.surface,
          padding: 12,
          color: colors.text,
          fontSize: 15,
          textAlignVertical: 'top',
        }}
      />
      {error || corrected ? (
        <Text variant="caption" color={error ? colors.dangerText : colors.orangeText}>
          {error ? t('crates:verify.reasonNeeded') : t('crates:verify.correctedHint')}
        </Text>
      ) : null}
      <ButtonRow>
        <Button
          variant="secondary"
          icon="close"
          title={t('crates:verify.reject')}
          onPress={() => decide('REJECTED')}
        />
        <Button
          icon="checkmark"
          title={t('crates:verify.verify')}
          onPress={() => decide('VERIFIED')}
        />
      </ButtonRow>
    </Sheet>
  );
}

function RecordSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t } = useTranslation(['crates', 'mobile', 'common', 'parties']);
  const staff = useStaff();
  const distributors = useDistributors();
  const held = useCratesHeld();
  const kinds: DairyKind[] = [
    ...(staff.can('crates.dairy') ? (['DAIRY_ISSUE', 'DAIRY_RETURN'] as const) : []),
    ...(staff.can('crates.adjust') ? (['ADJUSTMENT'] as const) : []),
  ];
  const [kind, setKind] = useState<DairyKind>(kinds[0] ?? 'DAIRY_ISSUE');
  const [did, setDid] = useState(String(GOVIND));
  const [qty, setQty] = useState(0);
  const [remove, setRemove] = useState(false);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const options = distributors
    .filter((d) => d.status === 'ACTIVE' && d.routeId !== null && staff.inScope(d.routeId))
    .map((d) => ({ value: String(d.id), label: d.firmName }));
  const label = (k: DairyKind) =>
    k === 'DAIRY_ISSUE'
      ? t('mobile:manage.sent')
      : k === 'DAIRY_RETURN'
        ? t('mobile:manage.broughtBack')
        : t('crates:kinds.ADJUSTMENT');
  const name = t('crates:record.crates');
  const now = heldBy(held, Number(did));
  const signed = kind === 'ADJUSTMENT' && remove ? -qty : qty;
  const after = now + (kind === 'DAIRY_RETURN' ? -qty : signed);

  const close = () => {
    setQty(0);
    setNotes('');
    setError(null);
    onClose();
  };
  return (
    <Sheet
      visible={visible}
      onClose={close}
      title={t('mobile:manage.recordCrates')}
      subtitle={t('crates:dairy.hint')}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8 }}
      >
        {kinds.map((k) => (
          <Chip key={k} label={label(k)} on={kind === k} onPress={() => setKind(k)} />
        ))}
      </ScrollView>
      <Dropdown
        label={t('crates:balances.distributor')}
        value={did}
        onChange={setDid}
        options={options}
      />
      {kind === 'ADJUSTMENT' ? (
        <Segmented
          value={remove ? 'REMOVE' : 'ADD'}
          onChange={(v) => setRemove(v === 'REMOVE')}
          options={[
            { value: 'ADD', label: t('mobile:manage.add') },
            { value: 'REMOVE', label: t('mobile:manage.remove') },
          ]}
        />
      ) : null}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <View style={{ flex: 1 }}>
          <Text weight="bold">{t('crates:record.crates')}</Text>
          <Text variant="caption" color={after < 0 ? colors.dangerText : colors.textMuted}>
            {t('mobile:manage.heldAfter', { now, after })}
          </Text>
        </View>
        <Stepper
          value={qty}
          onChange={setQty}
          labels={{
            increase: t('crates:lines.increase', { name }),
            decrease: t('crates:lines.decrease', { name }),
            quantity: t('crates:lines.quantity', { name }),
          }}
        />
      </View>
      <Text variant="label">
        {kind === 'ADJUSTMENT' ? t('crates:adjust.reason') : t('crates:record.notes')}
        {kind === 'ADJUSTMENT' ? (
          <Text variant="label" color={colors.dangerText}>
            {' *'}
          </Text>
        ) : null}
      </Text>
      <TextInput
        value={notes}
        onChangeText={(v) => {
          setNotes(v);
          setError(null);
        }}
        maxLength={255}
        accessibilityLabel={
          kind === 'ADJUSTMENT' ? t('crates:adjust.reason') : t('crates:record.notes')
        }
        style={{
          minHeight: 48,
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: error ? colors.danger : colors.borderInput,
          backgroundColor: colors.surface,
          paddingHorizontal: 12,
          color: colors.text,
          fontSize: 15,
        }}
      />
      {error ? (
        <Text variant="caption" color={colors.dangerText} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <Button
        icon="checkmark"
        title={t('common:actions.save')}
        onPress={async () => {
          if (qty === 0) return setError(t('mobile:manage.enterCrates'));
          if (kind === 'ADJUSTMENT' && !notes.trim())
            return setError(t('mobile:staff.reasonNeeded'));
          let number: string | null;
          if (LIVE) {
            const r = await liveDeskMove(Number(did), kind, signed, notes);
            if ('code' in r) return setError(t(`errors:${r.code}`));
            number = r.number;
          } else number = recordDeskMove(Number(did), kind, signed, notes, staff.name);
          if (!number) return;
          toast(t('crates:dairy.saved', { number }));
          close();
        }}
      />
      <Button variant="ghost" title={t('common:actions.cancel')} onPress={close} />
    </Sheet>
  );
}

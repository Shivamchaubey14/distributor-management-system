import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { localized } from '@dms/i18n';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { EmptyState, SearchBox } from '@/components/staff/admin';
import { Chip } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Field, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useMasters, type CycleRule, type MasterKind, type MasterRow } from '@/lib/masters-live';
import { useStaff } from '@/lib/staff/access';
import { audit } from '@/lib/staff/platform';
import { colors } from '@/theme';

const KINDS: MasterKind[] = ['routes', 'deliveryCycles', 'uom', 'crateTypes', 'documentTypes'];
type Extra = MasterRow['extra'];

/** The kind-specific text fields, as the web's master forms. */
const TEXT_FIELDS: Partial<
  Record<MasterKind, { key: string; label: string; numeric?: boolean }[]>
> = {
  routes: [
    { key: 'depot', label: 'depot' },
    { key: 'city', label: 'city' },
    { key: 'district', label: 'district' },
    { key: 'state', label: 'state' },
  ],
  crateTypes: [
    { key: 'capacity', label: 'capacity', numeric: true },
    { key: 'deposit', label: 'deposit', numeric: true },
  ],
};
const FLAGS: Partial<Record<MasterKind, { key: string; label: string }[]>> = {
  documentTypes: [
    { key: 'mandatory', label: 'mandatory' },
    { key: 'expiry', label: 'hasExpiry' },
  ],
};

/**
 * One master list (as the web admin's Masters): routes, delivery cycles,
 * units, crate types or document types. Add, edit names and fields, and
 * switch records off; for delivery cycles also the cutoff, the delivery days
 * and window, which the distributor app follows at once.
 */
export default function StaffMasterScreen() {
  const { t } = useTranslation(['masters', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const { kind: raw } = useLocalSearchParams<{ kind: string }>();
  const kind = (KINDS.includes(raw as MasterKind) ? raw : 'routes') as MasterKind;
  const rows = useMasters((s) => s.rows[kind]);
  const cycles = useMasters((s) => s.cycles);
  const save = useMasters((s) => s.save);
  const setActive = useMasters((s) => s.setActive);
  const saveCycle = useMasters((s) => s.saveCycle);
  const canManage = staff.can('masters.manage');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<MasterRow | 'new' | null>(null);
  const [code, setCode] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [nameHi, setNameHi] = useState('');
  const [extra, setExtra] = useState<Extra>({});
  const [cycle, setCycle] = useState<CycleRule | null>(null);
  const [error, setError] = useState<string | null>(null);
  const needle = q.trim().toLowerCase();
  const list = rows.filter(
    (r) =>
      !needle || r.code.toLowerCase().includes(needle) || r.nameEn.toLowerCase().includes(needle),
  );
  const current = open && open !== 'new' ? rows.find((r) => r.id === open.id) : undefined;

  const edit = (r: MasterRow | 'new') => {
    setOpen(r);
    setCode(r === 'new' ? '' : r.code);
    setNameEn(r === 'new' ? '' : r.nameEn);
    setNameHi(r === 'new' ? '' : (r.nameHi ?? ''));
    setExtra(r === 'new' ? {} : { ...r.extra });
    setCycle(
      r !== 'new' && kind === 'deliveryCycles'
        ? (cycles.find((c) => c.code === r.code) ?? null)
        : null,
    );
    setError(null);
  };

  const summary = (r: MasterRow) => {
    if (kind === 'deliveryCycles') {
      const c = cycles.find((x) => x.code === r.code);
      if (!c) return r.code;
      const day = t(`masters:cutoffDay.${Math.abs(c.cutoffDayOffset)}`);
      const days =
        c.activeWeekdays.length === 7
          ? t('masters:weekdays.everyDay')
          : c.activeWeekdays.map((d) => t(`masters:weekdays.short.${d}`)).join(', ');
      return `${t('masters:cutoffSummary', { time: c.cutoffTime, day })} · ${days} · ${c.deliveryWindow}`;
    }
    if (kind === 'routes') return [r.code, r.extra.depot, r.extra.city].filter(Boolean).join(' · ');
    if (kind === 'crateTypes')
      return `${r.code} · ${t('masters:fields.capacity')} ${r.extra.capacity ?? '—'}`;
    if (kind === 'documentTypes')
      return `${r.code} · ${r.extra.mandatory ? t('masters:fields.mandatoryShort') : t('masters:fields.optionalShort')}`;
    return r.code;
  };

  const onSave = async () => {
    const res = await save(kind, { id: current?.id, code, nameEn, nameHi, extra });
    if (typeof res === 'string')
      return setError(
        res === 'CODE_TAKEN'
          ? t('mobile:manage.codeTaken')
          : res === 'CODE'
            ? t('masters:fields.codeHelper')
            : res === 'NAME'
              ? t('mobile:manage.fillRequired')
              : t(`errors:${res as string}` as 'errors:INTERNAL_ERROR'),
      );
    if (cycle) {
      const e = await saveCycle(cycle.code, {
        cutoffTime: cycle.cutoffTime,
        cutoffDayOffset: cycle.cutoffDayOffset,
        activeWeekdays: cycle.activeWeekdays,
        deliveryWindow: cycle.deliveryWindow,
        nameEn,
        nameHi: nameHi || nameEn,
      });
      if (e)
        return setError(
          e === 'TIME'
            ? t('mobile:manage.badTime')
            : e === 'DAYS'
              ? t('mobile:manage.pickDays')
              : t(`errors:${e as string}` as 'errors:INTERNAL_ERROR'),
        );
    }
    audit({
      actor: staff.name,
      action: `${kind}.${current ? 'update' : 'create'}`,
      entityType: kind,
      entityId: res.code,
      before: null,
      after: { nameEn: res.nameEn, ...res.extra, ...(cycle ? { cutoff: cycle.cutoffTime } : {}) },
    });
    toast(t('masters:toast.saved', { name: res.nameEn }));
    setOpen(null);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t(`masters:${kind}.title`)}
        subtitle={t('mobile:manage.recordCount', { count: list.length })}
        fallback={'/staff-more' as Href}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <Text variant="caption" color={colors.textMuted}>
          {t(`masters:${kind}.description`)}
        </Text>
        {canManage && kind !== 'deliveryCycles' ? (
          <Button icon="add" title={t(`masters:${kind}.add`)} onPress={() => edit('new')} />
        ) : null}
        {rows.length > 6 ? (
          <SearchBox value={q} onChange={setQ} placeholder={t('masters:list.searchPlaceholder')} />
        ) : null}
        {list.length === 0 ? (
          <EmptyState icon="list-outline" title={t('mobile:manage.noRecords')} />
        ) : (
          <Reveal index={0}>
            <GroupedList>
              {list.map((r) => (
                <PressableScale
                  key={r.id}
                  onPress={canManage ? () => edit(r) : undefined}
                  accessibilityLabel={r.nameEn}
                >
                  <View
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
                  >
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text weight="bold">{localized(r.nameEn, r.nameHi, lang)}</Text>
                      <Text variant="caption" color={colors.textMuted}>
                        {summary(r)}
                      </Text>
                    </View>
                    <Badge tone={r.isActive ? 'success' : 'neutral'}>
                      {r.isActive ? t('mobile:manage.active') : t('mobile:manage.inactive')}
                    </Badge>
                    {canManage ? (
                      <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                    ) : null}
                  </View>
                </PressableScale>
              ))}
            </GroupedList>
          </Reveal>
        )}
      </ScrollView>

      <Sheet
        visible={open !== null}
        onClose={() => setOpen(null)}
        title={
          open === 'new'
            ? t(`masters:${kind}.add`)
            : t('masters:form.editTitle', { name: current?.nameEn ?? '' })
        }
        subtitle={t('masters:form.requiredHint')}
      >
        <ScrollView
          style={{ maxHeight: 500 }}
          contentContainerStyle={{ gap: 12 }}
          keyboardShouldPersistTaps="handled"
        >
          <Field
            label={t('masters:fields.code')}
            helper={t('masters:fields.codeHelper')}
            required
            autoCapitalize="characters"
            value={code}
            onChangeText={setCode}
            editable={kind !== 'deliveryCycles'}
            maxLength={20}
          />
          <Field
            label={t('masters:fields.nameEn')}
            required
            value={nameEn}
            onChangeText={setNameEn}
            maxLength={80}
          />
          <Field
            label={t('masters:fields.nameHi')}
            helper={t('masters:fields.nameHiHelper')}
            value={nameHi}
            onChangeText={setNameHi}
            maxLength={80}
          />
          {(TEXT_FIELDS[kind] ?? []).map((f) => (
            <Field
              key={f.key}
              label={t(`masters:fields.${f.label}`)}
              keyboardType={f.numeric ? 'decimal-pad' : 'default'}
              value={
                extra[f.key] === null || extra[f.key] === undefined ? '' : String(extra[f.key])
              }
              onChangeText={(v) => setExtra({ ...extra, [f.key]: v || null })}
              maxLength={60}
            />
          ))}
          {(FLAGS[kind] ?? []).map((f) => (
            <View key={f.key} style={{ gap: 6 }}>
              <Text variant="label">{t(`masters:fields.${f.label}`)}</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Chip
                  label={t('masters:yes')}
                  on={!!extra[f.key]}
                  onPress={() => setExtra({ ...extra, [f.key]: true })}
                />
                <Chip
                  label={t('masters:no')}
                  on={!extra[f.key]}
                  onPress={() => setExtra({ ...extra, [f.key]: false })}
                />
              </View>
            </View>
          ))}
          {cycle ? (
            <>
              <Field
                label={t('masters:fields.cutoffTime')}
                helper="HH:MM"
                keyboardType="numbers-and-punctuation"
                value={cycle.cutoffTime}
                onChangeText={(v) => setCycle({ ...cycle, cutoffTime: v })}
                maxLength={5}
              />
              <Text variant="label">{t('masters:fields.cutoffDay')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {[0, -1, -2].map((o) => (
                  <Chip
                    key={o}
                    label={t(`masters:cutoffDay.${Math.abs(o)}`)}
                    on={cycle.cutoffDayOffset === o}
                    onPress={() => setCycle({ ...cycle, cutoffDayOffset: o })}
                  />
                ))}
              </View>
              <Text variant="label">{t('masters:fields.activeDays')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {[1, 2, 3, 4, 5, 6, 0].map((d) => {
                  const on = cycle.activeWeekdays.includes(d);
                  return (
                    <Chip
                      key={d}
                      label={t(`masters:weekdays.short.${d}`)}
                      on={on}
                      onPress={() =>
                        setCycle({
                          ...cycle,
                          activeWeekdays: on
                            ? cycle.activeWeekdays.filter((x) => x !== d)
                            : [...cycle.activeWeekdays, d].sort(),
                        })
                      }
                    />
                  );
                })}
              </View>
              <Field
                label={t('masters:fields.deliveryWindow')}
                helper={t('masters:fields.deliveryWindowHelper')}
                value={cycle.deliveryWindow}
                onChangeText={(v) => setCycle({ ...cycle, deliveryWindow: v })}
                maxLength={20}
              />
            </>
          ) : null}
          {error ? (
            <Text variant="caption" color={colors.dangerText} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
        </ScrollView>
        <Button icon="checkmark" title={t('common:actions.save')} onPress={onSave} />
        {current ? (
          <Button
            variant={current.isActive ? 'danger' : 'secondary'}
            title={
              current.isActive ? t('masters:actions.deactivate') : t('masters:actions.activate')
            }
            onPress={() => {
              setActive(kind, current.id, !current.isActive);
              audit({
                actor: staff.name,
                action: `${kind}.status`,
                entityType: kind,
                entityId: current.code,
                before: { isActive: current.isActive },
                after: { isActive: !current.isActive },
              });
              toast(
                current.isActive
                  ? t('masters:toast.deactivated', { name: current.nameEn })
                  : t('masters:toast.activated', { name: current.nameEn }),
              );
              setOpen(null);
            }}
          />
        ) : null}
        <Button variant="ghost" title={t('common:actions.cancel')} onPress={() => setOpen(null)} />
      </Sheet>
    </View>
  );
}

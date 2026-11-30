import { Ionicons } from '@expo/vector-icons';
import type { Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { addDays, businessDateOf } from '@dms/domain';
import { formatBusinessDate, localized } from '@dms/i18n';
import { GroupedList } from '@/components/home/list';
import { Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { EmptyState } from '@/components/staff/admin';
import { Chip } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Field, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useMasters, type NonDeliveryDay } from '@/lib/masters-live';
import { useStaff } from '@/lib/staff/access';
import { liveRoutes } from '@/lib/staff/dairy';
import { audit } from '@/lib/staff/platform';
import { colors } from '@/theme';

/**
 * Holidays and non-delivery days (as the web admin's page): upcoming dates
 * with no delivery, for every cycle and route or just one; distributors
 * cannot order for them (the distributor app skips them at once).
 */
export default function StaffHolidaysScreen() {
  const { t } = useTranslation(['masters', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const holidays = useMasters((s) => s.holidays);
  const cycles = useMasters((s) => s.cycles);
  const routes = liveRoutes(useMasters((s) => s.rows.routes)).filter((r) => r.isActive);
  const add = useMasters((s) => s.addHoliday);
  const remove = useMasters((s) => s.removeHoliday);
  const today = businessDateOf(new Date());
  const [past, setPast] = useState(false);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<NonDeliveryDay | null>(null);
  const [days, setDays] = useState(1);
  const [cycle, setCycle] = useState<string | null>(null);
  const [route, setRoute] = useState<number | null>(null);
  const [reasonEn, setReasonEn] = useState('');
  const [reasonHi, setReasonHi] = useState('');
  const [error, setError] = useState<string | null>(null);
  const canManage = staff.can('masters.manage');
  const list = holidays.filter((h) => (past ? h.date < today : h.date >= today));
  const label = (h: NonDeliveryDay) =>
    [
      h.cycleCode
        ? localized(
            cycles.find((c) => c.code === h.cycleCode)?.nameEn ?? h.cycleCode,
            cycles.find((c) => c.code === h.cycleCode)?.nameHi,
            lang,
          )
        : t('masters:holidays.allCycles'),
      h.routeId
        ? (() => {
            const r = routes.find((x) => x.id === h.routeId);
            return r ? localized(r.nameEn, r.nameHi, lang) : '';
          })()
        : t('masters:holidays.allRoutes'),
    ].join(' · ');

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title={t('masters:holidays.title')} fallback={'/staff-more' as Href} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        <Text variant="caption" color={colors.textMuted}>
          {t('masters:holidays.description')}
        </Text>
        {canManage ? (
          <Button
            icon="add"
            title={t('masters:holidays.add')}
            onPress={() => {
              setDays(1);
              setCycle(null);
              setRoute(null);
              setReasonEn('');
              setReasonHi('');
              setError(null);
              setAdding(true);
            }}
          />
        ) : null}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Chip label={t('masters:holidays.upcoming')} on={!past} onPress={() => setPast(false)} />
          <Chip label={t('masters:holidays.past')} on={past} onPress={() => setPast(true)} />
        </View>
        {list.length === 0 ? (
          <EmptyState icon="calendar-outline" title={t('masters:holidays.empty')} />
        ) : (
          <Reveal index={0}>
            <GroupedList>
              {list.map((h) => (
                <View
                  key={h.id}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
                >
                  <Ionicons name="calendar" size={22} color={colors.primary} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text weight="bold">{formatBusinessDate(h.date, lang, 'long')}</Text>
                    <Text variant="caption" weight="semibold" color={colors.textSecondary}>
                      {localized(h.reasonEn, h.reasonHi, lang)}
                    </Text>
                    <Text variant="caption" color={colors.textMuted}>
                      {label(h)}
                    </Text>
                  </View>
                  {canManage && !past ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('masters:holidays.removeLabel', {
                        date: formatBusinessDate(h.date, lang),
                      })}
                      hitSlop={8}
                      onPress={() => setRemoving(h)}
                    >
                      <Ionicons name="trash-outline" size={20} color={colors.dangerText} />
                    </Pressable>
                  ) : null}
                </View>
              ))}
            </GroupedList>
          </Reveal>
        )}
      </ScrollView>

      <Sheet
        visible={adding}
        onClose={() => setAdding(false)}
        title={t('masters:holidays.add')}
        subtitle={t('masters:holidays.addHint')}
      >
        <ScrollView
          style={{ maxHeight: 480 }}
          contentContainerStyle={{ gap: 12 }}
          keyboardShouldPersistTaps="handled"
        >
          <Text variant="label">{t('masters:holidays.date')}</Text>
          <Text weight="bold">{formatBusinessDate(addDays(today, days), lang, 'long')}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Button
              size="sm"
              variant="secondary"
              icon="remove"
              title={t('mobile:manage.oneDay')}
              accessibilityLabel={t('mobile:manage.dayEarlier')}
              disabled={days <= 0}
              onPress={() => setDays(days - 1)}
            />
            <Button
              size="sm"
              variant="secondary"
              icon="add"
              title={t('mobile:manage.oneDay')}
              accessibilityLabel={t('mobile:manage.dayLater')}
              onPress={() => setDays(days + 1)}
            />
            <Button
              size="sm"
              variant="ghost"
              title={t('mobile:manage.weekLater')}
              onPress={() => setDays(days + 7)}
            />
          </View>
          <Text variant="label">{t('masters:holidays.cycle')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Chip
              label={t('masters:holidays.allCycles')}
              on={cycle === null}
              onPress={() => setCycle(null)}
            />
            {cycles.map((c) => (
              <Chip
                key={c.code}
                label={localized(c.nameEn, c.nameHi, lang)}
                on={cycle === c.code}
                onPress={() => setCycle(c.code)}
              />
            ))}
          </View>
          <Text variant="label">{t('masters:holidays.route')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Chip
              label={t('masters:holidays.allRoutes')}
              on={route === null}
              onPress={() => setRoute(null)}
            />
            {routes.map((r) => (
              <Chip
                key={r.id}
                label={localized(r.nameEn, r.nameHi, lang)}
                on={route === r.id}
                onPress={() => setRoute(r.id)}
              />
            ))}
          </View>
          <Field
            label={t('masters:holidays.reasonEn')}
            required
            value={reasonEn}
            onChangeText={setReasonEn}
            maxLength={80}
          />
          <Field
            label={t('masters:holidays.reasonHi')}
            value={reasonHi}
            onChangeText={setReasonHi}
            maxLength={80}
            error={error}
          />
        </ScrollView>
        <Button
          icon="checkmark"
          title={t('masters:holidays.add')}
          onPress={async () => {
            const date = addDays(today, days);
            const res = await add({
              date,
              cycleCode: cycle,
              routeId: route,
              reasonEn: reasonEn.trim(),
              reasonHi: reasonHi.trim() || null,
            });
            if (typeof res === 'string')
              return setError(
                res === 'DUPLICATE' || res === 'CODE_TAKEN'
                  ? t('mobile:manage.holidayDuplicate')
                  : res === 'NAME' || res === 'PAST_DATE'
                    ? t('mobile:manage.fillRequired')
                    : t(`errors:${res as string}` as 'errors:INTERNAL_ERROR'),
              );
            audit({
              actor: staff.name,
              action: 'holiday.create',
              entityType: 'holiday',
              entityId: date,
              before: null,
              after: { reason: res.reasonEn, cycle, route },
            });
            toast(t('masters:holidays.added'));
            setAdding(false);
          }}
        />
        <Button
          variant="ghost"
          title={t('common:actions.cancel')}
          onPress={() => setAdding(false)}
        />
      </Sheet>

      <Sheet
        visible={!!removing}
        onClose={() => setRemoving(null)}
        title={
          removing
            ? t('masters:holidays.removeTitle', { date: formatBusinessDate(removing.date, lang) })
            : ''
        }
        subtitle={t('masters:holidays.removeBody')}
      >
        <Button
          variant="danger"
          icon="trash-outline"
          title={t('mobile:manage.remove')}
          onPress={() => {
            if (removing) {
              remove(removing.id);
              audit({
                actor: staff.name,
                action: 'holiday.delete',
                entityType: 'holiday',
                entityId: removing.date,
                before: { reason: removing.reasonEn },
                after: null,
              });
              toast(t('masters:holidays.removed'));
            }
            setRemoving(null);
          }}
        />
        <Button
          variant="ghost"
          title={t('common:actions.cancel')}
          onPress={() => setRemoving(null)}
        />
      </Sheet>
    </View>
  );
}

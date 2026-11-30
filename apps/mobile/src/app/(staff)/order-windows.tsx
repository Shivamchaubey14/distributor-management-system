import { Ionicons } from '@expo/vector-icons';
import { Redirect, router, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { orderWindowOf } from '@dms/domain';
import { formatBusinessDate, formatClock, formatDateTime, formatTime, localized } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { Reveal } from '@/components/motion';
import { useTicker } from '@/components/order-window';
import { ShopAvatar } from '@/components/retailers/parts';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { ButtonRow, EmptyState, InfoRow } from '@/components/staff/admin';
import { Chip, RouteChips, SectionTitle } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Field, Text } from '@/components/ui';
import { useNotifications } from '@/lib/demo-notifications';
import { useLang } from '@/lib/i18n';
import {
  closeExtension,
  deskDate,
  extendWindow,
  extendWindowLive,
  closeExtensionLive,
  useLiveExtensions,
  ruleNow,
  useWindowInputs,
  windowOf,
  type ExtendError,
} from '@/lib/order-windows';
import { useStaff } from '@/lib/staff/access';
import {
  GOVIND,
  routeOf,
  useAllOrders,
  useDistributors,
  type Distributor,
} from '@/lib/staff/dairy';
import { colors, radii, shadows } from '@/theme';

/** "HH:mm" in IST of an instant. */
const istTime = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(11, 16);
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Order windows (DEC-057) on the phone: ordering for the next morning closes
 * at 15:30. Staff see who has and has not ordered for the delivery in hand,
 * with a live countdown, and keep the window open for one distributor until a
 * chosen time with a reason (orders.override), or close it again. The
 * distributor's app counts down to the new time at once.
 */
export default function StaffOrderWindowsScreen() {
  const { t } = useTranslation(['adminOrders', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const now = useTicker(1000);
  const extensions = useWindowInputs();
  const orders = useAllOrders();
  const distributors = useDistributors();
  const [routeId, setRouteId] = useState<number | null>(null);
  const [missingOnly, setMissingOnly] = useState(true);
  const [opening, setOpening] = useState<Distributor | null>(null);
  const canOpen = staff.can('orders.override');

  const date = deskDate(now);
  // With the API: who was kept open for this delivery, from it (no-op on the demo).
  useLiveExtensions(date);
  const base = orderWindowOf(date, ruleNow());
  const state =
    now < base.opensAt ? 'NOT_YET_OPEN' : now < base.cutoffAt ? 'OPEN' : ('CLOSED' as const);
  const rows = useMemo(
    () =>
      distributors
        .filter((d) => d.status === 'ACTIVE' && d.routeId !== null && staff.inScope(d.routeId))
        .filter((d) => routeId === null || d.routeId === routeId)
        .map((d) => {
          const o = orders.find(
            (x) =>
              x.distributorId === d.id &&
              x.deliveryDate === date &&
              x.status !== 'DRAFT' &&
              x.status !== 'CANCELLED' &&
              x.status !== 'REJECTED',
          );
          const ext = extensions.find(
            (x) => x.distributorId === d.id && x.deliveryDate === date && !x.closedAt,
          );
          return { d, o, ext, closesAt: windowOf(d.id, date).closesAt };
        })
        .sort((a, b) => Number(!!a.o) - Number(!!b.o) || a.d.firmName.localeCompare(b.d.firmName)),
    [distributors, staff, routeId, orders, extensions, date],
  );
  const missing = rows.filter((r) => !r.o).length;
  const shown = rows.filter((r) => !missingOnly || !r.o);
  const history = extensions.filter((x) => x.deliveryDate >= date).slice(0, 20);

  // For those who handle incoming orders, not the dispatcher (DEC-073).
  if (!staff.can('orders.confirm')) return <Redirect href={'/dashboard' as Href} />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('adminOrders:windows.title')}
        subtitle={t('adminOrders:windows.forDelivery', { date: formatBusinessDate(date, lang) })}
        fallback={'/staff-more' as Href}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        <Reveal index={0}>
          <View
            style={[
              {
                gap: 10,
                padding: 16,
                borderRadius: radii.lg + 6,
                borderWidth: 1,
                borderColor: state === 'OPEN' ? colors.primarySoftHover : colors.border,
                backgroundColor: state === 'OPEN' ? colors.primarySoft : colors.surface,
              },
              shadows.sm,
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Ionicons
                name={state === 'OPEN' ? 'lock-open' : 'lock-closed'}
                size={22}
                color={state === 'OPEN' ? colors.primaryText : colors.textSecondary}
              />
              <Text weight="bold" style={{ flex: 1 }}>
                {state === 'OPEN'
                  ? t('adminOrders:windows.openUntil', {
                      time: formatTime(base.cutoffAt.toISOString(), lang),
                    })
                  : state === 'NOT_YET_OPEN'
                    ? t('adminOrders:windows.opensAt', {
                        time: formatTime(base.opensAt.toISOString(), lang),
                      })
                    : t('adminOrders:windows.closedAt', {
                        time: formatTime(base.cutoffAt.toISOString(), lang),
                      })}
              </Text>
            </View>
            {state !== 'CLOSED' ? (
              <View>
                <Text variant="caption" weight="semibold" color={colors.textMuted}>
                  {state === 'OPEN'
                    ? t('adminOrders:windows.closesIn')
                    : t('adminOrders:windows.opensIn')}
                </Text>
                <Text
                  variant="display"
                  weight="bold"
                  color={colors.primaryText}
                  accessibilityRole="timer"
                >
                  {formatClock(
                    (state === 'OPEN' ? base.cutoffAt : base.opensAt).toISOString(),
                    now,
                  )}
                </Text>
              </View>
            ) : null}
            <Text
              variant="caption"
              weight="semibold"
              color={missing ? colors.orangeText : colors.successText}
            >
              {missing
                ? t('adminOrders:windows.notOrdered', { count: missing })
                : t('adminOrders:windows.allOrdered')}
            </Text>
          </View>
        </Reveal>

        <RouteChips value={routeId} onChange={setRouteId} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip
            label={t('adminOrders:windows.filterMissing', { count: missing })}
            on={missingOnly}
            onPress={() => setMissingOnly(true)}
          />
          <Chip
            label={t('adminOrders:windows.filterAll')}
            on={!missingOnly}
            onPress={() => setMissingOnly(false)}
          />
        </View>

        {shown.length === 0 ? (
          <EmptyState icon="checkmark-done-outline" title={t('adminOrders:windows.allOrdered')} />
        ) : (
          <Reveal index={1}>
            <GroupedList>
              {shown.map(({ d, o, ext, closesAt }) => {
                const stillOpen = now < closesAt;
                const r = d.routeId ? routeOf(d.routeId) : undefined;
                return (
                  <View key={d.id} style={{ padding: 14, gap: 10 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <ShopAvatar name={d.firmName} size={42} />
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text weight="bold" numberOfLines={1}>
                          {d.firmName}
                        </Text>
                        <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                          {d.code} · {r ? localized(r.nameEn, r.nameHi, lang) : ''}
                        </Text>
                      </View>
                      <Badge tone={o ? 'success' : 'warning'}>
                        {o ? t('adminOrders:windows.ordered') : t('adminOrders:windows.notYet')}
                      </Badge>
                    </View>
                    <Text
                      variant="caption"
                      weight="semibold"
                      color={ext ? colors.primaryText : colors.textMuted}
                    >
                      {ext
                        ? `${t('adminOrders:windows.keptOpen', { time: formatTime(closesAt.toISOString(), lang), by: ext.by })} — ${ext.reason}`
                        : stillOpen
                          ? t('adminOrders:windows.closesAtShort', {
                              time: formatTime(closesAt.toISOString(), lang),
                            })
                          : t('adminOrders:windows.closedShort')}
                    </Text>
                    {o || (canOpen && (!o || ext)) ? (
                      <ButtonRow>
                        {o ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            title={t('adminOrders:windows.viewOrder')}
                            onPress={() => router.push(`/staff-orders/${d.id}-${o.id}` as Href)}
                          />
                        ) : null}
                        {canOpen && ext && stillOpen ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            title={t('adminOrders:windows.closeNow')}
                            onPress={async () => {
                              if (
                                LIVE
                                  ? await closeExtensionLive(ext.id)
                                  : closeExtension(ext.id, staff.name)
                              )
                                toast(t('adminOrders:windows.closedFor', { name: d.firmName }));
                            }}
                          />
                        ) : null}
                        {/* DEC-069: also when they ordered (to add more), until packing starts. */}
                        {canOpen && (!o || o.status === 'SUBMITTED' || o.status === 'CONFIRMED') ? (
                          <Button
                            size="sm"
                            icon="lock-open-outline"
                            title={
                              ext
                                ? t('adminOrders:windows.changeTime')
                                : t('adminOrders:windows.keepOpen')
                            }
                            onPress={() => setOpening(d)}
                          />
                        ) : null}
                      </ButtonRow>
                    ) : null}
                  </View>
                );
              })}
            </GroupedList>
          </Reveal>
        )}

        {history.length ? (
          <Reveal index={2} style={{ gap: 10 }}>
            <SectionTitle>{t('adminOrders:windows.history')}</SectionTitle>
            <GroupedList>
              {history.map((x) => (
                <InfoRow
                  key={x.id}
                  label={`${x.by} · ${formatDateTime(x.at, lang)}`}
                  value={`${distributors.find((d) => d.id === x.distributorId)?.firmName ?? ''} · ${t('adminOrders:windows.until', { time: formatTime(x.until, lang) })} · ${x.reason}`}
                  right={
                    x.closedAt ? (
                      <Badge tone="neutral">{t('adminOrders:windows.replaced')}</Badge>
                    ) : undefined
                  }
                />
              ))}
            </GroupedList>
          </Reveal>
        ) : null}
      </ScrollView>

      <KeepOpenSheet distributor={opening} date={date} onClose={() => setOpening(null)} />
    </View>
  );
}

function KeepOpenSheet({
  distributor: d,
  date,
  onClose,
}: {
  distributor: Distributor | null;
  date: string;
  onClose: () => void;
}) {
  const { t } = useTranslation(['adminOrders', 'common', 'mobile']);
  const lang = useLang();
  const staff = useStaff();
  const cutoff = orderWindowOf(date, ruleNow()).cutoffAt;
  const from = Math.max(cutoff.getTime(), Date.now());
  const quick = [30, 60, 120].map(
    (m) => new Date(Math.ceil((from + m * 60_000) / 300_000) * 300_000),
  );
  const [time, setTime] = useState(istTime(quick[1]!));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<number | null>(null);
  if (d && last !== d.id) {
    setLast(d.id);
    setTime(istTime(quick[1]!));
    setReason('');
    setError(null);
  }
  if (!d) return null;
  // The time is on the cutoff day (the day before delivery), in IST.
  const cutoffDay = new Date(cutoff.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const errorText = (e: ExtendError) =>
    e === 'REASON'
      ? t('adminOrders:windows.reasonNeeded')
      : e === 'TOO_LATE'
        ? t('validation:beforeDelivery')
        : t('adminOrders:windows.afterCutoff');

  return (
    <Sheet
      visible={!!d}
      onClose={onClose}
      title={t('adminOrders:windows.keepOpenTitle', { name: d.firmName })}
      subtitle={t('adminOrders:windows.keepOpenBody', {
        date: formatBusinessDate(date, lang, 'long'),
      })}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {quick.map((q) => (
          <Chip
            key={q.toISOString()}
            label={formatTime(q.toISOString(), lang)}
            on={istTime(q) === time}
            onPress={() => {
              setTime(istTime(q));
              setError(null);
            }}
          />
        ))}
      </View>
      <Field
        label={t('adminOrders:windows.untilLabel')}
        helper={`${t('adminOrders:windows.untilHelper')} · HH:MM`}
        keyboardType="numbers-and-punctuation"
        value={time}
        maxLength={5}
        onChangeText={(v) => {
          setTime(v);
          setError(null);
        }}
      />
      <Field
        label={t('adminOrders:windows.reason')}
        required
        value={reason}
        maxLength={255}
        onChangeText={(v) => {
          setReason(v);
          setError(null);
        }}
        error={error}
      />
      <Button
        icon="lock-open-outline"
        title={t('adminOrders:windows.keepOpen')}
        onPress={async () => {
          if (!TIME.test(time)) return setError(t('mobile:manage.badTime'));
          const until = new Date(`${cutoffDay}T${time}:00+05:30`);
          const input = { distributorId: d.id, deliveryDate: date, until, reason };
          const res = LIVE ? await extendWindowLive(input) : extendWindow(input, staff.name);
          if (typeof res === 'string')
            return setError(
              ['REASON', 'TOO_EARLY', 'TOO_LATE'].includes(res)
                ? errorText(res as ExtendError)
                : t(`errors:${res}`),
            );
          // Govind Kumar's app is on this phone (demo): tell him in his inbox too. The API tells him itself.
          if (!LIVE && d.id === GOVIND) {
            const at = formatTime(res.until, 'en');
            const atHi = formatTime(res.until, 'hi');
            useNotifications.getState().add({
              kind: 'ORDER',
              titleEn: `You can order until ${at}`,
              titleHi: `आप ${atHi} तक ऑर्डर कर सकते हैं`,
              bodyEn: `The dairy kept ordering open for you for the ${date} delivery. Place or change your order before ${at}.`,
              bodyHi: `डेयरी ने ${date} की डिलीवरी के लिए आपके लिए ऑर्डर खुला रखा है। ${atHi} से पहले ऑर्डर दें या बदलें।`,
              link: '/orders/new' as Href,
            });
          }
          toast(
            t('adminOrders:windows.opened', {
              name: d.firmName,
              time: formatTime(res.until, lang),
            }),
          );
          onClose();
        }}
      />
      <Button variant="ghost" title={t('common:actions.cancel')} onPress={onClose} />
    </Sheet>
  );
}

import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, type Href } from 'expo-router';
import { useMemo, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, ScrollView, View } from 'react-native';
import { addDays, businessDateOf } from '@dms/domain';
import { formatBusinessDate, formatDateTime } from '@dms/i18n';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { toast } from '@/components/toast';
import { Button, Text } from '@/components/ui';
import {
  canCancelMove,
  crateBalance,
  heldBalance,
  useRetailers,
  type CrateMove,
} from '@/lib/demo-retailers';
import { useLang } from '@/lib/i18n';
import { colors, radii, shadows } from '@/theme';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro bundles images through require.
const CRATE = require('../../../../assets/brand/crate.png');

type IconName = ComponentProps<typeof Ionicons>['name'];
type KindFilter = 'all' | 'RETAILER_RETURN' | 'RETAILER_ISSUE' | 'dairy';
type Period = 'any' | 7 | 30;

const MOVE: Record<CrateMove['kind'], { icon: IconName; color: string; sign: '+' | '−' | '' }> = {
  RETAILER_RETURN: { icon: 'arrow-down-circle', color: colors.info, sign: '+' },
  RETAILER_ISSUE: { icon: 'arrow-up-circle', color: colors.primaryAccent, sign: '−' },
  DAIRY_ISSUE: { icon: 'arrow-down-circle', color: colors.success, sign: '+' },
  DAIRY_RETURN: { icon: 'arrow-up-circle', color: colors.textSecondary, sign: '−' },
  ADJUSTMENT: { icon: 'swap-vertical', color: colors.textSecondary, sign: '' },
};

/**
 * Crates (FR-CRT-01..10, -14): what you hold and what your shops hold, the two
 * things you record (a return from a shop, an issue to a shop), and the
 * history with filters, entry details and same-day cancel of a return.
 */
export default function CratesScreen() {
  const { t } = useTranslation(['crates', 'mobile']);
  const moves = useRetailers((s) => s.moves);
  const retailers = useRetailers((s) => s.retailers);
  const [kind, setKind] = useState<KindFilter>('all');
  const [period, setPeriod] = useState<Period>(7);
  const [shopId, setShopId] = useState<number | null>(null);
  const [filters, setFilters] = useState(false);
  const [open, setOpen] = useState<CrateMove | null>(null);
  const today = businessDateOf(new Date());

  const held = heldBalance(moves);
  const withShops = retailers.reduce((n, r) => n + crateBalance(moves, r.id), 0);
  const shopName = (id: number | null) =>
    id === null ? t('mobile:crates.dairy') : (retailers.find((r) => r.id === id)?.shopName ?? '—');

  const list = useMemo(
    () =>
      moves
        .filter((m) => m.kind !== 'ADJUSTMENT')
        .filter((m) =>
          kind === 'all' ? true : kind === 'dairy' ? m.retailerId === null : m.kind === kind,
        )
        .filter((m) => shopId === null || m.retailerId === shopId)
        .filter((m) => period === 'any' || m.date >= addDays(today, -(period - 1)))
        .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id),
    [moves, kind, shopId, period, today],
  );
  const groups = useMemo(() => {
    const map = new Map<string, CrateMove[]>();
    for (const m of list) map.set(m.date, [...(map.get(m.date) ?? []), m]);
    return [...map.entries()];
  }, [list]);
  const filtersOn = (period !== 7 ? 1 : 0) + (shopId !== null ? 1 : 0);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title={t('crates:portal.title')} fallback="/more" />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }}>
        <Reveal index={0}>
          <LinearGradient
            colors={[colors.primaryAccent, colors.primary, colors.primaryActive]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[
              { borderRadius: radii.lg + 10, padding: 18, gap: 14, overflow: 'hidden' },
              shadows.md,
            ]}
          >
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                right: -40,
                top: -50,
                width: 170,
                height: 170,
                borderRadius: 85,
                backgroundColor: 'rgba(255,255,255,0.12)',
              }}
            />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View
                style={{
                  width: 64,
                  height: 48,
                  borderRadius: 14,
                  backgroundColor: 'rgba(255,255,255,0.95)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Image source={CRATE} style={{ width: 48, height: 34 }} resizeMode="contain" />
              </View>
              <View style={{ flex: 1 }}>
                <Text color="rgba(255,255,255,0.9)">{t('crates:portal.held')}</Text>
                <Text variant="display" weight="bold" color={colors.textOnPrimary}>
                  {held}
                </Text>
              </View>
            </View>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                padding: 10,
                borderRadius: radii.md,
                backgroundColor: 'rgba(255,255,255,0.16)',
              }}
            >
              <Ionicons name="storefront" size={16} color={colors.textOnPrimary} />
              <Text weight="semibold" color={colors.textOnPrimary} style={{ flex: 1 }}>
                {t('crates:portal.withRetailers')}
              </Text>
              <Text variant="subheading" weight="bold" color={colors.textOnPrimary}>
                {withShops}
              </Text>
            </View>
          </LinearGradient>
        </Reveal>

        <Reveal index={1}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <RecordTile
              icon="arrow-down-circle"
              tone={colors.info}
              bg={colors.infoSoft}
              title={t('mobile:crates.recordReturn')}
              hint={t('crates:kindsHint.RETAILER_RETURN')}
              to="/crates/record?kind=RETAILER_RETURN"
            />
            <RecordTile
              icon="arrow-up-circle"
              tone={colors.primaryAccent}
              bg={colors.primarySoft}
              title={t('mobile:crates.recordIssue')}
              hint={t('crates:kindsHint.RETAILER_ISSUE')}
              to="/crates/record?kind=RETAILER_ISSUE"
            />
          </View>
        </Reveal>

        <Reveal index={2} style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Text variant="heading" weight="bold">
                {t('crates:portal.tabs.history')}
              </Text>
              <Text variant="caption" color={colors.textMuted}>
                {t('mobile:crates.results', { count: list.length })}
              </Text>
            </View>
            <Button
              variant={filtersOn ? 'primary' : 'secondary'}
              size="sm"
              icon="options-outline"
              title={
                filtersOn
                  ? `${t('mobile:crates.filters')} · ${filtersOn}`
                  : t('mobile:crates.filters')
              }
              onPress={() => setFilters(true)}
            />
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8 }}
          >
            {(
              [
                ['all', t('mobile:crates.all')],
                ['RETAILER_RETURN', t('mobile:crates.returns')],
                ['RETAILER_ISSUE', t('mobile:crates.issues')],
                ['dairy', t('mobile:crates.dairy')],
              ] as [KindFilter, string][]
            ).map(([value, label]) => (
              <Chip key={value} label={label} on={kind === value} onPress={() => setKind(value)} />
            ))}
          </ScrollView>

          {groups.length === 0 ? (
            <View style={{ alignItems: 'center', gap: 8, paddingVertical: 28 }}>
              <Ionicons name="cube-outline" size={30} color={colors.textMuted} />
              <Text color={colors.textMuted}>{t('mobile:crates.noHistory')}</Text>
            </View>
          ) : (
            groups.map(([date, items]) => (
              <View key={date} style={{ gap: 8 }}>
                <Text
                  variant="label"
                  weight="bold"
                  color={colors.textMuted}
                  style={{ paddingHorizontal: 4 }}
                >
                  <DayLabel date={date} />
                </Text>
                <GroupedList>
                  {items.map((m) => (
                    <MoveRow
                      key={m.id}
                      move={m}
                      party={shopName(m.retailerId)}
                      onPress={() => setOpen(m)}
                    />
                  ))}
                </GroupedList>
              </View>
            ))
          )}
        </Reveal>
      </ScrollView>

      <FilterSheet
        visible={filters}
        onClose={() => setFilters(false)}
        period={period}
        setPeriod={setPeriod}
        shopId={shopId}
        setShopId={setShopId}
      />
      <EntrySheet
        move={open}
        party={open ? shopName(open.retailerId) : ''}
        onClose={() => setOpen(null)}
      />
    </View>
  );
}

function DayLabel({ date }: { date: string }) {
  const { t } = useTranslation('mobile');
  const lang = useLang();
  const today = businessDateOf(new Date());
  return (
    <>
      {date === today
        ? t('crates.today')
        : date === addDays(today, -1)
          ? t('crates.yesterday')
          : formatBusinessDate(date, lang, 'long')}
    </>
  );
}

function RecordTile({
  icon,
  tone,
  bg,
  title,
  hint,
  to,
}: {
  icon: IconName;
  tone: string;
  bg: string;
  title: string;
  hint: string;
  to: string;
}) {
  return (
    <PressableScale
      style={{ flex: 1 }}
      onPress={() => router.push(to as Href)}
      accessibilityLabel={title}
    >
      <View
        style={[
          {
            gap: 8,
            padding: 14,
            minHeight: 128,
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
            width: 42,
            height: 42,
            borderRadius: 14,
            backgroundColor: bg,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={icon} size={24} color={tone} />
        </View>
        <Text weight="bold">{title}</Text>
        <Text variant="caption" color={colors.textMuted} numberOfLines={2}>
          {hint}
        </Text>
      </View>
    </PressableScale>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={{
        paddingHorizontal: 16,
        height: 38,
        justifyContent: 'center',
        borderRadius: radii.full,
        backgroundColor: on ? colors.primary : colors.surface,
        borderWidth: 1,
        borderColor: on ? colors.primary : colors.primarySoftHover,
      }}
    >
      <Text
        variant="label"
        weight="bold"
        color={on ? colors.textOnPrimary : colors.primaryText}
        singleLine
      >
        {label}
      </Text>
    </Pressable>
  );
}

function MoveRow({
  move: m,
  party,
  onPress,
}: {
  move: CrateMove;
  party: string;
  onPress: () => void;
}) {
  const { t } = useTranslation(['crates', 'reports']);
  const look = MOVE[m.kind];
  const cancelled = m.status === 'CANCELLED';
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={`${t(`crates:kinds.${m.kind}`)} ${party}`}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          padding: 14,
          opacity: cancelled ? 0.55 : 1,
        }}
      >
        <Ionicons name={look.icon} size={28} color={look.color} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text weight="bold" numberOfLines={1}>
            {party}
          </Text>
          <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
            {t(`crates:kinds.${m.kind}`)}
          </Text>
          <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
            {m.id < 0 ? t('mobile:offline.waitingShop') : m.number}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <Text
            variant="subheading"
            weight="bold"
            color={look.color}
            style={cancelled ? { textDecorationLine: 'line-through' } : undefined}
          >
            {look.sign}
            {m.quantity}
          </Text>
          <StatusBadge status={m.status} />
        </View>
      </View>
    </PressableScale>
  );
}

function StatusBadge({ status }: { status: CrateMove['status'] }) {
  const { t } = useTranslation('crates');
  return (
    <Badge
      tone={
        status === 'VERIFIED'
          ? 'success'
          : status === 'REJECTED'
            ? 'danger'
            : status === 'CANCELLED'
              ? 'neutral'
              : 'info'
      }
    >
      {t(`status.${status}`)}
    </Badge>
  );
}

function FilterSheet({
  visible,
  onClose,
  period,
  setPeriod,
  shopId,
  setShopId,
}: {
  visible: boolean;
  onClose: () => void;
  period: Period;
  setPeriod: (p: Period) => void;
  shopId: number | null;
  setShopId: (id: number | null) => void;
}) {
  const { t } = useTranslation(['mobile', 'reports', 'common']);
  const retailers = useRetailers((s) => s.retailers);
  return (
    <Sheet visible={visible} onClose={onClose} title={t('mobile:crates.filters')}>
      <Text variant="label" weight="bold">
        {t('mobile:crates.period')}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(
          [
            [7, t('reports:ranges.last7')],
            [30, t('mobile:orders.last30')],
            ['any', t('mobile:crates.anyTime')],
          ] as [Period, string][]
        ).map(([v, label]) => (
          <Chip key={String(v)} label={label} on={period === v} onPress={() => setPeriod(v)} />
        ))}
      </View>
      <Text variant="label" weight="bold">
        {t('mobile:crates.shop')}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Chip label={t('mobile:crates.all')} on={shopId === null} onPress={() => setShopId(null)} />
        {retailers.map((r) => (
          <Chip
            key={r.id}
            label={r.shopName}
            on={shopId === r.id}
            onPress={() => setShopId(r.id)}
          />
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button
          variant="secondary"
          title={t('common:actions.clearAll')}
          style={{ flex: 1 }}
          onPress={() => {
            setPeriod(7);
            setShopId(null);
          }}
        />
        <Button title={t('common:actions.apply')} style={{ flex: 1 }} onPress={onClose} />
      </View>
    </Sheet>
  );
}

/** One entry, with cancel for today's own return (FR-CRT-08). */
function EntrySheet({
  move,
  party,
  onClose,
}: {
  move: CrateMove | null;
  party: string;
  onClose: () => void;
}) {
  const { t } = useTranslation(['crates', 'mobile', 'common']);
  const lang = useLang();
  const cancel = useRetailers((s) => s.cancelCrates);
  const [confirming, setConfirming] = useState(false);
  if (!move) return null;
  const look = MOVE[move.kind];
  return (
    <Sheet
      visible={!!move}
      onClose={() => {
        setConfirming(false);
        onClose();
      }}
      title={move.id < 0 ? t('mobile:offline.waitingShop') : move.number}
      subtitle={t(`crates:kinds.${move.kind}`)}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          padding: 14,
          borderRadius: radii.lg,
          backgroundColor: colors.primaryTint,
        }}
      >
        <Ionicons name={look.icon} size={32} color={look.color} />
        <View style={{ flex: 1 }}>
          <Text weight="bold">{party}</Text>
          <Text variant="caption" color={colors.textMuted}>
            {formatBusinessDate(move.date, lang, 'long')}
          </Text>
        </View>
        <Text variant="title" weight="bold" color={look.color}>
          {look.sign}
          {move.quantity}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <StatusBadge status={move.status} />
        <Text variant="caption" color={colors.textMuted}>
          {formatDateTime(move.createdAt, lang)}
        </Text>
      </View>
      {move.notes ? <Text color={colors.textSecondary}>{move.notes}</Text> : null}
      {canCancelMove(move) ? (
        confirming ? (
          <View style={{ gap: 10 }}>
            <Text color={colors.textSecondary}>{t('crates:history.cancelBody')}</Text>
            <Button
              variant="danger"
              title={t('crates:history.cancelConfirm')}
              onPress={async () => {
                if (await cancel(move.id))
                  toast(t('crates:history.cancelled', { number: move.number }));
                setConfirming(false);
                onClose();
              }}
            />
            <Button
              variant="ghost"
              title={t('common:actions.back')}
              onPress={() => setConfirming(false)}
            />
          </View>
        ) : (
          <Button
            variant="ghost"
            icon="close-circle-outline"
            title={t('mobile:crates.cancelEntry')}
            onPress={() => setConfirming(true)}
          />
        )
      ) : null}
    </Sheet>
  );
}

import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Linking, Pressable, ScrollView, TextInput, View } from 'react-native';
import type { Retailer } from '@dms/contracts';
import { formatIndianMobile } from '@dms/domain';
import { formatBusinessDate, formatDateTime } from '@dms/i18n';
import { apiErrorText } from '@/lib/api';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { CaptureLocationSheet, accuracyQuality } from '@/components/retailers/capture-location';
import { ShopAvatar } from '@/components/retailers/parts';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { toast } from '@/components/toast';
import { Button, Text } from '@/components/ui';
import { crateBalance, editRetailerHref, useRetailers, type CrateMove } from '@/lib/demo-retailers';
import { useLang } from '@/lib/i18n';
import { colors, radii, shadows } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

/**
 * One shop (FR-RET-09): who it is, one-tap call, directions and location
 * capture, its details, the crates it holds with the latest movements, and
 * activate or deactivate with a reason (FR-RET-07).
 */
export default function RetailerDetailScreen() {
  const { t } = useTranslation(['parties', 'mobile', 'common']);
  const { id } = useLocalSearchParams<{ id: string }>();
  const r = useRetailers((s) => s.retailers.find((x) => x.id === Number(id)));
  const setLocation = useRetailers((s) => s.setLocation);
  const [sheet, setSheet] = useState<'location' | 'status' | null>(null);

  if (!r)
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader title={t('parties:retailers.notFound')} fallback="/retailers" />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          <Ionicons name="storefront-outline" size={40} color={colors.textMuted} />
          <Text color={colors.textMuted}>{t('parties:retailers.notFound')}</Text>
        </View>
      </View>
    );

  const located = r.latitude !== null && r.longitude !== null;
  const directions = () =>
    void Linking.openURL(
      `https://www.google.com/maps/dir/?api=1&destination=${r.latitude},${r.longitude}`,
    );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={r.shopName}
        subtitle={`${r.id < 0 ? t('mobile:offline.waitingShop') : r.code} · ${r.routeName}`}
        fallback="/retailers"
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('mobile:retailers.edit')}
            onPress={() => router.push(editRetailerHref(r.id))}
            hitSlop={6}
            style={({ pressed }) => ({
              width: 44,
              height: 44,
              borderRadius: 22,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: pressed ? colors.primarySoft : 'transparent',
            })}
          >
            <Ionicons name="create-outline" size={22} color={colors.text} />
          </Pressable>
        }
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }}>
        <Reveal index={0}>
          <Hero retailer={r} />
        </Reveal>

        <Reveal index={1}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Action
              icon="call"
              label={t('mobile:retailers.callShort')}
              tone="success"
              onPress={() => void Linking.openURL(`tel:${r.mobile}`)}
              a11y={t('mobile:retailers.call', { name: r.shopName })}
            />
            <Action
              icon="navigate"
              label={t('mobile:retailers.directions')}
              disabled={!located}
              onPress={directions}
            />
            <Action
              icon="locate"
              label={t('mobile:retailers.locationShort')}
              a11y={located ? t('mobile:location.update') : t('mobile:location.capture')}
              onPress={() => setSheet('location')}
            />
            <Action
              icon="create-outline"
              label={t('mobile:retailers.edit')}
              onPress={() => router.push(editRetailerHref(r.id))}
            />
          </View>
        </Reveal>

        <Reveal index={2}>
          <LocationCard
            retailer={r}
            onCapture={() => setSheet('location')}
            onDirections={directions}
          />
        </Reveal>

        <Reveal index={3}>
          <Details retailer={r} />
        </Reveal>

        <Reveal index={4}>
          <Crates retailer={r} />
        </Reveal>

        <Reveal index={5}>
          <Button
            variant={r.status === 'ACTIVE' ? 'ghost' : 'primary'}
            icon="power"
            title={
              r.status === 'ACTIVE'
                ? t('parties:distributors.actions.deactivate')
                : t('parties:distributors.actions.reactivate')
            }
            onPress={() => setSheet('status')}
          />
        </Reveal>
      </ScrollView>

      <CaptureLocationSheet
        visible={sheet === 'location'}
        shopName={r.shopName}
        onClose={() => setSheet(null)}
        onSave={async (l) => {
          try {
            await setLocation(r.id, l);
          } catch (err) {
            Alert.alert(apiErrorText(t, err));
            return;
          }
          setSheet(null);
          toast(t('mobile:retailers.locationSaved'));
        }}
      />
      <StatusSheet retailer={r} visible={sheet === 'status'} onClose={() => setSheet(null)} />
    </View>
  );
}

function Hero({ retailer: r }: { retailer: Retailer }) {
  const { t } = useTranslation(['parties', 'mobile', 'common']);
  const inactive = r.status === 'INACTIVE';
  return (
    <View
      style={[
        {
          gap: 12,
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
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <ShopAvatar name={r.shopName} inactive={inactive} size={60} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="heading" weight="bold" numberOfLines={2}>
            {r.shopName}
          </Text>
          <Text color={colors.textSecondary} numberOfLines={1}>
            {r.ownerName ?? t('mobile:retailers.noOwner')}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Badge
          tone={inactive ? 'neutral' : 'success'}
          icon={inactive ? 'pause-circle-outline' : 'checkmark-circle-outline'}
        >
          {inactive ? t('common:status.inactive') : t('common:status.active')}
        </Badge>
        <Badge tone="info" icon="pricetag-outline">
          {r.id < 0 ? t('mobile:offline.waitingShop') : r.code}
        </Badge>
        <Badge tone="info" icon="navigate-outline">
          {r.routeName}
        </Badge>
      </View>
      {inactive && r.statusReason ? (
        <View
          style={{
            flexDirection: 'row',
            gap: 8,
            padding: 10,
            borderRadius: radii.md,
            backgroundColor: colors.surfaceHover,
          }}
        >
          <Ionicons name="information-circle-outline" size={16} color={colors.textSecondary} />
          <Text
            variant="caption"
            weight="semibold"
            color={colors.textSecondary}
            style={{ flex: 1 }}
          >
            {t('parties:distributors.reason', { reason: r.statusReason })}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function Action({
  icon,
  label,
  onPress,
  disabled,
  tone,
  a11y,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: 'success';
  a11y?: string;
}) {
  const fg = tone === 'success' ? colors.success : colors.primary;
  const bg = tone === 'success' ? colors.successSoft : colors.primarySoft;
  return (
    <PressableScale
      onPress={disabled ? undefined : onPress}
      accessibilityLabel={a11y ?? label}
      style={{ flex: 1 }}
    >
      <View style={{ alignItems: 'center', gap: 6, opacity: disabled ? 0.4 : 1 }}>
        <View
          style={{
            width: 54,
            height: 54,
            borderRadius: 27,
            backgroundColor: bg,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={icon} size={22} color={fg} />
        </View>
        <Text variant="caption" weight="bold" align="center" singleLine>
          {label}
        </Text>
      </View>
    </PressableScale>
  );
}

function Card({
  title,
  icon,
  children,
}: {
  title: string;
  icon: IconName;
  children: React.ReactNode;
}) {
  return (
    <View
      style={[
        {
          gap: 12,
          padding: 16,
          borderRadius: radii.lg + 4,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.borderSubtle,
        },
        shadows.sm,
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View
          style={{
            width: 30,
            height: 30,
            borderRadius: 10,
            backgroundColor: colors.primarySoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={icon} size={16} color={colors.primary} />
        </View>
        <Text variant="subheading" weight="bold" style={{ flex: 1 }}>
          {title}
        </Text>
      </View>
      {children}
    </View>
  );
}

function LocationCard({
  retailer: r,
  onCapture,
  onDirections,
}: {
  retailer: Retailer;
  onCapture: () => void;
  onDirections: () => void;
}) {
  const { t } = useTranslation(['parties', 'mobile']);
  const lang = useLang();
  if (r.latitude === null || r.longitude === null)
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
            <Ionicons name="location-outline" size={22} color={colors.primary} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="subheading" weight="bold">
              {t('parties:retailers.missingLocation')}
            </Text>
            <Text variant="caption" color={colors.textSecondary}>
              {t('mobile:location.hint')}
            </Text>
          </View>
        </View>
        <Button icon="locate" title={t('mobile:location.capture')} onPress={onCapture} />
      </View>
    );
  const m = r.locationAccuracyM ?? 0;
  const quality = accuracyQuality(m);
  return (
    <Card title={t('mobile:location.title')} icon="location-outline">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text weight="bold">{t('mobile:location.accuracy', { m })}</Text>
          <Text variant="caption" color={colors.textMuted}>
            {t('mobile:location.coords', {
              lat: r.latitude.toFixed(5),
              lng: r.longitude.toFixed(5),
            })}
          </Text>
          {r.locationCapturedAt ? (
            <Text variant="caption" color={colors.textMuted}>
              {t('mobile:location.captured', { when: formatDateTime(r.locationCapturedAt, lang) })}
            </Text>
          ) : null}
        </View>
        <Badge tone={quality === 'good' ? 'success' : quality === 'fair' ? 'warning' : 'danger'}>
          {t(quality === 'weak' ? 'mobile:location.weakShort' : `mobile:location.${quality}`)}
        </Badge>
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button
          icon="navigate"
          size="sm"
          title={t('mobile:retailers.directions')}
          onPress={onDirections}
          style={{ flex: 1 }}
        />
        <Button
          variant="secondary"
          size="sm"
          icon="locate"
          title={t('mobile:location.update')}
          onPress={onCapture}
          style={{ flex: 1 }}
        />
      </View>
    </Card>
  );
}

function Details({ retailer: r }: { retailer: Retailer }) {
  const { t } = useTranslation(['parties', 'mobile']);
  const address = [r.address, r.locality, r.city, r.pincode].filter(Boolean).join(', ');
  const rows: { icon: IconName; label: string; value: string; tel?: string }[] = [
    {
      icon: 'person-outline',
      label: t('parties:retailers.fields.owner'),
      value: r.ownerName ?? '—',
    },
    {
      icon: 'call-outline',
      label: t('parties:distributors.columns.mobile'),
      value: formatIndianMobile(r.mobile),
      tel: r.mobile,
    },
    ...(r.altMobile
      ? [
          {
            icon: 'call-outline' as IconName,
            label: t('parties:distributors.fields.altMobile'),
            value: formatIndianMobile(r.altMobile),
            tel: r.altMobile,
          },
        ]
      : []),
    {
      icon: 'home-outline',
      label: t('parties:distributors.fields.address'),
      value: address || '—',
    },
  ];
  return (
    <Card title={t('mobile:retailers.details')} icon="storefront-outline">
      <View style={{ gap: 12 }}>
        {rows.map((x) => (
          <View key={x.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Ionicons name={x.icon} size={18} color={colors.primaryAccent} />
            <View style={{ flex: 1 }}>
              <Text variant="caption" color={colors.textMuted}>
                {x.label}
              </Text>
              <Text weight="semibold">{x.value}</Text>
            </View>
            {x.tel ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('mobile:retailers.call', { name: x.value })}
                onPress={() => void Linking.openURL(`tel:${x.tel}`)}
                hitSlop={8}
                style={{ padding: 6 }}
              >
                <Ionicons name="call" size={18} color={colors.success} />
              </Pressable>
            ) : null}
          </View>
        ))}
      </View>
    </Card>
  );
}

const MOVE_ICON: Record<CrateMove['kind'], IconName> = {
  RETAILER_ISSUE: 'arrow-up-circle',
  RETAILER_RETURN: 'arrow-down-circle',
  ADJUSTMENT: 'swap-vertical',
  DAIRY_ISSUE: 'arrow-down-circle',
  DAIRY_RETURN: 'arrow-up-circle',
};

/** What the shop holds now and the latest movements behind it (FR-CRT-10). */
function Crates({ retailer: r }: { retailer: Retailer }) {
  const { t } = useTranslation(['crates', 'mobile']);
  const lang = useLang();
  const moves = useRetailers((s) => s.moves);
  const balance = crateBalance(moves, r.id);
  const recent = moves
    .filter((m) => m.retailerId === r.id)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
    .slice(0, 5);
  return (
    <View style={{ gap: 10 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
          padding: 16,
          borderRadius: radii.lg + 4,
          backgroundColor: colors.primarySoft,
          borderWidth: 1,
          borderColor: colors.primarySoftHover,
        }}
      >
        <View
          style={{
            width: 52,
            height: 52,
            borderRadius: 16,
            backgroundColor: colors.surface,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="cube" size={26} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="caption" color={colors.textSecondary}>
            {t('mobile:retailers.crateBalance')}
          </Text>
          <Text variant="title" weight="bold" color={colors.primaryText}>
            {t('mobile:retailers.crateUnit', { count: balance })}
          </Text>
        </View>
      </View>
      <Text variant="label" weight="bold" color={colors.textMuted} style={{ paddingHorizontal: 4 }}>
        {t('crates:retailerCard.recent')}
      </Text>
      {recent.length === 0 ? (
        <Text color={colors.textMuted} style={{ paddingHorizontal: 4 }}>
          {t('mobile:retailers.noMoves')}
        </Text>
      ) : (
        <GroupedList>
          {recent.map((m) => {
            const out = m.kind === 'RETAILER_RETURN';
            return (
              <View
                key={m.id}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
              >
                <Ionicons
                  name={MOVE_ICON[m.kind]}
                  size={26}
                  color={out ? colors.info : colors.primaryAccent}
                />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text weight="bold" numberOfLines={1}>
                    {t(`crates:kinds.${m.kind}`)}
                  </Text>
                  <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                    {formatBusinessDate(m.date, lang)} ·{' '}
                    {m.id < 0 ? t('mobile:offline.waitingShop') : m.number}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text weight="bold" color={out ? colors.infoText : colors.primaryText}>
                    {out ? '−' : '+'}
                    {m.quantity}
                  </Text>
                  <Badge tone={m.status === 'VERIFIED' ? 'success' : 'info'}>
                    {t(`crates:status.${m.status}`)}
                  </Badge>
                </View>
              </View>
            );
          })}
        </GroupedList>
      )}
    </View>
  );
}

/** Activate or deactivate, always with a reason (FR-RET-07, DEC-023). */
function StatusSheet({
  retailer: r,
  visible,
  onClose,
}: {
  retailer: Retailer;
  visible: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation(['parties', 'mobile', 'common']);
  const setStatus = useRetailers((s) => s.setStatus);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const active = r.status === 'ACTIVE';
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={t(active ? 'parties:retailers.deactivateTitle' : 'parties:retailers.activateTitle', {
        name: r.shopName,
      })}
      subtitle={active ? t('parties:retailers.deactivateBody') : undefined}
    >
      <View style={{ gap: 6 }}>
        <Text variant="label">
          {t('parties:distributors.statusReason')}
          <Text variant="label" color={colors.dangerText}>
            {' *'}
          </Text>
        </Text>
        <TextInput
          value={reason}
          onChangeText={(v) => {
            setReason(v);
            setError(null);
          }}
          multiline
          maxLength={255}
          accessibilityLabel={t('parties:distributors.statusReason')}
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
        {error ? (
          <Text variant="caption" color={colors.dangerText} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
      </View>
      <Button
        variant={active ? 'danger' : 'primary'}
        icon="power"
        title={
          active
            ? t('parties:distributors.actions.deactivate')
            : t('parties:distributors.actions.reactivate')
        }
        onPress={async () => {
          if (!reason.trim()) {
            setError(t('mobile:retailers.reasonRequired'));
            return;
          }
          let result: Awaited<ReturnType<typeof setStatus>>;
          try {
            result = await setStatus(r.id, reason.trim());
          } catch (err) {
            setError(apiErrorText(t, err));
            return;
          }
          if ('error' in result) {
            setError(t('mobile:retailers.duplicate'));
            return;
          }
          toast(
            t(
              result.retailer.status === 'ACTIVE'
                ? 'mobile:retailers.activated'
                : 'mobile:retailers.deactivated',
              {
                name: r.shopName,
              },
            ),
          );
          setReason('');
          onClose();
        }}
      />
      <Button variant="ghost" title={t('common:actions.back')} onPress={onClose} />
    </Sheet>
  );
}

import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, ScrollView, View } from 'react-native';
import { formatIndianMobile } from '@dms/domain';
import { formatDateTime, localized } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { Badge } from '@/components/badges';
import { GroupedList, ListRow } from '@/components/home/list';
import { Reveal } from '@/components/motion';
import { CallButton, ShopAvatar } from '@/components/retailers/parts';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { ButtonRow, InfoRow, ReasonSheet } from '@/components/staff/admin';
import { Chip, SectionTitle } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { routeOf, useDistributors } from '@/lib/staff/dairy';
import {
  reassignRetailer,
  toggleRetailerStatus,
  reassignRetailerLive,
  toggleRetailerStatusLive,
  useAllRetailers,
  useLiveShopHistory,
  useStaffRetailers,
  type StaffRetailerError,
} from '@/lib/staff/retailers';
import { colors, radii, shadows } from '@/theme';

/**
 * One shop for staff (as the web admin's retailer page): who and where it is,
 * its distributor, activate or deactivate with a reason, and move it to
 * another distributor (admins), with the history of moves.
 */
export default function StaffShopScreen() {
  const { t } = useTranslation(['parties', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const { id } = useLocalSearchParams<{ id: string }>();
  const r = useAllRetailers().find((x) => x.id === Number(id));
  const distributors = useDistributors();
  // With the API: this shop's moves between distributors, from it (no-op on the demo).
  useLiveShopHistory(Number(id));
  const allMoves = useStaffRetailers((s) => s.moves);
  const moves = allMoves.filter((m) => m.retailerId === Number(id));
  const [asking, setAsking] = useState(false);
  const [moving, setMoving] = useState(false);
  const [to, setTo] = useState<number | null>(null);
  const [why, setWhy] = useState(false);

  if (!r || !staff.inScope(r.routeId))
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader title={t('parties:retailers.notFound')} fallback={'/shops' as Href} />
        <Text color={colors.textMuted} align="center" style={{ marginTop: 40 }}>
          {r ? t('mobile:manage.shopNotOnYourRoutes') : t('parties:retailers.notFound')}
        </Text>
      </View>
    );

  const route = routeOf(r.routeId);
  const active = r.status === 'ACTIVE';
  const nameOf = (did: number) => distributors.find((d) => d.id === did)?.firmName ?? '';
  const targets = distributors.filter(
    (d) =>
      d.status === 'ACTIVE' &&
      d.id !== r.distributorId &&
      d.routeId !== null &&
      staff.inScope(d.routeId),
  );
  const errorText = (e: StaffRetailerError | string) =>
    e === 'DUPLICATE'
      ? t('mobile:manage.shopDuplicate')
      : e === 'REASON_REQUIRED'
        ? t('mobile:staff.reasonNeeded')
        : t(`errors:${e}` as 'errors:INTERNAL_ERROR');

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title={r.shopName} subtitle={r.code} fallback={'/shops' as Href} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 40 }}>
        <Reveal index={0}>
          <View
            style={[
              {
                borderRadius: radii.lg + 6,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.borderSubtle,
                padding: 16,
                gap: 12,
              },
              shadows.sm,
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <ShopAvatar name={r.shopName} inactive={!active} size={52} />
              <View style={{ flex: 1, gap: 3 }}>
                <Text variant="subheading" weight="bold">
                  {r.shopName}
                </Text>
                <Text variant="caption" color={colors.textMuted}>
                  {[r.ownerName, formatIndianMobile(r.mobile)].filter(Boolean).join(' · ')}
                </Text>
                <Badge tone={active ? 'success' : 'neutral'}>
                  {active
                    ? t('mobile:retailers.statusActive')
                    : t('mobile:retailers.statusInactive')}
                </Badge>
              </View>
              <CallButton mobile={r.mobile} name={r.shopName} />
            </View>
            {!active && r.statusReason ? (
              <View
                style={{
                  borderRadius: radii.md,
                  backgroundColor: colors.surfaceHover,
                  padding: 10,
                }}
              >
                <Text variant="caption" weight="semibold" color={colors.textSecondary}>
                  {t('parties:distributors.reason', { reason: r.statusReason })}
                </Text>
              </View>
            ) : null}
            {staff.can('retailers.status') || staff.can('retailers.reassign') ? (
              <ButtonRow>
                {staff.can('retailers.reassign') ? (
                  <Button
                    variant="secondary"
                    icon="swap-horizontal"
                    title={t('mobile:manage.move')}
                    accessibilityLabel={t('parties:retailers.reassign')}
                    disabled={targets.length === 0}
                    onPress={() => {
                      setTo(null);
                      setMoving(true);
                    }}
                  />
                ) : null}
                {staff.can('retailers.status') ? (
                  <Button
                    variant={active ? 'secondary' : 'primary'}
                    icon={active ? 'remove-circle-outline' : 'checkmark-circle-outline'}
                    title={
                      active
                        ? t('parties:distributors.actions.deactivate')
                        : t('mobile:manage.activate')
                    }
                    onPress={() => setAsking(true)}
                  />
                ) : null}
              </ButtonRow>
            ) : null}
          </View>
        </Reveal>

        <Reveal index={1} style={{ gap: 10 }}>
          <SectionTitle>{t('parties:retailers.columns.distributor')}</SectionTitle>
          <GroupedList>
            <ListRow
              icon="business-outline"
              title={r.distributorName ?? ''}
              subtitle={route ? localized(route.nameEn, route.nameHi, lang) : undefined}
              onPress={
                staff.can('distributors.view')
                  ? () => router.push(`/distributors/${r.distributorId}` as Href)
                  : undefined
              }
            />
          </GroupedList>
        </Reveal>

        <Reveal index={2} style={{ gap: 10 }}>
          <SectionTitle>{t('mobile:retailers.details')}</SectionTitle>
          <GroupedList>
            <InfoRow
              label={t('parties:distributors.fields.address')}
              value={[r.address, r.locality, r.city, r.pincode].filter(Boolean).join(', ')}
            />
            <InfoRow
              label={t('mobile:retailers.locationShort')}
              value={
                r.latitude !== null && r.locationCapturedAt ? (
                  <Text weight="semibold">
                    {t('parties:retailers.locationCaptured')} ·{' '}
                    {t('parties:retailers.accuracy', { m: r.locationAccuracyM ?? 0 })}
                  </Text>
                ) : (
                  <Badge tone="warning" icon="location-outline">
                    {t('parties:retailers.missingLocation')}
                  </Badge>
                )
              }
              right={
                r.latitude !== null ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('parties:retailers.directions')}
                    hitSlop={6}
                    onPress={() =>
                      void Linking.openURL(
                        `https://www.google.com/maps/dir/?api=1&destination=${r.latitude},${r.longitude}`,
                      )
                    }
                  >
                    <Ionicons name="navigate-circle-outline" size={26} color={colors.primary} />
                  </Pressable>
                ) : undefined
              }
            />
            {r.altMobile ? (
              <InfoRow
                label={t('mobile:retailers.contact')}
                value={formatIndianMobile(r.altMobile)}
              />
            ) : null}
          </GroupedList>
        </Reveal>

        <Reveal index={3} style={{ gap: 10 }}>
          <SectionTitle>{t('parties:retailers.history')}</SectionTitle>
          {moves.length === 0 ? (
            <Text color={colors.textMuted}>{t('parties:retailers.noHistory')}</Text>
          ) : (
            <GroupedList>
              {moves.map((m, i) => (
                <InfoRow
                  key={i}
                  label={`${formatDateTime(m.at, lang)} · ${m.by}`}
                  value={
                    <View style={{ gap: 2 }}>
                      <Text weight="semibold">
                        {nameOf(m.fromDistributorId)} → {nameOf(m.toDistributorId)}
                      </Text>
                      <Text variant="caption" color={colors.textMuted}>
                        {m.reason}
                      </Text>
                    </View>
                  }
                />
              ))}
            </GroupedList>
          )}
        </Reveal>
      </ScrollView>

      <ReasonSheet
        visible={asking}
        title={
          active
            ? t('parties:retailers.deactivateTitle', { name: r.shopName })
            : t('parties:retailers.activateTitle', { name: r.shopName })
        }
        body={active ? t('parties:retailers.deactivateBody') : undefined}
        label={t('mobile:staff.reasonLabel')}
        confirmLabel={
          active ? t('parties:distributors.actions.deactivate') : t('mobile:manage.activate')
        }
        danger={active}
        onClose={() => setAsking(false)}
        onConfirm={async (reason) => {
          const e = LIVE
            ? await toggleRetailerStatusLive(r, reason)
            : toggleRetailerStatus(r, reason, staff.name);
          setAsking(false);
          if (e) return toast(errorText(e), 'error');
          toast(
            active
              ? t('parties:retailers.toast.deactivated', { name: r.shopName })
              : t('parties:retailers.toast.activated', { name: r.shopName }),
          );
        }}
      />

      <Sheet
        visible={moving && !why}
        onClose={() => setMoving(false)}
        title={t('parties:retailers.reassignTitle', { name: r.shopName })}
        subtitle={t('parties:retailers.reassignBody', { from: r.distributorName })}
      >
        <Text variant="label">{t('parties:retailers.newDistributor')}</Text>
        <ScrollView
          style={{ maxHeight: 260 }}
          contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
        >
          {targets.map((d) => (
            <Chip key={d.id} label={d.firmName} on={to === d.id} onPress={() => setTo(d.id)} />
          ))}
        </ScrollView>
        <Button
          icon="arrow-forward"
          title={t('mobile:manage.next')}
          disabled={to === null}
          onPress={() => setWhy(true)}
        />
        <Button
          variant="ghost"
          title={t('common:actions.cancel')}
          onPress={() => setMoving(false)}
        />
      </Sheet>
      <ReasonSheet
        visible={why}
        title={t('parties:retailers.reassignTitle', { name: r.shopName })}
        body={to ? `${r.distributorName} → ${nameOf(to)}` : undefined}
        label={t('parties:retailers.reassignReason')}
        confirmLabel={t('mobile:manage.move')}
        danger={false}
        onClose={() => setWhy(false)}
        onConfirm={async (reason) => {
          if (to === null) return;
          const e = LIVE
            ? await reassignRetailerLive(r, to, reason)
            : reassignRetailer(r, to, reason, staff.name);
          setWhy(false);
          setMoving(false);
          if (e) return toast(errorText(e), 'error');
          toast(t('parties:retailers.toast.reassigned', { name: r.shopName, to: nameOf(to) }));
        }}
      />
    </View>
  );
}

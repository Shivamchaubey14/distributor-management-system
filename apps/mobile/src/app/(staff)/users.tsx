import { Ionicons } from '@expo/vector-icons';
import type { Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { normaliseIndianMobile } from '@dms/domain';
import { formatDateTime, localized } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { saveUserLive, setUserStatusLive } from '@/lib/staff/live-admin';
import { PLATFORM_ERRORS } from '@/lib/staff/platform';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { ShopAvatar } from '@/components/retailers/parts';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { EmptyState, SearchBox } from '@/components/staff/admin';
import { Chip } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Field, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useMasters } from '@/lib/masters-live';
import { useStaff } from '@/lib/staff/access';
import { liveRoutes } from '@/lib/staff/dairy';
import {
  saveUser,
  setUserStatus,
  usePlatform,
  type PlatformError,
  type StaffUserRow,
} from '@/lib/staff/platform';
import { useSession } from '@/stores/session';
import { colors } from '@/theme';

/**
 * Staff users (as the web admin's Users): who signs in, their roles and route
 * scope; add a user, change roles and routes, deactivate or activate. A
 * change applies to that user's screens straight away; a deactivated user is
 * signed out and cannot sign in.
 */
export default function StaffUsersScreen() {
  const { t } = useTranslation(['administration', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const me = useSession((s) => s.session?.login ?? '');
  const users = usePlatform((s) => s.users);
  const roles = usePlatform((s) => s.roles);
  const routes = liveRoutes(useMasters((s) => s.rows.routes)).filter((r) => r.isActive);
  const canManage = staff.can('users.manage');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<StaffUserRow | 'new' | null>(null);
  const [confirm, setConfirm] = useState<StaffUserRow | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [roleIds, setRoleIds] = useState<number[]>([]);
  const [routeIds, setRouteIds] = useState<number[]>([]);
  const [twoFactor, setTwoFactor] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needle = q.trim().toLowerCase();
  const staffRoles = roles.filter((r) => r.code !== 'DISTRIBUTOR');
  const roleName = (id: number) => {
    const r = roles.find((x) => x.id === id);
    return r ? localized(r.nameEn, r.nameHi, lang) : '';
  };

  const list = useMemo(
    () =>
      users.filter(
        (u) =>
          !needle || [u.fullName, u.email, u.mobile].some((x) => x.toLowerCase().includes(needle)),
      ),
    [users, needle],
  );
  const current = open && open !== 'new' ? users.find((u) => u.id === open.id) : undefined;

  const edit = (u: StaffUserRow | 'new') => {
    setOpen(u);
    setName(u === 'new' ? '' : u.fullName);
    setEmail(u === 'new' ? '' : u.email);
    setMobile(u === 'new' ? '' : u.mobile.replace('+91', ''));
    setRoleIds(u === 'new' ? [] : [...u.roleIds]);
    setRouteIds(u === 'new' ? [] : [...u.routeIds]);
    setTwoFactor(u === 'new' ? false : u.twoFactor);
    setError(null);
  };
  const errorText = (e: PlatformError) =>
    ({
      NAME: t('mobile:manage.fillRequired'),
      EMAIL: t('mobile:manage.badEmail'),
      MOBILE: t('mobile:manage.badMobile'),
      EMAIL_TAKEN: t('mobile:manage.userTaken'),
      ROLE: t('mobile:manage.pickRole'),
    })[e as 'NAME'] ?? t('mobile:manage.fillRequired');

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('administration:users.title')}
        subtitle={t('mobile:manage.userCount', { count: list.length })}
        fallback={'/staff-more' as Href}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        {canManage ? (
          <Button
            icon="person-add-outline"
            title={t('administration:users.add')}
            onPress={() => edit('new')}
          />
        ) : null}
        <SearchBox
          value={q}
          onChange={setQ}
          placeholder={t('administration:users.searchPlaceholder')}
        />
        {list.length === 0 ? (
          <EmptyState icon="people-outline" title={t('mobile:manage.noRecords')} />
        ) : (
          <Reveal index={0}>
            <GroupedList>
              {list.map((u) => (
                <PressableScale
                  key={u.id}
                  onPress={canManage ? () => edit(u) : undefined}
                  accessibilityLabel={u.fullName}
                >
                  <View
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}
                  >
                    <ShopAvatar name={u.fullName} inactive={u.status !== 'ACTIVE'} size={44} />
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text weight="bold" numberOfLines={1}>
                        {u.fullName}
                        {u.email === me ? ` ${t('administration:users.you')}` : ''}
                      </Text>
                      <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                        {u.roleIds.map(roleName).join(', ')} ·{' '}
                        {u.routeIds.length === 0
                          ? t('administration:users.allRoutes')
                          : t('administration:users.routeCount', { count: u.routeIds.length })}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Badge
                          tone={
                            u.status === 'ACTIVE'
                              ? 'success'
                              : u.status === 'LOCKED'
                                ? 'danger'
                                : 'neutral'
                          }
                        >
                          {t(`administration:users.status.${u.status}`)}
                        </Badge>
                        <Text
                          variant="caption"
                          color={colors.textMuted}
                          singleLine
                          style={{ flexShrink: 1 }}
                        >
                          {u.lastLoginAt
                            ? formatDateTime(u.lastLoginAt, lang)
                            : t('administration:users.never')}
                        </Text>
                      </View>
                    </View>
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
        visible={open !== null && !confirm}
        onClose={() => setOpen(null)}
        title={
          open === 'new'
            ? t('administration:users.add')
            : t('administration:users.editTitle', { name: current?.fullName ?? '' })
        }
        subtitle={
          open === 'new' ? t('mobile:manage.newUserHint') : t('administration:users.editHint')
        }
      >
        <ScrollView
          style={{ maxHeight: 520 }}
          contentContainerStyle={{ gap: 12 }}
          keyboardShouldPersistTaps="handled"
        >
          <Field
            label={t('administration:users.columns.name')}
            required
            value={name}
            onChangeText={setName}
            maxLength={120}
          />
          <Field
            label={t('administration:users.fields.email')}
            required
            autoCapitalize="none"
            keyboardType="email-address"
            value={email}
            onChangeText={setEmail}
            maxLength={120}
          />
          <Field
            label={t('administration:users.columns.mobile')}
            required
            prefix="+91"
            keyboardType="phone-pad"
            value={mobile}
            onChangeText={(v) => setMobile(v.replace(/\D/g, '').slice(0, 10))}
          />
          <Text variant="label">{t('administration:users.columns.roles')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {staffRoles.map((r) => {
              const on = roleIds.includes(r.id);
              return (
                <Chip
                  key={r.id}
                  label={localized(r.nameEn, r.nameHi, lang)}
                  on={on}
                  onPress={() =>
                    setRoleIds(on ? roleIds.filter((x) => x !== r.id) : [...roleIds, r.id])
                  }
                />
              );
            })}
          </View>
          <Text variant="label">{t('administration:users.fields.scope')}</Text>
          <Text variant="caption" color={colors.textMuted}>
            {t('administration:users.fields.scopeHelper')}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {routes.map((r) => {
              const on = routeIds.includes(r.id);
              return (
                <Chip
                  key={r.id}
                  label={localized(r.nameEn, r.nameHi, lang)}
                  on={on}
                  onPress={() =>
                    setRouteIds(on ? routeIds.filter((x) => x !== r.id) : [...routeIds, r.id])
                  }
                />
              );
            })}
          </View>
          <Text variant="label">{t('administration:users.fields.twoFactor')}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Chip label={t('masters:yes')} on={twoFactor} onPress={() => setTwoFactor(true)} />
            <Chip label={t('masters:no')} on={!twoFactor} onPress={() => setTwoFactor(false)} />
          </View>
          {error ? (
            <Text variant="caption" color={colors.dangerText} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
        </ScrollView>
        <Button
          icon="checkmark"
          title={open === 'new' ? t('administration:users.create') : t('common:actions.save')}
          onPress={async () => {
            const input = {
              id: current?.id,
              fullName: name,
              email,
              mobile: normaliseIndianMobile(mobile) ?? `+91${mobile}`,
              roleIds,
              routeIds,
              twoFactor,
            };
            const res = LIVE ? await saveUserLive(input) : saveUser(input, staff.name);
            if (typeof res === 'string')
              return setError(
                PLATFORM_ERRORS.includes(res)
                  ? errorText(res)
                  : t(`errors:${res as string}` as 'errors:INTERNAL_ERROR'),
              );
            toast(
              current
                ? t('administration:users.toast.saved', { name: res.fullName })
                : t('mobile:manage.userCreated', { name: res.fullName }),
            );
            setOpen(null);
          }}
        />
        {current && current.email !== me ? (
          <Button
            variant={current.status === 'ACTIVE' ? 'danger' : 'secondary'}
            title={
              current.status === 'ACTIVE'
                ? t('administration:users.actions.deactivate')
                : t('administration:users.actions.activate')
            }
            onPress={() => setConfirm(current)}
          />
        ) : null}
        <Button variant="ghost" title={t('common:actions.cancel')} onPress={() => setOpen(null)} />
      </Sheet>

      <Sheet
        visible={!!confirm}
        onClose={() => setConfirm(null)}
        title={
          confirm
            ? confirm.status === 'ACTIVE'
              ? t('administration:users.confirm.statusOff', { name: confirm.fullName })
              : t('administration:users.confirm.statusOn', { name: confirm.fullName })
            : ''
        }
        subtitle={
          confirm?.status === 'ACTIVE'
            ? t('administration:users.confirm.statusBodyOff')
            : t('administration:users.confirm.statusBodyOn')
        }
      >
        <Button
          variant={confirm?.status === 'ACTIVE' ? 'danger' : 'primary'}
          title={
            confirm?.status === 'ACTIVE'
              ? t('administration:users.actions.deactivate')
              : t('administration:users.actions.activate')
          }
          onPress={async () => {
            if (!confirm) return;
            const to = confirm.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
            const e = LIVE
              ? await setUserStatusLive(confirm.id, to)
              : setUserStatus(confirm.id, to, staff.name, me);
            if (!e) toast(t('administration:users.toast.status', { name: confirm.fullName }));
            setConfirm(null);
            setOpen(null);
          }}
        />
        <Button
          variant="ghost"
          title={t('common:actions.cancel')}
          onPress={() => setConfirm(null)}
        />
      </Sheet>
    </View>
  );
}

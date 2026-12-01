import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { PERMISSIONS, type Permission } from '@dms/contracts';
import { localized } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { deleteRoleLive, saveRoleLive } from '@/lib/staff/live-admin';
import { PLATFORM_ERRORS } from '@/lib/staff/platform';
import { GroupedList } from '@/components/home/list';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { SectionTitle } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Field, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { deleteRole, saveRole, usePlatform, type PlatformError } from '@/lib/staff/platform';
import { colors } from '@/theme';

/** Permission groups, as the web's role form (administration:permissions.groups). */
const GROUP_OF: Record<string, string> = {
  dashboard: 'dashboard',
  distributors: 'distributors',
  profile: 'profile',
  retailers: 'retailers',
  products: 'products',
  categories: 'products',
  prices: 'products',
  orders: 'orders',
  crates: 'crates',
  grn: 'stock',
  stock: 'stock',
  accounts: 'accounts',
  reports: 'reports',
  notifications: 'notifications',
  announcements: 'notifications',
  masters: 'masters',
  users: 'administration',
  roles: 'administration',
  settings: 'administration',
  audit: 'administration',
};
const GROUPS = [...new Set(Object.values(GROUP_OF))];
const groupOf = (p: Permission) => GROUP_OF[p.split('.')[0]!] ?? 'administration';

/**
 * One role: its names and what it may do, grouped as on the web. System
 * roles are read-only; custom roles are created, changed and deleted here
 * (roles.manage). Users with several roles get all their permissions.
 */
export default function StaffRoleScreen() {
  const { t } = useTranslation(['administration', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const { id } = useLocalSearchParams<{ id: string }>();
  const roles = usePlatform((s) => s.roles);
  const users = usePlatform((s) => s.users);
  const role = id === 'new' ? undefined : roles.find((r) => r.id === Number(id));
  const readOnly = !staff.can('roles.manage') || !!role?.isSystem;
  const [code, setCode] = useState(role?.code ?? '');
  const [nameEn, setNameEn] = useState(role?.nameEn ?? '');
  const [nameHi, setNameHi] = useState(role?.nameHi ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [perms, setPerms] = useState<Permission[]>(role ? [...role.permissions] : []);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  if (id !== 'new' && !role)
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader title={t('mobile:manage.notFound')} fallback={'/roles' as Href} />
      </View>
    );

  const toggle = (p: Permission) =>
    setPerms(perms.includes(p) ? perms.filter((x) => x !== p) : [...perms, p]);
  const label = (p: Permission) => t(`administration:permissions.items.${p.replace(/\./g, '_')}`);
  const inUse = role ? users.some((u) => u.roleIds.includes(role.id)) : false;
  const errorText = (e: PlatformError) =>
    e === 'CODE'
      ? t('administration:roles.fields.codeHelper')
      : e === 'CODE_TAKEN'
        ? t('mobile:manage.codeTaken')
        : e === 'PERMISSIONS'
          ? t('mobile:manage.pickPermission')
          : t('mobile:manage.fillRequired');

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={role ? localized(role.nameEn, role.nameHi, lang) : t('administration:roles.add')}
        subtitle={t('administration:roles.permissionCount', { count: perms.length })}
        fallback={'/roles' as Href}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <Text variant="caption" color={colors.textMuted}>
          {readOnly ? t('administration:roles.readOnlyHint') : t('administration:roles.formHint')}
        </Text>
        <Field
          label={t('administration:roles.fields.code')}
          helper={t('administration:roles.fields.codeHelper')}
          required
          autoCapitalize="characters"
          value={code}
          onChangeText={setCode}
          editable={!readOnly && !role}
          maxLength={40}
        />
        <Field
          label={t('administration:roles.fields.nameEn')}
          required
          value={nameEn}
          onChangeText={setNameEn}
          editable={!readOnly}
          maxLength={80}
        />
        <Field
          label={t('administration:roles.fields.nameHi')}
          required
          value={nameHi}
          onChangeText={setNameHi}
          editable={!readOnly}
          maxLength={80}
        />
        <Field
          label={t('administration:roles.fields.description')}
          value={description}
          onChangeText={setDescription}
          editable={!readOnly}
          maxLength={255}
        />
        {GROUPS.map((g) => {
          const items = PERMISSIONS.filter((p) => groupOf(p) === g);
          return (
            <View key={g} style={{ gap: 8 }}>
              <SectionTitle>{t(`administration:permissions.groups.${g}`)}</SectionTitle>
              <GroupedList>
                {items.map((p) => {
                  const on = perms.includes(p);
                  return (
                    <Pressable
                      key={p}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on, disabled: readOnly }}
                      disabled={readOnly}
                      onPress={() => toggle(p)}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 13 }}
                    >
                      <Ionicons
                        name={on ? 'checkbox' : 'square-outline'}
                        size={22}
                        color={on ? colors.primary : colors.textDisabled}
                      />
                      <Text
                        style={{ flex: 1 }}
                        color={readOnly && !on ? colors.textMuted : colors.text}
                      >
                        {label(p)}
                      </Text>
                    </Pressable>
                  );
                })}
              </GroupedList>
            </View>
          );
        })}
        {error ? (
          <Text variant="caption" color={colors.dangerText} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
        {!readOnly ? (
          <Button
            icon="checkmark"
            title={t('common:actions.save')}
            onPress={async () => {
              const input = { id: role?.id, code, nameEn, nameHi, description, permissions: perms };
              const res = LIVE ? await saveRoleLive(input) : saveRole(input, staff.name);
              if (typeof res === 'string')
                return setError(
                  PLATFORM_ERRORS.includes(res)
                    ? errorText(res)
                    : t(`errors:${res as string}` as 'errors:INTERNAL_ERROR'),
                );
              toast(
                t('administration:roles.toast.saved', {
                  name: localized(res.nameEn, res.nameHi, lang),
                }),
              );
              router.back();
            }}
          />
        ) : null}
        {role && !role.isSystem && staff.can('roles.manage') ? (
          <Button
            variant="danger"
            icon="trash-outline"
            title={t('mobile:manage.delete')}
            onPress={() => setDeleting(true)}
          />
        ) : null}
      </ScrollView>
      <Sheet
        visible={deleting}
        onClose={() => setDeleting(false)}
        title={role ? t('administration:roles.deleteTitle', { name: role.nameEn }) : ''}
        subtitle={inUse ? t('administration:roles.inUse') : undefined}
      >
        {!inUse ? (
          <Button
            variant="danger"
            title={t('mobile:manage.delete')}
            onPress={async () => {
              if (!role || (LIVE ? await deleteRoleLive(role.id) : deleteRole(role.id, staff.name)))
                return setDeleting(false);
              toast(t('administration:roles.toast.deleted', { name: role.nameEn }));
              setDeleting(false);
              router.back();
            }}
          />
        ) : null}
        <Button
          variant="ghost"
          title={t('common:actions.cancel')}
          onPress={() => setDeleting(false)}
        />
      </Sheet>
    </View>
  );
}

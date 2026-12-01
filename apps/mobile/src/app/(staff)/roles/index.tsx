import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { localized } from '@dms/i18n';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { Button, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { usePlatform } from '@/lib/staff/platform';
import { colors } from '@/theme';

/** Roles (as the web admin's Roles): system roles, fixed, and custom ones built from permissions. */
export default function StaffRolesScreen() {
  const { t } = useTranslation(['administration', 'mobile']);
  const lang = useLang();
  const staff = useStaff();
  const roles = usePlatform((s) => s.roles);
  const users = usePlatform((s) => s.users);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title={t('administration:roles.title')} fallback={'/staff-more' as Href} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        <Text variant="caption" color={colors.textMuted}>
          {t('administration:roles.description')}
        </Text>
        {staff.can('roles.manage') ? (
          <Button
            icon="add"
            title={t('administration:roles.add')}
            onPress={() => router.push('/roles/new' as Href)}
          />
        ) : null}
        <Reveal index={0}>
          <GroupedList>
            {roles.map((r) => (
              <PressableScale
                key={r.id}
                onPress={() => router.push(`/roles/${r.id}` as Href)}
                accessibilityLabel={r.nameEn}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
                  <View style={{ flex: 1, gap: 3 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text weight="bold" singleLine style={{ flexShrink: 1 }}>
                        {localized(r.nameEn, r.nameHi, lang)}
                      </Text>
                      <Badge tone={r.isSystem ? 'info' : 'success'}>
                        {r.isSystem
                          ? t('administration:roles.system')
                          : t('administration:roles.custom')}
                      </Badge>
                    </View>
                    {r.description ? (
                      <Text variant="caption" color={colors.textMuted} numberOfLines={2}>
                        {r.description}
                      </Text>
                    ) : null}
                    <Text variant="caption" weight="semibold" color={colors.textSecondary}>
                      {t('administration:roles.permissionCount', { count: r.permissions.length })} ·{' '}
                      {t('administration:roles.userCount', {
                        count: users.filter((u) => u.roleIds.includes(r.id)).length,
                      })}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                </View>
              </PressableScale>
            ))}
          </GroupedList>
        </Reveal>
      </ScrollView>
    </View>
  );
}

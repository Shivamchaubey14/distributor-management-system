import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { LinearGradient } from 'expo-linear-gradient';
import { router, type Href } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { localized } from '@dms/i18n';
import { GroupedList, ListRow, SectionHeader } from '@/components/home/list';
import { Badge } from '@/components/badges';
import { LanguageSwitch } from '@/components/language-switch';
import { Reveal } from '@/components/motion';
import { Sheet } from '@/components/sheet';
import { Button, Screen, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { signOutEverywhere } from '@/lib/sign-out';
import { useStaff } from '@/lib/staff/access';
import { useDistributors } from '@/lib/staff/dairy';
import { usePendingDocuments } from '@/lib/staff/parties';
import { useReturnsToVerify } from '@/lib/staff/crates';
import { useStaffNotifications } from '@/lib/staff/staff-notifications';
import { useSession } from '@/stores/session';
import { colors, radii, shadows } from '@/theme';

interface Entry {
  key: string;
  icon: ComponentProps<typeof ListRow>['icon'];
  title: string;
  subtitle: string;
  to: Href;
  count?: number;
  show: boolean;
}

/**
 * Staff More: who is signed in (role and routes), what they can manage on the
 * phone (each entry only for the roles allowed it, as the web admin's menu),
 * language, and sign out.
 */
export default function StaffMoreScreen() {
  const { t } = useTranslation([
    'nav',
    'mobile',
    'common',
    'parties',
    'crates',
    'accounts',
    'catalogue',
    'masters',
    'administration',
    'notifications',
    'adminOrders',
    'stock',
    'assistant',
  ]);
  const lang = useLang();
  const staff = useStaff();
  const login = useSession((s) => s.session?.login ?? '');
  const [confirm, setConfirm] = useState(false);
  const distributors = useDistributors();
  const pendingApps = distributors.filter((d) => d.status === 'PENDING_APPROVAL').length;
  const pendingDocs = usePendingDocuments();
  const returns = useReturnsToVerify().length;
  const unread = useStaffNotifications((s) => s.items.filter((n) => !n.read).length);
  const manage: Entry[] = [
    {
      key: 'windows',
      icon: 'time-outline',
      title: t('adminOrders:windows.title'),
      subtitle: t('mobile:manage.windowsSub'),
      to: '/order-windows' as Href,
      // For those who handle incoming orders, not the dispatcher (DEC-073).
      show: staff.can('orders.confirm'),
    },
    {
      key: 'notifications',
      icon: 'notifications-outline',
      title: t('notifications:title'),
      subtitle: t('mobile:manage.notificationsSub'),
      to: '/staff-notifications' as Href,
      count: unread,
      show: staff.can('notifications.view'),
    },
    {
      key: 'registrations',
      icon: 'person-add-outline',
      title: t('parties:registrations.title'),
      subtitle: t('mobile:manage.registrationsSub'),
      to: '/registrations' as Href,
      count: pendingApps,
      show: staff.can('distributors.approve'),
    },
    {
      key: 'distributors',
      icon: 'people-outline',
      title: t('parties:distributors.title'),
      subtitle: t('mobile:manage.distributorsSub'),
      to: '/distributors' as Href,
      count: staff.can('distributors.documents.verify') ? pendingDocs : 0,
      show: staff.can('distributors.view'),
    },
    {
      key: 'shops',
      icon: 'storefront-outline',
      title: t('parties:retailers.title'),
      subtitle: t('mobile:manage.shopsSub'),
      to: '/shops' as Href,
      show: staff.can('retailers.view'),
    },
    {
      key: 'crates',
      icon: 'cube-outline',
      title: t('crates:admin.title'),
      subtitle: t('mobile:manage.cratesSub'),
      to: '/crate-desk' as Href,
      count: staff.can('crates.verify') && staff.inScope(1) ? returns : 0,
      show: staff.can('crates.view'),
    },
    {
      key: 'accounts',
      icon: 'wallet-outline',
      title: t('accounts:adminTitle'),
      subtitle: t('mobile:manage.accountsSub'),
      to: '/accounts' as Href,
      show: staff.can('accounts.view'),
    },
    {
      key: 'reports',
      icon: 'stats-chart-outline',
      title: t('mobile:reports.title'),
      subtitle: t('mobile:manage.reportsSub'),
      to: '/dairy-reports' as Href,
      show: staff.can('reports.view'),
    },
  ];
  const stockItems: Entry[] = [
    {
      key: 'grn',
      icon: 'bus-outline',
      title: t('stock:grn.title'),
      subtitle: t('mobile:grn.subtitle'),
      to: '/grn' as Href,
      show: staff.can('grn.view'),
    },
    {
      key: 'stock',
      icon: 'file-tray-stacked-outline',
      title: t('stock:register.title'),
      subtitle: t('mobile:grn.stockSub'),
      to: '/stock-register' as Href,
      show: staff.can('stock.view'),
    },
  ];
  const catalogue: Entry[] = [
    {
      key: 'products',
      icon: 'cube-outline',
      title: t('catalogue:products.title'),
      subtitle: t('mobile:manage.productsSub'),
      to: '/products' as Href,
      show: staff.can('products.view'),
    },
    {
      key: 'categories',
      icon: 'pricetag-outline',
      title: t('masters:categories.title'),
      subtitle: t('mobile:manage.categoriesSub'),
      to: '/categories' as Href,
      show: staff.can('categories.manage'),
    },
    {
      key: 'prices',
      icon: 'cash-outline',
      title: t('catalogue:prices.title'),
      subtitle: t('mobile:manage.pricesSub'),
      to: '/prices' as Href,
      show: staff.can('prices.view'),
    },
  ];
  const masters: Entry[] = [
    {
      key: 'routes',
      icon: 'navigate-outline',
      title: t('masters:routes.title'),
      to: '/masters/routes' as Href,
    },
    {
      key: 'cycles',
      icon: 'time-outline',
      title: t('masters:deliveryCycles.title'),
      to: '/masters/deliveryCycles' as Href,
    },
    {
      key: 'holidays',
      icon: 'calendar-outline',
      title: t('mobile:manage.holidays'),
      to: '/holidays' as Href,
    },
    {
      key: 'uom',
      icon: 'resize-outline',
      title: t('masters:uom.title'),
      to: '/masters/uom' as Href,
    },
    {
      key: 'crateTypes',
      icon: 'file-tray-stacked-outline',
      title: t('masters:crateTypes.title'),
      to: '/masters/crateTypes' as Href,
    },
    {
      key: 'documentTypes',
      icon: 'document-text-outline',
      title: t('masters:documentTypes.title'),
      to: '/masters/documentTypes' as Href,
    },
  ].map((m) => ({ ...m, subtitle: '', show: staff.can('masters.view') }) as Entry);
  const admin: Entry[] = [
    {
      key: 'imports',
      icon: 'cloud-upload-outline',
      title: t('mobile:imports.title'),
      subtitle: t('mobile:manage.importsSub'),
      to: '/imports' as Href,
      show: (
        [
          'prices.manage',
          'masters.manage',
          'products.manage',
          'distributors.create',
          'retailers.create',
          'crates.adjust',
        ] as const
      ).some((p) => staff.can(p)),
    },
    {
      key: 'users',
      icon: 'person-circle-outline',
      title: t('administration:users.title'),
      subtitle: t('mobile:manage.usersSub'),
      to: '/users' as Href,
      show: staff.can('users.view'),
    },
    {
      key: 'roles',
      icon: 'key-outline',
      title: t('administration:roles.title'),
      subtitle: t('mobile:manage.rolesSub'),
      to: '/roles' as Href,
      show: staff.can('roles.manage') || staff.can('users.view'),
    },
    {
      key: 'settings',
      icon: 'settings-outline',
      title: t('administration:settings.title'),
      subtitle: t('mobile:manage.settingsSub'),
      to: '/app-settings' as Href,
      show: staff.can('settings.manage'),
    },
    {
      key: 'audit',
      icon: 'shield-checkmark-outline',
      title: t('administration:audit.title'),
      subtitle: t('mobile:manage.auditSub'),
      to: '/audit-log' as Href,
      show: staff.can('audit.view'),
    },
  ];
  const assistantItems: Entry[] = [
    {
      key: 'assistant',
      icon: 'sparkles-outline',
      title: t('nav:assistant'),
      subtitle: t('assistant:mobileSub'),
      to: '/assistant' as Href,
      show: staff.can('assistant.use'),
    },
  ];
  const sections = [
    { key: 'assistant', title: t('nav:assistant'), items: assistantItems },
    { key: 'stock', title: t('mobile:grn.section'), items: stockItems },
    { key: 'manage', title: t('mobile:manage.title'), items: manage },
    { key: 'catalogue', title: t('mobile:manage.catalogue'), items: catalogue },
    { key: 'masters', title: t('mobile:manage.masters'), items: masters },
    { key: 'admin', title: t('mobile:manage.administration'), items: admin },
  ].filter((x) => x.items.some((m) => m.show));
  const initials = staff.name
    .split(' ')
    .map((w) => w[0])
    .join('')
    .slice(0, 2);
  return (
    <Screen contentStyle={{ gap: 18, paddingBottom: 28 }}>
      <Text variant="title" weight="bold">
        {t('nav:more')}
      </Text>
      <Reveal index={0}>
        <LinearGradient
          colors={[colors.primaryAccent, colors.primary, colors.primaryActive]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[
            { borderRadius: radii.lg + 10, padding: 18, gap: 12, overflow: 'hidden' },
            shadows.md,
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <View
              style={{
                width: 58,
                height: 58,
                borderRadius: 29,
                backgroundColor: 'rgba(255,255,255,0.95)',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text variant="heading" weight="bold" color={colors.primaryText}>
                {initials}
              </Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="subheading" weight="bold" color={colors.textOnPrimary} singleLine>
                {staff.name}
              </Text>
              <Text color="rgba(255,255,255,0.92)" singleLine>
                {t('mobile:staff.roleLine', { role: staff.roleName })}
              </Text>
              <Text variant="caption" color="rgba(255,255,255,0.85)" singleLine>
                {login}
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
            <Ionicons name="navigate" size={16} color={colors.textOnPrimary} />
            <Text weight="semibold" color={colors.textOnPrimary} style={{ flex: 1 }}>
              {staff.allRoutes
                ? t('mobile:staff.allRoutes')
                : t('mobile:staff.yourRoutes', {
                    routes: staff.routes.map((r) => localized(r.nameEn, r.nameHi, lang)).join(', '),
                  })}
            </Text>
          </View>
        </LinearGradient>
      </Reveal>

      {sections.map((sec, i) => (
        <Reveal key={sec.key} index={1 + i}>
          <SectionHeader title={sec.title} />
          <GroupedList>
            {sec.items
              .filter((m) => m.show)
              .map((m) => (
                <ListRow
                  key={m.key}
                  icon={m.icon}
                  title={m.title}
                  subtitle={m.subtitle || undefined}
                  trailing={m.count ? <Badge tone="warning">{String(m.count)}</Badge> : undefined}
                  onPress={() => router.push(m.to)}
                />
              ))}
          </GroupedList>
        </Reveal>
      ))}

      <Reveal index={6}>
        <GroupedList>
          <View style={{ padding: 14, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Ionicons name="language" size={20} color={colors.primary} />
              <Text weight="bold">{t('mobile:more.language')}</Text>
            </View>
            <LanguageSwitch size="md" />
          </View>
        </GroupedList>
      </Reveal>

      <Reveal index={7}>
        <View
          style={{
            flexDirection: 'row',
            gap: 8,
            padding: 12,
            borderRadius: radii.md,
            backgroundColor: colors.infoSoft,
          }}
        >
          <Ionicons name="desktop-outline" size={18} color={colors.infoText} />
          <Text variant="caption" weight="semibold" color={colors.infoText} style={{ flex: 1 }}>
            {t('mobile:staff.webOnly')}
          </Text>
        </View>
      </Reveal>

      <Reveal index={8} style={{ gap: 10 }}>
        <Button
          variant="secondary"
          icon="log-out-outline"
          title={t('mobile:more.signOut')}
          onPress={() => setConfirm(true)}
        />
        <Text variant="caption" color={colors.textMuted} align="center">
          {t('mobile:more.version', { version: Constants.expoConfig?.version ?? '1.0.0' })}
        </Text>
      </Reveal>

      <Sheet
        visible={confirm}
        onClose={() => setConfirm(false)}
        title={t('mobile:more.signOutTitle')}
      >
        <Button
          variant="danger"
          icon="log-out-outline"
          title={t('mobile:more.signOut')}
          onPress={() => {
            setConfirm(false);
            signOutEverywhere();
            router.replace('/login');
          }}
        />
        <Button
          variant="ghost"
          title={t('common:actions.cancel')}
          onPress={() => setConfirm(false)}
        />
      </Sheet>
    </Screen>
  );
}

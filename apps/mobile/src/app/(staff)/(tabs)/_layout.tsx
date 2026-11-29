import { Tabs } from 'expo-router/js-tabs';
import { useTranslation } from 'react-i18next';
import { FloatingTabBar } from '@/components/tab-bar';
import { useStaff } from '@/lib/staff/access';
import { colors } from '@/theme';

/**
 * Staff tabs, as the web admin's menu and only what the role may open:
 * Dashboard, Orders, Dispatch (orders.dispatch), Demand sheet, More.
 */
export default function StaffTabsLayout() {
  const { t } = useTranslation(['nav', 'mobile']);
  const { can } = useStaff();
  const tabs: { name: string; title: string; show: boolean }[] = [
    { name: 'dashboard', title: t('nav:dashboard'), show: can('dashboard.admin.view') },
    { name: 'all-orders', title: t('nav:orders'), show: can('orders.view') },
    { name: 'dispatch', title: t('nav:dispatch'), show: can('orders.dispatch') },
    { name: 'demand', title: t('mobile:staff.demandTab'), show: can('orders.view') },
    { name: 'staff-more', title: t('nav:more'), show: true },
  ];
  return (
    <Tabs
      tabBar={(props) => <FloatingTabBar {...props} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.bg } }}
    >
      {tabs.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{ title: tab.title, ...(tab.show ? {} : { href: null }) }}
        />
      ))}
    </Tabs>
  );
}

import { Tabs } from 'expo-router/js-tabs';
import { useTranslation } from 'react-i18next';
import { FloatingTabBar } from '@/components/tab-bar';
import { colors } from '@/theme';

/** Tab order from ARCHITECTURE.md §8; icons live with the bar (TAB_ICONS). */
const TABS = ['home', 'orders', 'retailers', 'reports', 'more'] as const;

/** Bottom tabs on the floating, lifted tab bar. */
export default function TabsLayout() {
  const { t } = useTranslation('nav');
  return (
    <Tabs
      tabBar={(props) => <FloatingTabBar {...props} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.bg } }}
    >
      {TABS.map((name) => (
        <Tabs.Screen key={name} name={name} options={{ title: t(name) }} />
      ))}
    </Tabs>
  );
}

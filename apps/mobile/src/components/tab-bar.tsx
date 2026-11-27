import { Ionicons } from '@expo/vector-icons';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useEffect, useRef, type ComponentProps } from 'react';
import { Pressable, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { i18n } from '@/lib/i18n';
import { colors, radii, textStyle } from '@/theme';

const lang = () => (i18n.language === 'hi' ? 'hi' : 'en');

type IconName = ComponentProps<typeof Ionicons>['name'];

/** Icons per tab: outline when idle, filled when chosen. */
export const TAB_ICONS: Record<string, { idle: IconName; active: IconName }> = {
  home: { idle: 'home-outline', active: 'home' },
  orders: { idle: 'clipboard-outline', active: 'clipboard' },
  retailers: { idle: 'storefront-outline', active: 'storefront' },
  reports: { idle: 'bar-chart-outline', active: 'bar-chart' },
  more: { idle: 'ellipsis-horizontal-circle-outline', active: 'ellipsis-horizontal-circle' },
  dashboard: { idle: 'speedometer-outline', active: 'speedometer' },
  dispatch: { idle: 'bus-outline', active: 'bus' },
  demand: { idle: 'list-outline', active: 'list' },
  'all-orders': { idle: 'clipboard-outline', active: 'clipboard' },
  'staff-more': {
    idle: 'ellipsis-horizontal-circle-outline',
    active: 'ellipsis-horizontal-circle',
  },
};

/** A soft spring: the pill glides and settles without a bounce you would notice. */
const SLIDE = { damping: 22, stiffness: 210, mass: 0.9 };
const FADE = { duration: 220 };

/**
 * Floating bottom navigation: a white pill lifted above the screen edge, so it
 * stays clear of Android's back button and the swipe-back gesture area. The
 * chosen tab is a solid orange pill (white icon and label) that slides from
 * tab to tab. Every tab shows its label, and labels stay on one line.
 */
export function FloatingTabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const layouts = useRef<Record<string, { x: number; width: number }>>({});
  const x = useSharedValue(0);
  const width = useSharedValue(0);
  const shown = useSharedValue(0);
  const activeKey = state.routes[state.index]?.key;

  const place = (animate: boolean) => {
    const l = activeKey ? layouts.current[activeKey] : undefined;
    if (!l) return;
    if (animate && shown.value === 1) {
      x.value = withSpring(l.x, SLIDE);
      width.value = withSpring(l.width, SLIDE);
    } else {
      x.value = l.x;
      width.value = l.width;
      shown.value = 1;
    }
  };

  useEffect(() => {
    place(true);
  }, [activeKey]);

  const onLayout = (key: string) => (e: LayoutChangeEvent) => {
    const { x: lx, width: lw } = e.nativeEvent.layout;
    layouts.current[key] = { x: lx, width: lw };
    // Once the pill is showing, a re-measure (navigation, language) glides too.
    if (key === activeKey) place(shown.value === 1);
  };

  const pill = useAnimatedStyle(() => ({
    opacity: shown.value,
    width: width.value,
    transform: [{ translateX: x.value }],
  }));

  return (
    <View
      style={{
        backgroundColor: colors.bg,
        paddingHorizontal: 14,
        paddingTop: 6,
        // Lifted above the system navigation / gesture area.
        paddingBottom: Math.max(insets.bottom, 12) + 6,
      }}
    >
      <View
        accessibilityRole="tablist"
        style={{
          flexDirection: 'row',
          padding: 6,
          borderRadius: 999,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.border,
          shadowColor: '#1C1917',
          shadowOpacity: 0.12,
          shadowRadius: 18,
          shadowOffset: { width: 0, height: 8 },
          elevation: 10,
        }}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              top: 6,
              bottom: 6,
              left: 0,
              borderRadius: 999,
              backgroundColor: colors.primary,
              shadowColor: colors.primary,
              shadowOpacity: 0.35,
              shadowRadius: 8,
              shadowOffset: { width: 0, height: 4 },
              elevation: 4,
            },
            pill,
          ]}
        />
        {state.routes.map((route, index) => {
          const options = descriptors[route.key]?.options;
          if (!options || (options as { href?: unknown }).href === null) return null;
          const focused = state.index === index;
          const label = typeof options.title === 'string' ? options.title : route.name;
          const icon = TAB_ICONS[route.name] ?? { idle: 'ellipse-outline', active: 'ellipse' };
          const onPress = () => {
            const event = emitter.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });
            if (!focused && !event.defaultPrevented) navigateToTab(route.key);
          };
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={label}
              onPress={onPress}
              onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
              onLayout={onLayout(route.key)}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 56,
                borderRadius: radii.full,
                alignItems: 'center',
                justifyContent: 'center',
                gap: 2,
                paddingHorizontal: 4,
                opacity: pressed && !focused ? 0.6 : 1,
              })}
            >
              <TabContent focused={focused} icon={icon} label={label} />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/**
 * Icon and label of one tab. Their colour fades from grey to white as the
 * pill arrives, and the chosen icon gives a small pop.
 */
function TabContent({
  focused,
  icon,
  label,
}: {
  focused: boolean;
  icon: { idle: IconName; active: IconName };
  label: string;
}) {
  const on = useSharedValue(focused ? 1 : 0);
  const scale = useSharedValue(1);
  const first = useRef(true);
  useEffect(() => {
    // The new tab turns white as the pill arrives under it; the old one greys at once.
    on.value = focused ? withDelay(120, withTiming(1, FADE)) : withTiming(0, FADE);
    if (focused && !first.current)
      scale.value = withSequence(withTiming(0.82, { duration: 90 }), withSpring(1, POP));
    first.current = false;
  }, [focused, on, scale]);
  // Two icons, grey under white, crossfaded: icon fonts cannot take animated colours.
  const popStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const whiteStyle = useAnimatedStyle(() => ({ opacity: on.value }));
  const greyStyle = useAnimatedStyle(() => ({ opacity: 1 - on.value }));
  const labelStyle = useAnimatedStyle(() => ({
    color: interpolateColor(on.value, [0, 1], [colors.textSecondary, colors.textOnPrimary]),
  }));
  return (
    <>
      <Animated.View style={[{ width: 22, height: 22 }, popStyle]}>
        <Animated.View style={[{ position: 'absolute' }, greyStyle]}>
          <Ionicons name={icon.idle} size={22} color={colors.textSecondary} />
        </Animated.View>
        <Animated.View style={[{ position: 'absolute' }, whiteStyle]}>
          <Ionicons name={icon.active} size={22} color={colors.textOnPrimary} />
        </Animated.View>
      </Animated.View>
      <Animated.Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
        style={[textStyle('caption', lang(), focused ? 'bold' : 'semibold'), labelStyle]}
      >
        {label}
      </Animated.Text>
    </>
  );
}

const POP = { damping: 9, stiffness: 260, mass: 0.6 };

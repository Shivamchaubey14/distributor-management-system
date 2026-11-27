/**
 * Motion for the mobile app (Reanimated: animations run on the UI thread, so
 * they stay smooth while JavaScript is busy). The same principles as the web
 * motion system: short, small rises, a gentle stagger, nothing that delays a
 * tap. Reanimated follows the phone's "reduce motion" setting.
 */
import { useEffect, type ReactNode } from 'react';
import { Pressable, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { colors, radii } from '@/theme';

/** Stagger between sections, and the entrance itself (web: 45 ms, 320 ms). */
const STAGGER = 70;
const ENTER = 420;

/**
 * A section that rises into place; `index` sets its place in the stagger.
 * Only opacity and a small translate are animated, so the section keeps its
 * place in the layout the whole time (nothing overlaps while it moves).
 */
export function Reveal({
  index = 0,
  children,
  style,
}: {
  index?: number;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withDelay(
      Math.min(index, 10) * STAGGER,
      withTiming(1, { duration: ENTER, easing: Easing.out(Easing.cubic) }),
    );
  }, [index, progress]);
  const animated = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 14 }],
  }));
  return <Animated.View style={[style, animated]}>{children}</Animated.View>;
}

/** Loading block that breathes softly while data is on its way. */
export function Skeleton({ height, style }: { height: number; style?: StyleProp<ViewStyle> }) {
  const pulse = useSharedValue(0.55);
  useEffect(() => {
    pulse.value = withRepeat(
      withTiming(1, { duration: 750, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
  }, [pulse]);
  const animated = useAnimatedStyle(() => ({ opacity: pulse.value }));
  return (
    <Animated.View
      style={[
        { height, borderRadius: radii.lg, backgroundColor: colors.surfaceHover },
        animated,
        style,
      ]}
    />
  );
}

/**
 * A pressable card that dips slightly under the finger and springs back
 * (feedback is immediate; the action is never delayed).
 */
export function PressableScale({
  children,
  style,
  onPress,
  accessibilityLabel,
  accessibilityRole = 'button',
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityRole?: 'button' | 'link';
}) {
  const scale = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <AnimatedPressable
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onPressIn={() => {
        scale.value = withSpring(0.97, PRESS_SPRING);
      }}
      onPressOut={() => {
        scale.value = withSpring(1, PRESS_SPRING);
      }}
      style={[style, animated]}
    >
      {children}
    </AnimatedPressable>
  );
}

const PRESS_SPRING = { damping: 18, stiffness: 320, mass: 0.6 };
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

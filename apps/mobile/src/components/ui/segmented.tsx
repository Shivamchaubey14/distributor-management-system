import { useEffect, useRef } from 'react';
import { Pressable, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { colors, radii, shadows } from '@/theme';
import { Text } from './index';

/** 260 ms with a soft ease-out: quick, and never in the way of the next tap. */
const SLIDE = { duration: 260, easing: Easing.out(Easing.cubic) };

/**
 * Segmented switch (Distributor / Dairy staff, English / हिन्दी). The orange
 * pill slides to the chosen option instead of jumping. It measures each
 * option, so options of different widths work. The first position is set
 * without animation, and Reanimated follows the phone's reduce-motion setting.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = 'md',
  label,
}: {
  value: T;
  options: { value: T; label: string; fontFamily?: string }[];
  onChange: (value: T) => void;
  /** "md": full-width tabs (sign-in); "sm": the header language pill. */
  size?: 'md' | 'sm';
  label?: string;
}) {
  const md = size === 'md';
  const layouts = useRef<Partial<Record<T, { x: number; width: number }>>>({});
  const x = useSharedValue(0);
  const width = useSharedValue(0);
  const shown = useSharedValue(0);

  const place = (animate: boolean) => {
    const l = layouts.current[value];
    if (!l) return;
    if (animate && shown.value === 1) {
      x.value = withTiming(l.x, SLIDE);
      width.value = withTiming(l.width, SLIDE);
    } else {
      x.value = l.x;
      width.value = l.width;
      shown.value = 1;
    }
  };

  // Slide when the choice changes.
  useEffect(() => {
    place(true);
  }, [value]);

  const onOptionLayout = (option: T) => (e: LayoutChangeEvent) => {
    const { x: ox, width: ow } = e.nativeEvent.layout;
    layouts.current[option] = { x: ox, width: ow };
    // First measure places the pill; later re-measures (e.g. the language changed the labels) glide.
    if (option === value) place(shown.value === 1);
  };

  const pill = useAnimatedStyle(() => ({
    opacity: shown.value,
    width: width.value,
    transform: [{ translateX: x.value }],
  }));

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={{
        flexDirection: 'row',
        padding: 4,
        gap: 4,
        borderRadius: md ? radii.lg : 999,
        backgroundColor: md ? colors.surfaceHover : colors.primaryTint,
        borderWidth: 1,
        borderColor: md ? colors.border : colors.primarySoftHover,
      }}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: 'absolute',
            top: 4,
            bottom: 4,
            left: 0,
            borderRadius: md ? radii.md : 999,
            backgroundColor: colors.primary,
          },
          shadows.sm,
          pill,
        ]}
      />
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            onPress={() => onChange(o.value)}
            onLayout={onOptionLayout(o.value)}
            style={({ pressed }) => ({
              flex: md ? 1 : undefined,
              minHeight: md ? 46 : 34,
              paddingHorizontal: md ? 12 : 14,
              borderRadius: md ? radii.md : 999,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed && !on ? 0.7 : 1,
            })}
          >
            <Text
              variant={md ? 'subheading' : 'label'}
              singleLine
              weight="bold"
              color={on ? colors.textOnPrimary : md ? colors.textSecondary : colors.primaryText}
              style={o.fontFamily ? { fontFamily: o.fontFamily } : null}
            >
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

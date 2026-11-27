/**
 * Bottom sheet: slides up from the bottom over a dimmed backdrop, the phone's
 * way of asking a short question or offering a few choices (confirmations,
 * filters, payment). Tap the backdrop or Android back to close.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/ui';
import { colors, radii } from '@/theme';

const OPEN = { duration: 280, easing: Easing.out(Easing.cubic) };
const CLOSE = { duration: 200, easing: Easing.in(Easing.cubic) };

export function Sheet({
  visible,
  onClose,
  title,
  subtitle,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const [mounted, setMounted] = useState(visible);
  const progress = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.value = withTiming(1, OPEN);
    } else if (mounted) {
      progress.value = withTiming(0, CLOSE, (done) => {
        if (done) runOnJS(setMounted)(false);
      });
    }
  }, [visible, mounted, progress]);

  const backdrop = useAnimatedStyle(() => ({ opacity: progress.value * 0.45 }));
  const panel = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.value) * 480 }],
  }));

  if (!mounted) return null;
  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Animated.View
          style={[{ position: 'absolute', inset: 0, backgroundColor: '#1C1917' }, backdrop]}
        >
          <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel={title} />
        </Animated.View>
        <Animated.View
          style={[
            {
              maxHeight: '88%',
              backgroundColor: colors.surface,
              borderTopLeftRadius: radii.lg + 12,
              borderTopRightRadius: radii.lg + 12,
              paddingBottom: Math.max(insets.bottom, 16),
            },
            panel,
          ]}
        >
          <View style={{ alignItems: 'center', paddingTop: 10 }}>
            <View
              style={{
                width: 40,
                height: 5,
                borderRadius: 3,
                backgroundColor: colors.borderStrong,
              }}
            />
          </View>
          {title ? (
            <View style={{ paddingHorizontal: 20, paddingTop: 14, gap: 4 }}>
              <Text variant="heading" weight="bold">
                {title}
              </Text>
              {subtitle ? <Text color={colors.textMuted}>{subtitle}</Text> : null}
            </View>
          ) : null}
          <ScrollView
            contentContainerStyle={{ padding: 20, gap: 14 }}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

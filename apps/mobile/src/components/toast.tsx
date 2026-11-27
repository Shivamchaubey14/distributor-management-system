/**
 * A short confirmation that slides down from the top and leaves by itself
 * ("Shop saved"), the phone's version of the web's toasts. Call
 * `toast('…')` from anywhere; <ToastHost /> sits once in the signed-in layout.
 */
import { Ionicons } from '@expo/vector-icons';
import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import { Text } from '@/components/ui';
import { colors, radii, shadows } from '@/theme';

type Tone = 'success' | 'error';

const useToast = create<{ id: number; message: string | null; tone: Tone }>(() => ({
  id: 0,
  message: null,
  tone: 'success',
}));

export function toast(message: string, tone: Tone = 'success') {
  useToast.setState((s) => ({ id: s.id + 1, message, tone }));
}

export function ToastHost() {
  const { id, message, tone } = useToast();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => useToast.setState({ message: null }), 2600);
    return () => clearTimeout(timer);
  }, [id, message]);
  if (!message) return null;
  const ok = tone === 'success';
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: 16,
        right: 16,
        top: insets.top + 8,
        alignItems: 'center',
      }}
    >
      <Animated.View
        key={id}
        entering={FadeInUp.duration(220)}
        exiting={FadeOutUp.duration(180)}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[
          {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            maxWidth: 420,
            paddingHorizontal: 16,
            paddingVertical: 12,
            borderRadius: radii.full,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: ok ? colors.successBorder : colors.danger,
          },
          shadows.lg,
        ]}
      >
        <Ionicons
          name={ok ? 'checkmark-circle' : 'alert-circle'}
          size={20}
          color={ok ? colors.success : colors.danger}
        />
        <Text weight="bold" style={{ flexShrink: 1 }}>
          {message}
        </Text>
      </Animated.View>
    </View>
  );
}

/**
 * Capture a shop's location (FR-RET-06): ask for the phone's location, read
 * it with high accuracy, show how accurate it is, and save only when the
 * person confirms. A pulsing pin shows while the phone is still looking.
 */
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { Sheet } from '@/components/sheet';
import { Button, Text } from '@/components/ui';
import type { CapturedLocation } from '@/lib/demo-retailers';
import { colors, radii } from '@/theme';

type State =
  | { kind: 'locating' }
  | { kind: 'found'; location: CapturedLocation }
  | { kind: 'denied' }
  | { kind: 'failed' };

/** Within 20 m reads as good, within 50 m as fair, beyond that weak. */
export function accuracyQuality(m: number): 'good' | 'fair' | 'weak' {
  return m <= 20 ? 'good' : m <= 50 ? 'fair' : 'weak';
}

const QUALITY = {
  good: { fg: colors.successText, bg: colors.successSoft, icon: 'checkmark-circle' },
  fair: { fg: colors.orangeText, bg: colors.primarySoft, icon: 'alert-circle' },
  weak: { fg: colors.dangerText, bg: colors.dangerSoft, icon: 'warning' },
} as const;

export function CaptureLocationSheet({
  visible,
  onClose,
  onSave,
  shopName,
}: {
  visible: boolean;
  onClose: () => void;
  onSave: (location: CapturedLocation) => void;
  shopName?: string;
}) {
  const { t } = useTranslation('mobile');
  const [state, setState] = useState<State>({ kind: 'locating' });

  const locate = useCallback(async () => {
    setState({ kind: 'locating' });
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setState({ kind: 'denied' });
        return;
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Highest,
      });
      setState({
        kind: 'found',
        location: {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          // Web can leave accuracy out; treat that as unknown and weak.
          accuracyM: position.coords.accuracy ?? 999,
        },
      });
    } catch {
      setState({ kind: 'failed' });
    }
  }, []);

  useEffect(() => {
    if (visible) void locate();
  }, [visible, locate]);

  return (
    <Sheet visible={visible} onClose={onClose} title={t('location.title')} subtitle={shopName}>
      {state.kind === 'locating' ? (
        <View style={{ alignItems: 'center', gap: 14, paddingVertical: 12 }}>
          <Pulse />
          <Text weight="bold">{t('location.locating')}</Text>
          <Text variant="caption" color={colors.textMuted} align="center">
            {t('location.hint')}
          </Text>
        </View>
      ) : state.kind === 'found' ? (
        <Found
          location={state.location}
          onRetry={() => void locate()}
          onSave={() => onSave(state.location)}
        />
      ) : (
        <View style={{ alignItems: 'center', gap: 12, paddingVertical: 8 }}>
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 32,
              backgroundColor: colors.dangerSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="location-outline" size={30} color={colors.danger} />
          </View>
          <Text align="center" color={colors.textSecondary}>
            {state.kind === 'denied' ? t('location.denied') : t('location.failed')}
          </Text>
          {state.kind === 'denied' ? (
            <Button
              icon="settings-outline"
              title={t('location.openSettings')}
              onPress={() => void Linking.openSettings()}
              style={{ alignSelf: 'stretch' }}
            />
          ) : null}
          <Button
            variant="secondary"
            icon="refresh"
            title={t('location.retry')}
            onPress={() => void locate()}
            style={{ alignSelf: 'stretch' }}
          />
        </View>
      )}
    </Sheet>
  );
}

function Found({
  location,
  onRetry,
  onSave,
}: {
  location: CapturedLocation;
  onRetry: () => void;
  onSave: () => void;
}) {
  const { t } = useTranslation('mobile');
  const m = Math.round(location.accuracyM);
  const quality = accuracyQuality(m);
  const q = QUALITY[quality];
  return (
    <View style={{ gap: 14 }}>
      <View
        style={{
          alignItems: 'center',
          gap: 8,
          padding: 18,
          borderRadius: radii.lg + 4,
          backgroundColor: colors.primaryTint,
          borderWidth: 1,
          borderColor: colors.primarySoftHover,
        }}
      >
        <View
          style={{
            width: 56,
            height: 56,
            borderRadius: 28,
            backgroundColor: colors.primary,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="location" size={28} color={colors.textOnPrimary} />
        </View>
        <Text variant="heading" weight="bold">
          {t('location.accuracy', { m })}
        </Text>
        <Text variant="caption" color={colors.textMuted}>
          {t('location.coords', {
            lat: location.latitude.toFixed(5),
            lng: location.longitude.toFixed(5),
          })}
        </Text>
      </View>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          padding: 12,
          borderRadius: radii.md,
          backgroundColor: q.bg,
        }}
      >
        <Ionicons name={q.icon} size={18} color={q.fg} />
        <Text variant="caption" weight="bold" color={q.fg} style={{ flex: 1 }}>
          {t(`location.${quality}`)}
        </Text>
      </View>
      <Button icon="checkmark" title={t('location.save')} onPress={onSave} />
      <Button variant="secondary" icon="refresh" title={t('location.retry')} onPress={onRetry} />
    </View>
  );
}

/** A pin with a ring that keeps spreading out while the phone looks. */
function Pulse() {
  const p = useSharedValue(0);
  useEffect(() => {
    p.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.out(Easing.quad) }), -1);
    return () => cancelAnimation(p);
  }, [p]);
  const ring = useAnimatedStyle(() => ({
    opacity: 0.5 * (1 - p.value),
    transform: [{ scale: 0.6 + p.value * 1.1 }],
  }));
  return (
    <View style={{ width: 96, height: 96, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View
        style={[
          {
            position: 'absolute',
            width: 96,
            height: 96,
            borderRadius: 48,
            backgroundColor: colors.primary,
          },
          ring,
        ]}
      />
      <View
        style={{
          width: 52,
          height: 52,
          borderRadius: 26,
          backgroundColor: colors.primary,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name="location" size={26} color={colors.textOnPrimary} />
      </View>
    </View>
  );
}

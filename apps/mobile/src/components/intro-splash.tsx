/**
 * Opening intro (DEC-053): the portrait truck intro from 5 s to 10 s, over the
 * app, every time the app starts. The native splash stays until the video's
 * first frame is on screen, so there is no black flash; then the intro plays,
 * fades out and leaves the app underneath. Skip ends it at once. If the video
 * cannot play, it gives way rather than hold anyone at the gate.
 */
import { useEventListener } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/ui';
import { colors } from '@/theme';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro bundles media through require.
const INTRO = require('../../assets/intro/shwetdhara-truck-intro.mp4');

/** The part of the intro that plays, in seconds of the source video. */
export const INTRO_START_S = 5;
export const INTRO_END_S = 10;
/** Show the intro anyway if the first frame has not arrived by then. */
const FIRST_FRAME_WAIT_MS = 1500;
/** Hard ceiling, whatever happens (the clip itself is 5 s). */
const MAX_TOTAL_MS = 9000;
const FADE_MS = 450;

export function IntroSplash({
  onVisible,
  onDone,
}: {
  /** The first frame is on screen: hide the native splash now. */
  onVisible: () => void;
  /** Faded out: unmount. */
  onDone: () => void;
}) {
  const { t } = useTranslation('common');
  const insets = useSafeAreaInsets();
  const opacity = useSharedValue(1);
  const ended = useRef(false);
  const shown = useRef(false);

  const player = useVideoPlayer(INTRO, (p) => {
    p.muted = true;
    p.loop = false;
    p.timeUpdateEventInterval = 0.1;
    p.currentTime = INTRO_START_S;
    p.play();
  });

  const show = useCallback(() => {
    if (shown.current) return;
    shown.current = true;
    onVisible();
  }, [onVisible]);

  const finish = useCallback(() => {
    if (ended.current) return;
    ended.current = true;
    show();
    player.pause();
    opacity.value = withTiming(0, { duration: FADE_MS }, (done) => {
      if (done) runOnJS(onDone)();
    });
  }, [player, opacity, onDone, show]);

  useEventListener(player, 'statusChange', ({ status }) => {
    if (status === 'readyToPlay') {
      // Some players ignore a seek before the source is ready: make sure of the start.
      if (player.currentTime < INTRO_START_S - 0.25) player.currentTime = INTRO_START_S;
      player.play();
    }
    if (status === 'error') finish();
  });
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    if (currentTime >= INTRO_END_S) finish();
  });
  useEventListener(player, 'playToEnd', finish);

  useEffect(() => {
    const reveal = setTimeout(show, FIRST_FRAME_WAIT_MS);
    const ceiling = setTimeout(finish, MAX_TOTAL_MS);
    return () => {
      clearTimeout(reveal);
      clearTimeout(ceiling);
    };
  }, [show, finish]);

  // Web build only: expo-video's <video> gets inset 0 but no size, so it shows at its
  // natural 1080×1920. Give it the box (native players already fill the view).
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const style = document.createElement('style');
    style.textContent = '[data-intro-splash] video{width:100%;height:100%}';
    document.head.appendChild(style);
    return () => style.remove();
  }, []);

  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }, fade]}
      accessibilityLabel={t('splash.label')}
      // Hook for the web-only sizing rule above.
      {...(Platform.OS === 'web' ? { dataSet: { introSplash: '' } } : {})}
    >
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        nativeControls={false}
        allowsPictureInPicture={false}
        // Android: a texture view stays inside its bounds when laid over other views.
        surfaceType="textureView"
        onFirstFrameRender={show}
      />
      <View
        style={{
          position: 'absolute',
          right: 16,
          bottom: Math.max(insets.bottom, 16) + 8,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('splash.skip')}
          onPress={finish}
          hitSlop={8}
          style={({ pressed }) => ({
            minHeight: 44,
            paddingHorizontal: 18,
            borderRadius: 22,
            justifyContent: 'center',
            backgroundColor: pressed ? '#FFFFFF' : 'rgba(255,255,255,0.88)',
            borderWidth: 1,
            borderColor: 'rgba(28,25,23,0.12)',
          })}
        >
          <Text weight="bold" singleLine>
            {t('splash.skip')}
          </Text>
        </Pressable>
      </View>
    </Animated.View>
  );
}

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import * as Notifications from 'expo-notifications';
import { Stack, router, usePathname, type Href } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { IntroSplash } from '@/components/intro-splash';
import { ToastHost } from '@/components/toast';
import { applyLanguage, i18n } from '@/lib/i18n';
import { LIVE, resumeSession, sessionFromPrincipal } from '@/lib/api';
import { hydrateSyncedAt } from '@/lib/offline/cache';
import { watchNetwork } from '@/lib/offline/network';
import { startOutbox } from '@/lib/offline/outbox';
import { setErrorScreen, watchErrors } from '@/lib/report-errors';
import { loadCart } from '@/stores/cart';
import { pushSupported, usePush } from '@/lib/push';
import { useSession } from '@/stores/session';
import { useUnlock } from '@/stores/unlock';
import { colors, fontFiles } from '@/theme';

void SplashScreen.preventAutoHideAsync();

/**
 * Root: fonts, the saved language and session, and the providers every screen
 * uses. The splash stays up until all of them are ready, so no screen flashes
 * in the wrong font or language; then the truck intro plays over the app
 * (5 s to 10 s) and fades into it.
 */
export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(fontFiles);
  const ready = useSession((s) => s.ready);
  const language = useSession((s) => s.language);
  const load = useSession((s) => s.load);
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, retry: 1 } } }),
  );

  const unlockReady = useUnlock((s) => s.ready);
  const pushReady = usePush((s) => s.ready);
  useEffect(() => {
    // With the API, a kept session is renewed at launch; if the API says it is over, sign in again.
    void load().then(async () => {
      if (!LIVE || !useSession.getState().session) return;
      const principal = await resumeSession();
      if (principal) useSession.getState().signIn(sessionFromPrincipal(principal));
      else useSession.getState().signOut();
    });
    void useUnlock.getState().load();
    void usePush.getState().load();
    // Offline (4.7): the saved cart, and with the API the connection watch and the outbox.
    void loadCart();
    watchNetwork();
    hydrateSyncedAt();
    startOutbox();
    // DEC-070: crashes are reported to System health.
    watchErrors();
  }, [load]);
  const pathname = usePathname();
  useEffect(() => setErrorScreen(pathname), [pathname]);
  // Tapping a notification opens what it is about (the lock screen comes first when locked).
  useEffect(() => {
    if (!pushSupported) return;
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const url = response.notification.request.content.data?.url;
      if (typeof url === 'string') router.push(url as Href);
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (language) applyLanguage(language);
  }, [language]);
  const done = (fontsLoaded || !!fontError) && ready && unlockReady && pushReady;
  // The opening intro plays once per start; the native splash hides when its first frame shows.
  const [intro, setIntro] = useState(true);
  const hideNative = useCallback(() => void SplashScreen.hideAsync(), []);
  const endIntro = useCallback(() => setIntro(false), []);
  if (!done) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <I18nextProvider i18n={i18n}>
          <QueryClientProvider client={queryClient}>
            <StatusBar style="dark" />
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: colors.bg },
                animation: 'slide_from_right',
              }}
            />
            <ToastHost />
            {intro ? <IntroSplash onVisible={hideNative} onDone={endIntro} /> : null}
          </QueryClientProvider>
        </I18nextProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

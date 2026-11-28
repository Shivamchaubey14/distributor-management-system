import { Redirect, Stack, type Href } from 'expo-router';
import { OfflineBanner } from '@/components/offline-banner';
import { PushSync } from '@/components/push-sync';
import { useLiveOrders } from '@/lib/live-orders';
import { useLiveProfile } from '@/lib/live-profile';
import { useLiveRetailers } from '@/lib/live-retailers';
import { useSession } from '@/stores/session';
import { useUnlock } from '@/stores/unlock';
import { colors } from '@/theme';

/**
 * Signed-in area: the tabs, with room for screens that open over them.
 * Without a session it goes back to sign-in; without a PIN, to setting one;
 * when locked, to the unlock screen (Q-05, FR-AUTH-08).
 */
export default function AppLayout() {
  const session = useSession((s) => s.session);
  const hasPin = useUnlock((s) => !!s.pin);
  const locked = useUnlock((s) => s.locked);
  // With the API: the catalogue, orders, retailers, crates and profile are read from it and kept fresh (no-op on the demo).
  useLiveOrders();
  useLiveRetailers();
  useLiveProfile();
  if (!session) return <Redirect href="/login" />;
  // Dairy staff have their own app (the (staff) group).
  if (session.kind === 'staff') return <Redirect href={'/dashboard' as Href} />;
  // An application still being reviewed (or not approved) has only its status screen.
  if (session.applicant) return <Redirect href={'/application' as Href} />;
  if (!hasPin) return <Redirect href="/set-pin" />;
  if (locked) return <Redirect href="/unlock" />;
  return (
    <OfflineBanner prices>
      <PushSync />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.bg },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="(tabs)" />
      </Stack>
    </OfflineBanner>
  );
}

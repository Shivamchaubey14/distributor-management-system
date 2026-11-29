import { Redirect, Stack } from 'expo-router';
import { useEffect } from 'react';
import { OfflineBanner } from '@/components/offline-banner';
import { LIVE } from '@/lib/api';
import { signOutEverywhere } from '@/lib/sign-out';
import { useDairy } from '@/lib/staff/dairy';
import { useLiveStaffCatalogue } from '@/lib/staff/live-catalogue';
import { useLiveStaff } from '@/lib/staff/live-staff';
import { useLiveStaffNotifications } from '@/lib/staff/staff-notifications';
import { usePlatform } from '@/lib/staff/platform';
import { useSession } from '@/stores/session';
import { colors } from '@/theme';

/**
 * The dairy staff app: only for staff sessions. Orders past their cutoff are
 * confirmed by the system (A-08) whenever this area is open, as the web's
 * server does.
 */
export default function StaffLayout() {
  const session = useSession((s) => s.session);
  // With the API: the API ends a deactivated user's session itself.
  const inactive = usePlatform(
    (s) =>
      !LIVE &&
      s.users.find((u) => u.email === session?.login)?.status !== undefined &&
      s.users.find((u) => u.email === session?.login)?.status !== 'ACTIVE',
  );
  // Deactivated on Users (here or on the web): signed out now, as the web does.
  useEffect(() => {
    if (inactive) signOutEverywhere();
  }, [inactive]);
  // With the API: orders, distributors and masters from it, every minute (the sweep runs on the server).
  useLiveStaff();
  useLiveStaffCatalogue();
  useLiveStaffNotifications();
  useEffect(() => {
    if (LIVE) return;
    const sweep = () => useDairy.getState().sweep();
    sweep();
    const id = setInterval(sweep, 30_000);
    return () => clearInterval(id);
  }, []);
  if (!session) return <Redirect href="/login" />;
  if (session.kind !== 'staff') return <Redirect href="/home" />;
  if (inactive) return <Redirect href="/login" />;
  return (
    <OfflineBanner>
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

/**
 * Notifications on the phone (FR-NTF-02, -04).
 *
 * - On: asks for permission, makes the Android channel and, in an installed
 *   app (not Expo Go, which cannot receive server push since SDK 53),
 *   registers the Expo push token. The token is forgotten on sign-out.
 * - Events this phone knows about (order placed, payment received) show as
 *   local notifications straight away; with the API, the server sends them.
 * - Cutoff reminders: a local notification {@link REMINDER_MINUTES} before each
 *   delivery's cutoff while that delivery has no order (the dairy's setting,
 *   ordering.cutoffReminderMinutes = 60). Turned off on their own (opt-out).
 * - Tapping a notification opens its screen (data.url).
 *
 * Preferences are kept in SecureStore. Not on the web preview.
 */
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Notifications from 'expo-notifications';
import type { Href } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { auth, LIVE } from '@/lib/api';

const KEY = 'dms.push.v1';
export const REMINDER_MINUTES = 60;
const CHANNEL = 'updates';

export const pushSupported = Platform.OS !== 'web';
/** Expo Go shows local notifications but cannot receive server push. */
export const inExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

if (pushSupported)
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });

interface Stored {
  enabled: boolean;
  reminders: boolean;
  token: string | null;
}

interface PushState extends Stored {
  ready: boolean;
  denied: boolean;
  load: () => Promise<void>;
  /** Ask for permission and register; false when the person said no. */
  enable: () => Promise<boolean>;
  disable: () => Promise<void>;
  setReminders: (on: boolean) => void;
  /** Sign-out: forget the token and stop every reminder (FR-NTF-02). */
  reset: () => Promise<void>;
}

async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Orders and payments',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 200, 120, 200],
    lightColor: '#EF6A17',
  });
}

async function registerToken(): Promise<string | null> {
  if (inExpoGo) return null;
  const projectId =
    Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId ?? null;
  if (!projectId) return null;
  try {
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch {
    return null;
  }
}

export const usePush = create<PushState>((set, get) => {
  const save = () => {
    const { enabled, reminders, token } = get();
    SecureStore.setItemAsync(
      KEY,
      JSON.stringify({ enabled, reminders, token } satisfies Stored),
    ).catch(() => undefined);
  };
  return {
    ready: false,
    enabled: false,
    reminders: true,
    token: null,
    denied: false,
    load: async () => {
      try {
        const raw = await SecureStore.getItemAsync(KEY);
        const s = raw ? (JSON.parse(raw) as Partial<Stored>) : {};
        set({
          enabled: !!s.enabled,
          reminders: s.reminders ?? true,
          token: s.token ?? null,
          ready: true,
        });
      } catch {
        set({ ready: true });
      }
    },
    enable: async () => {
      if (!pushSupported) return false;
      await ensureChannel();
      const current = await Notifications.getPermissionsAsync();
      const asked = current.granted ? current : await Notifications.requestPermissionsAsync();
      if (!asked.granted) {
        set({ denied: true, enabled: false });
        save();
        return false;
      }
      const token = await registerToken();
      set({ enabled: true, denied: false, token });
      // With the API, the server sends to this phone (the worker's pushes).
      if (LIVE && token) void auth.registerPushToken(token).catch(() => undefined);
      save();
      return true;
    },
    disable: async () => {
      set({ enabled: false });
      save();
      if (pushSupported) await Notifications.cancelAllScheduledNotificationsAsync();
    },
    setReminders: (reminders) => {
      set({ reminders });
      save();
    },
    reset: async () => {
      set({ token: null });
      save();
      if (pushSupported) await Notifications.cancelAllScheduledNotificationsAsync();
    },
  };
});

/** Show a notification now, when notifications are on. */
export async function notifyNow(title: string, body: string, url?: Href) {
  if (!pushSupported || !usePush.getState().enabled) return;
  await Notifications.scheduleNotificationAsync({
    content: { title, body, data: url ? { url } : {} },
    trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
  });
}

let reminderIds: string[] = [];

/** Replace the cutoff reminders with these (empty to clear them). */
export async function scheduleReminders(
  items: { at: Date; title: string; body: string; url: Href }[],
) {
  if (!pushSupported) return;
  await Promise.all(reminderIds.map((id) => Notifications.cancelScheduledNotificationAsync(id)));
  reminderIds = [];
  const { enabled, reminders } = usePush.getState();
  if (!enabled || !reminders) return;
  const now = Date.now();
  for (const r of items) {
    if (r.at.getTime() <= now) continue;
    reminderIds.push(
      await Notifications.scheduleNotificationAsync({
        content: { title: r.title, body: r.body, data: { url: r.url } },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: r.at,
          ...(Platform.OS === 'android' ? { channelId: CHANNEL } : {}),
        },
      }),
    );
  }
}

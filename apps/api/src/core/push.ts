/**
 * Sending to phones (FR-NTF-02, ADR-13): Expo's push service, which reaches
 * both Android and iOS from one Expo push token per device. In development
 * the console sender only logs what would be sent, so nothing leaves the
 * machine until PUSH_PROVIDER=expo is set.
 */
import type { Logger } from 'pino';

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

export interface PushResult {
  /** Tokens Expo says no longer belong to an installed app: forget them. */
  invalidTokens: string[];
}

export interface PushSender {
  send(messages: PushMessage[]): Promise<PushResult>;
}

export const consolePush = (logger: Logger): PushSender => ({
  async send(messages) {
    for (const m of messages)
      logger.info({ to: m.to.slice(0, 24), title: m.title }, 'push (console only)');
    return { invalidTokens: [] };
  },
});

const EXPO_URL = 'https://exp.host/--/api/v2/push/send';

/** Expo's push API, at most 100 messages per request. Throws when Expo cannot be reached (the outbox retries). */
export function expoPush(accessToken?: string, call: typeof fetch = fetch): PushSender {
  return {
    async send(messages) {
      const invalidTokens: string[] = [];
      for (let i = 0; i < messages.length; i += 100) {
        const chunk = messages.slice(i, i + 100);
        const res = await call(EXPO_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          body: JSON.stringify(chunk.map((m) => ({ ...m, sound: 'default' }))),
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) throw new Error(`Expo push answered ${res.status}`);
        const body = (await res.json()) as {
          data?: { status: string; details?: { error?: string } }[];
        };
        (body.data ?? []).forEach((ticket, n) => {
          if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered')
            invalidTokens.push(chunk[n]!.to);
        });
      }
      return { invalidTokens };
    },
  };
}

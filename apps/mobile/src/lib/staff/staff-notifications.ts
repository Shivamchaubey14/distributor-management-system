/**
 * Notifications for dairy staff on the phone (DEC-055 part 3), as the web
 * admin's Notifications: an inbox of things that need someone (a new
 * registration, details to verify, a licence running out), in English and
 * Hindi, and announcements sent to distributors (announcements.send).
 *
 * An announcement that reaches Govind Kumar (SD10001) lands in his app's
 * inbox at once. Until the API exists.
 */
import * as Crypto from 'expo-crypto';
import type { Href } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import type { Notification } from '@dms/contracts';
import { LIVE, notifications as notificationsApi } from '../api';
import { useNotifications } from '../demo-notifications';
import { allDistributors, distributorOf, GOVIND } from './dairy';

export interface StaffNotification {
  id: number;
  titleEn: string;
  titleHi: string;
  bodyEn: string;
  bodyHi: string;
  at: string;
  read: boolean;
  link: Href | null;
}

export type AnnounceTarget = 'ALL' | 'ROUTES' | 'DISTRIBUTORS';

export interface Announcement {
  id: number;
  titleEn: string;
  titleHi: string;
  bodyEn: string;
  bodyHi: string;
  target: AnnounceTarget;
  targetIds: number[];
  recipients: number[];
  by: string;
  at: string;
}

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

/** As the web seed: what a dairy desk would find waiting. */
const SEED: StaffNotification[] = [
  {
    id: 1,
    titleEn: 'New registration to review',
    titleHi: 'नया पंजीकरण जाँचें',
    bodyEn: 'Sharma Dairy Agency applied to become a distributor.',
    bodyHi: 'शर्मा डेयरी एजेंसी ने वितरक बनने के लिए आवेदन किया है।',
    at: ago(5),
    read: false,
    link: '/distributors/2' as Href,
  },
  {
    id: 2,
    titleEn: 'Bank details to verify',
    titleHi: 'बैंक विवरण जाँचें',
    bodyEn: 'Saryu Distributors (SD10004) added a new bank account.',
    bodyHi: 'सरयू डिस्ट्रीब्यूटर्स (SD10004) ने नया बैंक खाता जोड़ा है।',
    at: ago(26),
    read: false,
    link: '/distributors/6' as Href,
  },
  {
    id: 3,
    titleEn: 'FSSAI licence expires soon',
    titleHi: 'FSSAI लाइसेंस जल्द समाप्त होगा',
    bodyEn: 'Annapurna Milk Agency (SD10003): valid until 10 Dec 2026.',
    bodyHi: 'अन्नपूर्णा मिल्क एजेंसी (SD10003): 10 दिसंबर 2026 तक मान्य।',
    at: ago(50),
    read: true,
    link: '/distributors/5' as Href,
  },
];

interface StaffNotificationsState {
  items: StaffNotification[];
  announcements: Announcement[];
  markRead: (id: number) => void;
  markAllRead: () => void;
}

export const useStaffNotifications = create<StaffNotificationsState>((set) => ({
  items: SEED,
  announcements: [],
  markRead: (id) =>
    set((s) => ({ items: s.items.map((n) => (n.id === id ? { ...n, read: true } : n)) })),
  markAllRead: () => set((s) => ({ items: s.items.map((n) => ({ ...n, read: true })) })),
}));

/** Active distributors an announcement reaches. */
export function recipientsOf(target: AnnounceTarget, ids: number[]): number[] {
  return allDistributors()
    .map((d) => distributorOf(d.id)!)
    .filter((d) => d.status === 'ACTIVE')
    .filter((d) =>
      target === 'ALL'
        ? true
        : target === 'ROUTES'
          ? d.routeId !== null && ids.includes(d.routeId)
          : ids.includes(d.id),
    )
    .map((d) => d.id);
}

/** Send an announcement in both languages; returns how many distributors it reached. */
export function sendAnnouncement(
  input: Omit<Announcement, 'id' | 'recipients' | 'by' | 'at'>,
  who: string,
): number | 'MISSING' {
  const filled = [input.titleEn, input.titleHi, input.bodyEn, input.bodyHi].every((x) => x.trim());
  if (!filled || (input.target !== 'ALL' && input.targetIds.length === 0)) return 'MISSING';
  const recipients = recipientsOf(input.target, input.targetIds);
  if (recipients.length === 0) return 'MISSING';
  const at = new Date().toISOString();
  useStaffNotifications.setState((s) => ({
    announcements: [
      { ...input, id: s.announcements.length + 1, recipients, by: who, at },
      ...s.announcements,
    ],
  }));
  if (recipients.includes(GOVIND))
    useNotifications.getState().add({
      kind: 'ANNOUNCEMENT',
      titleEn: input.titleEn.trim(),
      titleHi: input.titleHi.trim(),
      bodyEn: input.bodyEn.trim(),
      bodyHi: input.bodyHi.trim(),
      link: null,
    });
  return recipients.length;
}

// --- With the API ------------------------------------------------------------------------------------

/** The screen a staff notification opens. */
function staffLinkOf(n: Notification): Href | null {
  if (n.entityType === 'order' && n.entityId) return `/staff-orders/${n.entityId}` as Href;
  if (n.entityType === 'distributor' && n.entityId) return `/distributors/${n.entityId}` as Href;
  if (n.entityType === 'crate_txn') return '/crate-desk' as Href;
  if (n.entityType === 'account') return '/accounts' as Href;
  return null;
}

/** The staff member's inbox and the announcements sent, from the API (kept fresh every minute). */
export async function loadStaffNotifications() {
  const [inbox, sent] = await Promise.all([
    notificationsApi.list({ page: 1, pageSize: 100 }),
    notificationsApi.announcements({ page: 1, pageSize: 50 }).catch(() => null),
  ]);
  useStaffNotifications.setState((s) => ({
    items: inbox.data.map((n) => ({
      id: n.id,
      titleEn: n.titleEn,
      titleHi: n.titleHi ?? n.titleEn,
      bodyEn: n.bodyEn,
      bodyHi: n.bodyHi ?? n.bodyEn,
      at: n.createdAt,
      read: n.readAt !== null,
      link: staffLinkOf(n),
    })),
    announcements: sent
      ? sent.data.map((a) => ({
          id: a.id,
          titleEn: a.titleEn,
          titleHi: a.titleHi,
          bodyEn: a.bodyEn,
          bodyHi: a.bodyHi,
          target: a.targetKind,
          targetIds: [],
          // The screen shows how many it reached.
          recipients: Array.from({ length: a.recipientCount }, (_, i) => i),
          by: a.sentByName,
          at: a.createdAt,
        }))
      : s.announcements,
  }));
}

export function useLiveStaffNotifications() {
  useQuery({
    queryKey: ['live-staff-inbox'],
    enabled: LIVE,
    refetchInterval: 60_000,
    queryFn: async () => {
      await loadStaffNotifications();
      return Date.now();
    },
  });
}

/** Send an announcement through the API (it reaches the distributors' phones); how many it reached. */
export async function sendAnnouncementLive(
  input: Omit<Announcement, 'id' | 'recipients' | 'by' | 'at'>,
): Promise<number | 'MISSING' | string> {
  const filled = [input.titleEn, input.titleHi, input.bodyEn, input.bodyHi].every((x) => x.trim());
  if (!filled || (input.target !== 'ALL' && input.targetIds.length === 0)) return 'MISSING';
  try {
    const a = await notificationsApi.announce(
      {
        titleEn: input.titleEn.trim(),
        titleHi: input.titleHi.trim(),
        bodyEn: input.bodyEn.trim(),
        bodyHi: input.bodyHi.trim(),
        target:
          input.target === 'ALL'
            ? { kind: 'ALL' }
            : input.target === 'ROUTES'
              ? { kind: 'ROUTES', routeIds: input.targetIds }
              : { kind: 'DISTRIBUTORS', distributorIds: input.targetIds },
      },
      Crypto.randomUUID(),
    );
    await loadStaffNotifications();
    return a.recipientCount;
  } catch (err) {
    return err && typeof err === 'object' && 'code' in err
      ? String((err as { code: string }).code)
      : 'NETWORK';
  }
}

if (LIVE)
  useStaffNotifications.setState((s) => ({
    items: [],
    markRead: (id: number) => {
      s.markRead(id);
      void notificationsApi.markRead(id).catch(() => undefined);
    },
    markAllRead: () => {
      s.markAllRead();
      void notificationsApi.markAllRead().catch(() => undefined);
    },
  }));

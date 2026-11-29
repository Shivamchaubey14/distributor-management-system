/**
 * The distributor's inbox (FR-NTF-01, -03): each notification is stored in
 * English and Hindi and shown in the reader's language, unread first, with a
 * link to what it is about. Built from the demo orders so the order numbers
 * match. Until the API exists (and push, FR-NTF-02, comes with it).
 */
import type { Href } from 'expo-router';
import { create } from 'zustand';
import { useOrders, type DemoOrder } from './demo-orders';

export type NotificationKind =
  'ORDER' | 'PAYMENT' | 'REMINDER' | 'CRATES' | 'DOCUMENT' | 'ANNOUNCEMENT';

export interface DemoNotification {
  id: number;
  kind: NotificationKind;
  titleEn: string;
  titleHi: string;
  bodyEn: string;
  bodyHi: string;
  at: string;
  read: boolean;
  link: Href | null;
}

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

function seed(orders: DemoOrder[]): DemoNotification[] {
  const find = (id: number) => orders.find((o) => o.id === id);
  const o1 = find(1);
  const o2 = find(2);
  const o3 = find(3);
  const list: Omit<DemoNotification, 'id'>[] = [];
  if (o2?.orderNumber)
    list.push({
      kind: 'ORDER',
      titleEn: `Order ${o2.orderNumber} is on its way`,
      titleHi: `ऑर्डर ${o2.orderNumber} रवाना हो गया`,
      bodyEn: 'The dairy has dispatched it. Accept the delivery once it reaches you.',
      bodyHi: 'डेयरी ने इसे भेज दिया है। माल पहुँचने पर डिलीवरी स्वीकार करें।',
      at: ago(14),
      read: false,
      link: `/orders/${o2.id}` as Href,
    });
  if (o1?.orderNumber)
    list.push({
      kind: 'REMINDER',
      titleEn: 'Morning order closes at 2:00 pm',
      titleHi: 'सुबह का ऑर्डर दोपहर 2:00 बजे बंद होगा',
      bodyEn: `Your order ${o1.orderNumber} can still be changed until the cutoff.`,
      bodyHi: `आपका ऑर्डर ${o1.orderNumber} कट-ऑफ़ तक बदला जा सकता है।`,
      at: ago(3),
      read: false,
      link: `/orders/${o1.id}` as Href,
    });
  if (o3?.orderNumber)
    list.push({
      kind: 'PAYMENT',
      titleEn: `Payment received for ${o3.orderNumber}`,
      titleHi: `${o3.orderNumber} का भुगतान मिल गया`,
      bodyEn: 'The order is paid in full. Your account has been updated.',
      bodyHi: 'ऑर्डर का पूरा भुगतान हो गया। आपका खाता अपडेट हो गया है।',
      at: ago(5),
      read: true,
      link: `/orders/${o3.id}` as Href,
    });
  list.push(
    {
      kind: 'CRATES',
      titleEn: 'Crate returns verified',
      titleHi: 'क्रेट वापसी की जाँच हो गई',
      bodyEn: 'The dairy verified the returns you recorded two days ago.',
      bodyHi: 'आपकी दो दिन पहले दर्ज की गई वापसी की डेयरी ने जाँच कर ली।',
      at: ago(30),
      read: true,
      link: '/crates' as Href,
    },
    {
      kind: 'DOCUMENT',
      titleEn: 'FSSAI licence verified',
      titleHi: 'FSSAI लाइसेंस की जाँच हो गई',
      bodyEn: 'It is valid until 31 Mar 2027.',
      bodyHi: 'यह 31 मार्च 2027 तक मान्य है।',
      at: ago(24 * 9),
      read: true,
      link: '/profile' as Href,
    },
    {
      kind: 'ANNOUNCEMENT',
      titleEn: 'Welcome to the Shwetdhara app',
      titleHi: 'श्वेतधारा ऐप में आपका स्वागत है',
      bodyEn: 'Place orders, pay, record crates and see your reports from your phone.',
      bodyHi: 'अपने फ़ोन से ऑर्डर दें, भुगतान करें, क्रेट दर्ज करें और रिपोर्ट देखें।',
      at: ago(24 * 20),
      read: true,
      link: null,
    },
  );
  return list.map((n, i) => ({ ...n, id: i + 1 }));
}

interface NotificationsState {
  items: DemoNotification[];
  markRead: (id: number) => void;
  markAllRead: () => void;
  add: (n: Omit<DemoNotification, 'id' | 'at' | 'read'>) => void;
}

export const useNotifications = create<NotificationsState>((set) => ({
  items: seed(useOrders.getState().orders),
  markRead: (id) =>
    set((s) => ({ items: s.items.map((n) => (n.id === id ? { ...n, read: true } : n)) })),
  markAllRead: () => set((s) => ({ items: s.items.map((n) => ({ ...n, read: true })) })),
  add: (n) =>
    set((s) => ({
      items: [
        {
          ...n,
          id: Math.max(0, ...s.items.map((x) => x.id)) + 1,
          at: new Date().toISOString(),
          read: false,
        },
        ...s.items,
      ],
    })),
}));

/** Unread first, then newest first (FR-NTF-01). */
export const sortedInbox = (items: DemoNotification[]) =>
  [...items].sort((a, b) => Number(a.read) - Number(b.read) || b.at.localeCompare(a.at));

// --- With the API (LIVE) ---------------------------------------------------------------------

import { useQuery } from '@tanstack/react-query';
import type { Notification } from '@dms/contracts';
import { LIVE, notifications as notificationsApi } from './api';
import { remember, useHydrate } from './offline/cache';

/** The inbox's kind of row, from the API's notification type (order.confirmed, account.payment …). */
function kindOf(type: string): NotificationKind {
  if (type.startsWith('order.')) return 'ORDER';
  if (type.startsWith('account.') || type.startsWith('payment')) return 'PAYMENT';
  if (type.startsWith('crates.')) return 'CRATES';
  if (type === 'announcement') return 'ANNOUNCEMENT';
  if (type.startsWith('distributor.') || type.startsWith('document')) return 'DOCUMENT';
  return 'REMINDER';
}

/** The screen a notification opens (the same places a push opens). */
function linkOf(n: Notification): Href | null {
  if (n.entityType === 'order' && n.entityId) return `/orders/${n.entityId}` as Href;
  if (n.entityType === 'account') return '/account' as Href;
  if (n.entityType === 'crate_txn') return '/crates' as Href;
  return null;
}

const fromApi = (n: Notification): DemoNotification => ({
  id: n.id,
  kind: kindOf(n.type),
  titleEn: n.titleEn,
  titleHi: n.titleHi ?? n.titleEn,
  bodyEn: n.bodyEn,
  bodyHi: n.bodyHi ?? n.bodyEn,
  at: n.createdAt,
  read: n.readAt !== null,
  link: linkOf(n),
});

/**
 * With the API: the inbox store is filled from GET /notifications (and kept
 * fresh every minute while a screen shows it); marking read goes to the API
 * too. The screens read the same store either way.
 */
export function useLiveInbox() {
  useHydrate<DemoNotification[]>('inbox', (items) => {
    if (!useNotifications.getState().items.length) useNotifications.setState({ items });
  });
  useQuery({
    queryKey: ['inbox'],
    enabled: LIVE,
    refetchInterval: 60_000,
    queryFn: async () => {
      const page = await notificationsApi.list({ page: 1, pageSize: 100 });
      useNotifications.setState({ items: page.data.map(fromApi) });
      remember('inbox', useNotifications.getState().items);
      return page.meta.total;
    },
  });
}

if (LIVE) {
  // Start empty (no demo rows) and send reads to the API as they happen.
  useNotifications.setState((s) => ({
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
}

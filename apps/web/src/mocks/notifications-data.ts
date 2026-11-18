/**
 * Notification and announcement records as the mock stores them, and a few
 * seeded notifications. Kept apart from notifications.ts so the store can
 * import it without a circular import.
 */
import type { Announcement, Notification } from '@dms/contracts';
import type { MockUser } from './data';

export interface StoredNotification extends Notification {
  userId: number;
}

export interface StoredAnnouncement extends Announcement {
  targetIds: number[];
}

/** A few notifications so inboxes are not empty on first look. */
export function seedNotifications(users: MockUser[]): StoredNotification[] {
  const govind = users.find((u) => u.distributorId === 1);
  const admin = users.find((u) => u.email === 'admin@shwetdhara.test');
  const list: StoredNotification[] = [];
  const at = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  if (govind) {
    list.push(
      {
        id: 1,
        userId: govind.id,
        type: 'announcement',
        titleEn: 'Diwali holiday schedule',
        titleHi: 'दिवाली अवकाश कार्यक्रम',
        bodyEn:
          'There is no evening delivery on Diwali. Please place your morning order a day earlier.',
        bodyHi: 'दिवाली पर शाम की डिलीवरी नहीं होगी। कृपया सुबह का ऑर्डर एक दिन पहले दें।',
        entityType: 'announcement',
        entityId: null,
        readAt: null,
        createdAt: at(5),
      },
      {
        id: 2,
        userId: govind.id,
        type: 'document.verified',
        titleEn: 'Document verified',
        titleHi: 'दस्तावेज़ सत्यापित',
        bodyEn: 'FSSAI licence has been verified.',
        bodyHi: 'एफ़एसएसएआई लाइसेंस सत्यापित हो गया है।',
        entityType: 'document',
        entityId: '1',
        readAt: at(30),
        createdAt: at(48),
      },
    );
  }
  if (admin) {
    list.push({
      id: 3,
      userId: admin.id,
      type: 'registration.submitted',
      titleEn: 'New registration to review',
      titleHi: 'जाँच के लिए नया पंजीकरण',
      bodyEn: 'Sharma Dairy Agency (91234 56789) has applied to become a distributor.',
      bodyHi: 'Sharma Dairy Agency (91234 56789) ने वितरक बनने के लिए आवेदन किया है।',
      entityType: 'distributor',
      entityId: '2',
      readAt: null,
      createdAt: at(20),
    });
  }
  return list;
}

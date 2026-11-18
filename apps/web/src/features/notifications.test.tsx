import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { addDays, businessDateOf } from '@dms/domain';
import { distributors, notifications, orders } from '@/lib/api';
import { db, issueSession } from '@/mocks/store';
import { renderApp } from '@/test/app';

const GOVIND = 101; // distributor 1: Ayodhya - 01 and Lucknow - 01
const ADMIN = 2;
const SLOW = 30_000;
const tomorrow = () => addDays(businessDateOf(new Date()), 1);

async function as(userId: number, path = '/app') {
  issueSession(userId);
  return renderApp(path);
}

const inboxOf = (userId: number) => db().notifications.filter((n) => n.userId === userId);

describe('notifications', () => {
  it(
    'tells the distributor their order was placed, shows it on the bell and opens the order',
    async () => {
      const user = userEvent.setup();
      db().orders = db().orders.filter(
        (o) => !(o.distributorId === 1 && o.deliveryDate === tomorrow()),
      );
      // D-14: earlier deliveries are accepted, so a new order may be placed.
      for (const o of db().orders.filter((x) => x.distributorId === 1 && x.status === 'DELIVERED'))
        o.acceptance ??= {
          acceptedAt: new Date().toISOString(),
          acceptedBy: 'Govind Kumar',
          byStaff: false,
          reason: null,
        };
      issueSession(GOVIND);
      await renderApp('/app');
      const version = (await orders.catalogue(1)).priceListVersion;
      const order = await orders.create(
        {
          deliveryCycle: 'AM',
          deliveryDate: tomorrow(),
          routeId: 1,
          priceListVersion: version,
          lines: [{ productId: 3, quantity: 24 }],
        },
        crypto.randomUUID(),
      );
      const note = inboxOf(GOVIND).at(-1)!;
      expect(note).toMatchObject({
        type: 'order.submitted',
        entityType: 'order',
        entityId: String(order.id),
        readAt: null,
      });
      expect(note.bodyHi).toContain(order.orderNumber!); // stored in both languages (FR-NTF-03)

      const { router } = await renderApp('/app/notifications');
      const unread = inboxOf(GOVIND).filter((n) => !n.readAt).length;
      expect(
        await screen.findByRole('link', { name: `Notifications, ${unread} unread` }),
      ).toBeInTheDocument();
      // Unread first, so the new one is at the top.
      await user.click((await screen.findAllByText('Order placed'))[0]!);
      await waitFor(() => expect(router.state.location.pathname).toBe(`/app/orders/${order.id}`));
      expect(db().notifications.find((n) => n.id === note.id)?.readAt).not.toBeNull();
    },
    SLOW,
  );

  it(
    'notifies the distributor when staff reject an order, with the reason',
    async () => {
      // One morning cycle (DEC-057): the seed may not hold a submitted order for Govind; make one.
      const base = db().orders.find((o) => o.distributorId === 1)!;
      const order =
        db().orders.find((o) => o.distributorId === 1 && o.status === 'SUBMITTED') ??
        (() => {
          const o = structuredClone(base);
          o.id = Math.max(...db().orders.map((x) => x.id)) + 1;
          o.status = 'SUBMITTED';
          o.deliveryDate = tomorrow();
          o.cycleCode = 'AM';
          o.orderNumber = `AM${tomorrow().slice(2).replace(/-/g, '')}-990001`;
          db().orders.push(o);
          return o;
        })();
      await as(ADMIN, '/admin');
      await orders.transition(order.id, {
        action: 'REJECT',
        reason: 'Plant shutdown for maintenance',
      });
      expect(inboxOf(GOVIND).at(-1)).toMatchObject({
        type: 'order.rejected',
        titleEn: 'Order rejected',
      });
      expect(inboxOf(GOVIND).at(-1)!.bodyEn).toContain('Plant shutdown for maintenance');
    },
    SLOW,
  );

  it(
    'tells an approved applicant their code',
    async () => {
      await as(ADMIN, '/admin');
      await distributors.approve(2, [2], 2);
      const applicant = db().users.find((u) => u.distributorId === 2)!;
      expect(inboxOf(applicant.id).at(-1)!.bodyEn).toMatch(/distributor code is SD\d{5}/);
    },
    SLOW,
  );

  it(
    'marks everything read from the inbox',
    async () => {
      const user = userEvent.setup();
      await as(GOVIND, '/app/notifications');
      await user.click(await screen.findByRole('button', { name: 'Mark all as read' }));
      await waitFor(() => expect(inboxOf(GOVIND).every((n) => n.readAt)).toBe(true));
      expect((await notifications.unreadCount()).count).toBe(0);
    },
    SLOW,
  );

  it(
    'sends an announcement only to distributors in the chosen route',
    async () => {
      await as(ADMIN, '/admin');
      const before = db().notifications.length;
      const a = await notifications.announce(
        {
          titleEn: 'Barabanki route change',
          titleHi: 'बाराबंकी रूट बदलाव',
          bodyEn: 'Morning vans leave at 3:30 am from Monday.',
          bodyHi: 'सोमवार से सुबह की गाड़ियाँ 3:30 बजे निकलेंगी।',
          target: { kind: 'ROUTES', routeIds: [3] },
        },
        crypto.randomUUID(),
      );
      const inRoute = db().distributors.filter(
        (d) => d.status === 'ACTIVE' && d.routeIds.includes(3),
      );
      expect(a.recipientCount).toBe(inRoute.length);
      const sent = db().notifications.slice(before);
      const recipients = new Set(
        sent.map((n) => db().users.find((u) => u.id === n.userId)!.distributorId),
      );
      expect([...recipients].sort()).toEqual(inRoute.map((d) => d.id).sort());
      expect(recipients.has(1)).toBe(false); // Govind is not in Lucknow - 02
    },
    SLOW,
  );

  it(
    'keeps one user’s inbox away from another',
    async () => {
      await as(GOVIND);
      const theirs = db().notifications.find((n) => n.userId !== GOVIND)!;
      await expect(notifications.markRead(theirs.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      const mine = await notifications.list({ page: 1, pageSize: 100 });
      expect(mine.data.every((n) => inboxOf(GOVIND).some((x) => x.id === n.id))).toBe(true);
    },
    SLOW,
  );
});

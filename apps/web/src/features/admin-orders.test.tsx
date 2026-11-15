import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { addDays, businessDateOf } from '@dms/domain';
import { accounts, orders } from '@/lib/api';
import type { StoredOrder } from '@/mocks/orders-data';
import { db, issueSession } from '@/mocks/store';
import { renderApp } from '@/test/app';

const ADMIN = 2;
const OPS = 3; // Ayodhya - 01 only
const REPORTING = 4;
const SLOW = 30_000;
const tomorrow = () => addDays(businessDateOf(new Date()), 1);

async function openAs(userId: number, path: string) {
  issueSession(userId);
  return renderApp(path);
}

/** An order in a given state for tomorrow's morning slot of distributor 4 (Saryu, Ayodhya - 01). */
function seedOrder(status: StoredOrder['status'], extra: Partial<StoredOrder> = {}): StoredOrder {
  db().orders = db().orders.filter(
    (o) => !(o.distributorId === 6 && o.deliveryDate === tomorrow() && o.cycleCode === 'AM'),
  );
  const now = new Date().toISOString();
  const order: StoredOrder = {
    id: 90_000 + db().orders.length,
    orderNumber: `AM${tomorrow().slice(2).replace(/-/g, '')}-900001`,
    distributorId: 6,
    routeId: 1,
    cycleCode: 'AM',
    deliveryDate: tomorrow(),
    status,
    source: 'WEB',
    lines: [
      {
        id: 990_001,
        productId: 3,
        quantity: 48,
        unitPrice: '27.00',
        taxRate: '0',
        deliveredQuantity: null,
      },
      {
        id: 990_002,
        productId: 8,
        quantity: 10,
        unitPrice: '88.00',
        taxRate: '5',
        deliveredQuantity: null,
      },
    ],
    priceListVersion: 1,
    revision: 1,
    version: 1,
    cancelReason: null,
    rejectReason: null,
    overrideReason: null,
    submittedAt: now,
    createdAt: now,
    updatedAt: now,
    history: [],
    ...extra,
  };
  db().orders.push(order);
  return order;
}

describe('staff order handling', () => {
  it(
    'confirms early, then moves the order through processing, dispatch and delivery',
    async () => {
      const user = userEvent.setup();
      const order = seedOrder('SUBMITTED');
      await openAs(ADMIN, `/admin/orders/${order.id}`);
      await user.click(await screen.findByRole('button', { name: 'Confirm' }));
      await waitFor(() =>
        expect(db().orders.find((o) => o.id === order.id)?.status).toBe('CONFIRMED'),
      );
      for (const [label, status] of [
        ['Start processing', 'PROCESSING'],
        ['Mark dispatched', 'DISPATCHED'],
        ['Mark delivered', 'DELIVERED'],
      ] as const) {
        await user.click(await screen.findByRole('button', { name: label }));
        if (status === 'DELIVERED') {
          // Delivery asks what arrived; everything is pre-filled as delivered in full.
          const dialog = await screen.findByRole('dialog');
          expect(within(dialog).getByText('Everything delivered in full')).toBeInTheDocument();
          await user.click(within(dialog).getByRole('button', { name: 'Mark delivered' }));
        }
        await waitFor(() =>
          expect(db().orders.find((o) => o.id === order.id)?.status).toBe(status),
        );
      }
      const stored = db().orders.find((o) => o.id === order.id)!;
      expect(stored.history.map((h) => h.toStatus)).toEqual([
        'CONFIRMED',
        'PROCESSING',
        'DISPATCHED',
        'DELIVERED',
      ]);
      expect(stored.lines.every((l) => l.deliveredQuantity === l.quantity)).toBe(true);
    },
    SLOW,
  );

  it(
    'needs a reason to reject, and the distributor sees it',
    async () => {
      const user = userEvent.setup();
      const order = seedOrder('SUBMITTED');
      await openAs(ADMIN, `/admin/orders/${order.id}`);
      await user.click(await screen.findByRole('button', { name: 'Reject' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
      expect(await within(dialog).findByText('This field is required')).toBeInTheDocument();
      await user.type(within(dialog).getByLabelText(/Reason/), 'Credit limit exceeded at depot');
      await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
      await waitFor(() =>
        expect(db().orders.find((o) => o.id === order.id)).toMatchObject({
          status: 'REJECTED',
          rejectReason: 'Credit limit exceeded at depot',
        }),
      );
    },
    SLOW,
  );

  it(
    'dispatches several orders at once and reports the ones it skipped',
    async () => {
      issueSession(ADMIN);
      await renderApp('/admin');
      const ready = seedOrder('PROCESSING');
      const notYet = db().orders.find((o) => o.status === 'SUBMITTED' && o.id !== ready.id)!;
      const result = await orders.bulkTransition('DISPATCH', [ready.id, notYet.id]);
      expect(result.updated).toEqual([ready.id]);
      expect(result.skipped).toEqual([{ id: notYet.id, code: 'INVALID_STATUS_TRANSITION' }]);
      expect(db().orders.find((o) => o.id === ready.id)?.status).toBe('DISPATCHED');
    },
    SLOW,
  );

  it(
    'marks a short delivery, credits the shortfall and tells the distributor',
    async () => {
      const user = userEvent.setup();
      const order = seedOrder('DISPATCHED');
      await openAs(ADMIN, `/admin/orders/${order.id}`);
      await user.click(await screen.findByRole('button', { name: 'Mark delivered' }));
      const dialog = await screen.findByRole('dialog');
      const toned = within(dialog).getByLabelText('Delivered quantity of Toned Milk 500 ML');
      await user.clear(toned);
      await user.type(toned, '40');
      // 8 short at ₹27.00.
      expect(within(dialog).getByText('Credit to the distributor: ₹216.00')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Mark delivered' }));
      expect(
        await within(dialog).findByText('Give a reason for the shortfall'),
      ).toBeInTheDocument();
      await user.type(within(dialog).getByLabelText(/Reason for the shortfall/), 'Plant short');
      await user.click(within(dialog).getByRole('button', { name: 'Mark delivered' }));
      await waitFor(() =>
        expect(db().orders.find((o) => o.id === order.id)?.status).toBe('DELIVERED'),
      );
      const stored = db().orders.find((o) => o.id === order.id)!;
      expect(stored.lines.map((l) => l.deliveredQuantity)).toEqual([40, 10]);
      expect(stored.history.at(-1)?.reason).toBe('Plant short');

      // The order shows the credit and what is left to pay.
      expect(await screen.findByText('Short-supply credit')).toBeInTheDocument();
      expect(screen.getByText('Value as supplied')).toBeInTheDocument();
      // 2,176.00 − 216.00, in the header and the totals.
      expect(screen.getAllByText('₹1,960.00').length).toBeGreaterThanOrEqual(2);

      // Billed at the ordered value, credited for what did not arrive.
      const statement = await accounts.statement(6);
      expect(statement.entries.find((e) => e.id === `BILL-${order.id}`)?.amount).toBe('2176.00');
      expect(statement.entries.find((e) => e.id === `CREDIT-${order.id}`)).toMatchObject({
        kind: 'CREDIT',
        amount: '216.00',
        shortUnits: 8,
      });
      expect(
        db().notifications.some(
          (n) => n.type === 'account.credit' && n.entityId === String(order.id),
        ),
      ).toBe(true);
    },
    SLOW,
  );

  it(
    'accepts a delivery for the distributor with a reason, and tells them (D-14)',
    async () => {
      const user = userEvent.setup();
      const order = seedOrder('DELIVERED');
      await openAs(ADMIN, `/admin/orders/${order.id}`);
      expect(
        await screen.findByText(/Waiting for the distributor to accept this delivery/),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Accept for distributor' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Accept for distributor' }));
      expect(await within(dialog).findByText('This field is required')).toBeInTheDocument();
      await user.type(
        within(dialog).getByLabelText(/Reason/),
        'Owner travelling, confirmed by phone',
      );
      await user.click(within(dialog).getByRole('button', { name: 'Accept for distributor' }));
      await waitFor(() =>
        expect(db().orders.find((o) => o.id === order.id)?.acceptance).toMatchObject({
          acceptedBy: 'Rahul Mishra',
          byStaff: true,
          reason: 'Owner travelling, confirmed by phone',
        }),
      );
      expect(
        await screen.findByText(/Accepted for the distributor by Rahul Mishra/),
      ).toBeInTheDocument();
      expect(
        db().notifications.some(
          (n) => n.type === 'order.accepted_for_you' && n.entityId === String(order.id),
        ),
      ).toBe(true);
    },
    SLOW,
  );

  it(
    'keeps accepting for a distributor to staff who may override orders',
    async () => {
      const order = seedOrder('DELIVERED');
      await openAs(REPORTING, `/admin/orders/${order.id}`);
      expect(
        await screen.findByText(/Waiting for the distributor to accept this delivery/),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Accept for distributor' })).toBeNull();
      await expect(orders.acceptOnBehalf(order.id, 'Trying')).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    },
    SLOW,
  );

  it(
    'corrects delivered quantities afterwards with a reason',
    async () => {
      const user = userEvent.setup();
      const order = seedOrder('DELIVERED');
      await openAs(ADMIN, `/admin/orders/${order.id}`);
      await user.click(await screen.findByRole('button', { name: 'Delivered quantities' }));
      const dialog = await screen.findByRole('dialog');
      const toned = within(dialog).getByLabelText('Delivered quantity of Toned Milk 500 ML');
      await user.clear(toned);
      await user.type(toned, '40');
      await user.type(within(dialog).getByLabelText(/Reason/), 'Short supply at plant');
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      await waitFor(() =>
        expect(db().orders.find((o) => o.id === order.id)?.lines[0]?.deliveredQuantity).toBe(40),
      );
      expect(db().orders.find((o) => o.id === order.id)?.lines[1]?.deliveredQuantity).toBe(10);
    },
    SLOW,
  );

  it(
    'places an order on behalf of a distributor, marked as placed by staff',
    async () => {
      issueSession(ADMIN);
      await renderApp('/admin');
      db().orders = db().orders.filter(
        (o) => !(o.distributorId === 6 && o.deliveryDate === tomorrow() && o.cycleCode === 'AM'),
      );
      const o = await orders.onBehalf(
        {
          distributorId: 6,
          routeId: 1,
          deliveryCycle: 'AM',
          deliveryDate: tomorrow(),
          priceListVersion: 0,
          lines: [{ productId: 3, quantity: 24 }],
          reason: 'Ordered by phone',
        },
        crypto.randomUUID(),
      );
      expect(o).toMatchObject({ source: 'ADMIN', overrideReason: 'Ordered by phone' });
      expect(o.orderNumber).toMatch(/^AM\d{6}-\d{6}$/);
      expect(db().audit.at(-1)).toMatchObject({
        action: 'order.on_behalf',
        actorName: 'Rahul Mishra',
      });
    },
    SLOW,
  );

  it(
    'limits operations staff to their route and reporting users to reading',
    async () => {
      const lucknow = db().orders.find((o) => o.routeId === 2 && o.status !== 'DRAFT')!;
      issueSession(OPS);
      await renderApp('/admin');
      await expect(orders.get(lucknow.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      const list = await orders.list({ page: 1, pageSize: 100 });
      expect(list.data.every((o) => o.route.id === 1)).toBe(true);

      issueSession(REPORTING);
      await renderApp('/admin');
      const order = seedOrder('SUBMITTED');
      const detail = await orders.get(order.id);
      expect(detail.allowedActions).toEqual([]);
      await expect(orders.transition(order.id, { action: 'CONFIRM' })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    },
    SLOW,
  );
});

describe('order filters', () => {
  it(
    'narrows the distributor filter as you type and filters the list',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/orders');
      await user.click(await screen.findByRole('combobox', { name: 'Distributor' }));
      await user.keyboard('dairy');
      const options = await screen.findAllByRole('option');
      expect(options.map((o) => o.textContent)).toEqual([
        'Shiv Shakti DairySD10002',
        'Gomti Dairy PointSD10005',
        'Chinhat Dairy SuppliesSD10009',
      ]);
      // Codes are searchable too; Enter picks the highlighted match.
      await user.clear(screen.getByRole('textbox', { name: 'Type to search' }));
      await user.keyboard('SD10005{Enter}');
      expect(screen.getByRole('combobox', { name: 'Distributor' })).toHaveTextContent(
        'Gomti Dairy Point',
      );
    },
    SLOW,
  );
});

describe('demand sheet and dashboard', () => {
  it(
    'totals placed orders per route and leaves out drafts and cancelled orders',
    async () => {
      issueSession(ADMIN);
      await renderApp('/admin');
      db().orders = db().orders.filter(
        (o) => !(o.deliveryDate === tomorrow() && o.cycleCode === 'AM'),
      );
      const placed = seedOrder('SUBMITTED');
      // A draft and a cancelled order for the same delivery must not count as demand.
      db().orders.push(
        { ...placed, id: 95_001, distributorId: 7, status: 'DRAFT', orderNumber: null },
        { ...placed, id: 95_002, distributorId: 8, status: 'CANCELLED' },
      );
      const sheet = await orders.demandSheet({ date: tomorrow(), cycle: 'AM' });
      const ayodhya = sheet.routes.find((t) => t.route.id === 1)!;
      expect(ayodhya.orderCount).toBe(1);
      expect(ayodhya.lines.find((l) => l.productId === 3)?.quantity).toBe(48);
    },
    SLOW,
  );

  it(
    'shows real order figures for the chosen date on the dashboard',
    async () => {
      await openAs(ADMIN, '/admin');
      const date = businessDateOf(new Date());
      const placed = db().orders.filter(
        (o) =>
          o.deliveryDate === date &&
          ['SUBMITTED', 'CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED'].includes(o.status),
      );
      expect(await screen.findByText('Active distributors')).toBeInTheDocument();
      const confirmedLike = placed.filter((o) => o.status !== 'SUBMITTED').length;
      const card = screen.getByText('Confirmed').closest('div')!.parentElement!;
      expect(card).toHaveTextContent(String(confirmedLike));
    },
    SLOW,
  );
});

describe('demand sheet by distributor', () => {
  it(
    'narrows the demand sheet to one distributor picked from the search box',
    async () => {
      const user = userEvent.setup();
      issueSession(ADMIN);
      await renderApp('/admin');
      const all = await orders.demandSheet({ date: tomorrow(), cycle: 'AM' });
      const one = all.distributors[0]!;
      const only = await orders.demandSheet({
        date: tomorrow(),
        cycle: 'AM',
        distributorId: one.distributor.id,
      });
      expect(only.distributors.map((d) => d.distributor.id)).toEqual([one.distributor.id]);
      expect(only.routes).toHaveLength(1);
      expect(only.routes[0]!.orderCount).toBe(1);

      await renderApp('/admin/demand-sheet');
      // The page loads lazily; under the full parallel run that can take a while.
      await user.click(
        await screen.findByRole('combobox', { name: 'Distributor' }, { timeout: 15_000 }),
      );
      await user.keyboard(one.distributor.code);
      await user.click(
        await screen.findByRole('option', { name: new RegExp(one.distributor.name) }),
      );
      // The dispatch sheet opens first, with one column: that distributor.
      const grid = await screen.findByRole('table', { name: 'Dispatch sheet' });
      expect(
        within(grid).getAllByRole('columnheader', { name: new RegExp(one.distributor.code) }),
      ).toHaveLength(1);
      await user.click(screen.getByRole('tab', { name: 'By route' }));
      // Only that distributor's route and its single order remain.
      expect(await screen.findByText('1 order')).toBeInTheDocument();
      // No combined card any more: "All routes" is only the Route filter's value.
      expect(screen.getAllByText('All routes')).toHaveLength(1);
    },
    SLOW,
  );

  it(
    'lists every counted order by distributor, adding up to the route totals',
    async () => {
      issueSession(ADMIN);
      await renderApp('/admin');
      const sheet = await orders.demandSheet({ date: tomorrow(), cycle: 'AM' });
      expect(sheet.distributors.length).toBe(sheet.routes.reduce((n, tr) => n + tr.orderCount, 0));
      // Same quantity per product whichever way the sheet is cut.
      for (const p of sheet.products) {
        const byRoute = sheet.routes.reduce(
          (n, tr) => n + (tr.lines.find((l) => l.productId === p.productId)?.quantity ?? 0),
          0,
        );
        const byDistributor = sheet.distributors.reduce(
          (n, d) => n + (d.lines.find((l) => l.productId === p.productId)?.quantity ?? 0),
          0,
        );
        expect(byDistributor).toBe(byRoute);
      }
      // The dispatch sheet's figures (DEC-046): crate values at base prices, litres per crate.
      const toned = sheet.products.find((p) => p.sku === 'TM-500');
      if (toned)
        expect(toned).toMatchObject({
          unitsPerCrate: 28,
          litresPerCrate: 14,
          packLitres: 0.5,
          crateValue: '819.28',
          retailCrateValue: '836.92',
        });
      expect(sheet.distributors.every((d) => d.cratesIn >= 0)).toBe(true);
      // Rows are grouped by route, then by distributor name.
      const keys = sheet.distributors.map((d) => `${d.route.name}|${d.distributor.name}`);
      expect(keys).toEqual([...keys].sort((a, b) => a.localeCompare(b)));
    },
    SLOW,
  );
});

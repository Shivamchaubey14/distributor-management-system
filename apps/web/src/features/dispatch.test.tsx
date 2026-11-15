import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { addDays, businessDateOf } from '@dms/domain';
import { accounts, administration, crates, orders } from '@/lib/api';
import { setLanguage } from '@/lib/i18n';
import type { StoredOrder } from '@/mocks/orders-data';
import { db, issueSession } from '@/mocks/store';
import { useAuth } from '@/stores/auth';
import { renderApp } from '@/test/app';
import { trackMissingKeys } from '@/test/render';

const ADMIN = 2;
const DISPATCHER = 5;
const GOVIND = 101; // distributor 1
const SLOW = 30_000;
const tomorrow = () => addDays(businessDateOf(new Date()), 1);

/**
 * A confirmed morning order for distributor 6 tomorrow: 2 crates of Toned Milk
 * 500 ML (28 a crate) and 10 Toned Milk 1 L pouches.
 */
function confirmedOrder(distributorId = 6): StoredOrder {
  db().orders = db().orders.filter(
    (o) =>
      !(o.distributorId === distributorId && o.deliveryDate === tomorrow() && o.cycleCode === 'AM'),
  );
  const now = new Date().toISOString();
  const order: StoredOrder = {
    id: 91_000 + db().orders.length,
    orderNumber: `AM${tomorrow().slice(2).replace(/-/g, '')}-910001`,
    distributorId,
    routeId: db().distributors.find((d) => d.id === distributorId)!.routeIds[0]!,
    cycleCode: 'AM',
    deliveryDate: tomorrow(),
    status: 'CONFIRMED',
    source: 'WEB',
    lines: [
      {
        id: 991_001,
        productId: 3,
        quantity: 56,
        unitPrice: '29.26',
        taxRate: '0',
        deliveredQuantity: null,
      },
      {
        id: 991_002,
        productId: 8,
        quantity: 10,
        unitPrice: '58.46',
        taxRate: '0',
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
  };
  db().orders.push(order);
  return order;
}

/** Signs in for direct API calls: the client sends this user's token from now on. */
function signIn(userId: number) {
  useAuth.getState().setAccessToken(issueSession(userId).accessToken);
}

describe('dispatch (DEC-048)', () => {
  it(
    'lets the dispatcher send more or less than ordered, with a reason, and dispatch',
    async () => {
      signIn(DISPATCHER);
      const order = confirmedOrder();
      const board = await orders.dispatchBoard({ date: tomorrow(), cycle: 'AM' });
      const mine = board.orders.find((o) => o.orderId === order.id)!;
      expect(mine.route).not.toBeNull();
      expect(board.routes.length).toBeGreaterThan(0);

      const lines = [
        { lineId: 991_001, dispatchedQuantity: 84 }, // one crate more
        { lineId: 991_002, dispatchedQuantity: 6 }, // four pouches fewer
      ];
      // A change needs a reason.
      await expect(
        orders.dispatch(order.id, { version: mine.version, lines, markDispatched: true }),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

      const sent = await orders.dispatch(order.id, {
        version: mine.version,
        lines,
        reason: 'Extra demand on the route; 1 L short at the plant',
        markDispatched: true,
      });
      expect(sent.status).toBe('DISPATCHED');
      expect(sent.extraSupplyCharge).toBe('819.28'); // 28 × 29.26
      expect(sent.shortSupplyCredit).toBe('233.84'); // 4 × 58.46

      const stored = db().orders.find((o) => o.id === order.id)!;
      expect(stored.lines.map((l) => l.dispatchedQuantity)).toEqual([84, 6]);
      const changed = stored.history.find((h) => h.event === 'DISPATCH_CHANGED')!;
      expect(changed).toMatchObject({ diff: { '3': [56, 84], '8': [10, 6] } });
      expect(
        db().notifications.some(
          (n) => n.type === 'order.dispatch_changed' && n.entityId === String(order.id),
        ),
      ).toBe(true);

      // The distributor sees what was sent and what it does to the bill.
      signIn(ADMIN);
      const detail = await orders.get(order.id);
      expect(detail.lines.map((l) => l.dispatchedQuantity)).toEqual([84, 6]);
      expect(detail).toMatchObject({ extraSupplyCharge: '819.28', shortSupplyCredit: '233.84' });
    },
    SLOW,
  );

  it(
    'bills what was sent once delivered: extra charged, missing credited',
    async () => {
      signIn(DISPATCHER);
      const order = confirmedOrder();
      await orders.dispatch(order.id, {
        version: order.version,
        lines: [
          { lineId: 991_001, dispatchedQuantity: 84 },
          { lineId: 991_002, dispatchedQuantity: 6 },
        ],
        reason: 'Route demand',
        markDispatched: true,
      });
      signIn(ADMIN);
      const before = await accounts.statement(6);
      // Delivered with nothing entered: what was dispatched counts as received.
      await orders.transition(order.id, { action: 'DELIVER' });
      expect(
        db()
          .orders.find((o) => o.id === order.id)!
          .lines.map((l) => l.deliveredQuantity),
      ).toEqual([84, 6]);
      const after = await accounts.statement(6);
      const ids = after.entries.map((e) => e.id);
      expect(ids).toEqual(
        expect.arrayContaining([`BILL-${order.id}`, `EXTRA-${order.id}`, `CREDIT-${order.id}`]),
      );
      expect(after.entries.find((e) => e.id === `EXTRA-${order.id}`)).toMatchObject({
        kind: 'BILL',
        amount: '819.28',
        extraUnits: 28,
      });
      // Order value 56 × 29.26 + 10 × 58.46 = 2223.16; + 819.28 − 233.84 = 2808.60.
      const change = Number(after.summary.outstanding) - Number(before.summary.outstanding);
      expect(change.toFixed(2)).toBe('2808.60');
    },
    SLOW,
  );

  it(
    'puts what the dispatcher sends and the crates in and out on the demand sheet',
    async () => {
      signIn(DISPATCHER);
      const order = confirmedOrder();
      await orders.dispatch(order.id, {
        version: order.version,
        lines: [
          { lineId: 991_001, dispatchedQuantity: 84 },
          { lineId: 991_002, dispatchedQuantity: 6 },
        ],
        reason: 'Route demand',
        markDispatched: true,
      });
      const crateTypeId = db().crateTypes[0]!.id;
      const today = businessDateOf(new Date());
      for (const [type, quantity] of [
        ['DAIRY_ISSUE', 4],
        ['DAIRY_RETURN', 3],
      ] as const)
        await crates.recordDairyMovement(
          {
            type,
            distributorId: 6,
            orderId: order.id,
            txnDate: today,
            items: [{ crateTypeId, quantity }],
          },
          crypto.randomUUID(),
        );

      signIn(ADMIN);
      const sheet = await orders.demandSheet({ date: tomorrow(), cycle: 'AM', distributorId: 6 });
      const row = sheet.distributors.find((d) => d.orderNumber === order.orderNumber)!;
      expect(row.lines).toEqual([
        { productId: 3, quantity: 84, orderedQuantity: 56 },
        { productId: 8, quantity: 6, orderedQuantity: 10 },
      ]);
      expect(row).toMatchObject({ cratesOut: 4, cratesIn: 3 });
      const routeLines = sheet.routes.flatMap((t) => t.lines);
      expect(routeLines.find((l) => l.productId === 3)?.quantity).toBe(84);
    },
    SLOW,
  );

  it(
    'loads an order onto vehicles, one numbered dispatch slip each, which the distributor sees (DEC-071)',
    async () => {
      const user = userEvent.setup();
      const order = confirmedOrder(1);
      signIn(DISPATCHER);
      // The first vehicle takes one crate of the 500 ML pouches.
      const first = await orders.issueDispatchSlip(order.id, {
        transporterName: 'Ram Transport',
        vehicleNo: 'up 32 mn 1280',
        lines: [{ lineId: 991_001, quantity: 28 }],
      });
      expect(first.slipNumber).toMatch(/^DS\/\d{2}-\d{2}\/\d{4}$/);
      expect(first).toMatchObject({ vehicleNo: 'UP32MN1280', status: 'ISSUED' });
      // No more than is left to load.
      await expect(
        orders.issueDispatchSlip(order.id, {
          transporterName: 'Shyam',
          vehicleNo: 'UP32AB4411',
          lines: [{ lineId: 991_001, quantity: 29 }],
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

      // The rest goes on a second vehicle from the Dispatch screen: what is left is filled in.
      issueSession(DISPATCHER);
      await renderApp(`/admin/dispatch?date=${tomorrow()}&cycle=AM&order=${order.id}`);
      const card = await screen.findByRole(
        'group',
        { name: 'Vehicles and dispatch slips' },
        { timeout: 15_000 },
      );
      expect(within(card).getByText(/UP32MN1280/)).toBeInTheDocument();
      expect(
        within(card).getByRole('heading', { name: 'Load another vehicle' }),
      ).toBeInTheDocument();
      const transporter = within(card).getByLabelText(/Transporter \/ driver/);
      await user.clear(transporter);
      await user.type(transporter, 'Shyam');
      const vehicle = within(card).getByLabelText(/Vehicle number/);
      await user.clear(vehicle);
      await user.type(vehicle, 'UP32AB4411');
      await user.click(within(card).getByRole('button', { name: 'Issue dispatch slip' }));
      await waitFor(() =>
        expect(db().orders.find((o) => o.id === order.id)!.dispatchSlips).toHaveLength(2),
      );
      const second = db().orders.find((o) => o.id === order.id)!.dispatchSlips![1]!;
      expect(second.items).toEqual([
        { lineId: 991_001, quantity: 28 },
        { lineId: 991_002, quantity: 10 },
      ]);
      expect(await within(card).findByText('Everything sent is on a vehicle.')).toBeInTheDocument();

      // The distributor sees both vehicles on the order, and on the deliveries to accept.
      signIn(GOVIND);
      const mine = await orders.get(order.id);
      expect(mine.dispatchSlips.map((x) => x.vehicleNo)).toEqual(['UP32MN1280', 'UP32AB4411']);
      expect(
        db().notifications.filter(
          (n) => n.type === 'order.dispatch_slip' && n.entityId === String(order.id),
        ).length,
      ).toBeGreaterThanOrEqual(2);

      // A cancelled slip is gone for the distributor and its goods can be loaded again.
      signIn(DISPATCHER);
      await orders.cancelDispatchSlip(order.id, first.id, 'Loaded on the wrong vehicle');
      signIn(GOVIND);
      expect((await orders.get(order.id)).dispatchSlips.map((x) => x.vehicleNo)).toEqual([
        'UP32AB4411',
      ]);
    },
    SLOW,
  );

  it('keeps a dispatcher to the routes they handle', async () => {
    const order = confirmedOrder();
    const other = db().routes.find((t) => t.isActive && t.id !== order.routeId)!;
    db().users.find((u) => u.id === DISPATCHER)!.routeIds = [other.id];
    try {
      signIn(DISPATCHER);
      const board = await orders.dispatchBoard({ date: tomorrow(), cycle: 'AM' });
      expect(board.orders.some((o) => o.orderId === order.id)).toBe(false);
      expect(board.routes.map((r) => r.id)).toEqual([other.id]);
      await expect(
        orders.dispatch(order.id, {
          version: 1,
          lines: [{ lineId: 991_001, dispatchedQuantity: 56 }],
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    } finally {
      db().users.find((u) => u.id === DISPATCHER)!.routeIds = [];
    }
  });

  it(
    'opens the Dispatch screen on a confirmed order from its detail page',
    async () => {
      const user = userEvent.setup();
      const order = confirmedOrder();
      issueSession(DISPATCHER);
      await renderApp(`/admin/orders/${order.id}`);
      await screen.findByRole('heading', { level: 1, name: order.orderNumber! });
      // The order's own button, not the menu entry of the same name.
      const button = screen
        .getAllByRole('link', { name: 'Dispatch' })
        .find((l) => l.getAttribute('href')?.includes(`order=${order.id}`));
      expect(button).toHaveAttribute(
        'href',
        `/admin/dispatch?date=${tomorrow()}&cycle=AM&order=${order.id}`,
      );
      await user.click(button!);
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Dispatch' }),
      ).toBeInTheDocument();
      // The order's card is picked out (one morning cycle, DEC-057).
      const card = await waitFor(() => {
        const el = document.getElementById(`dispatch-order-${order.id}`);
        expect(el).not.toBeNull();
        return el!;
      });
      expect(card.className).toContain('ring-primary');
    },
    SLOW,
  );

  it(
    'works on screen: one more crate, a reason, then mark dispatched',
    async () => {
      const user = userEvent.setup();
      const order = confirmedOrder();
      issueSession(DISPATCHER);
      await renderApp('/admin/dispatch');
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Dispatch' }),
      ).toBeInTheDocument();
      // Only what a dispatcher needs is in the menu.
      const nav = screen.getAllByRole('navigation')[0]!;
      expect(within(nav).getByRole('link', { name: 'Dispatch' })).toBeInTheDocument();
      expect(within(nav).queryByRole('link', { name: 'Prices' })).toBeNull();

      // Find the distributor by searching, then open their order from the list.
      const name = db().distributors.find((d) => d.id === 6)!.firmName;
      await user.type(
        await screen.findByRole('searchbox', { name: /Search name/ }, { timeout: 15_000 }),
        order.orderNumber!,
      );
      const list = screen.getByRole('list', { name: 'Distributors' });
      await user.click(within(list).getByRole('button', { name: new RegExp(name) }));
      const card = screen.getByRole('group', { name });
      expect(within(card).getByRole('heading', { name })).toBeInTheDocument();
      await user.click(
        within(card).getByRole('button', { name: 'One more crate of Toned Milk 500 ML' }),
      );
      expect(within(card).getByText('+28 pcs')).toBeInTheDocument();
      await user.click(within(card).getByRole('button', { name: /Mark dispatched/ }));
      expect(await within(card).findByText('This field is required')).toBeInTheDocument();
      await user.type(within(card).getByLabelText(/Reason for the change/), 'Route demand');
      await user.click(within(card).getByRole('button', { name: /Mark dispatched/ }));
      await waitFor(() =>
        expect(db().orders.find((o) => o.id === order.id)).toMatchObject({ status: 'DISPATCHED' }),
      );
      expect(db().orders.find((o) => o.id === order.id)!.lines[0]!.dispatchedQuantity).toBe(84);
    },
    SLOW,
  );

  it(
    'gives the crates the load needs and takes back empties from the Dispatch screen',
    async () => {
      const user = userEvent.setup();
      const order = confirmedOrder();
      issueSession(DISPATCHER);
      await renderApp(`/admin/dispatch?date=${tomorrow()}&cycle=AM&order=${order.id}`);
      const crates = await screen.findByRole('group', { name: 'Crates' }, { timeout: 15_000 });
      // 56 pouches at 28 a crate and 10 × 1 L at 12 a crate: 2 + 1 crates.
      const give = await within(crates).findByRole('button', { name: 'Give 3 crates' });
      await user.click(give);
      await waitFor(() =>
        expect(
          db().crateTxns.find((t) => t.orderId === order.id && t.txnType === 'DAIRY_ISSUE'),
        ).toBeDefined(),
      );
      expect(await within(crates).findByText(/Crates given with this order/)).toBeInTheDocument();

      const takeBack = within(crates).getByRole('region', { name: 'Take back empty crates' });
      await user.click(within(takeBack).getAllByRole('button', { name: /^One more/ })[0]!);
      await user.click(within(takeBack).getByRole('button', { name: 'Record crates taken back' }));
      await waitFor(() =>
        expect(
          db().crateTxns.find((t) => t.orderId === order.id && t.txnType === 'DAIRY_RETURN'),
        ).toMatchObject({ items: [expect.objectContaining({ quantity: 1 })] }),
      );
    },
    SLOW,
  );

  it(
    'shows the dispatch and routes screens in Hindi with no missing translations',
    async () => {
      const missing = trackMissingKeys();
      setLanguage('hi');
      confirmedOrder();
      issueSession(DISPATCHER);
      await renderApp('/admin/dispatch');
      expect(
        await screen.findByRole('heading', { level: 1, name: 'डिस्पैच' }, { timeout: 15_000 }),
      ).toBeInTheDocument();
      issueSession(ADMIN);
      await renderApp('/admin/masters/routes');
      expect(
        await screen.findByRole('heading', { level: 1, name: 'रूट' }, { timeout: 15_000 }),
      ).toBeInTheDocument();
      await screen.findAllByRole('row');
      missing.stop();
      expect(missing.keys).toEqual([]);
      setLanguage('en');
    },
    SLOW,
  );
  it(
    'shows the value as supplied, and lets the distributor accept the dispatched delivery',
    async () => {
      signIn(DISPATCHER);
      const order = confirmedOrder(1);
      await orders.dispatch(order.id, {
        version: order.version,
        lines: [
          { lineId: 991_001, dispatchedQuantity: 84 },
          { lineId: 991_002, dispatchedQuantity: 6 },
        ],
        reason: 'Route demand',
        markDispatched: true,
      });

      signIn(ADMIN);
      const before = await accounts.statement(1);
      signIn(GOVIND);
      const detail = await orders.get(order.id);
      // Ordered 2223.16; one crate extra (+819.28), four pouches short (−233.84).
      expect(detail).toMatchObject({
        status: 'DISPATCHED',
        grandTotal: '2223.16',
        billedTotal: '2808.60',
        acceptedAt: null,
      });
      const accepted = await orders.accept(order.id);
      expect(accepted).toMatchObject({ status: 'DELIVERED', billedTotal: '2808.60' });
      expect(accepted.acceptance).toMatchObject({ acceptedBy: 'Govind Kumar', byStaff: false });
      expect(accepted.lines.map((l) => l.deliveredQuantity)).toEqual([84, 6]);
      // Accepted once only.
      await expect(orders.accept(order.id)).rejects.toMatchObject({
        code: 'INVALID_STATUS_TRANSITION',
      });
      // Accepting bills what was sent.
      signIn(ADMIN);
      const after = await accounts.statement(1);
      const change = Number(after.summary.outstanding) - Number(before.summary.outstanding);
      expect(change.toFixed(2)).toBe('2808.60');
    },
    SLOW,
  );

  it(
    'asks the distributor to accept a dispatched order on screen',
    async () => {
      const user = userEvent.setup();
      signIn(DISPATCHER);
      const order = confirmedOrder(1);
      await orders.dispatch(order.id, {
        version: order.version,
        lines: [{ lineId: 991_001, dispatchedQuantity: 84 }],
        reason: 'Route demand',
        markDispatched: true,
      });
      issueSession(GOVIND);
      await renderApp(`/app/orders/${order.id}`);
      expect(
        await screen.findByText('Did this delivery arrive?', {}, { timeout: 15_000 }),
      ).toBeInTheDocument();
      expect(screen.getByText('Value as supplied')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Accept delivery/ }));
      const dialog = await screen.findByRole('alertdialog').catch(() => screen.getByRole('dialog'));
      await user.click(within(dialog).getByRole('button', { name: /Accept delivery/ }));
      await waitFor(() =>
        expect(db().orders.find((o) => o.id === order.id)).toMatchObject({ status: 'DELIVERED' }),
      );
    },
    SLOW,
  );
});

describe('demo data', () => {
  it('clears every order, payment and crate movement but keeps the masters', async () => {
    const before = { distributors: db().distributors.length, products: db().products.length };
    expect(db().orders.length).toBeGreaterThan(0);
    signIn(ADMIN);
    // Only the Super Admin can clear the demo.
    await expect(administration.clearDemoOrders()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    signIn(1);
    await administration.clearDemoOrders();
    expect(db().orders).toEqual([]);
    expect(db().payments).toEqual([]);
    expect(db().crateTxns).toEqual([]);
    expect(db().notifications.some((n) => n.entityType === 'order')).toBe(false);
    expect(db().distributors.length).toBe(before.distributors);
    expect(db().products.length).toBe(before.products);
  });
});

describe('paying an order in full (DEC-051)', () => {
  it(
    'confirms it at once, so the distributor can no longer change or cancel it',
    async () => {
      const order = confirmedOrder(1);
      order.status = 'SUBMITTED';
      signIn(GOVIND);
      expect((await orders.get(order.id)).allowedActions).toEqual(
        expect.arrayContaining(['MODIFY', 'CANCEL']),
      );

      const intent = await accounts.createIntent(order.id);
      await accounts.simulateIntent(intent.id);

      const paid = await orders.get(order.id);
      expect(paid.status).toBe('CONFIRMED');
      expect(paid.payment?.status).toBe('PAID');
      expect(paid.allowedActions).not.toContain('MODIFY');
      expect(paid.allowedActions).not.toContain('CANCEL');
      expect(paid.history.at(-1)).toMatchObject({
        fromStatus: 'SUBMITTED',
        toStatus: 'CONFIRMED',
        event: 'PAID_CONFIRMED',
      });
      await expect(orders.cancel(order.id, 'Changed my mind')).rejects.toMatchObject({
        code: 'INVALID_STATUS_TRANSITION',
      });
      expect(
        db().notifications.some(
          (n) => n.type === 'order.paid_confirmed' && n.entityId === String(order.id),
        ),
      ).toBe(true);
    },
    SLOW,
  );

  it('leaves a part-paid order open to changes', async () => {
    const order = confirmedOrder(1);
    order.status = 'SUBMITTED';
    signIn(ADMIN);
    // Only this order and no earlier payments: staff record less than its value.
    db().orders = db().orders.filter((o) => o.distributorId !== 1 || o.id === order.id);
    db().payments = db().payments.filter((p) => p.distributorId !== 1);
    await accounts.recordPayment(
      1,
      { date: businessDateOf(new Date()), amount: '100.00', mode: 'CASH' },
      crypto.randomUUID(),
    );
    signIn(GOVIND);
    // DEC-061: the cash is credit until the distributor uses it on the order.
    expect((await orders.get(order.id)).payment?.status).toBe('PENDING');
    await accounts.payWithCredit(order.id);
    const after = await orders.get(order.id);
    expect(after.payment?.status).toBe('PART_PAID');
    expect(after.status).toBe('SUBMITTED');
    expect(after.allowedActions).toContain('MODIFY');
  });
});

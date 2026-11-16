import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { isApiError } from '@dms/api-client';
import { addDays, businessDateOf, outstandingOf, toPaise } from '@dms/domain';
import { accounts, orders } from '@/lib/api';
import type { StoredOrder } from '@/mocks/orders-data';
import { db, issueSession } from '@/mocks/store';
import { renderApp } from '@/test/app';

const GOVIND = 101; // distributor 1
const ADMIN = 2;
const OPS = 3; // Ayodhya - 01 only
const SLOW = 30_000;
const today = () => businessDateOf(new Date());

/** A delivered order for distributor 1 yesterday: 20 ordered at ₹30, 15 arrived. */
function shortDelivered(): StoredOrder {
  const now = new Date().toISOString();
  const order: StoredOrder = {
    id: 95_001,
    orderNumber: 'AM000000-950001',
    distributorId: 1,
    routeId: 1,
    cycleCode: 'AM',
    deliveryDate: addDays(today(), -1),
    status: 'DELIVERED',
    source: 'WEB',
    lines: [
      {
        id: 995_001,
        productId: 3,
        quantity: 20,
        unitPrice: '30.00',
        taxRate: '0',
        deliveredQuantity: 15,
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

describe('distributor account', () => {
  it(
    'shows billed, short-supply credit, paid and outstanding, with the statement',
    async () => {
      const order = shortDelivered();
      issueSession(GOVIND);
      await renderApp('/app/account');
      expect(await screen.findByRole('heading', { name: 'My account' })).toBeInTheDocument();
      expect(await screen.findAllByText('5 units short on AM000000-950001')).not.toHaveLength(0);

      const { summary, entries } = await accounts.mine();
      expect(entries.find((e) => e.id === `BILL-${order.id}`)?.amount).toBe('600.00');
      expect(entries.find((e) => e.id === `CREDIT-${order.id}`)?.amount).toBe('150.00');
      // The tiles add up: outstanding = billed − credit − paid.
      expect(toPaise(summary.outstanding)).toBe(
        outstandingOf({
          billed: toPaise(summary.billed),
          credit: toPaise(summary.credit),
          paid: toPaise(summary.paid),
        }),
      );
      // Newest first, and the latest running balance is the outstanding.
      expect(entries[0]!.balance).toBe(summary.outstanding);
      expect(screen.getByText('Short-supply credit')).toBeInTheDocument();
    },
    SLOW,
  );

  it(
    'shows the outstanding on the home screen and links to the account',
    async () => {
      const user = userEvent.setup();
      issueSession(GOVIND);
      const { router } = await renderApp('/app');
      await user.click(await screen.findByRole('link', { name: /View account/ }));
      await waitFor(() => expect(router.state.location.pathname).toBe('/app/account'));
    },
    SLOW,
  );

  it(
    'keeps one distributor out of the staff account list',
    async () => {
      issueSession(GOVIND);
      await renderApp('/app');
      const error = await accounts.list({}).catch((e: unknown) => e);
      expect(isApiError(error, 'FORBIDDEN')).toBe(true);
    },
    SLOW,
  );
});

describe('staff accounts', () => {
  it(
    'records a payment, which lowers the outstanding and tells the distributor',
    async () => {
      const user = userEvent.setup();
      issueSession(ADMIN);
      await renderApp('/admin/accounts/1');
      const before = await accounts.statement(1);
      await user.click(await screen.findByRole('button', { name: 'Record payment' }));
      const dialog = await screen.findByRole('dialog');
      const amount = within(dialog).getByLabelText(/Amount/);
      await user.clear(amount);
      await user.type(amount, '0');
      await user.click(within(dialog).getByRole('button', { name: 'Record payment' }));
      expect(await within(dialog).findByText('Enter an amount greater than 0')).toBeInTheDocument();

      await user.clear(amount);
      await user.type(amount, '1500');
      await user.type(within(dialog).getByLabelText(/Reference/), 'UTR123456789');
      await user.click(within(dialog).getByRole('button', { name: 'Record payment' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      const payment = db().payments.at(-1)!;
      expect(payment).toMatchObject({
        distributorId: 1,
        amount: '1500.00',
        mode: 'UPI',
        reference: 'UTR123456789',
        date: today(),
        recordedBy: 'Rahul Mishra',
      });
      const after = await accounts.statement(1);
      expect(toPaise(after.summary.outstanding)).toBe(
        toPaise(before.summary.outstanding) - 150_000,
      );
      expect(after.entries[0]).toMatchObject({ kind: 'PAYMENT', amount: '1500.00' });
      expect(
        db().notifications.some((n) => n.type === 'account.payment' && n.entityId === '1'),
      ).toBe(true);
      expect(db().audit.at(-1)?.action).toBe('account.payment');
    },
    SLOW,
  );

  it(
    'refuses a payment dated in the future',
    async () => {
      issueSession(ADMIN);
      await renderApp('/admin');
      const error = await accounts
        .recordPayment(
          1,
          { amount: '100.00', date: addDays(today(), 1), mode: 'CASH' },
          crypto.randomUUID(),
        )
        .catch((e: unknown) => e);
      expect(isApiError(error, 'VALIDATION_FAILED')).toBe(true);
    },
    SLOW,
  );

  it(
    'lets operations staff read accounts in their route but not record payments',
    async () => {
      issueSession(OPS);
      await renderApp('/admin/accounts');
      expect(await screen.findByRole('heading', { name: 'Accounts' })).toBeInTheDocument();
      const list = await accounts.list({ pageSize: 100 });
      expect(list.data.length).toBeGreaterThan(0);
      const routesOf = (id: number) => db().distributors.find((d) => d.id === id)?.routeIds ?? [];
      expect(list.data.every((a) => routesOf(a.distributor.id).includes(1))).toBe(true);
      expect(list.data.length).toBeLessThan(db().distributors.filter((d) => d.code).length);
      await renderApp('/admin/accounts/1');
      expect(await screen.findByRole('heading', { name: 'Statement' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Record payment' })).not.toBeInTheDocument();
      const error = await accounts
        .recordPayment(1, { amount: '100.00', date: today(), mode: 'CASH' }, crypto.randomUUID())
        .catch((e: unknown) => e);
      expect(isApiError(error, 'FORBIDDEN')).toBe(true);
    },
    SLOW,
  );
});

describe('order payments and credit (DEC-061)', () => {
  /** A clean slate for Govind: no orders or payments, one delivered order with ₹450 due. */
  function owing(): StoredOrder {
    db().orders = db().orders.filter((o) => o.distributorId !== 1);
    db().payments = db().payments.filter((p) => p.distributorId !== 1);
    db().creditApplications = db().creditApplications.filter((a) => a.distributorId !== 1);
    const order = shortDelivered(); // 20 × ₹30 ordered, 15 delivered: ₹450 due
    order.acceptance = {
      acceptedAt: new Date().toISOString(),
      acceptedBy: 'Govind Kumar',
      byStaff: false,
      reason: null,
    };
    return order;
  }

  it(
    'shows what is owed on Home, and staff payments wait as credit until the distributor uses it',
    async () => {
      const order = owing();
      issueSession(GOVIND);
      await renderApp('/app');
      expect(await screen.findByRole('heading', { name: 'Payments due' })).toBeInTheDocument();
      expect(screen.getAllByText('AM000000-950001').length).toBeGreaterThan(0);
      expect(screen.getByRole('button', { name: 'Pay now' })).toBeInTheDocument();
      expect((await orders.get(order.id)).payment).toEqual({
        status: 'PENDING',
        due: '450.00',
        paid: '0.00',
        paidOn: null,
        fromCredit: '0.00',
        credited: '0.00',
      });

      // Cash recorded at the depot becomes credit; it pays nothing by itself.
      issueSession(ADMIN);
      await renderApp('/admin');
      await accounts.recordPayment(
        1,
        { amount: '200.00', date: today(), mode: 'CASH' },
        crypto.randomUUID(),
      );
      expect((await orders.get(order.id)).payment?.status).toBe('PENDING');

      // The distributor ticks "Use my credit": ₹200 from credit, ₹250 by UPI.
      issueSession(GOVIND);
      await renderApp('/app');
      expect(await accounts.paymentOptions(order.id)).toMatchObject({
        balance: '450.00',
        creditAvailable: '200.00',
      });
      const intent = await accounts.createIntent(order.id, true);
      expect(intent).toMatchObject({ amount: '250.00', creditUsed: '200.00' });
      // Unticked, the QR is for the whole balance and the credit is kept.
      expect((await accounts.createIntent(order.id, false)).amount).toBe('450.00');
      expect((await accounts.paymentOptions(order.id)).creditAvailable).toBe('200.00');

      await accounts.simulateIntent(intent.id);
      expect((await orders.get(order.id)).payment).toMatchObject({
        status: 'PAID',
        paid: '450.00',
        fromCredit: '200.00',
      });
      expect((await accounts.paymentOptions(order.id)).creditAvailable).toBe('0.00');
    },
    SLOW,
  );

  it(
    'pays an order from credit alone when the credit covers it',
    async () => {
      const order = owing();
      issueSession(ADMIN);
      await renderApp('/admin');
      await accounts.recordPayment(
        1,
        { amount: '500.00', date: today(), mode: 'CASH' },
        crypto.randomUUID(),
      );
      issueSession(GOVIND);
      await renderApp('/app');
      const covered = await accounts.createIntent(order.id, true).catch((e: unknown) => e);
      expect(isApiError(covered, 'COVERED_BY_CREDIT')).toBe(true);
      const after = await accounts.payWithCredit(order.id);
      expect(after).toMatchObject({
        balance: '0.00',
        fromCredit: '450.00',
        creditAvailable: '50.00',
      });
      expect((await orders.get(order.id)).payment?.status).toBe('PAID');
      expect(db().audit.at(-1)?.action).toBe('account.credit_used');
    },
    SLOW,
  );

  it(
    'offers the credit tick in the payment window, ticked, and pays from credit',
    async () => {
      const user = userEvent.setup();
      const order = owing();
      db().payments.push({
        id: 98_001,
        distributorId: 1,
        date: today(),
        amount: '1000.00',
        mode: 'CASH',
        reference: null,
        note: null,
        recordedBy: 'Rahul Mishra',
        createdAt: new Date().toISOString(),
        orderId: null,
      });
      issueSession(GOVIND);
      await renderApp('/app');
      expect(await screen.findByText(/You have ₹1,000.00 credit/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Pay now' }));
      const dialog = await screen.findByRole('dialog', { name: 'Make the payment' });
      const tick = await within(dialog).findByRole('checkbox', { name: /Use my credit/ });
      expect(tick).toBeChecked();
      expect(
        within(dialog).getByText('Your credit covers this order in full.'),
      ).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Pay ₹450.00 from credit' }));
      expect(await screen.findAllByText('Paid from your credit')).not.toHaveLength(0);
      expect(screen.getByText('Credit left: ₹550.00')).toBeInTheDocument();
      expect((await orders.get(order.id)).payment?.status).toBe('PAID');
    },
    SLOW,
  );

  it(
    'keeps a submitted order as payment pending, not placed, until it is paid',
    async () => {
      owing();
      const now = new Date().toISOString();
      const pending: StoredOrder = {
        ...shortDelivered(),
        id: 95_003,
        orderNumber: 'AM000000-950003',
        deliveryDate: addDays(today(), 1),
        status: 'SUBMITTED',
        submittedAt: now,
      };
      pending.lines = [{ ...pending.lines[0]!, id: 995_003, deliveredQuantity: null }];
      db().orders = db().orders.filter((o) => o.id !== 95_001);
      db().orders.push(pending);
      issueSession(GOVIND);
      await renderApp('/app');
      expect(await screen.findByText('Not placed until paid')).toBeInTheDocument();
      const dashboard = await orders.distributorDashboard();
      expect(dashboard.cycles[0]).toMatchObject({ awaitingPayment: true });
      expect(dashboard.statusCounts[0]).toMatchObject({ pending: 1, submitted: 0 });
      expect(screen.getByRole('button', { name: 'Pay to place order' })).toBeInTheDocument();
    },
    SLOW,
  );
});

describe('staff editing a paid order (DEC-060)', () => {
  /** A confirmed order for tomorrow, paid in full (₹600) from its payment window. */
  function paidConfirmed(): StoredOrder {
    db().orders = db().orders.filter((o) => o.distributorId !== 1);
    db().payments = db().payments.filter((p) => p.distributorId !== 1);
    const order = shortDelivered();
    Object.assign(order, {
      id: 95_002,
      orderNumber: 'AM000000-950002',
      deliveryDate: addDays(today(), 1),
      status: 'CONFIRMED',
    });
    order.lines[0]!.deliveredQuantity = null;
    db().payments.push({
      id: 99_001,
      distributorId: 1,
      date: today(),
      amount: '600.00',
      mode: 'UPI',
      reference: 'UTR000000001',
      note: null,
      recordedBy: 'UPI (automatic)',
      createdAt: new Date().toISOString(),
      orderId: order.id,
    });
    return order;
  }

  const edit = async (id: number, quantity: number) => {
    const o = await orders.get(id);
    return orders.update(id, {
      version: o.version,
      priceListVersion: o.priceListVersion,
      lines: [{ productId: 3, quantity }],
      reason: 'Phone call from the distributor',
    });
  };

  it(
    'credits the excess when staff reduce it, and asks for a balance by QR when they raise it',
    async () => {
      const order = paidConfirmed();
      issueSession(ADMIN);
      await renderApp(`/admin/orders/${order.id}`);
      expect(await screen.findByRole('button', { name: 'Edit order' })).toBeInTheDocument();

      // 20 → 10 pieces: what the ₹600 paid no longer covers goes back to the account.
      // (Staff edits re-price lines at today's price, so amounts come from the order.)
      const reduced = await edit(order.id, 10);
      expect(reduced.payment?.status).toBe('PAID');
      expect(toPaise(reduced.payment!.credited)).toBe(60_000 - toPaise(reduced.payment!.due));
      expect(toPaise(reduced.payment!.credited)).toBeGreaterThan(0);
      expect(
        db().notifications.some((n) => n.type === 'account.credit' && n.entityId === '95002'),
      ).toBe(true);
      const nothing = await accounts.requestOrderBalance(order.id).catch((e: unknown) => e);
      expect(isApiError(nothing, 'NOTHING_TO_PAY')).toBe(true);

      // 10 → 25 pieces: worth more than the ₹600 paid, so a balance is left.
      const raised = await edit(order.id, 25);
      expect(raised.payment).toMatchObject({
        status: 'PART_PAID',
        paid: '600.00',
        credited: '0.00',
      });
      const due = raised.payment!.due;
      const intent = await accounts.requestOrderBalance(order.id);
      expect(intent).toMatchObject({
        orderId: order.id,
        requestedBy: 'Rahul Mishra',
        breakdown: { due, paidForOrder: '600.00', fromCredit: '0.00' },
      });
      expect(toPaise(intent.amount)).toBe(toPaise(due) - 60_000);
      expect(
        db().notifications.some(
          (n) => n.type === 'account.balance_requested' && n.entityId === '95002',
        ),
      ).toBe(true);

      // Staff watch the QR turn into a receipt; the order is then paid.
      expect((await accounts.simulateIntent(intent.id)).status).toBe('PAID');
      expect((await orders.get(order.id)).payment?.status).toBe('PAID');
    },
    SLOW,
  );

  it(
    'keeps the balance QR to staff who record payments',
    async () => {
      const order = paidConfirmed();
      issueSession(OPS);
      await renderApp('/admin');
      const error = await accounts.requestOrderBalance(order.id).catch((e: unknown) => e);
      expect(isApiError(error, 'FORBIDDEN')).toBe(true);
    },
    SLOW,
  );

  it(
    'lets staff add a new product to the order, at the distributor price today (DEC-062)',
    async () => {
      const user = userEvent.setup();
      const order = paidConfirmed();
      issueSession(ADMIN);
      await renderApp(`/admin/orders/${order.id}`);
      // The products the distributor can order on this route, with their prices.
      const catalogue = await orders.catalogueForOrder(order.id);
      const extra = catalogue.items.find((i) => i.isAvailable && i.productId !== 3)!;

      await user.click(await screen.findByRole('button', { name: 'Edit order' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(await within(dialog).findByRole('combobox', { name: 'Add a product' }));
      await user.keyboard(`${extra.sku}{Enter}`);
      expect(await within(dialog).findByText('New')).toBeInTheDocument();
      // Paid ₹600 before; the added product leaves a balance to pay.
      expect(
        within(dialog).getByText(/more to pay. The distributor can use their credit/),
      ).toBeInTheDocument();
      await user.type(within(dialog).getByLabelText(/Reason for the change/), 'Asked by phone');
      await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      const after = await orders.get(order.id);
      expect(after.lines.map((l) => l.productId).sort((a, b) => a - b)).toEqual(
        [3, extra.productId].sort((a, b) => a - b),
      );
      const line = after.lines.find((l) => l.productId === extra.productId)!;
      expect(line.unitPrice).toBe(extra.price);
      expect(line.quantity).toBe(
        extra.unitsPerCrate ?? Math.max(extra.minOrderQty, extra.orderMultiple, 1),
      );
      expect(after.payment?.status).toBe('PART_PAID');
      // The history records the added product as 0 → new quantity.
      expect(after.history.at(-1)?.diff?.[String(extra.productId)]).toEqual([0, line.quantity]);
    },
    SLOW,
  );

  it(
    'keeps the order catalogue to staff who can change orders',
    async () => {
      const order = paidConfirmed();
      issueSession(GOVIND);
      await renderApp('/app');
      const error = await orders.catalogueForOrder(order.id).catch((e: unknown) => e);
      expect(isApiError(error, 'FORBIDDEN')).toBe(true);
    },
    SLOW,
  );
});

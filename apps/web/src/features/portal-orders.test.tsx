import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { addDays, businessDateOf } from '@dms/domain';
import { orders } from '@/lib/api';
import { useCart } from '@/stores/cart';
import { setLanguage } from '@/lib/i18n';
import { sweepOrders } from '@/mocks/orders-handlers';
import { db, issueSession } from '@/mocks/store';
import { renderApp } from '@/test/app';
import { trackMissingKeys } from '@/test/render';

const GOVIND = 101; // distributor 1, routes Ayodhya - 01 (primary) and Lucknow - 01
const SLOW = 30_000;
const today = () => businessDateOf(new Date());
const tomorrow = () => addDays(today(), 1);

/**
 * Tests run at 10:00 IST (src/test/setup.ts), so tomorrow's morning window
 * is open until 15:30 today (DEC-057). Govind's upcoming orders are cleared
 * first so the random seed cannot already hold the slot, with their payments
 * (left behind, they would count as credit, DEC-061).
 */
function freshSlate() {
  const gone = new Set(
    db()
      .orders.filter((o) => o.distributorId === 1 && o.deliveryDate >= today())
      .map((o) => o.id),
  );
  db().orders = db().orders.filter((o) => !gone.has(o.id));
  db().payments = db().payments.filter((p) => !(p.orderId != null && gone.has(p.orderId)));
}

async function openAs(userId: number, path: string) {
  freshSlate();
  issueSession(userId);
  return renderApp(path);
}

/** Cart, then review: steps 2 and 3 of the new order flow. */
async function toReview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /View cart \(/ }));
  expect(await screen.findByRole('heading', { name: 'Your cart' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Continue to review' }));
  expect(await screen.findByRole('heading', { name: 'Review your order' })).toBeInTheDocument();
}

const version = async () => (await orders.catalogue(1)).priceListVersion;

async function placeViaApi(lines = [{ productId: 3, quantity: 24 }]) {
  return orders.create(
    {
      deliveryCycle: 'AM',
      deliveryDate: tomorrow(),
      routeId: 1,
      priceListVersion: await version(),
      lines,
    },
    crypto.randomUUID(),
  );
}

describe('placing an order', () => {
  it(
    'adds products to the cart, reviews them and places the order with a number',
    async () => {
      const user = userEvent.setup();
      const { router } = await openAs(GOVIND, '/app/orders/new?cycle=AM');
      await user.click(
        await screen.findByRole(
          'button',
          { name: 'Add Toned Milk 500 ML to cart' },
          { timeout: 15_000 },
        ),
      );
      // Milk goes by the 14 L crate: adding puts in one crate of 28 half-litre pouches.
      expect(screen.getByLabelText('Crates of Toned Milk 500 ML')).toHaveValue('1');
      expect(screen.getByLabelText('Loose pieces of Toned Milk 500 ML')).toHaveValue('0');
      expect(screen.getByText('Total 28 pieces')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /View cart \(1 item\)/ }));
      expect(await screen.findByRole('heading', { name: 'Your cart' })).toBeInTheDocument();
      expect(router.state.location.search).toContain('step=cart');
      // One more crate and a loose pouch: 2 × 28 + 1.
      await user.click(screen.getByRole('button', { name: 'One more crate of Toned Milk 500 ML' }));
      await user.click(screen.getByRole('button', { name: 'One more piece of Toned Milk 500 ML' }));
      expect(screen.getByLabelText('Crates of Toned Milk 500 ML')).toHaveValue('2');
      expect(screen.getByLabelText('Loose pieces of Toned Milk 500 ML')).toHaveValue('1');
      expect(screen.getByText('Total 57 pieces')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Continue to review' }));
      expect(await screen.findByRole('heading', { name: 'Review your order' })).toBeInTheDocument();
      expect(screen.getByText('2 crates + 1 pc')).toBeInTheDocument();
      // Line total, and the order value beside the delivery details: 57 × ₹27.
      expect(screen.getAllByText('₹1,667.82')).toHaveLength(2);
      await user.click(screen.getByRole('button', { name: 'Place order' }));

      await waitFor(() =>
        expect(router.state.location.pathname).toMatch(/^\/app\/orders\/\d+\/placed$/),
      );
      // The payment window opens at once: amount, QR, the order number to quote,
      // and a live "waiting" line until the payment arrives.
      const pay = await screen.findByRole('dialog', { name: 'Make the payment' });
      expect(await within(pay).findByText('Waiting for your payment…')).toBeInTheDocument();
      expect(within(pay).getByText('₹1,667.82')).toBeInTheDocument();
      expect(
        within(pay).getByRole('img', { name: /UPI QR code to pay ₹1,667.82/ }),
      ).toHaveAttribute('src', '/brand/payment/upi-qr.jpg');
      expect(within(pay).getByRole('button', { name: /^Copy AM/ })).toBeInTheDocument();
      await user.click(within(pay).getByRole('button', { name: 'Pay later' }));
      // DEC-061: not paid yet, so the order is saved but not placed.
      expect(
        await screen.findByRole('heading', { name: 'Pay to place your order' }),
      ).toBeInTheDocument();

      // Paying: the provider confirms (simulated in the demo) and the receipt appears.
      await user.click(screen.getByRole('button', { name: 'Pay now' }));
      const again = await screen.findByRole('dialog', { name: 'Make the payment' });
      await user.click(
        await within(again).findByRole('button', { name: 'Simulate payment received (demo)' }),
      );
      const receipt = await screen.findByRole('dialog', { name: 'Payment received' });
      expect(
        within(receipt).getByText(
          'Rupees One Thousand Six Hundred Sixty Seven and Eighty Two Paise Only',
        ),
      ).toBeInTheDocument();
      expect(within(receipt).getByText(/is now marked Paid/)).toBeInTheDocument();
      expect(within(receipt).getByRole('button', { name: /^Copy \d{12}$/ })).toBeInTheDocument();
      await user.click(within(receipt).getByRole('button', { name: 'Done' }));
      // Paid in full: now it is placed.
      expect(await screen.findByRole('heading', { name: 'Order placed' })).toBeInTheDocument();
      const placedOrder = db().orders.find(
        (o) => o.distributorId === 1 && o.deliveryDate === tomorrow() && o.cycleCode === 'AM',
      )!;
      expect((await orders.get(placedOrder.id)).payment?.status).toBe('PAID');
      expect(db().payments.at(-1)).toMatchObject({
        distributorId: 1,
        amount: '1667.82',
        mode: 'UPI',
        recordedBy: 'UPI (automatic)',
      });
      const placed = db().orders.find(
        (o) => o.distributorId === 1 && o.deliveryDate === tomorrow() && o.cycleCode === 'AM',
      )!;
      // Paid in full, so it is confirmed and can no longer be changed (DEC-051).
      expect(placed).toMatchObject({ status: 'CONFIRMED', routeId: 1 });
      expect(
        await screen.findByText('Paid in full and confirmed. No changes needed.'),
      ).toBeInTheDocument();
      expect(placed.orderNumber).toMatch(
        new RegExp(`^AM${tomorrow().slice(2).replace(/-/g, '')}-\\d{6}$`),
      );
      expect(placed.lines).toEqual([
        expect.objectContaining({ productId: 3, quantity: 57, unitPrice: '29.26' }),
      ]);
    },
    SLOW,
  );

  it(
    'resolves the distributor’s own price over the base price (D-06)',
    async () => {
      freshSlate();
      issueSession(GOVIND);
      await renderApp('/app');
      const order = await placeViaApi([{ productId: 2, quantity: 12 }]);
      expect(order.lines[0]!.unitPrice).toBe('71.80'); // base 72.31, SD10001 has 71.80
    },
    SLOW,
  );

  it(
    'shows changed prices and places the order once the distributor accepts them',
    async () => {
      const user = userEvent.setup();
      await openAs(GOVIND, '/app/orders/new?cycle=AM');
      await user.click(
        await screen.findByRole(
          'button',
          { name: 'Add Toned Milk 500 ML to cart' },
          { timeout: 15_000 },
        ),
      );
      // The dairy changes the price after the catalogue was loaded.
      const now = new Date(Date.now() + 2000).toISOString();
      db().prices.push({
        id: 9999,
        productId: 3,
        scope: 'DISTRIBUTOR',
        scopeRefId: 1,
        scopeLabel: 'SD10001',
        price: '28.50',
        mrp: null,
        retailPrice: null,
        purchasePrice: null,
        taxRate: '0',
        effectiveFrom: now,
        effectiveTo: null,
        createdBy: 'Rahul Mishra',
        createdAt: now,
      });
      await new Promise((r) => setTimeout(r, 2100));
      await toReview(user);
      await user.click(screen.getByRole('button', { name: 'Place order' }));

      const changed = await screen.findByRole('dialog', { name: 'Prices have changed' });
      expect(changed).toHaveTextContent('₹29.26');
      expect(changed).toHaveTextContent('₹28.50');
      await user.click(within(changed).getByRole('button', { name: 'Place with new prices' }));
      await waitFor(() =>
        expect(
          db().orders.find(
            (o) => o.distributorId === 1 && o.deliveryDate === tomorrow() && o.cycleCode === 'AM',
          )?.lines[0]?.unitPrice,
        ).toBe('28.50'),
      );
    },
    SLOW,
  );

  it(
    'refuses a second order for the same slot and links to the first',
    async () => {
      const user = userEvent.setup();
      freshSlate();
      issueSession(GOVIND);
      await renderApp('/app');
      const first = await placeViaApi();
      await expect(placeViaApi()).rejects.toMatchObject({
        code: 'ORDER_SLOT_TAKEN',
        details: { orderId: first.id },
      });

      // In the ordering screen the morning card points to the existing order instead.
      const { router } = await renderApp('/app/orders/new');
      const morning = await screen.findByRole('button', { name: /Morning.*Already placed/ });
      await user.click(morning);
      await waitFor(() => expect(router.state.location.pathname).toBe(`/app/orders/${first.id}`));
    },
    SLOW,
  );

  it(
    'returns the first result for a retried idempotency key',
    async () => {
      freshSlate();
      issueSession(GOVIND);
      await renderApp('/app');
      const key = crypto.randomUUID();
      const input = {
        deliveryCycle: 'AM',
        deliveryDate: tomorrow(),
        routeId: 1,
        priceListVersion: await version(),
        lines: [{ productId: 3, quantity: 24 }],
      };
      const a = await orders.create(input, key);
      const b = await orders.create(input, key);
      expect(b.id).toBe(a.id);
      expect(
        db().orders.filter(
          (o) => o.distributorId === 1 && o.deliveryDate === tomorrow() && o.cycleCode === 'AM',
        ),
      ).toHaveLength(1);
    },
    SLOW,
  );

  it(
    'checks quantity rules and route on the server too (FR-CAT-06, FR-ORD-04)',
    async () => {
      freshSlate();
      issueSession(GOVIND);
      await renderApp('/app');
      const v = await version();
      // The dairy sets a minimum for this product.
      db().products.find((p) => p.id === 3)!.minOrderQty = 28;
      await expect(
        orders.create(
          {
            deliveryCycle: 'AM',
            deliveryDate: tomorrow(),
            routeId: 1,
            priceListVersion: v,
            lines: [{ productId: 3, quantity: 10 }],
          },
          crypto.randomUUID(),
        ),
      ).rejects.toMatchObject({ code: 'QUANTITY_RULE_VIOLATION' });
      await expect(
        orders.create(
          {
            deliveryCycle: 'AM',
            deliveryDate: tomorrow(),
            routeId: 3,
            priceListVersion: v,
            lines: [{ productId: 3, quantity: 24 }],
          },
          crypto.randomUUID(),
        ),
      ).rejects.toMatchObject({ code: 'ROUTE_NOT_ASSIGNED' });
      await expect(
        orders.create(
          {
            deliveryCycle: 'AM',
            deliveryDate: tomorrow(),
            routeId: 1,
            priceListVersion: v,
            lines: [{ productId: 5, quantity: 1 }],
          },
          crypto.randomUUID(),
        ),
      ).rejects.toMatchObject({ code: 'PRODUCT_UNAVAILABLE' });
    },
    SLOW,
  );
});

describe('after placing', () => {
  it(
    'changes a submitted order as a new revision with a line diff',
    async () => {
      const user = userEvent.setup();
      freshSlate();
      issueSession(GOVIND);
      await renderApp('/app');
      const order = await placeViaApi();
      const { router } = await renderApp(`/app/orders/${order.id}`);
      await user.click(await screen.findByRole('button', { name: 'Change order' }));
      await waitFor(() =>
        expect(router.state.location.pathname).toBe(`/app/orders/${order.id}/edit`),
      );
      await user.click(
        await screen.findByRole('button', { name: 'One more crate of Toned Milk 500 ML' }),
      );
      await toReview(user);
      await user.click(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(router.state.location.pathname).toBe(`/app/orders/${order.id}`));
      const stored = db().orders.find((o) => o.id === order.id)!;
      expect(stored.revision).toBe(2);
      expect(stored.history.at(-1)!.diff).toEqual({ '3': [24, 52] });
      expect(await screen.findByText('Changed (revision 2)')).toBeInTheDocument();
    },
    SLOW,
  );

  it(
    'cancels before cutoff, and offers no changes once the cutoff has passed',
    async () => {
      const user = userEvent.setup();
      freshSlate();
      issueSession(GOVIND);
      await renderApp('/app');
      const order = await placeViaApi();
      await renderApp(`/app/orders/${order.id}`);
      await user.click(await screen.findByRole('button', { name: 'Cancel order' }));
      await user.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel order' }),
      );
      await waitFor(() =>
        expect(db().orders.find((o) => o.id === order.id)?.status).toBe('CANCELLED'),
      );

      // An order whose cutoff has passed is confirmed by the sweep and is read-only.
      const late = db().orders.find((o) => o.distributorId === 1 && o.status === 'DELIVERED')!;
      Object.assign(late, { status: 'SUBMITTED' });
      sweepOrders();
      expect(db().orders.find((o) => o.id === late.id)?.status).toBe('CONFIRMED');
      await expect(orders.cancel(late.id)).rejects.toMatchObject({
        code: 'INVALID_STATUS_TRANSITION',
      });
    },
    SLOW,
  );

  it(
    'saves a draft that holds the slot and can be placed later',
    async () => {
      freshSlate();
      issueSession(GOVIND);
      await renderApp('/app');
      const draft = await orders.create(
        {
          deliveryCycle: 'AM',
          deliveryDate: tomorrow(),
          routeId: 1,
          priceListVersion: await version(),
          lines: [{ productId: 3, quantity: 24 }],
          asDraft: true,
        },
        crypto.randomUUID(),
      );
      expect(draft).toMatchObject({ status: 'DRAFT', orderNumber: null });
      expect(draft.allowedActions).toEqual(
        expect.arrayContaining(['SUBMIT', 'MODIFY', 'DELETE_DRAFT']),
      );
      const placed = await orders.submit(draft.id, await version());
      expect(placed.status).toBe('SUBMITTED');
      expect(placed.orderNumber).not.toBeNull();
    },
    SLOW,
  );

  it(
    'repeats an earlier order, leaving out products that are unavailable now',
    async () => {
      const user = userEvent.setup();
      freshSlate();
      issueSession(GOVIND);
      await renderApp('/app');
      const past = db().orders.find((o) => o.distributorId === 1 && o.status === 'DELIVERED')!;
      past.lines.push({
        id: 99999,
        productId: 5,
        quantity: 2,
        unitPrice: '30.00',
        taxRate: '0',
        deliveredQuantity: 2,
      });
      const { router } = await renderApp(`/app/orders/${past.id}`);
      await user.click(await screen.findByRole('button', { name: 'Repeat order' }));
      await waitFor(() => expect(router.state.location.pathname).toBe('/app/orders/new'));
      const lines = useCart.getState().lines;
      expect(lines[5]).toBeUndefined();
      expect(Object.keys(lines).length).toBe(past.lines.length - 1);
    },
    SLOW,
  );

  it(
    'shows the distributor home in Hindi with no missing translations',
    async () => {
      const missing = trackMissingKeys();
      await setLanguage('hi');
      await openAs(GOVIND, '/app');
      expect(
        await screen.findByRole('heading', { name: 'नमस्ते, Govind Kumar' }),
      ).toBeInTheDocument();
      expect(await screen.findByText('अगली डिलीवरी')).toBeInTheDocument();
      missing.stop();
      expect(missing.keys).toEqual([]);
    },
    SLOW,
  );
});

/** Yesterday's morning order for Govind, in the given state and not yet accepted (D-14). */
function waitingDelivery(status: 'DELIVERED' | 'DISPATCHED' = 'DELIVERED') {
  const template = db().orders.find((o) => o.distributorId === 1 && o.status === 'DELIVERED')!;
  const order = {
    ...structuredClone(template),
    id: 97_001,
    orderNumber: 'AM000000-970001',
    deliveryDate: addDays(today(), -1),
    cycleCode: 'AM',
    status,
    acceptance: null,
    history: [],
  };
  db().orders.push(order);
  return order;
}

describe('accepting deliveries before the next order (D-14)', () => {
  it(
    'holds the new order until the last delivery is accepted, then opens the catalogue',
    async () => {
      const user = userEvent.setup();
      freshSlate();
      const waiting = waitingDelivery();
      issueSession(GOVIND);
      await renderApp('/app/orders/new?cycle=AM');
      expect(
        await screen.findByRole('heading', { name: 'Accept your last delivery first' }),
      ).toBeInTheDocument();
      expect(screen.getByText('AM000000-970001')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add Toned Milk 500 ML to cart' })).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Accept delivery' }));
      expect(
        await screen.findByRole(
          'button',
          { name: 'Add Toned Milk 500 ML to cart' },
          { timeout: 15_000 },
        ),
      ).toBeInTheDocument();
      const stored = db().orders.find((o) => o.id === waiting.id)!;
      expect(stored.acceptance).toMatchObject({ acceptedBy: 'Govind Kumar', byStaff: false });
      expect(stored.history.at(-1)).toMatchObject({ event: 'ACCEPTED', toStatus: 'DELIVERED' });
    },
    SLOW,
  );

  it(
    'refuses a new order on the server too, but allows drafts and orders still on the way',
    async () => {
      freshSlate();
      const waiting = waitingDelivery();
      issueSession(GOVIND);
      await renderApp('/app');
      await expect(placeViaApi()).rejects.toMatchObject({ code: 'DELIVERY_NOT_ACCEPTED' });
      // A draft can still be prepared.
      const draft = await orders.create(
        {
          deliveryCycle: 'AM',
          deliveryDate: tomorrow(),
          routeId: 1,
          priceListVersion: await version(),
          lines: [{ productId: 3, quantity: 28 }],
          asDraft: true,
        },
        crypto.randomUUID(),
      );
      await expect(orders.submit(draft.id, await version())).rejects.toMatchObject({
        code: 'DELIVERY_NOT_ACCEPTED',
      });
      // Accepted: the draft goes through.
      await orders.accept(waiting.id);
      expect((await orders.submit(draft.id, await version())).status).toBe('SUBMITTED');
      // An order still out for delivery does not hold anything up.
      freshSlate();
      waitingDelivery('DISPATCHED');
      db().orders.find((o) => o.id === waiting.id)!.status = 'DISPATCHED';
      expect((await placeViaApi()).status).toBe('SUBMITTED');
    },
    SLOW,
  );

  it(
    'asks the distributor to accept on the order page and on the home screen',
    async () => {
      const user = userEvent.setup();
      freshSlate();
      const waiting = waitingDelivery();
      issueSession(GOVIND);
      await renderApp('/app');
      const alert = await screen.findByRole('link', {
        name: /1 delivery to accept before your next order/,
      });
      expect(alert).toBeInTheDocument();
      await renderApp(`/app/orders/${waiting.id}`);
      expect(await screen.findByText('Did this delivery arrive?')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Accept delivery' }));
      const dialog = await screen.findByRole('alertdialog');
      await user.click(within(dialog).getByRole('button', { name: 'Accept delivery' }));
      expect(await screen.findByText(/Delivery accepted by Govind Kumar/)).toBeInTheDocument();
      expect(screen.getAllByText('Delivery accepted').length).toBeGreaterThan(0); // timeline
    },
    SLOW,
  );
});

describe('the ordering window (DEC-057)', () => {
  it(
    'closes at the cutoff, opens for one distributor the dairy keeps it open for, and closes again',
    async () => {
      freshSlate();
      // Tests run at 10:00 IST; a 09:00 cutoff means today's window has closed.
      db().deliveryCycles[0]!.cutoffTime = '09:00';
      issueSession(GOVIND);
      await renderApp('/app');
      await expect(placeViaApi()).rejects.toMatchObject({ code: 'CUTOFF_PASSED' });
      const closed = await orders.slots();
      expect(closed.window?.state).toBe('NOT_YET_OPEN');
      expect(closed.cycles[0]!.dates).toEqual([]);

      // The dairy keeps it open for Govind Kumar until 11:00 today.
      issueSession(2);
      await renderApp('/admin');
      const until = new Date(`${today()}T11:00:00+05:30`).toISOString();
      await expect(
        orders.extendWindow({ distributorId: 1, deliveryDate: tomorrow(), until, reason: '' }),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
      const ext = await orders.extendWindow({
        distributorId: 1,
        deliveryDate: tomorrow(),
        until,
        reason: 'Truck breakdown on the route',
      });
      const board = await orders.windowBoard();
      expect(board.distributors.find((d) => d.id === 1)?.extension?.id).toBe(ext.id);

      issueSession(GOVIND);
      await renderApp('/app');
      const open = await orders.slots();
      expect(open.window).toMatchObject({ state: 'OPEN', extended: true, closesAt: until });
      const order = await placeViaApi();
      expect(order.status).toBe('SUBMITTED');
      expect(db().notifications.some((n) => n.type === 'order.window_opened')).toBe(true);

      // Another distributor's window stays closed.
      expect(board.distributors.find((d) => d.id === 6)?.open).toBe(false);

      // Closed again: no more changes for Govind Kumar.
      issueSession(2);
      await renderApp('/admin');
      await orders.closeExtension(ext.id);
      issueSession(GOVIND);
      await renderApp('/app');
      await expect(orders.cancel(order.id)).rejects.toMatchObject({});
      expect((await orders.slots()).window?.state).toBe('NOT_YET_OPEN');
    },
    SLOW,
  );
});

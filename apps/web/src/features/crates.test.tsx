import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { addDays, businessDateOf } from '@dms/domain';
import { crates, retailersAdmin } from '@/lib/api';
import { setLanguage } from '@/lib/i18n';
import { db, issueSession } from '@/mocks/store';
import { renderApp } from '@/test/app';
import { trackMissingKeys } from '@/test/render';

const GOVIND = 101; // distributor 1
const ADMIN = 2;
const OPS = 3;
const SLOW = 30_000;
const today = () => businessDateOf(new Date());

/** Govind's first active retailer and its current balance of 28-pouch milk crates (type 2). */
async function shop() {
  const r = db().retailers.find((x) => x.distributorId === 1 && x.status === 'ACTIVE')!;
  const b = await crates.balances({
    partyType: 'RETAILER',
    retailerId: r.id,
    page: 1,
    pageSize: 1,
  });
  return { r, held: b.data[0]!.balances.find((x) => x.crateTypeId === 1)?.balance ?? 0 };
}

async function as(userId: number, path = '/app') {
  issueSession(userId);
  return renderApp(path);
}

describe('distributor crates', () => {
  it(
    'records a return through the form and the shop’s balance goes down',
    async () => {
      const user = userEvent.setup();
      await as(GOVIND, '/app/crates');
      const { r, held } = await shop();
      await user.click(await screen.findByRole('combobox', { name: /Retailer/ }));
      await user.keyboard(r.code);
      await user.click(await screen.findByRole('option', { name: new RegExp(r.shopName) }));
      await user.click(await screen.findByRole('button', { name: /One more Milk crate \(14/ }));
      await user.click(screen.getByRole('button', { name: 'Save return' }));
      await waitFor(() =>
        expect(db().crateTxns.at(-1)).toMatchObject({
          txnType: 'RETAILER_RETURN',
          retailerId: r.id,
          status: 'SUBMITTED',
        }),
      );
      expect(db().crateTxns.at(-1)!.txnNumber).toMatch(
        new RegExp(`^CR${today().slice(2).replace(/-/g, '')}-\\d{6}$`),
      );
      expect((await shop()).held).toBe(held - 1);
    },
    SLOW,
  );

  it(
    'warns, but still allows saving, when a return exceeds what the shop holds',
    async () => {
      const user = userEvent.setup();
      await as(GOVIND, '/app/crates');
      const { r, held } = await shop();
      await user.click(await screen.findByRole('combobox', { name: /Retailer/ }));
      await user.keyboard(r.code);
      await user.click(await screen.findByRole('option', { name: new RegExp(r.shopName) }));
      await user.type(await screen.findByLabelText(/Number of Milk crate \(14/), String(held + 5));
      expect(await screen.findByText(/more than the shop holds/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Save return' }));
      const confirm = await screen.findByRole('alertdialog');
      await user.click(within(confirm).getByRole('button', { name: 'Save anyway' }));
      await waitFor(() => expect(db().crateTxns.at(-1)!.items[0]!.quantity).toBe(held + 5));
    },
    SLOW,
  );

  it(
    'refuses future dates, dates beyond the back-dating limit and inactive shops',
    async () => {
      await as(GOVIND);
      const { r } = await shop();
      const items = [{ crateTypeId: 1, quantity: 1 }];
      await expect(
        crates.recordReturn(
          { retailerId: r.id, txnDate: addDays(today(), 1), items },
          crypto.randomUUID(),
        ),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
      await expect(
        crates.recordReturn(
          { retailerId: r.id, txnDate: addDays(today(), -4), items },
          crypto.randomUUID(),
        ),
      ).rejects.toMatchObject({ code: 'BACKDATE_LIMIT_EXCEEDED' });
      const closed = db().retailers.find((x) => x.distributorId === 1 && x.status === 'INACTIVE')!;
      await expect(
        crates.recordReturn(
          { retailerId: closed.id, txnDate: today(), items },
          crypto.randomUUID(),
        ),
      ).rejects.toMatchObject({ code: 'RETAILER_INACTIVE' });
      const other = db().retailers.find((x) => x.distributorId !== 1)!;
      await expect(
        crates.recordReturn({ retailerId: other.id, txnDate: today(), items }, crypto.randomUUID()),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    },
    SLOW,
  );

  it(
    'cancels its own return on the same day only',
    async () => {
      await as(GOVIND);
      const { r } = await shop();
      const mine = await crates.recordReturn(
        { retailerId: r.id, txnDate: today(), items: [{ crateTypeId: 1, quantity: 2 }] },
        crypto.randomUUID(),
      );
      expect(mine.canCancel).toBe(true);
      expect((await crates.cancel(mine.id)).status).toBe('CANCELLED');
      const seeded = db().crateTxns.find(
        (t) =>
          t.distributorId === 1 &&
          t.txnType === 'RETAILER_RETURN' &&
          t.status === 'SUBMITTED' &&
          t.createdByUserId === null,
      )!;
      await expect(crates.cancel(seeded.id)).rejects.toMatchObject({
        code: 'INVALID_STATUS_TRANSITION',
      });
    },
    SLOW,
  );

  it(
    'sees only its own retailers and adds one in its own route',
    async () => {
      await as(GOVIND);
      const list = await retailersAdmin.list({ page: 1, pageSize: 100 });
      expect(list.data.every((x) => x.distributorId === 1)).toBe(true);
      const other = db().retailers.find((x) => x.distributorId !== 1)!;
      await expect(retailersAdmin.get(other.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      // The distributor id in the body is ignored: it always goes to their own list.
      const added = await retailersAdmin.create(
        { distributorId: 4, routeId: 1, shopName: 'Naya Kirana', mobile: '9811100011' },
        crypto.randomUUID(),
      );
      expect(added.distributorId).toBe(1);
    },
    SLOW,
  );
});

describe('staff crates', () => {
  it(
    'needs remarks to verify a return with a corrected count, and the count then applies',
    async () => {
      const user = userEvent.setup();
      // The newest submitted return sorts first in the list.
      const pending = db()
        .crateTxns.filter((t) => t.txnType === 'RETAILER_RETURN' && t.status === 'SUBMITTED')
        .sort((a, b) => b.txnDate.localeCompare(a.txnDate) || b.id - a.id)[0]!;
      pending.items = [{ crateTypeId: 1, quantity: 4, verifiedQuantity: null }];
      await as(ADMIN, '/admin/crates');
      await user.click(await screen.findByRole('tab', { name: 'Movements' }));
      await user.click(await screen.findByRole('combobox', { name: 'Status' }));
      await user.click(await screen.findByRole('option', { name: 'Recorded' }));
      await user.click(await screen.findByRole('combobox', { name: 'Type' }));
      await user.click(await screen.findByRole('option', { name: 'Return from retailer' }));
      const row = await waitFor(() => {
        const match = screen
          .getAllByRole('row')
          .find((tr) => tr.textContent?.includes(pending.txnNumber));
        expect(match).toBeDefined();
        return match!;
      });
      await user.click(within(row).getByRole('button', { name: 'Verify' }));
      const dialog = await screen.findByRole('dialog');
      const counted = within(dialog).getByLabelText(/Counted/);
      await user.clear(counted);
      await user.type(counted, '3');
      await user.click(within(dialog).getByRole('button', { name: 'Verify with corrected count' }));
      expect(await within(dialog).findByText(/Give remarks/)).toBeInTheDocument();
      await user.type(within(dialog).getByLabelText('Remarks'), 'One crate broken, not returned');
      await user.click(within(dialog).getByRole('button', { name: 'Verify with corrected count' }));
      await waitFor(() =>
        expect(db().crateTxns.find((t) => t.id === pending.id)).toMatchObject({
          status: 'VERIFIED',
        }),
      );
      expect(db().crateTxns.find((t) => t.id === pending.id)!.items[0]!.verifiedQuantity).toBe(3);
    },
    SLOW,
  );

  it(
    'records crates sent with an order once, pre-filled from crate capacity',
    async () => {
      await as(ADMIN, '/admin');
      const order = db().orders.find(
        (o) =>
          ['CONFIRMED', 'SUBMITTED'].includes(o.status) &&
          !db().crateTxns.some((t) => t.orderId === o.id),
      )!;
      Object.assign(order, { status: 'PROCESSING' });
      const input = {
        type: 'DAIRY_ISSUE' as const,
        distributorId: order.distributorId,
        orderId: order.id,
        txnDate: today(),
        items: [{ crateTypeId: 1, quantity: 5 }],
      };
      const first = await crates.recordDairyMovement(input, crypto.randomUUID());
      expect(first.txnNumber).toMatch(/^DI\d{6}-\d{6}$/);
      await expect(crates.recordDairyMovement(input, crypto.randomUUID())).rejects.toMatchObject({
        code: 'DUPLICATE',
      });
    },
    SLOW,
  );

  it(
    'lets an Administrator adjust a balance with a reason, but not operations staff',
    async () => {
      await as(ADMIN, '/admin');
      const { r, held } = await shop();
      await crates.adjust({
        partyType: 'RETAILER',
        partyId: r.id,
        txnDate: today(),
        items: [{ crateTypeId: 1, delta: -2 }],
        reason: 'Count at shop visit',
      });
      expect((await shop()).held).toBe(held - 2);
      expect(db().audit.at(-1)).toMatchObject({ action: 'crates.adjustment' });

      await as(OPS, '/admin');
      await expect(
        crates.adjust({
          partyType: 'RETAILER',
          partyId: r.id,
          txnDate: today(),
          items: [{ crateTypeId: 1, delta: 1 }],
          reason: 'x',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    },
    SLOW,
  );
});

describe('portal screens', () => {
  it(
    'shows the distributor’s profile and support on More',
    async () => {
      await as(GOVIND, '/app/more');
      expect(
        await screen.findByRole('heading', { name: 'Govind Kumar Traders' }),
      ).toBeInTheDocument();
      expect(screen.getByText('Business details')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /98000 00099/ })).toHaveAttribute(
        'href',
        'tel:+919800000099',
      );
    },
    SLOW,
  );

  it(
    'shows the crates screen in Hindi with no missing translations',
    async () => {
      const missing = trackMissingKeys();
      await setLanguage('hi');
      await as(GOVIND, '/app/crates');
      expect(await screen.findByRole('heading', { level: 1, name: 'क्रेट' })).toBeInTheDocument();
      expect(await screen.findByText('आपके पास')).toBeInTheDocument();
      missing.stop();
      expect(missing.keys).toEqual([]);
    },
    SLOW,
  );
});

describe('crates day by day', () => {
  it(
    'shows each day with what came in and went out, and balances that match the totals',
    async () => {
      const user = userEvent.setup();
      await as(GOVIND, '/app/crates');
      await user.click(await screen.findByRole('tab', { name: 'Day by day' }));
      expect(await screen.findByRole('table', { name: 'Day by day' })).toBeInTheDocument();
      const day = today();
      const daily = await crates.daily({ dateFrom: addDays(day, -6), dateTo: day });
      expect(daily.days).toHaveLength(7);
      expect(daily.days[0]!.date).toBe(day);
      // The latest end-of-day balances are the balances shown at the top of the page.
      const mine = await crates.balances({ partyType: 'DISTRIBUTOR', page: 1, pageSize: 1 });
      expect(daily.days[0]!.withYou).toBe(mine.data[0]!.total);
      // Each day's change in "with you" is what came from and went back to the dairy.
      for (const [i, d] of daily.days.entries()) {
        const before = daily.days[i + 1]?.withYou ?? daily.opening.withYou;
        expect(d.withYou - before).toBe(
          d.receivedFromDairy - d.returnedToDairy + d.adjustedWithYou,
        );
      }
    },
    SLOW,
  );

  it(
    'counts a return recorded today on today’s row',
    async () => {
      await as(GOVIND, '/app/crates');
      const day = today();
      const before = (await crates.daily({ dateFrom: day, dateTo: day })).days[0]!;
      const r = db().retailers.find((x) => x.distributorId === 1 && x.status === 'ACTIVE')!;
      await crates.recordReturn(
        { retailerId: r.id, txnDate: day, items: [{ crateTypeId: 1, quantity: 3 }] },
        crypto.randomUUID(),
      );
      const after = (await crates.daily({ dateFrom: day, dateTo: day })).days[0]!;
      expect(after.returnedByRetailers).toBe(before.returnedByRetailers + 3);
      expect(after.withRetailers).toBe(before.withRetailers - 3);
    },
    SLOW,
  );

  it(
    'lets staff pick a distributor, and keeps each distributor to their own',
    async () => {
      const user = userEvent.setup();
      await as(ADMIN, '/admin/crates');
      await user.click(await screen.findByRole('tab', { name: 'Day by day' }));
      expect(
        await screen.findByText('Choose a distributor to see their crates day by day'),
      ).toBeInTheDocument();
      const day = today();
      const staffView = await crates.daily({ dateFrom: day, dateTo: day, distributorId: 1 });
      await as(GOVIND, '/app');
      // A distributor asking for someone else still gets their own figures.
      const own = await crates.daily({ dateFrom: day, dateTo: day, distributorId: 4 });
      expect(own).toEqual(staffView);
    },
    SLOW,
  );
});

describe('one crate type (milk crate)', () => {
  it('moves saved curd and beverage crates onto the milk crate', async () => {
    const { onlyMilkCrate } = await import('@/mocks/store');
    const state = structuredClone(db());
    const milk = state.crateTypes[0]!;
    state.crateTypes.push({ ...milk, id: 2, code: 'CURD' }, { ...milk, id: 3, code: 'BEV' });
    state.products[0]!.crateTypeId = 3;
    state.crateTxns[0]!.items = [
      { crateTypeId: 1, quantity: 5, verifiedQuantity: null },
      { crateTypeId: 2, quantity: 3, verifiedQuantity: null },
      { crateTypeId: 3, quantity: 2, verifiedQuantity: null },
    ];
    expect(onlyMilkCrate(state)).toBe(true);
    expect(state.crateTypes.map((c) => c.code)).toEqual(['MILK-14']);
    expect(state.products[0]!.crateTypeId).toBe(1);
    expect(state.crateTxns[0]!.items).toEqual([
      { crateTypeId: 1, quantity: 10, verifiedQuantity: null },
    ]);
    expect(onlyMilkCrate(state)).toBe(false);
  });
});

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { businessDateOf } from '@dms/domain';
import { grn } from '@/lib/api';
import { setLanguage } from '@/lib/i18n';
import { db, issueSession } from '@/mocks/store';
import { renderApp } from '@/test/app';
import { trackMissingKeys } from '@/test/render';

const ADMIN = 2;
const DISPATCHER = 5;
const SLOW = 30_000;
const today = () => businessDateOf(new Date());

async function as(userId: number, path: string) {
  issueSession(userId);
  return renderApp(path);
}

const body = (post: boolean) => ({
  stockDate: today(),
  receivedAt: new Date().toISOString(),
  supplierName: 'Mother Dairy',
  transporterName: 'Krishna',
  vehicleNo: 'up 32 mn 1280',
  lines: [
    { productId: 1, crates: 10, pieces: 4 }, // Full Cream Milk 500 ML, 28 per crate
    { productId: null, name: 'Meethi Dahi 7 gm', crates: 3 },
  ],
  returns: [{ productId: 1, crates: 1, pieces: 0, reason: 'Leaking pouches' }],
  emptyCratesSent: 343,
  remarks: 'CM500 5 crates back',
  post,
});

describe('GRN (DEC-059)', () => {
  it(
    'is recorded by the dispatcher, posted into stock, and cancelled only by those allowed',
    async () => {
      // No orders sent today, so sold is what we make it.
      db().orders = db().orders.filter((o) => o.deliveryDate !== today());
      await as(DISPATCHER, '/admin');
      const draft = await grn.create(body(false));
      expect(draft).toMatchObject({ status: 'DRAFT', vehicleNo: 'UP32MN1280' });
      expect(draft.grnNumber).toMatch(/^GRN\/\d{2}-\d{2}\/\d{4}$/);
      expect(draft.totals).toEqual({
        milkCrates: 10,
        productCrates: 3,
        netCrates: 13,
        returnedCrates: 1,
      });
      // Drafts do not count in stock.
      let stock = await grn.stock(today());
      expect(stock.rows.find((r) => r.productId === 1)!.received).toBe(0);

      const posted = await grn.update(draft.id, body(true));
      expect(posted.status).toBe('POSTED');
      stock = await grn.stock(today());
      const fcm = stock.rows.find((r) => r.productId === 1)!;
      expect(fcm).toMatchObject({ received: 284, returned: 28, sold: 0 });
      expect(fcm.closing).toBe(fcm.opening + 284 - 28);
      expect(stock.grns.map((g) => g.grnNumber)).toEqual([posted.grnNumber]);

      // A posted GRN is not edited, and the dispatcher cannot cancel it.
      await expect(grn.update(posted.id, body(true))).rejects.toMatchObject({
        code: 'INVALID_STATUS_TRANSITION',
      });
      await expect(grn.cancel(posted.id, 'Wrong truck')).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      await expect(grn.create({ ...body(true), vehicleNo: '12' })).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });

      await as(ADMIN, '/admin');
      const cancelled = await grn.cancel(posted.id, 'Entered twice');
      expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelReason: 'Entered twice' });
      stock = await grn.stock(today());
      expect(stock.rows.find((r) => r.productId === 1)!.received).toBe(0);
    },
    SLOW,
  );

  it(
    'counts goods sent to distributors as sold',
    async () => {
      await as(ADMIN, '/admin');
      const sent = db().orders.filter(
        (o) => o.deliveryDate === today() && ['DISPATCHED', 'DELIVERED'].includes(o.status),
      );
      const expected = sent
        .flatMap((o) => o.lines)
        .filter((l) => l.productId === 1)
        .reduce((n, l) => n + (l.dispatchedQuantity ?? l.quantity), 0);
      const stock = await grn.stock(today());
      expect(stock.rows.find((r) => r.productId === 1)!.sold).toBe(expected);
    },
    SLOW,
  );

  it(
    'is filled in on screen, posted, and shown as the GRN book with Download PDF',
    async () => {
      const user = userEvent.setup();
      await as(DISPATCHER, '/admin/grn/new');
      expect(
        await screen.findByRole('heading', { level: 1, name: 'New GRN' }, { timeout: 15_000 }),
      ).toBeInTheDocument();
      await user.type(screen.getByLabelText(/Name of transporter/), 'Krishna');
      await user.type(screen.getByLabelText(/Vehicle no/), 'UP32MN1280');
      const crates = await screen.findByLabelText(
        'Crates of Full Cream Milk 500 ML',
        {},
        { timeout: 15_000 },
      );
      await user.clear(crates);
      await user.type(crates, '12');
      await user.click(screen.getByRole('button', { name: 'Post GRN' }));
      const dialog = await screen.findByRole('alertdialog');
      await user.click(within(dialog).getByRole('button', { name: 'Post GRN' }));
      expect(
        await screen.findByRole('button', { name: /Download PDF/ }, { timeout: 15_000 }),
      ).toBeInTheDocument();
      expect(screen.getByText('GRN BOOK')).toBeInTheDocument();
      await waitFor(() =>
        expect(db().grns.at(-1)).toMatchObject({ status: 'POSTED', transporterName: 'Krishna' }),
      );
      expect(
        db()
          .grns.at(-1)!
          .lines.find((l) => l.productId === 1)!.crates,
      ).toBe(12);
    },
    SLOW,
  );

  it(
    'shows the GRN and stock screens in Hindi with no missing translations',
    async () => {
      const missing = trackMissingKeys();
      await setLanguage('hi');
      await as(DISPATCHER, '/admin/grn');
      expect(
        await screen.findByRole(
          'heading',
          { level: 1, name: 'GRN (माल प्राप्ति)' },
          { timeout: 15_000 },
        ),
      ).toBeInTheDocument();
      await as(DISPATCHER, '/admin/stock');
      expect(
        await screen.findByRole('heading', { level: 1, name: 'स्टॉक रजिस्टर' }, { timeout: 15_000 }),
      ).toBeInTheDocument();
      missing.stop();
      expect(missing.keys).toEqual([]);
    },
    SLOW,
  );
});

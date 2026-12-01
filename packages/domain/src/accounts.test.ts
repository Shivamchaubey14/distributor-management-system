import { describe, expect, it } from 'vitest';
import {
  entryEffect,
  extraQuantity,
  extraSupplyCharge,
  outstandingOf,
  shortQuantity,
  shortSupplyCredit,
} from './accounts';

describe('short supply credit', () => {
  it('credits the units not delivered at the unit price', () => {
    // Ordered 20, received 15 at ₹30: ₹150 back.
    expect(shortSupplyCredit([{ quantity: 20, deliveredQuantity: 15, unitPrice: '30.00' }])).toBe(
      15000,
    );
  });

  it('adds up over lines and ignores lines delivered in full', () => {
    expect(
      shortSupplyCredit([
        { quantity: 20, deliveredQuantity: 15, unitPrice: '30.00' },
        { quantity: 12, deliveredQuantity: 12, unitPrice: '68.00' },
        { quantity: 6, deliveredQuantity: 0, unitPrice: '27.50' },
      ]),
    ).toBe(15000 + 16500);
  });

  it('gives no credit before delivery is recorded', () => {
    expect(shortQuantity({ quantity: 10, deliveredQuantity: null })).toBe(0);
    expect(shortSupplyCredit([{ quantity: 10, deliveredQuantity: null, unitPrice: '30.00' }])).toBe(
      0,
    );
  });

  it('never goes negative when more arrived than was ordered', () => {
    expect(shortQuantity({ quantity: 10, deliveredQuantity: 12 })).toBe(0);
  });
});

describe('outstanding', () => {
  it('is billed less credit less payments', () => {
    expect(outstandingOf({ billed: 60000, credit: 15000, paid: 30000 })).toBe(15000);
  });

  it('turns negative when the distributor has paid ahead', () => {
    expect(outstandingOf({ billed: 10000, credit: 0, paid: 25000 })).toBe(-15000);
  });

  it('bills add to what is owed, credits and payments reduce it', () => {
    expect(entryEffect('BILL', 500)).toBe(500);
    expect(entryEffect('CREDIT', 500)).toBe(-500);
    expect(entryEffect('PAYMENT', 500)).toBe(-500);
  });
});

describe('paying for orders (DEC-061)', () => {
  it('pays only the order a payment was made for; the rest is credit', async () => {
    const { allocatePayments, unusedCredit } = await import('./accounts');
    const payments = [{ date: '2026-11-23', amount: 400, orderId: 2 }];
    const map = allocatePayments(
      [
        { id: 1, due: 500 },
        { id: 2, due: 300 },
      ],
      payments,
    );
    expect(map.get(2)).toEqual({
      due: 300,
      paid: 300,
      status: 'PAID',
      paidOn: '2026-11-23',
      fromCredit: 0,
      credited: 100,
    });
    // The extra ₹100 does not pay order 1 by itself: it waits as credit.
    expect(map.get(1)).toMatchObject({ status: 'PENDING', paid: 0 });
    expect(unusedCredit(map, payments)).toBe(100);
  });

  it('keeps a payment not made for an order as credit', async () => {
    const { allocatePayments, unusedCredit } = await import('./accounts');
    const payments = [{ date: '2026-11-22', amount: 1000 }];
    const map = allocatePayments([{ id: 1, due: 300 }], payments);
    expect(map.get(1)?.status).toBe('PENDING');
    expect(unusedCredit(map, payments)).toBe(1000);
  });

  it('uses credit on an order only where the distributor chose to', async () => {
    const { allocatePayments, unusedCredit } = await import('./accounts');
    const payments = [{ date: '2026-11-22', amount: 500 }];
    const map = allocatePayments(
      [
        { id: 1, due: 300 },
        { id: 2, due: 800 },
      ],
      payments,
      [{ date: '2026-11-23', amount: 500, orderId: 2 }],
    );
    expect(map.get(1)?.status).toBe('PENDING');
    expect(map.get(2)).toMatchObject({ status: 'PART_PAID', paid: 500, fromCredit: 500 });
    expect(unusedCredit(map, payments)).toBe(0);
  });

  it('never uses more credit than there is, or more than the order needs', async () => {
    const { allocatePayments, unusedCredit } = await import('./accounts');
    const payments = [
      { date: '2026-11-22', amount: 200 },
      { date: '2026-11-23', amount: 100, orderId: 1 },
    ];
    const map = allocatePayments([{ id: 1, due: 250 }], payments, [
      { date: '2026-11-24', amount: 900, orderId: 1 },
    ]);
    expect(map.get(1)).toMatchObject({
      status: 'PAID',
      paid: 250,
      fromCredit: 150,
      paidOn: '2026-11-24',
    });
    expect(unusedCredit(map, payments)).toBe(50);
  });

  it('treats an order with nothing to pay as paid', async () => {
    const { allocatePayments } = await import('./accounts');
    expect(allocatePayments([{ id: 1, due: 0 }], []).get(1)?.status).toBe('PAID');
  });

  it('shows a submitted order as awaiting payment until paid in full', async () => {
    const { awaitsPayment } = await import('./accounts');
    expect(awaitsPayment({ status: 'SUBMITTED', payment: { status: 'PENDING' } })).toBe(true);
    expect(awaitsPayment({ status: 'SUBMITTED', payment: { status: 'PART_PAID' } })).toBe(true);
    expect(awaitsPayment({ status: 'SUBMITTED', payment: { status: 'PAID' } })).toBe(false);
    expect(awaitsPayment({ status: 'CONFIRMED', payment: { status: 'PENDING' } })).toBe(false);
  });
});

describe('staff editing a paid order (DEC-060)', () => {
  it('credits what a reduced order no longer needs to the account', async () => {
    const { allocatePayments, unusedCredit } = await import('./accounts');
    // Paid ₹1,000 for order 1; staff reduced it to ₹700.
    const payments = [{ date: '2026-11-27', amount: 1000, orderId: 1 }];
    const map = allocatePayments([{ id: 1, due: 700 }], payments);
    expect(map.get(1)).toMatchObject({ status: 'PAID', paid: 700, credited: 300, fromCredit: 0 });
    expect(unusedCredit(map, payments)).toBe(300);
  });

  it('uses the credit on an increased order when the distributor ticks it', async () => {
    const { allocatePayments, unusedCredit } = await import('./accounts');
    // Order 1 was reduced (₹300 credit); order 2 was paid ₹500 then increased to ₹1,000.
    const payments = [
      { date: '2026-11-26', amount: 1000, orderId: 1 },
      { date: '2026-11-27', amount: 500, orderId: 2 },
    ];
    const orders = [
      { id: 1, due: 700 },
      { id: 2, due: 1000 },
    ];
    expect(allocatePayments(orders, payments).get(2)).toMatchObject({ paid: 500, fromCredit: 0 });
    const map = allocatePayments(orders, payments, [
      { date: '2026-11-28', amount: 300, orderId: 2 },
    ]);
    expect(map.get(2)).toMatchObject({ status: 'PART_PAID', paid: 800, fromCredit: 300 });
    // ₹200 is left to pay by QR, and no credit is left over.
    expect(unusedCredit(map, payments)).toBe(0);
  });
});

describe('dispatch changes (DEC-048)', () => {
  it('charges extra units and credits missing ones at the order price', () => {
    const lines = [
      { quantity: 28, deliveredQuantity: null, dispatchedQuantity: 56, unitPrice: '29.26' },
      { quantity: 14, deliveredQuantity: null, dispatchedQuantity: 10, unitPrice: '58.46' },
      { quantity: 5, deliveredQuantity: null, dispatchedQuantity: null, unitPrice: '78.20' },
    ];
    expect(extraQuantity(lines[0]!)).toBe(28);
    expect(extraSupplyCharge(lines)).toBe(81_928); // 28 × 29.26
    expect(shortQuantity(lines[1]!)).toBe(4);
    expect(shortSupplyCredit(lines)).toBe(23_384); // 4 × 58.46
  });

  it('goes by what was received once it is recorded', () => {
    const line = {
      quantity: 28,
      deliveredQuantity: 50,
      dispatchedQuantity: 56,
      unitPrice: '10.00',
    };
    expect(extraQuantity(line)).toBe(22);
    expect(shortQuantity(line)).toBe(0);
  });
});

import { describe, expect, it } from 'vitest';
import { crateBalances, suggestedDispatchCrates, type CrateTxn } from './crates';
import {
  formatCrateTxnNumber,
  formatIndianMobile,
  formatOrderNumber,
  isValidGstin,
  isValidIfsc,
  isValidPan,
  maskTail,
  normaliseIndianMobile,
} from './identifiers';
import { checkQuantity, firstValidQuantity, stepQuantity } from './quantity';

describe('quantity rules', () => {
  const crateOf12 = { minOrderQty: 12, orderMultiple: 12 };
  const plain = { minOrderQty: 1, orderMultiple: 1 };

  it('validates', () => {
    expect(checkQuantity(20, plain)).toBeNull();
    expect(checkQuantity(0, plain)?.code).toBe('validation.quantity.integer');
    expect(checkQuantity(2.5, plain)?.code).toBe('validation.quantity.integer');
    expect(checkQuantity(24, crateOf12)).toBeNull();
    expect(checkQuantity(20, crateOf12)).toEqual({
      code: 'validation.quantity.multiple',
      params: { multiple: 12 },
    });
    expect(checkQuantity(5, { minOrderQty: 10, orderMultiple: 1 })?.code).toBe(
      'validation.quantity.min',
    );
    expect(checkQuantity(200_000, plain)?.code).toBe('validation.quantity.max');
  });

  it('steps by the order multiple and drops to zero below the minimum', () => {
    expect(stepQuantity(0, 1, crateOf12)).toBe(12);
    expect(stepQuantity(12, 1, crateOf12)).toBe(24);
    expect(stepQuantity(24, -1, crateOf12)).toBe(12);
    expect(stepQuantity(12, -1, crateOf12)).toBe(0);
    expect(stepQuantity(20, 1, crateOf12)).toBe(24); // snaps an off-step typed value
    expect(stepQuantity(20, -1, crateOf12)).toBe(12);
    expect(stepQuantity(0, -1, plain)).toBe(0);
    expect(stepQuantity(1, -1, plain)).toBe(0);
  });

  it('rounds the minimum up to the multiple', () => {
    expect(firstValidQuantity({ minOrderQty: 10, orderMultiple: 12 })).toBe(12);
    expect(firstValidQuantity({ minOrderQty: 0, orderMultiple: 1 })).toBe(1);
  });
});

describe('crate balances (D-08)', () => {
  const BLUE = 1;
  const RED = 2;
  const txns: CrateTxn[] = [
    {
      txnType: 'RETAILER_ISSUE',
      status: 'SUBMITTED',
      items: [
        { crateTypeId: BLUE, quantity: 10 },
        { crateTypeId: RED, quantity: 4 },
      ],
    },
    {
      txnType: 'RETAILER_RETURN',
      status: 'VERIFIED',
      items: [{ crateTypeId: BLUE, quantity: 5, verifiedQuantity: 4 }],
    },
    {
      txnType: 'RETAILER_RETURN',
      status: 'CANCELLED',
      items: [{ crateTypeId: BLUE, quantity: 6 }],
    },
    { txnType: 'RETAILER_RETURN', status: 'REJECTED', items: [{ crateTypeId: RED, quantity: 4 }] },
    {
      txnType: 'ADJUSTMENT',
      status: 'VERIFIED',
      adjustmentParty: 'RETAILER',
      items: [{ crateTypeId: RED, quantity: -1 }],
    },
    { txnType: 'DAIRY_ISSUE', status: 'SUBMITTED', items: [{ crateTypeId: BLUE, quantity: 50 }] },
    { txnType: 'DAIRY_RETURN', status: 'SUBMITTED', items: [{ crateTypeId: BLUE, quantity: 30 }] },
  ];

  it('computes retailer balances from issues, verified returns and adjustments', () => {
    const balances = crateBalances('RETAILER', txns);
    expect(balances.get(BLUE)).toBe(6); // 10 issued − 4 verified returned
    expect(balances.get(RED)).toBe(3); // 4 issued − 1 adjustment; rejected return ignored
  });

  it('computes distributor balances from dairy movements only', () => {
    expect(crateBalances('DISTRIBUTOR', txns).get(BLUE)).toBe(20);
  });

  it('suggests dispatch crates by rounding up per line', () => {
    const result = suggestedDispatchCrates([
      { quantity: 20, crateTypeId: BLUE, unitsPerCrate: 12 }, // 2 crates
      { quantity: 12, crateTypeId: BLUE, unitsPerCrate: 12 }, // 1 crate
      { quantity: 5, crateTypeId: RED, unitsPerCrate: 24 }, // 1 crate
      { quantity: 10, crateTypeId: null, unitsPerCrate: null }, // no crate
    ]);
    expect(result.get(BLUE)).toBe(3);
    expect(result.get(RED)).toBe(1);
    expect(result.size).toBe(2);
  });
});

describe('identifiers', () => {
  it('formats document numbers', () => {
    expect(formatOrderNumber('am', '2025-09-02', 123)).toBe('AM250902-000123');
    expect(formatCrateTxnNumber('RETAILER_RETURN', '2025-09-01', 45)).toBe('CR250901-000045');
    expect(formatCrateTxnNumber('RETAILER_ISSUE', '2025-09-01', 1)).toBe('CI250901-000001');
    expect(() => formatOrderNumber('AM', '2025-09-02', 0)).toThrow(RangeError);
  });

  it('normalises Indian mobile numbers', () => {
    for (const input of [
      '9876543210',
      '+91 98765 43210',
      '09876543210',
      '919876543210',
      '98765-43210',
    ]) {
      expect(normaliseIndianMobile(input)).toBe('+919876543210');
    }
    for (const input of ['5876543210', '987654321', '+1 9876543210', 'abcdefghij']) {
      expect(normaliseIndianMobile(input)).toBeNull();
    }
    expect(formatIndianMobile('+919876543210')).toBe('98765 43210');
  });

  it('validates PAN, IFSC and GSTIN', () => {
    expect(isValidPan('ABCDE1234F')).toBe(true);
    expect(isValidPan('ABCDE1234')).toBe(false);
    expect(isValidIfsc('SBIN0001234')).toBe(true);
    expect(isValidIfsc('SBIN1001234')).toBe(false);
    expect(isValidGstin('27AAPFU0939F1ZV')).toBe(true);
    expect(isValidGstin('27AAPFU0939F1ZX')).toBe(false); // wrong check character
    expect(isValidGstin('27AAPFU0939F1Z')).toBe(false);
  });

  it('masks account numbers', () => {
    expect(maskTail('123456781234')).toBe('••••1234');
    expect(maskTail('123')).toBe('123');
  });
});

describe('crates and loose pieces', () => {
  it('splits a quantity into whole crates and pieces', async () => {
    const { splitCrates } = await import('./quantity');
    // A 14 L crate holds 28 half-litre pouches.
    expect(splitCrates(61, 28)).toEqual({ crates: 2, pieces: 5 });
    expect(splitCrates(28, 28)).toEqual({ crates: 1, pieces: 0 });
    expect(splitCrates(9, 14)).toEqual({ crates: 0, pieces: 9 });
    expect(splitCrates(7, null)).toEqual({ crates: 0, pieces: 7 });
  });

  it('joins crates and pieces back, rolling extra pieces into the total', async () => {
    const { joinCrates } = await import('./quantity');
    expect(joinCrates(2, 5, 28)).toBe(61);
    expect(joinCrates(1, 30, 28)).toBe(58);
    expect(joinCrates(-1, 3, 28)).toBe(3);
  });
});

describe('daily crate movements', () => {
  it('lists each day with its movements and end-of-day balances, newest first', async () => {
    const { dailyCrateMovements } = await import('./crates');
    const t = (
      txnDate: string,
      txnType: 'DAIRY_ISSUE' | 'DAIRY_RETURN' | 'RETAILER_ISSUE' | 'RETAILER_RETURN',
      quantity: number,
      status: 'SUBMITTED' | 'CANCELLED' = 'SUBMITTED',
      crateTypeId = 1,
    ) => ({ txnDate, txnType, status, items: [{ crateTypeId, quantity }] });
    const txns = [
      t('2026-11-19', 'DAIRY_ISSUE', 10), // before the range: opening balance
      t('2026-11-20', 'DAIRY_ISSUE', 6),
      t('2026-11-20', 'RETAILER_ISSUE', 4),
      t('2026-11-21', 'RETAILER_RETURN', 3),
      t('2026-11-21', 'DAIRY_RETURN', 5),
      t('2026-11-21', 'DAIRY_ISSUE', 99, 'CANCELLED'), // cancelled: ignored
      t('2026-11-21', 'DAIRY_ISSUE', 2, 'SUBMITTED', 2), // another crate type
    ];
    const all = dailyCrateMovements(txns, '2026-11-20', '2026-11-22');
    expect(all.opening).toEqual({ withYou: 10, withRetailers: 0 });
    expect(all.days.map((d) => d.date)).toEqual(['2026-11-22', '2026-11-21', '2026-11-20']);
    expect(all.days[2]).toMatchObject({
      receivedFromDairy: 6,
      issuedToRetailers: 4,
      withYou: 16,
      withRetailers: 4,
      movements: 2,
    });
    expect(all.days[1]).toMatchObject({
      returnedByRetailers: 3,
      returnedToDairy: 5,
      receivedFromDairy: 2,
      withYou: 13,
      withRetailers: 1,
    });
    // A quiet day carries the balances forward.
    expect(all.days[0]).toMatchObject({ movements: 0, withYou: 13, withRetailers: 1 });

    const typeOne = dailyCrateMovements(txns, '2026-11-20', '2026-11-22', 1);
    expect(typeOne.days[1]).toMatchObject({ receivedFromDairy: 0, withYou: 11 });
  });
});

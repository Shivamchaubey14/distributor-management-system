import { describe, expect, it } from 'vitest';
import { asCrates, grnNumber, stockRegister, type StockMove } from './stock';

const moves: StockMove[] = [
  { productId: 1, date: '2026-11-13', kind: 'ADJUSTED', pieces: 100 }, // opening at go-live
  { productId: 1, date: '2026-11-13', kind: 'RECEIVED', pieces: 280 },
  { productId: 1, date: '2026-11-13', kind: 'SOLD', pieces: 300 },
  { productId: 1, date: '2026-11-14', kind: 'RECEIVED', pieces: 560 },
  { productId: 1, date: '2026-11-14', kind: 'RETURNED', pieces: 28 },
  { productId: 1, date: '2026-11-14', kind: 'SOLD', pieces: 500 },
  { productId: 2, date: '2026-11-14', kind: 'RECEIVED', pieces: 14 },
  { productId: 9, date: '2026-11-14', kind: 'RECEIVED', pieces: 999 }, // not asked for
];

describe('stock register (DEC-059)', () => {
  it('carries the closing of the day before as opening', () => {
    const [p1, p2] = stockRegister('2026-11-14', [1, 2], moves);
    expect(p1).toEqual({
      productId: 1,
      opening: 80, // 100 + 280 − 300
      received: 560,
      sold: 500,
      returned: 28,
      adjusted: 0,
      closing: 112,
    });
    expect(p2).toMatchObject({ opening: 0, received: 14, closing: 14 });
  });

  it('shows zeros for products with no movement and ignores later days', () => {
    const [p3] = stockRegister('2026-11-13', [3], moves);
    expect(p3).toMatchObject({ opening: 0, closing: 0 });
    const [p1] = stockRegister('2026-11-13', [1], moves);
    expect(p1).toMatchObject({ opening: 0, adjusted: 100, received: 280, sold: 300, closing: 80 });
  });

  it('can go below zero, so a missing GRN shows up', () => {
    const [p] = stockRegister(
      '2026-11-13',
      [5],
      [{ productId: 5, date: '2026-11-13', kind: 'SOLD', pieces: 10 }],
    );
    expect(p!.closing).toBe(-10);
  });
});

describe('crates and GRN numbers', () => {
  it('splits pieces into crates and loose pieces', () => {
    expect(asCrates(60, 28)).toEqual({ crates: 2, loose: 4 });
    expect(asCrates(-30, 28)).toEqual({ crates: -1, loose: -2 });
    expect(asCrates(7, null)).toEqual({ crates: 0, loose: 7 });
  });

  it('numbers GRNs by financial year', () => {
    expect(grnNumber('2026-11-14', 7)).toBe('GRN/26-27/0007');
    expect(grnNumber('2027-03-31', 120)).toBe('GRN/26-27/0120');
    expect(grnNumber('2027-04-01', 1)).toBe('GRN/27-28/0001');
  });
});

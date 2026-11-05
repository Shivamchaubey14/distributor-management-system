import { describe, expect, it } from 'vitest';
import {
  MoneyError,
  fromPaise,
  includedTax,
  lineTotal,
  rateToBasisPoints,
  sumPaise,
  toPaise,
} from './money';

describe('toPaise / fromPaise', () => {
  it.each([
    ['54', 5400],
    ['54.5', 5450],
    ['54.50', 5450],
    ['0.05', 5],
    ['-12.30', -1230],
    ['1080.00', 108000],
  ])('parses %s', (input, expected) => {
    expect(toPaise(input)).toBe(expected);
  });

  it.each(['', 'abc', '1.234', '1,000', '.5', '1e3'])('rejects %j', (input) => {
    expect(() => toPaise(input)).toThrow(MoneyError);
  });

  it('formats with two decimals', () => {
    expect(fromPaise(108000)).toBe('1080.00');
    expect(fromPaise(5)).toBe('0.05');
    expect(fromPaise(-1230)).toBe('-12.30');
    expect(fromPaise(0)).toBe('0.00');
  });

  it('round-trips', () => {
    for (const value of ['0.01', '48.00', '99999.99']) {
      expect(fromPaise(toPaise(value))).toBe(value);
    }
  });
});

describe('order arithmetic matches the reference PDF cart', () => {
  // My Order screen: 20 × 54, 10 × 48, 15 × 30, 20 × 20 = ₹2,410.00, 65 units
  const lines = [
    { qty: 20, price: '54.00' },
    { qty: 10, price: '48.00' },
    { qty: 15, price: '30.00' },
    { qty: 20, price: '20.00' },
  ];

  it('computes the order value without float drift', () => {
    const total = sumPaise(lines.map((l) => lineTotal(l.qty, toPaise(l.price))));
    expect(fromPaise(total)).toBe('2410.00');
    expect(lines.reduce((acc, l) => acc + l.qty, 0)).toBe(65);
  });

  it('handles values that break floating point', () => {
    // 0.1 + 0.2 style traps
    expect(fromPaise(sumPaise([toPaise('0.10'), toPaise('0.20')]))).toBe('0.30');
    expect(fromPaise(lineTotal(3, toPaise('19.99')))).toBe('59.97');
  });

  it('rejects fractional or negative quantities', () => {
    expect(() => lineTotal(1.5, 100)).toThrow(MoneyError);
    expect(() => lineTotal(-1, 100)).toThrow(MoneyError);
  });
});

describe('GST included in price', () => {
  it('parses rates to basis points', () => {
    expect(rateToBasisPoints('5')).toBe(500);
    expect(rateToBasisPoints('5.00')).toBe(500);
    expect(rateToBasisPoints('12.5')).toBe(1250);
    expect(() => rateToBasisPoints('abc')).toThrow(MoneyError);
  });

  it('extracts the tax component with half-up rounding', () => {
    // ₹105 at 5% inclusive contains ₹5 GST
    expect(includedTax(10500, 500)).toBe(500);
    // ₹54 at 5%: 54 × 5 / 105 = 2.5714… → ₹2.57
    expect(includedTax(5400, 500)).toBe(257);
    // ₹1 at 12%: 0.10714… → ₹0.11
    expect(includedTax(100, 1200)).toBe(11);
    expect(includedTax(5400, 0)).toBe(0);
    expect(includedTax(-10500, 500)).toBe(-500);
  });
});

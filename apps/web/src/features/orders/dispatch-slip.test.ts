import { describe, expect, it } from 'vitest';
import type { DispatchSlip } from '@dms/contracts';
import { signatureStrokes } from '../stock/book-pdf';
import { bookPage } from '../stock/grn-book';
import { slipCrates, slipLines, slipProducts } from './dispatch-slip';

const line = (
  lineId: number,
  productId: number,
  categoryName: string,
  sortOrder: number,
  quantity: number,
  unitsPerCrate: number | null,
) => ({
  lineId,
  productId,
  sku: `SKU${productId}`,
  nameEn: `Product ${productId}`,
  nameHi: `उत्पाद ${productId}`,
  packLabel: '500 ml',
  categoryName,
  sortOrder,
  unitsPerCrate,
  quantity,
});

/** One vehicle's share of an order (DEC-071). */
const slip = {
  lines: [
    // Paneer: 40 pieces, one crate; listed after milk in the catalogue.
    line(2, 2, 'Paneer', 9, 40, 40),
    // 50 milk pieces: 2 crates + 2 loose, which still need a third crate (DEC-046).
    line(1, 1, 'Milk', 1, 50, 24),
    // Sold loose: pieces only, no crate.
    line(3, 3, 'Lassi', 5, 5, null),
  ],
} as unknown as DispatchSlip;

describe('the dispatch slip (DEC-071)', () => {
  it('counts milk and product crates on the vehicle, a part crate as a crate', () => {
    expect(slipCrates(slip)).toEqual({ milk: 3, product: 1, net: 4 });
  });

  it('writes what is on the vehicle in whole crates and loose pieces', () => {
    expect(slipLines(slip, 'en')).toEqual([
      { productId: 2, name: 'Product 2 500 ml', crates: 1, pieces: 0 },
      { productId: 1, name: 'Product 1 500 ml', crates: 2, pieces: 2 },
      { productId: 3, name: 'Product 3 500 ml', crates: 0, pieces: 5 },
    ]);
    expect(slipLines(slip, 'hi')[0]!.name).toBe('उत्पाद 2 500 ml');
  });

  it('lays the vehicle out as the book: milk on the left, the rest on the right, in catalogue order', () => {
    const page = bookPage(slipLines(slip, 'en'), slipProducts(slip, 'en'), 14);
    expect(page.rows).toBe(14);
    expect(page.left[0]).toMatchObject({ sr: 1, name: 'Product 1 500 ml', crates: 2, pieces: 2 });
    expect(page.right.filter(Boolean).map((r) => r!.name)).toEqual([
      'Product 2 500 ml',
      'Product 3 500 ml',
    ]);
  });

  it("reads the driver's signature into strokes for the PDF (DEC-072)", () => {
    expect(signatureStrokes('M10 150 L40 60 L80 140 M200 100 L300 110')).toEqual([
      [
        [10, 150],
        [40, 60],
        [80, 140],
      ],
      [
        [200, 100],
        [300, 110],
      ],
    ]);
    // Relative moves and lines, and a dot (a tap).
    expect(signatureStrokes('m10 10 l5 5 M50 50')).toEqual([
      [
        [10, 10],
        [15, 15],
      ],
      [[50, 50]],
    ]);
  });
});

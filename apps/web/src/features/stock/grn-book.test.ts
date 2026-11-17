import { describe, expect, it } from 'vitest';
import type { Grn } from '@dms/contracts';
import { bookDate, bookQuantity, bookSide, bookTime, grnBookPage } from './grn-book';

const products = [
  { id: 1, name: 'Full Cream Milk 500 ML', categoryName: 'Milk' },
  { id: 2, name: 'Set Curd Lite 5 KG', categoryName: 'Curd' },
  { id: 3, name: 'Tadka Chach 270 ML', categoryName: 'Buttermilk (chach)' },
  { id: 4, name: 'Mishti Doi 80 G', categoryName: 'Sweet curd' },
  { id: 5, name: 'Nutrifit Mango 80 ML', categoryName: 'Yoghurt and Nutrifit' },
  { id: 6, name: 'Flavoured Milk Chocolate 200 ML', categoryName: 'Flavoured milk' },
  { id: 7, name: 'Mango Yoghurt 100 G', categoryName: 'Yoghurt and Nutrifit' },
  { id: 8, name: 'Sweet Lassi 180 ML', categoryName: 'Lassi' },
  { id: 9, name: 'Paneer 200 G', categoryName: 'Paneer' },
];

const grn = {
  lines: [
    { productId: 1, name: 'Full Cream Milk 500 ML', crates: 65, pieces: 0 },
    { productId: 9, name: 'Paneer 200 G', crates: 0, pieces: 3 },
    { productId: null, name: 'Meethi Dahi 150 gm', crates: 3, pieces: 0 },
  ],
} as unknown as Grn;

describe('the GRN book page (DEC-064)', () => {
  it('puts milk, curd, chach and sweet curd on the left page, numbered 1 up', () => {
    const page = grnBookPage(grn, products);
    expect(page.left.filter(Boolean).map((r) => [r!.sr, r!.name])).toEqual([
      [1, 'Full Cream Milk 500 ML'],
      [2, 'Set Curd Lite 5 KG'],
      [3, 'Tadka Chach 270 ML'],
      [4, 'Mishti Doi 80 G'],
    ]);
    expect(page.left[0]).toMatchObject({ crates: 65, pieces: 0 });
  });

  it('orders the right page as the book: paneer, lassi, yoghurt, flavoured milk, Nutrifit', () => {
    const page = grnBookPage(grn, products);
    expect(page.right.filter((r) => r?.sr).map((r) => r!.name)).toEqual([
      'Paneer 200 G',
      'Sweet Lassi 180 ML',
      'Mango Yoghurt 100 G',
      'Flavoured Milk Chocolate 200 ML',
      'Nutrifit Mango 80 ML',
    ]);
  });

  it('writes items not in the list on the right page without a row number, and leaves room', () => {
    const page = grnBookPage(grn, products);
    expect(page.right[5]).toEqual({
      sr: null,
      name: 'Meethi Dahi 150 gm',
      crates: 3,
      pieces: 0,
      unitsPerCrate: null,
    });
    // 5 products + 1 written in + 2 blank rows to write in.
    expect(page.rows).toBe(8);
    expect(page.left).toHaveLength(8);
    expect(page.right).toHaveLength(8);
  });

  it('formats figures, dates and times as the book does', () => {
    expect(bookQuantity(14, 0)).toBe('14');
    expect(bookQuantity(14, 6)).toBe('14 + 6 pc');
    expect(bookQuantity(0, 3, 'नग')).toBe('3 नग');
    expect(bookQuantity(0, 0)).toBe('');
    expect(bookDate('2026-11-13T04:30:00.000Z')).toBe('13-11-2026');
    expect(bookTime('2026-11-13T08:53:00.000Z')).toBe('2:23 PM');
    expect(bookSide('Buttermilk (chach)')).toBe('left');
    expect(bookSide('Paneer')).toBe('right');
  });
});

describe('the GRN in the reader’s language (DEC-065)', () => {
  const catalogue = [
    {
      id: 1,
      name: 'Full Cream Milk 500 ML',
      categoryName: 'Milk',
      nameEn: 'Full Cream Milk',
      nameHi: 'फुल क्रीम दूध',
      packSize: '500',
      uomCode: 'ML',
      unitsPerCrate: 28,
    },
    {
      id: 9,
      name: 'Paneer 200 G',
      categoryName: 'Paneer',
      nameEn: 'Paneer',
      nameHi: null,
      packSize: '200',
      uomCode: 'G',
      unitsPerCrate: 5,
    },
  ];
  const withReturn = {
    ...grn,
    returns: [
      { productId: 1, name: 'Full Cream Milk 500 ML', crates: 1, pieces: 0, reason: 'Leaking' },
    ],
  } as unknown as Grn;
  const hiUnit = (code: string) => ({ ML: 'मि.ली.', G: 'ग्रा.' })[code] ?? code;

  it('uses the Hindi names and units from the catalogue when Hindi is on', async () => {
    const { localizeGrn } = await import('./grn-book');
    const local = localizeGrn(withReturn, catalogue, 'hi', hiUnit);
    expect(local.products.map((p) => p.name)).toEqual([
      'फुल क्रीम दूध 500 मि.ली.',
      // No Hindi name in the catalogue: the English name, with the Hindi unit.
      'Paneer 200 ग्रा.',
    ]);
    expect(local.grn.returns[0]!.name).toBe('फुल क्रीम दूध 500 मि.ली.');
    // Items written in by hand keep what was written.
    expect(local.grn.lines.find((l) => l.productId === null)!.name).toBe('Meethi Dahi 150 gm');
  });

  it('keeps the printed English names in English', async () => {
    const { localizeGrn } = await import('./grn-book');
    const local = localizeGrn(withReturn, catalogue, 'en', (c) => c);
    expect(local.products.map((p) => p.name)).toEqual(['Full Cream Milk 500 ML', 'Paneer 200 G']);
    expect(local.products[0]!.unitsPerCrate).toBe(28);
  });
});

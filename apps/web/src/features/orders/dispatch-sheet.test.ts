import { describe, expect, it } from 'vitest';
import type { Category, DemandSheet } from '@dms/contracts';
import { buildDispatchSheet } from './dispatch-sheet';

const cat = (id: number, code: string, nameEn: string, sortOrder: number): Category =>
  ({ id, code, nameEn, nameHi: null, iconKey: null, sortOrder, isActive: true }) as Category;
const CATEGORIES = [
  cat(1, 'MILK', 'Milk', 1),
  cat(2, 'CURD', 'Curd', 2),
  cat(7, 'SWEET_CURD', 'Sweet curd', 3),
  cat(8, 'BUTTERMILK', 'Buttermilk (chach)', 6),
];

type P = DemandSheet['products'][number];
const product = (
  productId: number,
  name: string,
  categoryId: number,
  unitsPerCrate: number,
  litresPerCrate: number,
  packLitres: number,
): P => ({
  productId,
  sku: `SKU-${productId}`,
  name,
  categoryId,
  unitsPerCrate,
  litresPerCrate,
  packLitres,
  crateValue: null,
  retailCrateValue: null,
});

// Products and pack figures from the business's sheet.
const PRODUCTS: P[] = [
  product(6, 'Full Cream Milk 6 L', 1, 2, 12, 6),
  product(1, 'Full Cream Milk 500 ML', 1, 28, 14, 0.5),
  product(5, 'Cow Milk 500 ML', 1, 28, 14, 0.5),
  product(10, 'Super T 150 ML', 1, 60, 9, 0.15),
  product(12, 'Super T Plus 500 ML', 1, 28, 14, 0.5),
  product(16, 'Set Curd Classic 80 G', 2, 36, 2.88, 0.08),
  product(17, 'Set Curd Classic 200 G', 2, 24, 4.8, 0.2),
  product(31, 'Tadka Chach 270 ML', 8, 40, 12.42, 0.27),
  product(34, 'Meetha Dahi 70 G', 7, 24, 1.68, 0.07),
];

const line = (productId: number, crates: number, loose = 0) => {
  const p = PRODUCTS.find((x) => x.productId === productId)!;
  const quantity = crates * p.unitsPerCrate! + loose;
  return { productId, quantity, orderedQuantity: quantity };
};
type Line = ReturnType<typeof line>;
const distributor = (
  id: number,
  name: string,
  route: string,
  cratesIn: number,
  lines: Line[],
  cratesOut: number | null = null,
) => ({
  distributor: { id, code: `SD1000${id}`, name },
  route: { id, code: `R-${id}`, name: route },
  orderNumber: `AM261125-00000${id}`,
  cratesIn,
  cratesOut,
  lines,
});

const SHEET: DemandSheet = {
  deliveryDate: '2026-11-25',
  deliveryCycle: 'AM',
  products: PRODUCTS,
  // Vimal Sharma's column of the sheet: 3 × 6 L, 7 × FCM 500, 1 Cow 500, 1 Super T,
  // 1 Super T Plus 500, 1 + 1 curd cups, 3 Tadka Chach, 1 Meetha Dahi 70 g.
  distributors: [
    distributor(1, 'Vimal Sharma', 'Rudauli', 0, [
      line(6, 3),
      line(1, 7),
      line(5, 1),
      line(10, 1),
      line(12, 1),
      line(16, 1),
      line(17, 1),
      line(31, 3),
      line(34, 1),
    ]),
    distributor(2, 'Siddhi Ent', 'Darshan Nagar', 30, [line(6, 13), line(1, 11, 10)]),
  ],
  routes: [],
};

describe('dispatch sheet (DEC-046)', () => {
  const sheet = buildDispatchSheet(SHEET, CATEGORIES);

  it('puts products down and distributors across, in crates', () => {
    expect(sheet.columns.map((c) => [c.name, c.route])).toEqual([
      ['Vimal Sharma', 'Rudauli'],
      ['Siddhi Ent', 'Darshan Nagar'],
    ]);
    const fcm6 = sheet.rows.find((r) => r.product.productId === 6)!;
    expect(fcm6.cells.map((c) => c?.crates)).toEqual([3, 13]);
    expect(fcm6.crates).toBe(16);
    expect(fcm6.litres).toBe(192); // 16 crates × 12 L
  });

  it('counts a part crate as a crate and says how many pieces are in it', () => {
    const fcm500 = sheet.rows.find((r) => r.product.productId === 1)!;
    expect(fcm500.cells[1]).toEqual({ pieces: 318, ordered: 318, crates: 12, loose: 10 });
  });

  it('adds up milk in litres the way the sheet does, with and without 6 L packs', () => {
    // 3×12 + 7×14 + 1×14 + 1×9 + 1×14 = 171 L, as on the sheet.
    expect(sheet.milk.perColumn[0]).toBe(171);
    expect(sheet.milkWithoutSixLitre.perColumn[0]).toBe(135);
  });

  it('keeps sweet curd out of the curd total and shows buttermilk separately', () => {
    const total = (code: string) => sheet.categories.find((c) => c.category?.code === code)!;
    expect(total('CURD').perColumn[0]).toBe(7.68); // 2.88 + 4.8
    expect(total('SWEET_CURD').perColumn[0]).toBe(1.68);
    expect(total('BUTTERMILK').perColumn[0]).toBe(37.26); // 3 × 12.42, as on the sheet
    expect(sheet.categories.some((c) => c.category?.code === 'MILK')).toBe(false);
  });

  it('totals crates out and in per distributor', () => {
    expect(sheet.cratesOut).toEqual([19, 25]);
    expect(sheet.cratesIn).toEqual([0, 30]);
    expect(sheet.totalCrates).toBe(44);
    expect(sheet.cratesOutRecorded).toEqual([false, false]);
  });
});

describe('dispatch sheet follows the dispatcher (DEC-048)', () => {
  // The dispatcher sends 2 crates of 6 L instead of 3 and records 20 crates loaded for Siddhi.
  const changed = { ...line(6, 2), orderedQuantity: line(6, 3).quantity };
  const sheet = buildDispatchSheet(
    {
      ...SHEET,
      distributors: [
        distributor(1, 'Vimal Sharma', 'Rudauli', 4, [changed, line(1, 7)]),
        distributor(2, 'Siddhi Ent', 'Darshan Nagar', 30, [line(6, 13), line(1, 11, 10)], 20),
      ],
    },
    CATEGORIES,
  );

  it('shows what is sent and keeps what was ordered', () => {
    const fcm6 = sheet.rows.find((r) => r.product.productId === 6)!;
    expect(fcm6.cells[0]).toEqual({ pieces: 4, ordered: 6, crates: 2, loose: 0 });
    expect(fcm6.crates).toBe(15);
    expect(fcm6.litres).toBe(180);
  });

  it('uses the crates the dispatcher recorded as loaded, else the sheet total', () => {
    expect(sheet.cratesPerColumn).toEqual([9, 25]);
    expect(sheet.cratesOut).toEqual([9, 20]);
    expect(sheet.cratesOutRecorded).toEqual([false, true]);
    expect(sheet.totalCratesOut).toBe(29);
    expect(sheet.cratesIn).toEqual([4, 30]);
  });

  it('keeps a line the dispatcher did not send at all', () => {
    const none = buildDispatchSheet(
      {
        ...SHEET,
        distributors: [
          distributor(1, 'Vimal Sharma', 'Rudauli', 0, [
            { productId: 5, quantity: 0, orderedQuantity: 28 },
          ]),
        ],
      },
      CATEGORIES,
    );
    const cow = none.rows.find((r) => r.product.productId === 5)!;
    expect(cow.cells[0]).toEqual({ pieces: 0, ordered: 28, crates: 0, loose: 0 });
  });
});

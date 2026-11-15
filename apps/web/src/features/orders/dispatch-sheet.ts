/**
 * The dispatch sheet the depot prepared by hand before the system (DEC-046):
 * one row per product and one column per distributor, in crates, with the
 * crate rate, litres and pieces per crate, crates in and out per distributor,
 * milk in litres and litres (or kg) per category. Pure, so the screen, the
 * print and the Excel file show the same numbers.
 */
import type { Category, DemandSheet } from '@dms/contracts';

type SheetProduct = DemandSheet['products'][number];

export interface DispatchColumn {
  distributorId: number;
  code: string;
  name: string;
  route: string | null;
  routeId: number;
  orderNumbers: string[];
  cratesIn: number;
  /** Crates the dispatcher recorded as loaded; null until recorded. */
  recordedOut: number | null;
}

export interface DispatchCell {
  /** Pieces going out: the dispatcher's quantity once set, else the order's. */
  pieces: number;
  /** Pieces the distributor ordered. */
  ordered: number;
  /** Crates loaded: a part crate counts as a crate (as `suggestedDispatchCrates`). */
  crates: number;
  /** Pieces in the part crate, 0 when the order is whole crates. */
  loose: number;
}

export interface DispatchRow {
  product: SheetProduct;
  cells: (DispatchCell | null)[];
  crates: number;
  litres: number;
}

export interface CategoryLitres {
  category: Category | null;
  categoryId: number;
  perColumn: number[];
  total: number;
}

export interface DispatchSheet {
  columns: DispatchColumn[];
  rows: DispatchRow[];
  /** Crates of product per distributor (the sheet's TOTAL row). */
  cratesPerColumn: number[];
  /** Crates out per distributor: as the dispatcher recorded them, else the TOTAL. */
  cratesOut: number[];
  /** True where the CRATE OUT figure was recorded by the dispatcher. */
  cratesOutRecorded: boolean[];
  totalCratesOut: number;
  cratesIn: number[];
  totalCrates: number;
  totalLitres: number;
  litresPerColumn: number[];
  milk: { perColumn: number[]; total: number };
  /** Milk without the 6 L packs (the sheet's "MILK WITHOUT 6LIT"). */
  milkWithoutSixLitre: { perColumn: number[]; total: number };
  /** Every other category, in category order, including those with nothing ordered. */
  categories: CategoryLitres[];
}

/** Rounds litres to two places, so 0.1 + 0.2 shows as 0.3. */
export const roundLitres = (n: number) => Math.round(n * 100) / 100;

/** Litres (or kg) in an ordered quantity, by the business's litres per crate when set. */
export function litresOf(product: SheetProduct, pieces: number): number {
  if (product.litresPerCrate !== null && product.unitsPerCrate)
    return (pieces * product.litresPerCrate) / product.unitsPerCrate;
  return product.packLitres !== null ? pieces * product.packLitres : 0;
}

export function buildDispatchSheet(
  data: DemandSheet,
  categories: readonly Category[] = [],
): DispatchSheet {
  // One column per distributor, even when they placed more than one order.
  const columns: DispatchColumn[] = [];
  const pieces = new Map<number, Map<number, number>>();
  const ordered = new Map<number, Map<number, number>>();
  for (const d of data.distributors) {
    let col = columns.find((c) => c.distributorId === d.distributor.id);
    if (!col) {
      col = {
        distributorId: d.distributor.id,
        code: d.distributor.code,
        name: d.distributor.name,
        route: d.route.name,
        routeId: d.route.id,
        orderNumbers: [],
        cratesIn: 0,
        recordedOut: null,
      };
      columns.push(col);
      pieces.set(col.distributorId, new Map());
      ordered.set(col.distributorId, new Map());
    }
    if (d.orderNumber) col.orderNumbers.push(d.orderNumber);
    col.cratesIn += d.cratesIn;
    if (d.cratesOut !== null) col.recordedOut = (col.recordedOut ?? 0) + d.cratesOut;
    const mine = pieces.get(col.distributorId)!;
    const theirs = ordered.get(col.distributorId)!;
    for (const l of d.lines) {
      mine.set(l.productId, (mine.get(l.productId) ?? 0) + l.quantity);
      theirs.set(l.productId, (theirs.get(l.productId) ?? 0) + l.orderedQuantity);
    }
  }

  const rows: DispatchRow[] = data.products.map((product) => {
    const cells = columns.map((c): DispatchCell | null => {
      const q = pieces.get(c.distributorId)?.get(product.productId) ?? 0;
      const o = ordered.get(c.distributorId)?.get(product.productId) ?? 0;
      if (q === 0 && o === 0) return null;
      const per = product.unitsPerCrate;
      if (!per) return { pieces: q, ordered: o, crates: 0, loose: 0 };
      return { pieces: q, ordered: o, crates: Math.ceil(q / per), loose: q % per };
    });
    const sent = cells.reduce((n, c) => n + (c?.pieces ?? 0), 0);
    return {
      product,
      cells,
      crates: cells.reduce((n, c) => n + (c?.crates ?? 0), 0),
      litres: roundLitres(litresOf(product, sent)),
    };
  });

  const perColumn = (pick: (row: DispatchRow) => boolean) =>
    columns.map((_, i) =>
      roundLitres(
        rows.reduce((n, r) => (pick(r) ? n + litresOf(r.product, r.cells[i]?.pieces ?? 0) : n), 0),
      ),
    );
  const sum = (values: number[]) => roundLitres(values.reduce((n, v) => n + v, 0));

  const milkCategory = categories.find((c) => c.code === 'MILK');
  const isMilk = (r: DispatchRow) => !!milkCategory && r.product.categoryId === milkCategory.id;
  const milk = perColumn(isMilk);
  const milkWithout = perColumn((r) => isMilk(r) && r.product.packLitres !== 6);

  const cratesPerColumn = columns.map((_, i) =>
    rows.reduce((n, r) => n + (r.cells[i]?.crates ?? 0), 0),
  );
  const cratesOut = columns.map((c, i) => c.recordedOut ?? cratesPerColumn[i]!);
  const litresPerColumn = perColumn(() => true);

  const others = categories
    .filter(
      (c) =>
        c.id !== milkCategory?.id &&
        (c.isActive || rows.some((r) => r.product.categoryId === c.id)),
    )
    .sort((a, b) => a.sortOrder - b.sortOrder);
  // Products whose category is not in the list still count, under an unnamed group.
  const unknown = [
    ...new Set(
      rows.map((r) => r.product.categoryId).filter((id) => !categories.some((c) => c.id === id)),
    ),
  ];
  const categoryLitres: CategoryLitres[] = [
    ...others.map((c) => ({ category: c, categoryId: c.id })),
    ...unknown.map((id) => ({ category: null, categoryId: id })),
  ].map(({ category, categoryId }) => {
    const values = perColumn((r) => r.product.categoryId === categoryId);
    return { category, categoryId, perColumn: values, total: sum(values) };
  });

  return {
    columns,
    rows,
    cratesPerColumn,
    cratesOut,
    cratesOutRecorded: columns.map((c) => c.recordedOut !== null),
    totalCratesOut: cratesOut.reduce((n, v) => n + v, 0),
    cratesIn: columns.map((c) => c.cratesIn),
    totalCrates: cratesPerColumn.reduce((n, v) => n + v, 0),
    totalLitres: sum(litresPerColumn),
    litresPerColumn,
    milk: { perColumn: milk, total: sum(milk) },
    milkWithoutSixLitre: { perColumn: milkWithout, total: sum(milkWithout) },
    categories: categoryLitres,
  };
}

export interface DispatchExcelLabels {
  title: string;
  subtitle: string;
  sheetName: string;
  rate: string;
  litres: string;
  pieces: string;
  distributor: string;
  route: string;
  total: string;
  crates: string;
  totalLitres: string;
  retailRate: string;
  sku: string;
  totalRow: string;
  cratesIn: string;
  cratesOut: string;
  milkLitres: string;
  milkWithoutSixLitre: string;
  totalDemandCrates: string;
  totalDemandLitres: string;
  categoryTotal: (name: string) => string;
  partCrate: (loose: number, perCrate: number) => string;
  /** Note on a cell the dispatcher changed: ordered and sent pieces. */
  changed: (ordered: number, sent: number) => string;
  categoryName: (c: Category | null) => string;
}

/**
 * The workbook laid out like the hand-made sheet: RATE, LIT, PKT and product
 * on the left, a column per distributor with the route on the second header
 * line, totals in crates and litres, then the crate and litre summaries.
 */
export async function dispatchWorkbook(sheet: DispatchSheet, labels: DispatchExcelLabels) {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet(labels.sheetName.slice(0, 31), {
    views: [{ state: 'frozen', xSplit: 4, ySplit: 4 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  const n = sheet.columns.length;
  const first = 5; // first distributor column
  const totalCol = first + n; // crates; litres follows
  const lastCol = totalCol + 3; // R.PRICE, SKU
  const money = '"₹"#,##,##0.00';
  const litreFmt = '#,##0.##';
  const brand = { argb: 'FF963509' };
  const soft = {
    type: 'pattern' as const,
    pattern: 'solid' as const,
    fgColor: { argb: 'FFFFF0E5' },
  };
  const thin = { style: 'thin' as const, color: { argb: 'FFD6D0C9' } };

  ws.addRow([labels.title]).font = { bold: true, size: 14 };
  ws.addRow([labels.subtitle]).font = { color: { argb: 'FF6F6862' } };

  const head1 = ws.addRow([
    labels.rate,
    labels.litres,
    labels.pieces,
    labels.distributor,
    ...sheet.columns.map((c) => `${c.name}\n${c.code}`),
    labels.total,
    '',
    labels.retailRate,
    labels.sku,
  ]);
  const head2 = ws.addRow([
    '',
    '',
    '',
    labels.route,
    ...sheet.columns.map((c) => c.route ?? ''),
    labels.crates,
    labels.totalLitres,
    '',
    '',
  ]);
  ws.mergeCells(3, totalCol, 3, totalCol + 1);
  for (const row of [head1, head2]) {
    row.font = { bold: true, color: brand };
    row.eachCell({ includeEmpty: true }, (c) => {
      c.fill = soft;
      c.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
    });
  }
  head1.height = 32;
  head2.eachCell({ includeEmpty: true }, (c) => (c.border = { bottom: thin }));

  for (const r of sheet.rows) {
    const row = ws.addRow([
      r.product.crateValue ? Number(r.product.crateValue) : null,
      r.product.litresPerCrate,
      r.product.unitsPerCrate,
      r.product.name,
      ...r.cells.map((c) => (c ? (r.product.unitsPerCrate ? c.crates : c.pieces) : null)),
      r.crates,
      r.litres,
      r.product.retailCrateValue ? Number(r.product.retailCrateValue) : null,
      r.product.sku,
    ]);
    row.getCell(1).numFmt = money;
    row.getCell(totalCol + 2).numFmt = money;
    row.getCell(totalCol + 1).numFmt = litreFmt;
    row.getCell(totalCol).font = { bold: true };
    r.cells.forEach((c, i) => {
      if (!c) return;
      const notes: string[] = [];
      if (c.pieces !== c.ordered) notes.push(labels.changed(c.ordered, c.pieces));
      if (c.loose > 0 && r.product.unitsPerCrate)
        notes.push(labels.partCrate(c.loose, r.product.unitsPerCrate));
      if (notes.length) row.getCell(first + i).note = notes.join('\n');
      if (c.pieces !== c.ordered)
        row.getCell(first + i).fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFFFF4D6' },
        };
    });
  }

  const summary = (
    label: string,
    values: (number | null)[],
    total: number | null,
    fmt?: string,
  ) => {
    const row = ws.addRow(['', '', '', label, ...values, total, '']);
    row.font = { bold: true };
    if (fmt) for (let i = first; i <= totalCol; i += 1) row.getCell(i).numFmt = fmt;
    return row;
  };
  const totals = summary(labels.totalRow, sheet.cratesPerColumn, sheet.totalCrates);
  totals.getCell(totalCol + 1).value = sheet.totalLitres;
  totals.getCell(totalCol + 1).numFmt = litreFmt;
  totals.eachCell({ includeEmpty: true }, (c) => (c.border = { top: thin }));
  ws.addRow([]);
  summary(
    labels.cratesIn,
    sheet.cratesIn,
    sheet.cratesIn.reduce((a, b) => a + b, 0),
  );
  summary(labels.cratesOut, sheet.cratesOut, sheet.totalCratesOut);
  ws.addRow([]);
  summary(labels.milkLitres, sheet.milk.perColumn, sheet.milk.total, litreFmt);
  summary(
    labels.milkWithoutSixLitre,
    sheet.milkWithoutSixLitre.perColumn,
    sheet.milkWithoutSixLitre.total,
    litreFmt,
  );
  ws.addRow([]);
  ws.addRow(['', '', '', labels.totalDemandCrates, sheet.totalCrates]).font = { bold: true };
  const lit = ws.addRow(['', '', '', labels.totalDemandLitres, sheet.totalLitres]);
  lit.font = { bold: true };
  lit.getCell(first).numFmt = litreFmt;
  ws.addRow([]);
  for (const c of sheet.categories)
    summary(labels.categoryTotal(labels.categoryName(c.category)), c.perColumn, c.total, litreFmt);

  const widths = [11, 7, 6, 30, ...sheet.columns.map(() => 13), 9, 10, 11, 14];
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
  for (let i = first; i <= lastCol; i += 1)
    ws.getColumn(i).alignment = { horizontal: i === lastCol ? 'left' : 'center' };
  return book;
}

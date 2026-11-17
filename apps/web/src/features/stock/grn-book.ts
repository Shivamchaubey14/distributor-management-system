/**
 * The dairy's paper GRN book page (photos of pages 9751 and 9752, 13 and 14
 * Nov 2026), as data shared by the on-screen GRN and the PDF (DEC-064).
 *
 * The book has two lists side by side. The left page lists milk, curd, PP
 * curd, chach and sweet curd (rows 1–34); the right page lists paneer, lassi,
 * yoghurt, flavoured milk and Nutrifit (rows 1–17), then blank rows where the
 * dispatcher writes in anything else. Each side numbers its own rows. Under
 * the lists: TOTAL MILK CRATE, PRODUCT CRATE and NET TOTAL CRATE on the left,
 * EMPTY CRATE on the right; then REMARK and three signatures.
 */
import type { Grn } from '@dms/contracts';

export interface GrnBookProduct {
  id: number;
  name: string;
  categoryName: string;
  /** Pieces in one crate, shown beside the name ("× 1 crate = 28 units"). */
  unitsPerCrate?: number | null;
}

export interface GrnBookRow {
  /** Row number on its side of the book; null for items written in. */
  sr: number | null;
  name: string;
  crates: number;
  pieces: number;
  /** Pieces in one crate; null for items written in or sold loose. */
  unitsPerCrate: number | null;
}

export interface GrnBookPage {
  left: (GrnBookRow | null)[];
  right: (GrnBookRow | null)[];
  /** Rows on the page: the longer side, plus room on the right to write in. */
  rows: number;
}

/** Categories printed on the left page of the book; everything else is on the right. */
const LEFT = ['milk', 'curd', 'buttermilk', 'chach', 'sweet curd'];
const onLeft = (category: string) => {
  const c = category.trim().toLowerCase();
  return LEFT.some((x) => c === x || c.startsWith(`${x} `) || c.startsWith(`${x} (`));
};

/** Which page of the book a category is printed on. */
export const bookSide = (category: string): 'left' | 'right' =>
  onLeft(category) ? 'left' : 'right';

/** Right page order in the book: paneer, lassi, yoghurt, flavoured milk, then Nutrifit. */
function rightRank(p: GrnBookProduct): number {
  const name = p.name.toLowerCase();
  const category = p.categoryName.toLowerCase();
  if (name.includes('nutrifit')) return 4;
  if (category.includes('paneer')) return 0;
  if (category.includes('lassi')) return 1;
  if (category.includes('yoghurt') || category.includes('yogurt')) return 2;
  if (category.includes('flavoured') || category.includes('flavored')) return 3;
  return 5;
}

/** Blank rows kept free on the right page, as the book has for writing in. */
const WRITE_IN_ROWS = 2;

/** A line written on a book page: a catalogue product, or an item written in by hand. */
export interface BookLine {
  productId: number | null;
  name: string;
  crates: number;
  pieces: number;
}

export function grnBookPage(grn: Grn, products: GrnBookProduct[]): GrnBookPage {
  return bookPage(grn.lines, products);
}

/**
 * Lays lines out as the book does: every catalogue product on its side (left
 * or right page), filled in where there is a line; lines for products not in
 * the list are written in on the right without a number (DEC-064, DEC-071).
 */
export function bookPage(
  lines: readonly BookLine[],
  products: GrnBookProduct[],
  minRows = 0,
): GrnBookPage {
  const known = new Set(products.map((p) => p.id));
  const got = new Map(
    lines
      .filter((l) => l.productId !== null && known.has(l.productId))
      .map((l) => [l.productId!, l]),
  );
  const row = (p: GrnBookProduct, sr: number): GrnBookRow => {
    const l = got.get(p.id);
    return {
      sr,
      name: p.name,
      crates: l?.crates ?? 0,
      pieces: l?.pieces ?? 0,
      unitsPerCrate: p.unitsPerCrate ?? null,
    };
  };
  const leftProducts = products.filter((p) => onLeft(p.categoryName));
  const rightProducts = products
    .filter((p) => !onLeft(p.categoryName))
    .map((p, i) => ({ p, i }))
    .sort((a, b) => rightRank(a.p) - rightRank(b.p) || a.i - b.i)
    .map(({ p }) => p);
  const left = leftProducts.map((p, i) => row(p, i + 1));
  const right: (GrnBookRow | null)[] = [
    ...rightProducts.map((p, i) => row(p, i + 1)),
    // Items written in by hand: no row number, as in the book.
    ...lines
      .filter((l) => l.productId === null || !known.has(l.productId))
      .map((l) => ({
        sr: null,
        name: l.name,
        crates: l.crates,
        pieces: l.pieces,
        unitsPerCrate: null,
      })),
  ];
  const rows = Math.max(left.length, right.length + WRITE_IN_ROWS, minRows);
  const pad = (side: (GrnBookRow | null)[]) => [
    ...side,
    ...Array.from({ length: rows - side.length }, () => null),
  ];
  return { left: pad(left), right: pad(right), rows };
}

/** "14", "14 + 6 pc" or "6 pc"; empty when nothing came. */
export function bookQuantity(crates: number, pieces: number, pc = 'pc'): string {
  return [crates ? String(crates) : '', pieces ? `${pieces} ${pc}` : '']
    .filter(Boolean)
    .join(' + ');
}

/** Date as the book writes it: 13-11-2026 (IST). */
export const bookDate = (iso: string) => {
  const d = new Date(Date.parse(iso) + 330 * 60_000).toISOString();
  return `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
};

/** Time as 2:23 PM (IST). */
export const bookTime = (iso: string) => {
  const d = new Date(Date.parse(iso) + 330 * 60_000);
  const h = d.getUTCHours();
  return `${((h + 11) % 12) + 1}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

/** A product as the catalogue gives it, with both names (DEC-065). */
export interface GrnCatalogueProduct extends GrnBookProduct {
  nameEn: string;
  nameHi: string | null;
  packSize: string;
  uomCode: string;
}

/** A product's name as the book prints it: in Hindi (name and unit) when Hindi is on (DEC-065). */
export const bookProductName = (
  p: GrnCatalogueProduct,
  lang: string,
  unitLabel: (code: string) => string,
) =>
  lang === 'hi' ? `${p.nameHi || p.nameEn} ${p.packSize} ${unitLabel(p.uomCode)}`.trim() : p.name;

/**
 * DEC-065: the GRN page in the reader's language. Product names come from the
 * catalogue (Hindi name and Hindi unit when Hindi is on, else as printed in
 * English); goods returned are renamed the same way. Items written in by hand
 * keep what was written.
 */
export function localizeGrn(
  grn: Grn,
  products: GrnCatalogueProduct[],
  lang: string,
  unitLabel: (code: string) => string,
): { grn: Grn; products: GrnBookProduct[] } {
  const nameOf = (p: GrnCatalogueProduct) => bookProductName(p, lang, unitLabel);
  const byId = new Map(products.map((p) => [p.id, p]));
  return {
    products: products.map((p) => ({ ...p, name: nameOf(p) })),
    grn: {
      ...grn,
      returns: grn.returns.map((r) => {
        const p = r.productId !== null ? byId.get(r.productId) : undefined;
        return p ? { ...r, name: nameOf(p) } : r;
      }),
    },
  };
}

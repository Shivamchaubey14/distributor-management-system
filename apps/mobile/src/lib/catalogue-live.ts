/**
 * The catalogue as it stands now, shared by the distributor app and the staff
 * app (DEC-055 part 3): which products are active and available (with the
 * reason shown when not), ordering rules (minimum and multiple), categories,
 * and the price history with base, route and distributor prices, as the web
 * admin's Products, Categories and Prices (apps/web/src/mocks/catalogue-data.ts
 * and admin-handlers.ts).
 *
 * A distributor's price for a product is the one in force for that
 * distributor, else for their route, else the base price; a new price starts
 * today or later and closes the one before it in the same series. Staff
 * changes here show in the distributor's ordering at once. Until the API exists.
 */
import { create } from 'zustand';
import type { PriceScope } from '@dms/domain';
import { CATEGORIES, PRODUCTS, type DemoCategory, type DemoProduct } from './catalogue';
import { PRICE_SHEET } from './price-sheet';

export interface ProductRules {
  isActive: boolean;
  isAvailable: boolean;
  reasonEn: string | null;
  reasonHi: string | null;
  minOrderQty: number;
  orderMultiple: number;
  nameEn: string;
  nameHi: string | null;
  categoryId: number;
  sortOrder: number;
}

export interface CategoryRow extends DemoCategory {
  isActive: boolean;
  sortOrder: number;
}

export interface PriceRow {
  id: number;
  productId: number;
  scope: PriceScope;
  scopeRefId: number | null;
  /** "LKO-01", "SD10001"; null for base prices. */
  scopeLabel: string | null;
  price: string;
  mrp: string | null;
  retailPrice: string | null;
  purchasePrice: string | null;
  taxRate: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdBy: string;
  createdAt: string;
}

const FY_START = '2026-03-31T18:30:00.000Z';
const PREVIOUS = '2025-09-30T18:30:00.000Z';
const money = (n: number) => n.toFixed(2);

function seedPrices(): PriceRow[] {
  const rows: PriceRow[] = [];
  let id = 1;
  for (const p of PRODUCTS) {
    const s = PRICE_SHEET[p.id];
    if (!s) continue;
    const base = { productId: p.id, scope: 'BASE' as const, scopeRefId: null, scopeLabel: null };
    rows.push({
      id: id++,
      ...base,
      price: money(Number(s.price) * 0.96),
      mrp: s.mrp,
      retailPrice: money(Number(s.retail) * 0.96),
      purchasePrice: null,
      taxRate: p.taxRate,
      effectiveFrom: PREVIOUS,
      effectiveTo: FY_START,
      createdBy: 'Rahul Mishra',
      createdAt: '2025-09-25T06:00:00.000Z',
    });
    rows.push({
      id: id++,
      ...base,
      price: s.price,
      mrp: s.mrp,
      retailPrice: s.retail,
      purchasePrice: s.purchase,
      taxRate: p.taxRate,
      effectiveFrom: FY_START,
      effectiveTo: null,
      createdBy: 'Rahul Mishra',
      createdAt: '2026-03-25T06:00:00.000Z',
    });
  }
  // As the web seed: Lucknow - 01 pays 50 paise more for milk; SD10001 has a negotiated rate.
  for (const productId of [1, 2, 3]) {
    const s = PRICE_SHEET[productId]!;
    rows.push({
      id: id++,
      productId,
      scope: 'ROUTE',
      scopeRefId: 2,
      scopeLabel: 'LKO-01',
      price: money(Number(s.price) + 0.5),
      mrp: s.mrp,
      retailPrice: s.retail,
      purchasePrice: s.purchase,
      taxRate: '0',
      effectiveFrom: FY_START,
      effectiveTo: null,
      createdBy: 'Rahul Mishra',
      createdAt: '2026-03-25T06:00:00.000Z',
    });
  }
  rows.push({
    id,
    productId: 2,
    scope: 'DISTRIBUTOR',
    scopeRefId: 1,
    scopeLabel: 'SD10001',
    price: '71.80',
    mrp: PRICE_SHEET[2]!.mrp,
    retailPrice: PRICE_SHEET[2]!.retail,
    purchasePrice: PRICE_SHEET[2]!.purchase,
    taxRate: '0',
    effectiveFrom: FY_START,
    effectiveTo: null,
    createdBy: 'Anita Singh',
    createdAt: '2026-03-28T06:00:00.000Z',
  });
  return rows;
}

function seedRules(): Record<number, ProductRules> {
  const out: Record<number, ProductRules> = {};
  for (const p of PRODUCTS)
    out[p.id] = {
      isActive: true,
      // As the web seed: cow milk 500 ml is paused this week.
      isAvailable: p.id !== 5,
      reasonEn: p.id === 5 ? 'Supply paused this week' : null,
      reasonHi: p.id === 5 ? 'इस सप्ताह आपूर्ति रुकी है' : null,
      minOrderQty: 1,
      orderMultiple: 1,
      nameEn: p.nameEn,
      nameHi: p.nameHi,
      categoryId: p.categoryId,
      sortOrder: p.sortOrder,
    };
  return out;
}

export type CatalogueError = 'PAST_DATE' | 'DUPLICATE' | 'PRICE' | 'SCOPE' | 'CODE_TAKEN' | 'NAME';

export interface NewProduct {
  sku: string;
  categoryId: number;
  nameEn: string;
  nameHi: string | null;
  packSize: string;
  uom: string;
  packType: string;
  unitsPerCrate: number | null;
  minOrderQty: number;
  orderMultiple: number;
  price: string;
  mrp: string | null;
  taxRate: string;
}

interface CatalogueState {
  /** Products added by staff on the phone, after the generated catalogue. */
  added: DemoProduct[];
  /** Photos staff took or chose on the phone (products.manage), by product. */
  photos: Record<number, string>;
  setPhoto: (productId: number, uri: string | null) => Maybe<void>;
  rules: Record<number, ProductRules>;
  categories: CategoryRow[];
  prices: PriceRow[];
  setRules: (productId: number, patch: Partial<ProductRules>) => Maybe<void>;
  addProduct: (input: NewProduct, who: string) => Maybe<DemoProduct | CatalogueError>;
  addPrice: (
    row: Omit<PriceRow, 'id' | 'effectiveTo' | 'createdAt'>,
  ) => Maybe<PriceRow | CatalogueError>;
  saveCategory: (input: {
    id?: number;
    code: string;
    nameEn: string;
    nameHi: string;
  }) => Maybe<CategoryRow | CatalogueError>;
  setCategoryActive: (id: number, isActive: boolean) => Maybe<void>;
}

/** The demo answers at once; with the API (staff/live-catalogue.ts) the answer comes later. */
type Maybe<T> = T | Promise<T>;

const startOfTodayIst = () => {
  const now = new Date();
  const ist = new Date(now.getTime() + 330 * 60_000);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000;
};

export const useCatalogue = create<CatalogueState>((set, get) => ({
  added: [],
  photos: {},
  setPhoto: (productId, uri) =>
    set((s) => {
      const photos = { ...s.photos };
      if (uri) photos[productId] = uri;
      else delete photos[productId];
      return { photos };
    }),
  rules: seedRules(),
  categories: CATEGORIES.map((c, i) => ({ ...c, isActive: true, sortOrder: i + 1 })),
  prices: seedPrices(),
  setRules: (productId, patch) =>
    set((s) => ({ rules: { ...s.rules, [productId]: { ...s.rules[productId]!, ...patch } } })),
  addProduct: (input, who) => {
    const sku = input.sku.trim().toUpperCase();
    const all = [...PRODUCTS, ...get().added];
    if (!/^[A-Z0-9][A-Z0-9-]{1,29}$/.test(sku) || !input.nameEn.trim() || !input.packSize.trim())
      return 'NAME';
    if (all.some((p) => p.sku === sku)) return 'CODE_TAKEN';
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(input.price) || Number(input.price) <= 0) return 'PRICE';
    const id = Math.max(...all.map((p) => p.id)) + 1;
    const product: DemoProduct = {
      id,
      sku,
      categoryId: input.categoryId,
      nameEn: input.nameEn.trim(),
      nameHi: input.nameHi?.trim() || null,
      packSize: input.packSize.trim(),
      uom: input.uom,
      packType: input.packType.trim() || 'Pouch',
      unitsPerCrate: input.unitsPerCrate,
      sortOrder: id,
      price: Number(input.price).toFixed(2),
      mrp: input.mrp ? Number(input.mrp).toFixed(2) : Number(input.price).toFixed(2),
      taxRate: input.taxRate,
      photo: null,
    };
    const now = new Date().toISOString();
    set((s) => ({
      added: [...s.added, product],
      rules: {
        ...s.rules,
        [id]: {
          isActive: true,
          isAvailable: true,
          reasonEn: null,
          reasonHi: null,
          minOrderQty: input.minOrderQty,
          orderMultiple: input.orderMultiple,
          nameEn: product.nameEn,
          nameHi: product.nameHi,
          categoryId: product.categoryId,
          sortOrder: id,
        },
      },
      // Its base price starts now.
      prices: [
        ...s.prices,
        {
          id: Math.max(0, ...s.prices.map((r) => r.id)) + 1,
          productId: id,
          scope: 'BASE',
          scopeRefId: null,
          scopeLabel: null,
          price: product.price,
          mrp: product.mrp,
          retailPrice: null,
          purchasePrice: null,
          taxRate: product.taxRate,
          effectiveFrom: now,
          effectiveTo: null,
          createdBy: who,
          createdAt: now,
        },
      ],
    }));
    return product;
  },
  addPrice: (row) => {
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(row.price) || Number(row.price) <= 0) return 'PRICE';
    if ((row.scope === 'BASE') !== (row.scopeRefId === null)) return 'SCOPE';
    if (Date.parse(row.effectiveFrom) < startOfTodayIst()) return 'PAST_DATE';
    const prices = get().prices;
    const series = prices.filter(
      (r) =>
        r.productId === row.productId && r.scope === row.scope && r.scopeRefId === row.scopeRefId,
    );
    if (series.some((r) => Date.parse(r.effectiveFrom) === Date.parse(row.effectiveFrom)))
      return 'DUPLICATE';
    const created: PriceRow = {
      ...row,
      id: Math.max(0, ...prices.map((r) => r.id)) + 1,
      effectiveTo: null,
      createdAt: new Date().toISOString(),
    };
    const chain = [...series, created].sort(
      (a, b) => Date.parse(a.effectiveFrom) - Date.parse(b.effectiveFrom),
    );
    const closes = new Map(chain.map((r, i) => [r.id, chain[i + 1]?.effectiveFrom ?? null]));
    set({
      prices: [...prices, created].map((r) =>
        closes.has(r.id) ? { ...r, effectiveTo: closes.get(r.id)! } : r,
      ),
    });
    return created;
  },
  saveCategory: (input) => {
    const code = input.code.trim().toUpperCase().replace(/\s+/g, '_');
    if (!code || !input.nameEn.trim()) return 'NAME';
    const cats = get().categories;
    if (cats.some((c) => c.code === code && c.id !== input.id)) return 'CODE_TAKEN';
    if (input.id) {
      const next = cats.map((c) =>
        c.id === input.id
          ? { ...c, code, nameEn: input.nameEn.trim(), nameHi: input.nameHi.trim() || c.nameHi }
          : c,
      );
      set({ categories: next });
      return next.find((c) => c.id === input.id)!;
    }
    const created: CategoryRow = {
      id: Math.max(0, ...cats.map((c) => c.id)) + 1,
      code,
      nameEn: input.nameEn.trim(),
      nameHi: input.nameHi.trim() || input.nameEn.trim(),
      iconKey: 'other',
      isActive: true,
      sortOrder: cats.length + 1,
    };
    set({ categories: [...cats, created] });
    return created;
  },
  setCategoryActive: (id, isActive) =>
    set((s) => ({ categories: s.categories.map((c) => (c.id === id ? { ...c, isActive } : c)) })),
}));

/** Is a price row in force at this moment? */
export const inForce = (r: PriceRow, at = Date.now()) =>
  Date.parse(r.effectiveFrom) <= at && (r.effectiveTo === null || Date.parse(r.effectiveTo) > at);

/** The price a distributor pays: theirs, else their route's, else the base price. */
export function resolvePrice(
  prices: PriceRow[],
  productId: number,
  who: { distributorId: number | null; routeId: number | null },
  at = Date.now(),
): PriceRow | undefined {
  const live = prices.filter((r) => r.productId === productId && inForce(r, at));
  return (
    live.find((r) => r.scope === 'DISTRIBUTOR' && r.scopeRefId === who.distributorId) ??
    live.find((r) => r.scope === 'ROUTE' && r.scopeRefId === who.routeId) ??
    live.find((r) => r.scope === 'BASE')
  );
}

export type LiveProduct = DemoProduct & ProductRules;

/** The distributor app's view: Govind Kumar (SD10001) on Ayodhya - 01. */
export const ME = { distributorId: 1, routeId: 1 };

function merge(p: DemoProduct, s: CatalogueState): LiveProduct {
  const rules = s.rules[p.id]!;
  const price = resolvePrice(s.prices, p.id, ME);
  return {
    ...p,
    ...rules,
    price: price?.price ?? p.price,
    mrp: price?.mrp ?? p.mrp,
    taxRate: price?.taxRate ?? p.taxRate,
    // A photo staff added on the phone replaces the catalogue's.
    photo: s.photos?.[p.id] ? { uri: s.photos[p.id] } : p.photo,
  };
}

/** One product as it is now (not reactive: for event handlers and price lookups). */
export function liveProduct(id: number): LiveProduct | undefined {
  const state = useCatalogue.getState();
  const p = PRODUCTS.find((x) => x.id === id) ?? state.added.find((x) => x.id === id);
  return p ? merge(p, state) : undefined;
}

/** Every product as it is now, re-rendering when the catalogue changes. */
export function useLiveProducts(): LiveProduct[] {
  const rules = useCatalogue((s) => s.rules);
  const prices = useCatalogue((s) => s.prices);
  const categories = useCatalogue((s) => s.categories);
  const added = useCatalogue((s) => s.added);
  const photos = useCatalogue((s) => s.photos);
  const state = { rules, prices, categories, photos } as CatalogueState;
  return [...PRODUCTS, ...added]
    .map((p) => merge(p, state))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

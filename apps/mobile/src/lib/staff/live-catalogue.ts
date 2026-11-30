/**
 * The catalogue in the staff app with the API: products (active or not),
 * categories and every price row, read from the API; changes go to it.
 *
 *   GET /products, /categories, /prices        what the screens list
 *   PATCH /products/:id/status                  active, available (with the reason)
 *   PATCH /products/:id                         names, category, order rules, sort order
 *   POST /products, POST /products/:id/images   a new product, a photo
 *   POST /prices                                a new price from a date (base, route or distributor)
 *   POST|PATCH /categories                      categories
 *
 * The screens keep reading useCatalogue; with the API it is filled from it.
 */
import { useQuery } from '@tanstack/react-query';
import { isApiError } from '@dms/api-client';
import type { Product } from '@dms/contracts';
import { useSession } from '@/stores/session';
import { catalogueAdmin, LIVE, masters } from '../api';
import { PRODUCTS, type DemoProduct } from '../catalogue';
import {
  useCatalogue,
  type CatalogueError,
  type NewProduct,
  type PriceRow,
  type ProductRules,
} from '../catalogue-live';
import { formFile } from '../pick-document';

/** The API's products, kept for changes (they need the whole product and its version). */
const products = new Map<number, Product>();

async function allPages<T>(
  read: (q: { page: number; pageSize: number }) => Promise<{ data: T[]; meta: { total: number } }>,
) {
  const rows: T[] = [];
  for (let page = 1; ; page++) {
    const p = await read({ page, pageSize: 100 });
    rows.push(...p.data);
    if (rows.length >= p.meta.total || p.data.length === 0) return rows;
  }
}

const rulesOf = (p: Product): ProductRules => ({
  isActive: p.isActive,
  isAvailable: p.isAvailable,
  reasonEn: p.unavailableReasonEn,
  reasonHi: p.unavailableReasonHi,
  minOrderQty: p.minOrderQty,
  orderMultiple: p.orderMultiple,
  nameEn: p.nameEn,
  nameHi: p.nameHi,
  categoryId: p.categoryId,
  sortOrder: p.sortOrder,
});

const asDemo = (p: Product): DemoProduct => ({
  id: p.id,
  sku: p.sku,
  categoryId: p.categoryId,
  nameEn: p.nameEn,
  nameHi: p.nameHi,
  packSize: p.packSize,
  uom: p.uomCode,
  packType: p.packType,
  unitsPerCrate: p.unitsPerCrate,
  sortOrder: p.sortOrder,
  price: p.basePrice ?? '0.00',
  mrp: p.basePrice ?? '0.00',
  taxRate: '0',
  photo: null,
});

export async function loadStaffCatalogue() {
  const [list, cats, prices] = await Promise.all([
    allPages((q) => catalogueAdmin.products(q)),
    masters.categories.list(),
    allPages((q) => catalogueAdmin.prices(q)),
  ]);
  products.clear();
  for (const p of list) products.set(p.id, p);
  useCatalogue.setState({
    rules: Object.fromEntries(list.map((p) => [p.id, rulesOf(p)])),
    added: list.filter((p) => !PRODUCTS.some((x) => x.id === p.id)).map(asDemo),
    categories: cats.map((c) => ({
      id: c.id,
      code: c.code,
      nameEn: c.nameEn,
      nameHi: c.nameHi ?? c.nameEn,
      iconKey: c.iconKey ?? 'other',
      isActive: c.isActive,
      sortOrder: c.sortOrder,
    })),
    prices: prices.map((r): PriceRow => ({
      id: r.id,
      productId: r.productId,
      scope: r.scope,
      scopeRefId: r.scopeRefId,
      scopeLabel: r.scopeLabel,
      price: r.price,
      mrp: r.mrp,
      retailPrice: r.retailPrice,
      purchasePrice: r.purchasePrice,
      taxRate: r.taxRate,
      effectiveFrom: r.effectiveFrom,
      effectiveTo: r.effectiveTo,
      createdBy: r.createdBy,
      createdAt: r.createdAt,
    })),
  });
}

const keepProduct = (p: Product) => {
  products.set(p.id, p);
  useCatalogue.setState((s) => ({ rules: { ...s.rules, [p.id]: rulesOf(p) } }));
};

/** The API's refusal as the screens' error, or its own code. */
const refusal = (err: unknown): CatalogueError =>
  (isApiError(err)
    ? err.code === 'DUPLICATE'
      ? 'DUPLICATE'
      : err.code
    : 'NETWORK') as CatalogueError;

function liveActions() {
  return {
    setRules: async (productId: number, patch: Partial<ProductRules>) => {
      const p = products.get(productId);
      if (!p) return;
      const status: Parameters<typeof catalogueAdmin.setProductStatus>[1] = {};
      if (patch.isActive !== undefined) status.isActive = patch.isActive;
      if (patch.isAvailable !== undefined) {
        status.isAvailable = patch.isAvailable;
        status.unavailableReasonEn = patch.isAvailable ? null : (patch.reasonEn ?? null);
        status.unavailableReasonHi = patch.isAvailable ? null : (patch.reasonHi ?? null);
      }
      if (Object.keys(status).length)
        keepProduct(await catalogueAdmin.setProductStatus(productId, status));
      const details = [
        'minOrderQty',
        'orderMultiple',
        'nameEn',
        'nameHi',
        'categoryId',
        'sortOrder',
      ] as const;
      if (details.some((k) => patch[k] !== undefined)) {
        const now = products.get(productId)!;
        keepProduct(
          await catalogueAdmin.updateProduct(
            productId,
            {
              sku: now.sku,
              nameEn: patch.nameEn ?? now.nameEn,
              nameHi: patch.nameHi ?? now.nameHi,
              categoryId: patch.categoryId ?? now.categoryId,
              descriptionEn: now.descriptionEn,
              descriptionHi: now.descriptionHi,
              packSize: now.packSize,
              uomId: now.uomId,
              packType: now.packType,
              hsnCode: now.hsnCode,
              crateTypeId: now.crateTypeId,
              unitsPerCrate: now.unitsPerCrate,
              litresPerCrate: now.litresPerCrate,
              minOrderQty: patch.minOrderQty ?? now.minOrderQty,
              orderMultiple: patch.orderMultiple ?? now.orderMultiple,
              sortOrder: patch.sortOrder ?? now.sortOrder,
              isActive: now.isActive,
              isAvailable: now.isAvailable,
              unavailableReasonEn: now.unavailableReasonEn,
              unavailableReasonHi: now.unavailableReasonHi,
            },
            now.version,
          ),
        );
      }
    },
    setPhoto: async (productId: number, uri: string | null) => {
      if (!uri) return;
      await catalogueAdmin.uploadProductImage(
        productId,
        formFile({ uri, name: `product-${productId}.jpg`, mimeType: 'image/jpeg', size: 0 }),
      );
      useCatalogue.setState((s) => ({ photos: { ...s.photos, [productId]: uri } }));
    },
    addProduct: async (input: NewProduct) => {
      try {
        const units = await masters.uom.list();
        const uom = units.find((u) => u.code === input.uom) ?? units[0];
        const p = await catalogueAdmin.createProduct({
          sku: input.sku.trim().toUpperCase(),
          nameEn: input.nameEn.trim(),
          nameHi: input.nameHi?.trim() || null,
          categoryId: input.categoryId,
          packSize: input.packSize,
          uomId: uom!.id,
          packType: input.packType,
          unitsPerCrate: input.unitsPerCrate,
          minOrderQty: input.minOrderQty,
          orderMultiple: input.orderMultiple,
        });
        keepProduct(p);
        // Its base price from today, as the form asks.
        await catalogueAdmin.createPrice({
          productId: p.id,
          scope: 'BASE',
          scopeRefId: null,
          price: input.price,
          mrp: input.mrp,
          taxRate: input.taxRate,
          effectiveFrom: new Date().toISOString(),
        });
        await loadStaffCatalogue();
        return asDemo(p);
      } catch (err) {
        return refusal(err);
      }
    },
    addPrice: async (row: Omit<PriceRow, 'id' | 'effectiveTo' | 'createdAt'>) => {
      try {
        await catalogueAdmin.createPrice({
          productId: row.productId,
          scope: row.scope,
          scopeRefId: row.scopeRefId,
          price: row.price,
          mrp: row.mrp,
          retailPrice: row.retailPrice,
          purchasePrice: row.purchasePrice,
          taxRate: row.taxRate,
          effectiveFrom: row.effectiveFrom,
        });
        await loadStaffCatalogue();
        return useCatalogue
          .getState()
          .prices.filter((r) => r.productId === row.productId)
          .sort((a, b) => b.id - a.id)[0]!;
      } catch (err) {
        return refusal(err);
      }
    },
    saveCategory: async (input: { id?: number; code: string; nameEn: string; nameHi: string }) => {
      const body = {
        code: input.code.trim().toUpperCase().replace(/\s+/g, '_'),
        nameEn: input.nameEn.trim(),
        nameHi: input.nameHi.trim() || null,
      };
      try {
        const c = input.id
          ? await masters.categories.update(input.id, body)
          : await masters.categories.create(body);
        await loadStaffCatalogue();
        return useCatalogue.getState().categories.find((x) => x.id === c.id)!;
      } catch (err) {
        return refusal(err);
      }
    },
    setCategoryActive: async (id: number, isActive: boolean) => {
      await masters.categories.setActive(id, isActive);
      useCatalogue.setState((s) => ({
        categories: s.categories.map((c) => (c.id === id ? { ...c, isActive } : c)),
      }));
    },
  };
}

// Only staff screens change the catalogue, so the actions can be the API's whenever it is used.
if (LIVE) useCatalogue.setState(liveActions() as unknown as object);

/** With the API, for staff: the catalogue read from it and kept fresh (every 5 minutes). */
export function useLiveStaffCatalogue() {
  return useQuery({
    queryKey: ['live-staff-catalogue'],
    enabled: LIVE && useSession.getState().session?.kind === 'staff',
    refetchInterval: 300_000,
    queryFn: async () => {
      await loadStaffCatalogue();
      return Date.now();
    },
  });
}

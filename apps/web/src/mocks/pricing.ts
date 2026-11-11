/**
 * Price resolution for the mock API (decision D-06: Distributor, then
 * Route, then Base; within a level the most recently effective row).
 *
 * The price-list version is the time (in seconds) of the latest price change
 * in force: the later of a row's start and its creation. Prices "as of
 * version v" are therefore rebuilt from the rows that existed and had started
 * at that moment, which lets a submission report exactly which prices moved
 * since the client loaded the catalogue (FR-ORD-06).
 */
import type { Product } from '@dms/contracts';
import { resolvePrice, toPaise, type PriceRow } from '@dms/domain';
import type { StoredPrice } from './catalogue-data';

function rowsAt(prices: readonly StoredPrice[], at: number): PriceRow[] {
  return prices
    .filter(
      (p) => Date.parse(p.effectiveFrom) <= at && Date.parse(p.createdAt || p.effectiveFrom) <= at,
    )
    .map((p) => ({
      id: p.id,
      productId: p.productId,
      scope: p.scope,
      scopeRefId: p.scopeRefId,
      pricePaise: toPaise(p.price),
      effectiveFrom: new Date(p.effectiveFrom),
      // Later rows supersede earlier ones by start time, so no end date is needed here.
      effectiveTo: null,
    }));
}

export function priceListVersion(prices: readonly StoredPrice[], now = Date.now()): number {
  let latest = 0;
  for (const p of prices) {
    const from = Date.parse(p.effectiveFrom);
    if (from > now) continue;
    const created = Date.parse(p.createdAt || p.effectiveFrom);
    if (created > now) continue;
    latest = Math.max(latest, from, created);
  }
  return Math.floor(latest / 1000);
}

/** The price row that applies to a distributor in a route at a moment. */
export function resolveFor(
  prices: readonly StoredPrice[],
  productId: number,
  distributorId: number,
  routeId: number,
  at: number,
): StoredPrice | null {
  const row = resolvePrice(rowsAt(prices, at), {
    productId,
    distributorId,
    routeId,
    at: new Date(at),
  });
  return row ? (prices.find((p) => p.id === row.id) ?? null) : null;
}

/** Pack label such as "500 ML". */
export function packLabelOf(product: Product, uomCode: string): string {
  return `${product.packSize} ${uomCode}`.trim();
}

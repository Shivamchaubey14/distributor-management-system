/**
 * Prices (D-06): a price row is for a product at one level, Base, Route or
 * Distributor, from a moment on. Rows are never edited: a new price starts
 * a new row and the one before it ends where it starts (effective_to), so the
 * history stays readable. A distributor's price is the Distributor row, else
 * the Route row, else the Base row, in force at that moment.
 *
 * The price-list version (FR-ORD-06) is the time, in seconds, of the latest
 * price change in force: the later of a row's start and its creation. A
 * price set for a future date therefore comes into force by itself, and a
 * client that loaded the catalogue earlier can tell that prices moved.
 */
import { resolvePrice, toPaise, type PriceScope } from '@dms/domain';
import type { Db } from '../../core/db';
import type { Prisma } from '../../generated/prisma/client';

type Tx = Prisma.TransactionClient | Db;
export type PriceRow = Prisma.ProductPriceGetPayload<object>;

export async function priceListVersion(db: Tx, at = new Date()): Promise<number> {
  const [row] = await db.$queryRaw<{ v: Date | null }[]>`
    SELECT MAX(GREATEST(effective_from, created_at)) AS v
    FROM product_prices
    WHERE effective_from <= ${at} AND created_at <= ${at}`;
  return row?.v ? Math.floor(new Date(row.v).getTime() / 1000) : 0;
}

/** The row in force for one product at one level and scope at a moment. */
export function effectiveRow(
  db: Tx,
  productId: number,
  scope: PriceScope,
  scopeRefId: number | null,
  at = new Date(),
): Promise<PriceRow | null> {
  return db.productPrice.findFirst({
    where: {
      productId,
      scope,
      scopeRefId,
      effectiveFrom: { lte: at },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
    },
    orderBy: { effectiveFrom: 'desc' },
  });
}

/**
 * Add a price row and re-chain its series (product, level, scope) so each row
 * ends where the next starts. Null when a row already starts at that moment.
 */
export async function addPriceRow(
  tx: Prisma.TransactionClient,
  data: Omit<Prisma.ProductPriceUncheckedCreateInput, 'effectiveTo'>,
): Promise<PriceRow | null> {
  const from = new Date(data.effectiveFrom as Date | string);
  const series = {
    productId: data.productId,
    scope: data.scope,
    scopeRefId: data.scopeRefId ?? null,
  };
  if (await tx.productPrice.findFirst({ where: { ...series, effectiveFrom: from } })) return null;
  const created = await tx.productPrice.create({
    data: { ...data, effectiveFrom: from, effectiveTo: null },
  });
  const chain = await tx.productPrice.findMany({
    where: series,
    orderBy: { effectiveFrom: 'asc' },
  });
  for (let i = 0; i < chain.length; i += 1) {
    const end = chain[i + 1]?.effectiveFrom ?? null;
    if ((chain[i]!.effectiveTo?.getTime() ?? null) !== (end?.getTime() ?? null))
      await tx.productPrice.update({ where: { id: chain[i]!.id }, data: { effectiveTo: end } });
  }
  return { ...created, effectiveTo: chain.find((r) => r.id === created.id)?.effectiveTo ?? null };
}

/**
 * The price in force for every product (or the ones given) for a distributor
 * on a route at a moment. Rows created after that moment do not count, as
 * the price-list version rule requires.
 */
export async function resolvedPrices(
  db: Tx,
  distributorId: number,
  routeId: number,
  at = new Date(),
  productIds?: number[],
): Promise<Map<number, PriceRow>> {
  const rows = await db.productPrice.findMany({
    where: {
      ...(productIds ? { productId: { in: productIds } } : {}),
      effectiveFrom: { lte: at },
      createdAt: { lte: at },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
      AND: [
        {
          OR: [
            { scope: 'BASE' },
            { scope: 'ROUTE', scopeRefId: routeId },
            { scope: 'DISTRIBUTOR', scopeRefId: distributorId },
          ],
        },
      ],
    },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out = new Map<number, PriceRow>();
  for (const productId of new Set(rows.map((r) => r.productId))) {
    const hit = resolvePrice(
      rows.map((r) => ({
        id: r.id,
        productId: r.productId,
        scope: r.scope,
        scopeRefId: r.scopeRefId,
        pricePaise: toPaise(r.price.toFixed(2)),
        effectiveFrom: r.effectiveFrom,
        effectiveTo: r.effectiveTo,
      })),
      { productId, distributorId, routeId, at },
    );
    if (hit) out.set(productId, byId.get(hit.id)!);
  }
  return out;
}

export const moneyOf = (d: Prisma.Decimal | null | undefined) => (d == null ? null : d.toFixed(2));
/** GST as the clients show it: "0", "5", "12.5". */
export const taxOf = (d: Prisma.Decimal) => String(Number(d.toFixed(2)));
/** Pack size without trailing zeros: 500.000 → "500", 0.500 → "0.5". */
export const packOf = (d: Prisma.Decimal) => String(Number(d.toFixed(3)));

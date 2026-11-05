import type { PriceScope } from './enums';
import type { Paise } from './money';

export interface PriceRow {
  id: number;
  productId: number;
  scope: PriceScope;
  /** routeId for ROUTE, distributorId for DISTRIBUTOR, null for BASE. */
  scopeRefId: number | null;
  pricePaise: Paise;
  effectiveFrom: Date;
  effectiveTo: Date | null;
}

export interface PriceContext {
  productId: number;
  distributorId: number;
  routeId: number;
  at: Date;
}

function isEffective(row: PriceRow, at: Date): boolean {
  const t = at.getTime();
  return (
    row.effectiveFrom.getTime() <= t && (row.effectiveTo === null || t < row.effectiveTo.getTime())
  );
}

function latestEffective(rows: readonly PriceRow[]): PriceRow | null {
  let best: PriceRow | null = null;
  for (const row of rows) {
    if (best === null || row.effectiveFrom.getTime() > best.effectiveFrom.getTime()) {
      best = row;
    }
  }
  return best;
}

/**
 * Resolves the price a distributor pays for a product at a moment in time.
 * The most specific scope wins: DISTRIBUTOR, then ROUTE, then BASE
 * (decision D-06). Within a scope the most recently effective row wins.
 */
export function resolvePrice(rows: readonly PriceRow[], ctx: PriceContext): PriceRow | null {
  const candidates = rows.filter(
    (row) => row.productId === ctx.productId && isEffective(row, ctx.at),
  );

  const distributorRow = latestEffective(
    candidates.filter((r) => r.scope === 'DISTRIBUTOR' && r.scopeRefId === ctx.distributorId),
  );
  if (distributorRow) return distributorRow;

  const routeRow = latestEffective(
    candidates.filter((r) => r.scope === 'ROUTE' && r.scopeRefId === ctx.routeId),
  );
  if (routeRow) return routeRow;

  return latestEffective(candidates.filter((r) => r.scope === 'BASE'));
}

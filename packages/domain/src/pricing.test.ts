import { describe, expect, it } from 'vitest';
import { resolvePrice, type PriceRow } from './pricing';

const d = (iso: string) => new Date(iso);
let nextId = 1;
const row = (partial: Partial<PriceRow>): PriceRow => ({
  id: nextId++,
  productId: 11,
  scope: 'BASE',
  scopeRefId: null,
  pricePaise: 5400,
  effectiveFrom: d('2025-01-01T00:00:00Z'),
  effectiveTo: null,
  ...partial,
});

const ctx = { productId: 11, distributorId: 7, routeId: 3, at: d('2025-09-01T06:00:00Z') };

describe('resolvePrice', () => {
  const base = row({ pricePaise: 5400 });
  const route = row({ scope: 'ROUTE', scopeRefId: 3, pricePaise: 5300 });
  const otherRoute = row({ scope: 'ROUTE', scopeRefId: 4, pricePaise: 5000 });
  const distributor = row({ scope: 'DISTRIBUTOR', scopeRefId: 7, pricePaise: 5200 });
  const otherDistributor = row({ scope: 'DISTRIBUTOR', scopeRefId: 8, pricePaise: 4000 });

  it('prefers distributor over route over base', () => {
    const rows = [base, route, otherRoute, distributor, otherDistributor];
    expect(resolvePrice(rows, ctx)?.pricePaise).toBe(5200);
    expect(resolvePrice([base, route, otherRoute, otherDistributor], ctx)?.pricePaise).toBe(5300);
    expect(resolvePrice([base, otherRoute, otherDistributor], ctx)?.pricePaise).toBe(5400);
  });

  it('ignores other products', () => {
    expect(resolvePrice([row({ productId: 12 })], ctx)).toBeNull();
  });

  it('respects effective dates', () => {
    const old = row({ pricePaise: 5000, effectiveTo: d('2025-08-01T00:00:00Z') });
    const current = row({ pricePaise: 5400, effectiveFrom: d('2025-08-01T00:00:00Z') });
    const future = row({ pricePaise: 5600, effectiveFrom: d('2025-10-01T00:00:00Z') });
    expect(resolvePrice([old, current, future], ctx)?.pricePaise).toBe(5400);
    expect(
      resolvePrice([old, current, future], { ...ctx, at: d('2025-07-15T00:00:00Z') })?.pricePaise,
    ).toBe(5000);
    expect(
      resolvePrice([old, current, future], { ...ctx, at: d('2025-10-01T00:00:00Z') })?.pricePaise,
    ).toBe(5600);
  });

  it('treats effectiveTo as exclusive', () => {
    const ending = row({ pricePaise: 5000, effectiveTo: ctx.at });
    expect(resolvePrice([ending], ctx)).toBeNull();
  });

  it('falls back to a broader scope when the specific price has expired', () => {
    const expired = row({
      scope: 'DISTRIBUTOR',
      scopeRefId: 7,
      pricePaise: 5100,
      effectiveTo: d('2025-08-01T00:00:00Z'),
    });
    expect(resolvePrice([base, expired], ctx)?.pricePaise).toBe(5400);
  });

  it('picks the latest effective row within a scope', () => {
    const a = row({ pricePaise: 5000, effectiveFrom: d('2025-01-01T00:00:00Z') });
    const b = row({ pricePaise: 5400, effectiveFrom: d('2025-06-01T00:00:00Z') });
    expect(resolvePrice([b, a], ctx)?.pricePaise).toBe(5400);
  });
});

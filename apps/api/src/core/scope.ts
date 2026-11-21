/**
 * Data scope (USER_ROLES.md §2), applied in services so no screen can get
 * around it:
 * 1. a distributor sees only its own records: the distributor id comes from
 *    the session, never from the request;
 * 2. staff with route assignments see only those routes (DEC-048 for
 *    dispatchers);
 * 3. a record outside the scope is "not found" (404), so its existence is
 *    not revealed (NFR-SEC-03).
 */
import type { Principal } from '@dms/contracts';
import { notFound } from './http/errors';

export class Scope {
  constructor(readonly principal: Principal) {}

  get isDistributor(): boolean {
    return this.principal.userType === 'DISTRIBUTOR';
  }

  /** The caller's own distributor (distributor users); null for staff. */
  get distributorId(): number | null {
    return this.isDistributor ? (this.principal.distributor?.id ?? -1) : null;
  }

  /** Staff limited to some routes; null when they see every route. */
  get routeIds(): number[] | null {
    if (this.isDistributor) return null;
    return this.principal.routeIds.length ? this.principal.routeIds : null;
  }

  /**
   * Prisma filter for rows with a distributor and a route (orders, retailers):
   * a distributor's own rows, or a staff member's routes.
   */
  where(fields: { distributor?: string; route?: string } = {}): Record<string, unknown> {
    const d = fields.distributor ?? 'distributorId';
    const r = fields.route ?? 'routeId';
    if (this.isDistributor) return { [d]: this.distributorId };
    const routes = this.routeIds;
    return routes ? { [r]: { in: routes } } : {};
  }

  /** Whether a record with this distributor and route is inside the scope. */
  allows(record: { distributorId: number; routeId?: number | null }): boolean {
    if (this.isDistributor) return record.distributorId === this.distributorId;
    const routes = this.routeIds;
    if (!routes) return true;
    return record.routeId != null && routes.includes(record.routeId);
  }

  /** The record, or 404 when it is missing or outside the scope. */
  check<T extends { distributorId: number; routeId?: number | null }>(
    record: T | null | undefined,
  ): T {
    if (!record || !this.allows(record)) throw notFound();
    return record;
  }
}

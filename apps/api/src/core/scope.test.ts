import { describe, expect, it } from 'vitest';
import type { Principal } from '@dms/contracts';
import { Scope } from './scope';

const base: Principal = {
  userId: 1,
  userType: 'STAFF',
  fullName: 'X',
  mobile: '+919800000001',
  email: null,
  language: 'en',
  roles: [],
  permissions: [],
  distributor: null,
  routeIds: [],
  pages: null,
};
const distributor = (id: number): Principal => ({
  ...base,
  userType: 'DISTRIBUTOR',
  distributor: { id, code: 'SD1', firmName: 'F', status: 'ACTIVE', primaryRoute: null },
});

describe('data scope (USER_ROLES.md §2)', () => {
  it('limits a distributor to its own records, whatever the request says', () => {
    const s = new Scope(distributor(4));
    expect(s.where()).toEqual({ distributorId: 4 });
    expect(s.allows({ distributorId: 4, routeId: 9 })).toBe(true);
    expect(s.allows({ distributorId: 5, routeId: 1 })).toBe(false);
    // Out of scope is "not found", not "forbidden" (NFR-SEC-03).
    expect(() => s.check({ distributorId: 5 })).toThrow(expect.objectContaining({ status: 404 }));
  });

  it('limits staff with route assignments to those routes; none means all', () => {
    const scoped = new Scope({ ...base, routeIds: [1, 3] });
    expect(scoped.where()).toEqual({ routeId: { in: [1, 3] } });
    expect(scoped.where({ route: 'primaryRouteId' })).toEqual({ primaryRouteId: { in: [1, 3] } });
    expect(scoped.allows({ distributorId: 7, routeId: 3 })).toBe(true);
    expect(scoped.allows({ distributorId: 7, routeId: 2 })).toBe(false);
    expect(scoped.allows({ distributorId: 7, routeId: null })).toBe(false);
    const all = new Scope(base);
    expect(all.where()).toEqual({});
    expect(all.allows({ distributorId: 7, routeId: 2 })).toBe(true);
    expect(all.distributorId).toBeNull();
  });

  it('a distributor user without a distributor sees nothing', () => {
    const s = new Scope({ ...base, userType: 'DISTRIBUTOR' });
    expect(s.where()).toEqual({ distributorId: -1 });
    expect(() => s.check(null)).toThrow(expect.objectContaining({ status: 404 }));
  });
});

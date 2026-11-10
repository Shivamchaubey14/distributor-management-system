import { describe, expect, it } from 'vitest';
import { SYSTEM_ROLE_PERMISSIONS } from '@dms/contracts';
import { ADMIN_NAV, visibleGroups } from './navigation';

const paths = (permissions: readonly string[]) =>
  visibleGroups(ADMIN_NAV, permissions).flatMap((g) => g.items.map((i) => i.path));

describe('admin menu', () => {
  it('leaves order windows out for the dispatcher, who only loads and sends (DEC-073)', () => {
    const dispatcher = paths(SYSTEM_ROLE_PERMISSIONS.DISPATCHER);
    expect(dispatcher).toContain('dispatch');
    expect(dispatcher).not.toContain('order-windows');
    expect(paths(SYSTEM_ROLE_PERMISSIONS.OPS_STAFF)).toContain('order-windows');
    expect(paths(SYSTEM_ROLE_PERMISSIONS.ADMIN)).toContain('order-windows');
  });

  it('gives administrators, not dispatchers, the right to change a dispatched order', () => {
    expect(SYSTEM_ROLE_PERMISSIONS.ADMIN).toContain('orders.dispatched.edit');
    expect(SYSTEM_ROLE_PERMISSIONS.SUPER_ADMIN).toContain('orders.dispatched.edit');
    expect(SYSTEM_ROLE_PERMISSIONS.DISPATCHER).not.toContain('orders.dispatched.edit');
  });
});

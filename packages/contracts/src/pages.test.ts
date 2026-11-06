import { describe, expect, it } from 'vitest';
import { ADMIN_PAGES, adminPageOf, permissionsWithPages, userPagesInputSchema } from './pages';
import type { Permission } from './permissions';

describe('sidebar pages for a user (DEC-063)', () => {
  const ops: Permission[] = ['dashboard.admin.view', 'orders.view', 'prices.view', 'crates.view'];

  it('leaves the roles alone when no pages were chosen', () => {
    expect(permissionsWithPages(ops, null)).toEqual(ops);
  });

  it('adds what a ticked page needs and removes the view of an unticked one', () => {
    const result = permissionsWithPages(ops, ['dashboard', 'orders', 'dispatch']);
    expect(result).toContain('orders.dispatch'); // ticked, not in the role
    expect(result).not.toContain('prices.view'); // role had it, page unticked
    expect(result).not.toContain('crates.view');
    expect(result).toContain('dashboard.admin.view');
  });

  it('keeps a permission another ticked page still needs', () => {
    // Demand sheet unticked, but Orders (same permission) ticked.
    expect(permissionsWithPages(ops, ['orders'])).toContain('orders.view');
    expect(permissionsWithPages(ops, ['grn'])).not.toContain('orders.view');
  });

  it('keeps action permissions that no page is about', () => {
    expect(permissionsWithPages(['orders.view', 'orders.confirm'], ['orders'])).toContain(
      'orders.confirm',
    );
  });

  it('finds the page a path belongs to', () => {
    expect(adminPageOf('')).toBe('dashboard');
    expect(adminPageOf('/admin')).toBe('dashboard');
    expect(adminPageOf('orders/12')).toBe('orders');
    expect(adminPageOf('/admin/grn/new')).toBe('grn');
    expect(adminPageOf('masters/routes')).toBe('masters/routes');
    expect(adminPageOf('notifications')).toBeNull();
  });

  it('accepts only known pages', () => {
    expect(userPagesInputSchema.safeParse({ pages: ['orders', 'nope'] }).success).toBe(false);
    expect(userPagesInputSchema.safeParse({ pages: null }).success).toBe(true);
    expect(new Set(ADMIN_PAGES.map((p) => p.key)).size).toBe(ADMIN_PAGES.length);
  });
});

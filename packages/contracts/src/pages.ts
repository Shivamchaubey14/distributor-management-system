import { z } from 'zod';
import type { Permission } from './permissions';

/**
 * Sidebar pages of the admin panel (DEC-063). Each page has its own key so an
 * admin can give a staff user exactly the pages they should see, even where
 * pages share a permission (Orders, Demand sheet and Order windows all need
 * orders.view). `group` is the sidebar section; `permission` is what viewing
 * the page needs. The web sidebar (apps/web/src/app/navigation.ts) must list
 * the same pages, in this order; a test checks it.
 */
export const ADMIN_PAGES = [
  { key: 'dashboard', group: 'overview', permission: 'dashboard.admin.view' },
  { key: 'assistant', group: 'overview', permission: 'assistant.use' },
  { key: 'orders', group: 'operations', permission: 'orders.view' },
  { key: 'demand-sheet', group: 'operations', permission: 'orders.view' },
  { key: 'grn', group: 'operations', permission: 'grn.view' },
  { key: 'stock', group: 'operations', permission: 'stock.view' },
  { key: 'order-windows', group: 'operations', permission: 'orders.view' },
  { key: 'dispatch', group: 'operations', permission: 'orders.dispatch' },
  { key: 'crates', group: 'operations', permission: 'crates.view' },
  { key: 'accounts', group: 'operations', permission: 'accounts.view' },
  { key: 'distributors', group: 'parties', permission: 'distributors.view' },
  { key: 'registrations', group: 'parties', permission: 'distributors.approve' },
  { key: 'retailers', group: 'parties', permission: 'retailers.view' },
  { key: 'products', group: 'catalogue', permission: 'products.view' },
  { key: 'categories', group: 'catalogue', permission: 'categories.manage' },
  { key: 'prices', group: 'catalogue', permission: 'prices.view' },
  { key: 'reports', group: 'insights', permission: 'reports.view' },
  { key: 'masters/upload', group: 'setup', permission: 'masters.manage' },
  { key: 'masters/routes', group: 'setup', permission: 'masters.view' },
  { key: 'masters/delivery-cycles', group: 'setup', permission: 'masters.view' },
  { key: 'masters/holidays', group: 'setup', permission: 'masters.view' },
  { key: 'masters/uom', group: 'setup', permission: 'masters.view' },
  { key: 'masters/crate-types', group: 'setup', permission: 'masters.view' },
  { key: 'masters/document-types', group: 'setup', permission: 'masters.view' },
  { key: 'users', group: 'setup', permission: 'users.view' },
  { key: 'roles', group: 'setup', permission: 'roles.manage' },
  { key: 'settings', group: 'setup', permission: 'settings.manage' },
  { key: 'audit', group: 'setup', permission: 'audit.view' },
  { key: 'system-health', group: 'system', permission: 'monitoring.view' },
] as const satisfies readonly { key: string; group: string; permission: Permission }[];

export type AdminPageKey = (typeof ADMIN_PAGES)[number]['key'];
export const ADMIN_PAGE_KEYS = ADMIN_PAGES.map((p) => p.key) as [AdminPageKey, ...AdminPageKey[]];
export const adminPageKeySchema = z.enum(ADMIN_PAGE_KEYS);

/**
 * DEC-063: the permissions a staff user ends up with when an admin has chosen
 * their sidebar pages. Pages ticked add what viewing them needs, on top of
 * their roles; the view permission of a page left unticked is taken away,
 * unless a ticked page needs it too. With no list (null) the roles decide alone.
 */
export function permissionsWithPages(
  rolePermissions: readonly Permission[],
  pages: readonly string[] | null,
): Permission[] {
  if (pages === null) return [...rolePermissions];
  const ticked = new Set(pages);
  const needed = new Set<Permission>(
    ADMIN_PAGES.filter((p) => ticked.has(p.key)).map((p) => p.permission),
  );
  const removed = new Set<Permission>(
    ADMIN_PAGES.filter((p) => !ticked.has(p.key) && !needed.has(p.permission)).map(
      (p) => p.permission,
    ),
  );
  const result = new Set<Permission>(rolePermissions.filter((p) => !removed.has(p)));
  for (const p of needed) result.add(p);
  return [...result];
}

/** The page a path inside the admin panel belongs to ("orders/12" → "orders"); null outside the sidebar. */
export function adminPageOf(path: string): AdminPageKey | null {
  const clean = path.replace(/^\/?(admin\/?)?/, '').replace(/\/$/, '');
  if (clean === '') return 'dashboard';
  let best: AdminPageKey | null = null;
  for (const p of ADMIN_PAGES) {
    if (p.key === 'dashboard') continue;
    if ((clean === p.key || clean.startsWith(`${p.key}/`)) && (!best || p.key.length > best.length))
      best = p.key;
  }
  return best;
}

/** Body of PUT /users/:id/pages: the pages to show, or null to follow the roles again. */
export const userPagesInputSchema = z.object({
  pages: z.array(adminPageKeySchema).max(ADMIN_PAGES.length).nullable(),
});
export type UserPagesInput = z.infer<typeof userPagesInputSchema>;

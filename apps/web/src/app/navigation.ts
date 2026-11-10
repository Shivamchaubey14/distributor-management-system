import { ICONS } from '@/lib/icons';
import type { IconType } from 'react-icons';
import type { Permission } from '@dms/contracts';

/** Milestone that builds each screen (DEVELOPMENT_ROADMAP.md, Phase 2). */
export type Milestone = '2.3' | '2.4' | '2.5' | '2.6';

export interface NavItem {
  /** Path relative to the shell root. '' is the shell's index page. */
  path: string;
  /** Key in the "nav" namespace. */
  labelKey: string;
  icon: IconType;
  permission: Permission;
  /**
   * Shown only to users who also have this permission: a page the viewing
   * permission alone would show to people it is no use to (DEC-073: order
   * windows are for those who handle incoming orders, not the dispatcher).
   * Only hides the page; the permission itself is not tied to the page.
   */
  alsoNeeds?: Permission;
  milestone: Milestone;
}

export interface NavGroup {
  labelKey: string;
  items: NavItem[];
}

export const ADMIN_NAV: NavGroup[] = [
  {
    labelKey: 'groups.overview',
    items: [
      {
        path: '',
        labelKey: 'dashboard',
        icon: ICONS.dashboard,
        permission: 'dashboard.admin.view',
        milestone: '2.3',
      },
      {
        path: 'assistant',
        labelKey: 'assistant',
        icon: ICONS.assistant,
        permission: 'assistant.use',
        milestone: '2.6',
      },
    ],
  },
  {
    labelKey: 'groups.operations',
    items: [
      {
        path: 'orders',
        labelKey: 'orders',
        icon: ICONS.orders,
        permission: 'orders.view',
        milestone: '2.5',
      },
      {
        path: 'demand-sheet',
        labelKey: 'demandSheet',
        icon: ICONS.demandSheet,
        permission: 'orders.view',
        milestone: '2.5',
      },
      {
        path: 'grn',
        labelKey: 'grn',
        icon: ICONS.grn,
        permission: 'grn.view',
        milestone: '2.4',
      },
      {
        path: 'stock',
        labelKey: 'stock',
        icon: ICONS.stock,
        permission: 'stock.view',
        milestone: '2.4',
      },
      {
        path: 'order-windows',
        labelKey: 'orderWindows',
        icon: ICONS.orderWindows,
        permission: 'orders.view',
        alsoNeeds: 'orders.confirm',
        milestone: '2.4',
      },
      {
        path: 'dispatch',
        labelKey: 'dispatch',
        icon: ICONS.dispatch,
        permission: 'orders.dispatch',
        milestone: '2.4',
      },
      {
        path: 'crates',
        labelKey: 'crates',
        icon: ICONS.crates,
        permission: 'crates.view',
        milestone: '2.5',
      },
      {
        path: 'accounts',
        labelKey: 'accounts',
        icon: ICONS.accounts,
        permission: 'accounts.view',
        milestone: '2.6',
      },
    ],
  },
  {
    labelKey: 'groups.parties',
    items: [
      {
        path: 'distributors',
        labelKey: 'distributors',
        icon: ICONS.distributors,
        permission: 'distributors.view',
        milestone: '2.3',
      },
      {
        path: 'registrations',
        labelKey: 'registrations',
        icon: ICONS.registrations,
        permission: 'distributors.approve',
        milestone: '2.3',
      },
      {
        path: 'retailers',
        labelKey: 'retailers',
        icon: ICONS.retailers,
        permission: 'retailers.view',
        milestone: '2.3',
      },
    ],
  },
  {
    labelKey: 'groups.catalogue',
    items: [
      {
        path: 'products',
        labelKey: 'products',
        icon: ICONS.products,
        permission: 'products.view',
        milestone: '2.3',
      },
      {
        path: 'categories',
        labelKey: 'categories',
        icon: ICONS.categories,
        permission: 'categories.manage',
        milestone: '2.3',
      },
      {
        path: 'prices',
        labelKey: 'prices',
        icon: ICONS.prices,
        permission: 'prices.view',
        milestone: '2.3',
      },
    ],
  },
  {
    labelKey: 'groups.insights',
    items: [
      {
        path: 'reports',
        labelKey: 'reports',
        icon: ICONS.reports,
        permission: 'reports.view',
        milestone: '2.6',
      },
    ],
  },
  {
    labelKey: 'groups.setup',
    items: [
      {
        path: 'masters/upload',
        labelKey: 'uploadMasters',
        icon: ICONS.upload,
        permission: 'masters.manage',
        milestone: '2.3',
      },
      {
        path: 'masters/routes',
        labelKey: 'routes',
        icon: ICONS.routes,
        permission: 'masters.view',
        milestone: '2.3',
      },
      {
        path: 'masters/delivery-cycles',
        labelKey: 'deliveryCycles',
        icon: ICONS.deliveryCycles,
        permission: 'masters.view',
        milestone: '2.3',
      },
      {
        path: 'masters/holidays',
        labelKey: 'holidays',
        icon: ICONS.holidays,
        permission: 'masters.view',
        milestone: '2.3',
      },
      {
        path: 'masters/uom',
        labelKey: 'uom',
        icon: ICONS.uom,
        permission: 'masters.view',
        milestone: '2.3',
      },
      {
        path: 'masters/crate-types',
        labelKey: 'crateTypes',
        icon: ICONS.crateTypes,
        permission: 'masters.view',
        milestone: '2.3',
      },
      {
        path: 'masters/document-types',
        labelKey: 'documentTypes',
        icon: ICONS.documentTypes,
        permission: 'masters.view',
        milestone: '2.3',
      },
      {
        path: 'users',
        labelKey: 'users',
        icon: ICONS.users,
        permission: 'users.view',
        milestone: '2.3',
      },
      {
        path: 'roles',
        labelKey: 'roles',
        icon: ICONS.roles,
        permission: 'roles.manage',
        milestone: '2.3',
      },
      {
        path: 'settings',
        labelKey: 'settings',
        icon: ICONS.settings,
        permission: 'settings.manage',
        milestone: '2.3',
      },
      {
        path: 'audit',
        labelKey: 'auditLog',
        icon: ICONS.auditLog,
        permission: 'audit.view',
        milestone: '2.3',
      },
    ],
  },
  {
    labelKey: 'groups.system',
    items: [
      {
        path: 'system-health',
        labelKey: 'systemHealth',
        icon: ICONS.systemHealth,
        permission: 'monitoring.view',
        milestone: '2.3',
      },
    ],
  },
];

/** Bottom tabs on phones, top navigation on wider screens (ARCHITECTURE.md §8). */
export const DISTRIBUTOR_NAV: NavItem[] = [
  {
    path: '',
    labelKey: 'home',
    icon: ICONS.home,
    permission: 'dashboard.distributor.view',
    milestone: '2.5',
  },
  {
    path: 'orders',
    labelKey: 'orders',
    icon: ICONS.orders,
    permission: 'orders.view',
    milestone: '2.5',
  },
  {
    path: 'retailers',
    labelKey: 'retailers',
    icon: ICONS.retailers,
    permission: 'retailers.view',
    milestone: '2.5',
  },
  {
    path: 'reports',
    labelKey: 'reports',
    icon: ICONS.reports,
    permission: 'reports.view',
    milestone: '2.6',
  },
  {
    path: 'more',
    labelKey: 'more',
    icon: ICONS.more,
    permission: 'profile.view',
    milestone: '2.5',
  },
];

/** Distributor screens reached from buttons rather than tabs. */
export const DISTRIBUTOR_EXTRA: NavItem[] = [
  {
    // DEC-074: the distributor's own assistant.
    path: 'assistant',
    labelKey: 'assistant',
    icon: ICONS.assistant,
    permission: 'assistant.use',
    milestone: '2.5',
  },
  {
    path: 'retailer-prices',
    labelKey: 'retailerPrices',
    icon: ICONS.prices,
    permission: 'products.view',
    milestone: '2.5',
  },
  {
    path: 'orders/new',
    labelKey: 'newOrder',
    icon: ICONS.newOrder,
    permission: 'orders.create',
    milestone: '2.5',
  },
  {
    path: 'crates',
    labelKey: 'crates',
    icon: ICONS.crates,
    permission: 'crates.view',
    milestone: '2.5',
  },
  {
    path: 'account',
    labelKey: 'myAccount',
    icon: ICONS.myAccount,
    permission: 'accounts.view',
    milestone: '2.6',
  },
  {
    path: 'notifications',
    labelKey: 'notifications',
    icon: ICONS.notifications,
    permission: 'notifications.view',
    milestone: '2.5',
  },
];

/** The admin page key of a sidebar item (DEC-063): its path, or "dashboard" for the index. */
export const pageKeyOf = (item: NavItem): string => item.path || 'dashboard';

/**
 * Sidebar sections and pages a user sees: those their permissions allow and,
 * when an admin chose their pages (DEC-063), only those pages.
 */
export function visibleGroups(
  groups: NavGroup[],
  permissions: readonly string[],
  pages: readonly string[] | null = null,
): NavGroup[] {
  return groups
    .map((g) => ({
      ...g,
      items: g.items.filter(
        (i) =>
          permissions.includes(i.permission) &&
          (!i.alsoNeeds || permissions.includes(i.alsoNeeds)) &&
          (!pages || pages.includes(pageKeyOf(i))),
      ),
    }))
    .filter((g) => g.items.length > 0);
}

/** Where a staff user starts: the dashboard, or their first page when it is not theirs (DEC-063). */
export function firstAdminPath(permissions: readonly string[], pages: readonly string[] | null) {
  const first = visibleGroups(ADMIN_NAV, permissions, pages)[0]?.items[0];
  return first?.path ? `/admin/${first.path}` : '/admin';
}

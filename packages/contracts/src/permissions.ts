/**
 * Permission catalogue (docs/USER_ROLES.md §3). Permissions are code, roles are
 * data: a new custom role needs no release, a new permission always ships with
 * the code that enforces it.
 */
export const PERMISSIONS = [
  'dashboard.distributor.view',
  'dashboard.admin.view',
  'distributors.view',
  'distributors.create',
  'distributors.update',
  'distributors.approve',
  'distributors.status',
  'distributors.routes.assign',
  'distributors.documents.verify',
  'distributors.bank.verify',
  'distributors.bank.reveal',
  'profile.view',
  'profile.update',
  'profile.bank.manage',
  'profile.documents.manage',
  'retailers.view',
  'retailers.create',
  'retailers.update',
  'retailers.status',
  'retailers.reassign',
  'products.view',
  'products.manage',
  'categories.manage',
  'prices.view',
  'prices.manage',
  'orders.view',
  'orders.create',
  'orders.update',
  'orders.cancel',
  'orders.confirm',
  'orders.reject',
  'orders.fulfil',
  'orders.dispatch',
  /** DEC-073: change an order once it is dispatched (quantities, vehicles, signatures); admins only. */
  'orders.dispatched.edit',
  'orders.override',
  'crates.view',
  'crates.create',
  'crates.cancel',
  'crates.verify',
  'crates.dairy',
  'crates.adjust',
  'grn.view',
  'grn.create',
  'grn.cancel',
  'stock.view',
  'stock.adjust',
  'accounts.view',
  'accounts.payments.record',
  'reports.view',
  'reports.export',
  'notifications.view',
  'announcements.send',
  'masters.view',
  'masters.manage',
  'users.view',
  'users.manage',
  'roles.manage',
  'settings.manage',
  'audit.view',
  'audit.export',
  /** DEC-070: the system health dashboard and its alerts (every part of the system up or down, errors). */
  'monitoring.view',
  /** DEC-066: ask the AI assistant; it can only do what the user's other permissions allow. */
  'assistant.use',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const SYSTEM_ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'OPS_STAFF',
  'REPORTING',
  'DISPATCHER',
  'DISTRIBUTOR',
] as const;
export type SystemRole = (typeof SYSTEM_ROLES)[number];

const ALL: readonly Permission[] = PERMISSIONS;

const ADMIN_EXCLUDED: readonly Permission[] = ['roles.manage', 'settings.manage', 'audit.export'];
const SELF_SERVICE: readonly Permission[] = [
  'dashboard.distributor.view',
  'profile.view',
  'profile.update',
  'profile.bank.manage',
  'profile.documents.manage',
];

/**
 * Seeded permission sets for system roles. "Own scope" and "assigned
 * routes" restrictions are applied by the API's scoped repositories, not
 * by the permission list.
 */
export const SYSTEM_ROLE_PERMISSIONS: Record<SystemRole, readonly Permission[]> = {
  SUPER_ADMIN: ALL.filter((p) => !SELF_SERVICE.includes(p)),
  ADMIN: ALL.filter((p) => !SELF_SERVICE.includes(p) && !ADMIN_EXCLUDED.includes(p)),
  OPS_STAFF: [
    'dashboard.admin.view',
    'assistant.use',
    'distributors.view',
    'retailers.view',
    'retailers.create',
    'retailers.update',
    'retailers.status',
    'products.view',
    'prices.view',
    'orders.view',
    'orders.confirm',
    'orders.reject',
    'orders.fulfil',
    'orders.override',
    'crates.view',
    'crates.create',
    'crates.verify',
    'crates.dairy',
    'grn.view',
    'stock.view',
    'accounts.view',
    'reports.view',
    'reports.export',
    'notifications.view',
    'masters.view',
  ],
  /** Loads and sends the demand route by route, changing quantities when needed (DEC-048). */
  DISPATCHER: [
    'dashboard.admin.view',
    'distributors.view',
    'products.view',
    'orders.view',
    'orders.dispatch',
    'crates.view',
    'crates.dairy',
    // The dispatcher records what arrives from the supplier (GRN) and sees the stock.
    'grn.view',
    'grn.create',
    'stock.view',
    'notifications.view',
    'masters.view',
  ],
  REPORTING: [
    'dashboard.admin.view',
    'assistant.use',
    'distributors.view',
    'retailers.view',
    'products.view',
    'prices.view',
    'orders.view',
    'crates.view',
    'grn.view',
    'stock.view',
    'accounts.view',
    'reports.view',
    'reports.export',
    'notifications.view',
    'masters.view',
  ],
  DISTRIBUTOR: [
    ...SELF_SERVICE,
    // DEC-074: the distributor's own assistant (their orders, account, slips; pay; place, change, cancel).
    'assistant.use',
    'retailers.view',
    'retailers.create',
    'retailers.update',
    'retailers.status',
    'products.view',
    'orders.view',
    'orders.create',
    'orders.update',
    'orders.cancel',
    'crates.view',
    'crates.create',
    'crates.cancel',
    'accounts.view',
    'reports.view',
    'reports.export',
    'notifications.view',
  ],
};

export function hasPermission(granted: readonly string[], required: Permission): boolean {
  return granted.includes(required);
}

/** Permission catalogue grouped by module, in the order of USER_ROLES.md §3 (for the role editor). */
export const PERMISSION_GROUPS: { module: string; permissions: readonly Permission[] }[] = [
  { module: 'dashboard', permissions: ['dashboard.distributor.view', 'dashboard.admin.view'] },
  { module: 'assistant', permissions: ['assistant.use'] },
  {
    module: 'distributors',
    permissions: PERMISSIONS.filter((p) => p.startsWith('distributors.')),
  },
  { module: 'profile', permissions: PERMISSIONS.filter((p) => p.startsWith('profile.')) },
  { module: 'retailers', permissions: PERMISSIONS.filter((p) => p.startsWith('retailers.')) },
  {
    module: 'products',
    permissions: [
      'products.view',
      'products.manage',
      'categories.manage',
      'prices.view',
      'prices.manage',
    ],
  },
  { module: 'orders', permissions: PERMISSIONS.filter((p) => p.startsWith('orders.')) },
  { module: 'crates', permissions: PERMISSIONS.filter((p) => p.startsWith('crates.')) },
  {
    module: 'stock',
    permissions: PERMISSIONS.filter((p) => p.startsWith('grn.') || p.startsWith('stock.')),
  },
  { module: 'accounts', permissions: PERMISSIONS.filter((p) => p.startsWith('accounts.')) },
  { module: 'reports', permissions: PERMISSIONS.filter((p) => p.startsWith('reports.')) },
  { module: 'notifications', permissions: ['notifications.view', 'announcements.send'] },
  { module: 'masters', permissions: ['masters.view', 'masters.manage'] },
  {
    module: 'administration',
    permissions: [
      'users.view',
      'users.manage',
      'roles.manage',
      'settings.manage',
      'audit.view',
      'audit.export',
      'monitoring.view',
    ],
  },
];

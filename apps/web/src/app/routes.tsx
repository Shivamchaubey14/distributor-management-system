import { Outlet, type RouteObject } from 'react-router';
import { adminPageOf, type Permission } from '@dms/contracts';
import { PlannedPage, NotFoundPage } from '@/features/system/SystemPages';
import { PublicOnly, RequirePermission, RequireSession } from './guards';
import {
  ADMIN_NAV,
  DISTRIBUTOR_EXTRA,
  DISTRIBUTOR_NAV,
  pageKeyOf,
  type NavItem,
} from './navigation';
import { RootRedirect } from './RootRedirect';
import { RouteError } from './RouteError';

type Loader = () => Promise<{ Component: React.ComponentType }>;

/** Admin screens that are built; everything else in the menu is still planned. */
const ADMIN_PAGES: Record<string, Loader> = {
  '': async () => ({
    Component: (await import('@/features/dashboard/AdminDashboardPage')).AdminDashboardPage,
  }),
  assistant: async () => ({
    Component: (await import('@/features/assistant/AssistantPage')).AssistantPage,
  }),
  products: async () => ({
    Component: (await import('@/features/catalogue/ProductsPage')).ProductsPage,
  }),
  categories: async () => ({
    Component: (await import('@/features/masters/MasterPages')).CategoriesPage,
  }),
  prices: async () => ({
    Component: (await import('@/features/catalogue/PricesPage')).PricesPage,
  }),
  grn: async () => ({
    Component: (await import('@/features/stock/GrnListPage')).GrnListPage,
  }),
  stock: async () => ({
    Component: (await import('@/features/stock/StockPage')).StockPage,
  }),
  'order-windows': async () => ({
    Component: (await import('@/features/orders/OrderWindowsPage')).OrderWindowsPage,
  }),
  dispatch: async () => ({
    Component: (await import('@/features/orders/DispatchPage')).DispatchPage,
  }),
  'masters/upload': async () => ({
    Component: (await import('@/features/masters/UploadMastersPage')).UploadMastersPage,
  }),
  'masters/routes': async () => ({
    Component: (await import('@/features/masters/MasterPages')).RoutesPage,
  }),
  'masters/delivery-cycles': async () => ({
    Component: (await import('@/features/masters/MasterPages')).DeliveryCyclesPage,
  }),
  'masters/holidays': async () => ({
    Component: (await import('@/features/masters/HolidaysPage')).HolidaysPage,
  }),
  'masters/uom': async () => ({
    Component: (await import('@/features/masters/MasterPages')).UomPage,
  }),
  'masters/crate-types': async () => ({
    Component: (await import('@/features/masters/MasterPages')).CrateTypesPage,
  }),
  'masters/document-types': async () => ({
    Component: (await import('@/features/masters/MasterPages')).DocumentTypesPage,
  }),
  distributors: async () => ({
    Component: (await import('@/features/parties/DistributorsPage')).DistributorsPage,
  }),
  registrations: async () => ({
    Component: (await import('@/features/parties/RegistrationsPage')).RegistrationsPage,
  }),
  retailers: async () => ({
    Component: (await import('@/features/parties/RetailersPage')).RetailersPage,
  }),
  users: async () => ({
    Component: (await import('@/features/administration/UsersPage')).UsersPage,
  }),
  roles: async () => ({
    Component: (await import('@/features/administration/RolesPage')).RolesPage,
  }),
  settings: async () => ({
    Component: (await import('@/features/administration/SettingsPage')).SettingsPage,
  }),
  audit: async () => ({
    Component: (await import('@/features/administration/AuditLogPage')).AuditLogPage,
  }),
  'system-health': async () => ({
    Component: (await import('@/features/monitoring/SystemHealthPage')).SystemHealthPage,
  }),
  orders: async () => ({
    Component: (await import('@/features/orders/AdminOrdersPage')).AdminOrdersPage,
  }),
  crates: async () => ({
    Component: (await import('@/features/crates/AdminCratesPage')).AdminCratesPage,
  }),
  notifications: async () => ({
    Component: (await import('@/features/notifications/NotificationsPage')).NotificationsPage,
  }),
  reports: async () => ({
    Component: (await import('@/features/reports/ReportsPage')).ReportsPage,
  }),
  accounts: async () => ({
    Component: (await import('@/features/accounts/AccountPages')).AdminAccountsPage,
  }),
  'demand-sheet': async () => ({
    Component: (await import('@/features/orders/DemandSheetPage')).DemandSheetPage,
  }),
};

/** Detail and form screens reached from lists rather than the menu. */
const ADMIN_SUBPAGES: { path: string; permission: Permission; load: Loader }[] = [
  {
    path: 'grn/new',
    permission: 'grn.create',
    load: async () => ({
      Component: (await import('@/features/stock/GrnFormPage')).GrnFormPage,
    }),
  },
  {
    path: 'grn/:id',
    permission: 'grn.view',
    load: async () => ({
      Component: (await import('@/features/stock/GrnDetailPage')).GrnDetailPage,
    }),
  },
  {
    path: 'grn/:id/edit',
    permission: 'grn.create',
    load: async () => ({
      Component: (await import('@/features/stock/GrnFormPage')).GrnFormPage,
    }),
  },
  {
    path: 'orders/:id',
    permission: 'orders.view',
    load: async () => ({
      Component: (await import('@/features/orders/AdminOrderDetailPage')).AdminOrderDetailPage,
    }),
  },
  {
    path: 'accounts/:id',
    permission: 'accounts.view',
    load: async () => ({
      Component: (await import('@/features/accounts/AccountPages')).AdminAccountDetailPage,
    }),
  },
  {
    path: 'distributors/new',
    permission: 'distributors.create',
    load: async () => ({
      Component: (await import('@/features/parties/DistributorFormPage')).DistributorFormPage,
    }),
  },
  {
    path: 'distributors/:id',
    permission: 'distributors.view',
    load: async () => ({
      Component: (await import('@/features/parties/DistributorDetailPage')).DistributorDetailPage,
    }),
  },
  {
    path: 'distributors/:id/edit',
    permission: 'distributors.update',
    load: async () => ({
      Component: (await import('@/features/parties/DistributorFormPage')).DistributorFormPage,
    }),
  },
  {
    path: 'retailers/:id',
    permission: 'retailers.view',
    load: async () => ({
      Component: (await import('@/features/parties/RetailerDetailPage')).RetailerDetailPage,
    }),
  },
  {
    path: 'products/:id',
    permission: 'products.view',
    load: async () => ({
      Component: (await import('@/features/catalogue/ProductFormPage')).ProductFormPage,
    }),
  },
];

function subRoute({ path, permission, load }: (typeof ADMIN_SUBPAGES)[number]): RouteObject {
  return {
    path,
    lazy: async () => {
      const { Component } = await load();
      return {
        element: (
          <RequirePermission permission={permission} page={adminPageOf(path)}>
            <Component />
          </RequirePermission>
        ),
      };
    },
  };
}

function adminRoute(item: NavItem): RouteObject {
  const load = ADMIN_PAGES[item.path];
  if (!load) return plannedRoute(item);
  const lazy = async () => {
    const { Component } = await load();
    return {
      element: (
        <RequirePermission permission={item.permission} page={pageKeyOf(item)}>
          {item.alsoNeeds ? (
            <RequirePermission permission={item.alsoNeeds}>
              <Component />
            </RequirePermission>
          ) : (
            <Component />
          )}
        </RequirePermission>
      ),
    };
  };
  return item.path === '' ? { index: true, lazy } : { path: item.path, lazy };
}

/** Distributor portal screens that are built. */
const PORTAL_PAGES: Record<string, Loader> = {
  assistant: async () => ({
    Component: (await import('@/features/assistant/AssistantPage')).AssistantPage,
  }),
  '': async () => ({
    Component: (await import('@/features/portal/HomePage')).HomePage,
  }),
  orders: async () => ({
    Component: (await import('@/features/portal/PortalOrderPages')).PortalOrdersPage,
  }),
  retailers: async () => ({
    Component: (await import('@/features/parties/RetailersPage')).PortalRetailersPage,
  }),
  crates: async () => ({
    Component: (await import('@/features/crates/PortalCratesPage')).PortalCratesPage,
  }),
  notifications: async () => ({
    Component: (await import('@/features/notifications/NotificationsPage')).NotificationsPage,
  }),
  reports: async () => ({
    Component: (await import('@/features/reports/ReportsPage')).ReportsPage,
  }),
  more: async () => ({
    Component: (await import('@/features/portal/MorePage')).MorePage,
  }),
  account: async () => ({
    Component: (await import('@/features/accounts/AccountPages')).PortalAccountPage,
  }),
  'orders/new': async () => ({
    Component: (await import('@/features/portal/OrderingPage')).OrderingPage,
  }),
  'retailer-prices': async () => ({
    Component: (await import('@/features/portal/RetailerPricesPage')).RetailerPricesPage,
  }),
};

const PORTAL_SUBPAGES: { path: string; permission: Permission; load: Loader }[] = [
  {
    path: 'retailers/:id',
    permission: 'retailers.view',
    load: async () => ({
      Component: (await import('@/features/parties/RetailerDetailPage')).RetailerDetailPage,
    }),
  },
  {
    path: 'orders/:id',
    permission: 'orders.view',
    load: async () => ({
      Component: (await import('@/features/portal/PortalOrderPages')).PortalOrderDetailPage,
    }),
  },
  {
    path: 'orders/:id/edit',
    permission: 'orders.update',
    load: async () => ({
      Component: (await import('@/features/portal/OrderingPage')).OrderingPage,
    }),
  },
  {
    path: 'orders/:id/placed',
    permission: 'orders.view',
    load: async () => ({
      Component: (await import('@/features/portal/PortalOrderPages')).OrderPlacedPage,
    }),
  },
];

function pageRoute(pages: Record<string, Loader>) {
  return (item: NavItem): RouteObject => {
    const load = pages[item.path];
    if (!load) return plannedRoute(item);
    const lazy = async () => {
      const { Component } = await load();
      return {
        element: (
          <RequirePermission permission={item.permission}>
            <Component />
          </RequirePermission>
        ),
      };
    };
    return item.path === '' ? { index: true, lazy } : { path: item.path, lazy };
  };
}

function plannedRoute(item: NavItem): RouteObject {
  const element = (
    <RequirePermission permission={item.permission}>
      <PlannedPage titleKey={item.labelKey} milestone={item.milestone} />
    </RequirePermission>
  );
  return item.path === '' ? { index: true, element } : { path: item.path, element };
}

/**
 * Route table. Pages load lazily so each shell only downloads what it needs.
 * Screens not yet built render PlannedPage, which says which milestone builds
 * them, so every menu entry is navigable without fake data.
 */
export const routes: RouteObject[] = [
  {
    element: <Outlet />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <RootRedirect /> },
      {
        lazy: async () => {
          const { AuthLayout } = await import('@/features/auth/AuthLayout');
          return {
            element: (
              <PublicOnly>
                <AuthLayout />
              </PublicOnly>
            ),
          };
        },
        children: [
          {
            path: 'login',
            lazy: async () => ({
              Component: (await import('@/features/auth/LoginPage')).LoginPage,
            }),
          },
          {
            path: 'login/otp',
            lazy: async () => ({ Component: (await import('@/features/auth/OtpPage')).OtpPage }),
          },
          {
            path: 'login/2fa',
            lazy: async () => ({
              Component: (await import('@/features/auth/OtpPage')).TwoFactorPage,
            }),
          },
          {
            path: 'login/forgot',
            lazy: async () => ({
              Component: (await import('@/features/auth/LoginPage')).ForgotPasswordPage,
            }),
          },
          {
            path: 'register/start',
            lazy: async () => ({
              Component: (await import('@/features/auth/LoginPage')).RegisterStartPage,
            }),
          },
          {
            path: 'register',
            lazy: async () => ({
              Component: (await import('@/features/auth/RegisterPage')).RegisterPage,
            }),
          },
        ],
      },
      {
        path: 'application',
        lazy: async () => {
          const { AuthLayout } = await import('@/features/auth/AuthLayout');
          return {
            element: (
              <RequireSession userType="APPLICANT">
                <AuthLayout />
              </RequireSession>
            ),
          };
        },
        children: [
          {
            index: true,
            lazy: async () => ({
              Component: (await import('@/features/auth/ApplicationPage')).ApplicationPage,
            }),
          },
        ],
      },
      {
        path: 'admin',
        lazy: async () => {
          const { AdminShell } = await import('./AdminShell');
          return {
            element: (
              <RequireSession userType="STAFF">
                <AdminShell />
              </RequireSession>
            ),
          };
        },
        children: [
          ...ADMIN_NAV.flatMap((g) => g.items).map(adminRoute),
          ...ADMIN_SUBPAGES.map(subRoute),
          adminRoute({
            path: 'notifications',
            labelKey: 'notifications',
            icon: DISTRIBUTOR_EXTRA.find((i) => i.path === 'notifications')!.icon,
            permission: 'notifications.view',
            milestone: '2.5',
          }),
          { path: '*', element: <NotFoundPage /> },
        ],
      },
      {
        path: 'app',
        lazy: async () => {
          const { DistributorShell } = await import('./DistributorShell');
          return {
            element: (
              <RequireSession userType="DISTRIBUTOR">
                <DistributorShell />
              </RequireSession>
            ),
          };
        },
        children: [
          ...[...DISTRIBUTOR_NAV, ...DISTRIBUTOR_EXTRA].map(pageRoute(PORTAL_PAGES)),
          ...PORTAL_SUBPAGES.map(subRoute),
          { path: '*', element: <NotFoundPage /> },
        ],
      },
      // Inline condition so production builds drop the review page entirely.
      ...(import.meta.env.DEV || import.meta.env.VITE_API_MOCKS === 'true'
        ? [
            {
              path: 'dev/components',
              lazy: async () => ({
                Component: (await import('@/features/showcase/ShowcasePage')).ShowcasePage,
              }),
            },
          ]
        : []),
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

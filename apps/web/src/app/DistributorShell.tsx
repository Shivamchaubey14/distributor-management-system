import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useQuery } from '@tanstack/react-query';
import { TbMenu2 as Menu, TbPlus as Plus, TbX as X } from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import type { Permission } from '@dms/contracts';
import { LanguageSwitch } from '@/components/common/language-switch';
import { Button } from '@/components/ui/button';
import { notifications } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useAuth } from '@/stores/auth';
import { ICONS } from '@/lib/icons';
import { DISTRIBUTOR_NAV } from './navigation';
import { BrandMark, NotificationsButton, UserMenu } from './shell-parts';
import { RouteTransition } from '@/components/common/motion';
import { usePanelRef } from '@/components/ui/overlays';

const target = (path: string) => (path ? `/app/${path}` : '/app');

interface SideItem {
  path: string;
  labelKey: string;
  icon: IconType;
  permission: Permission;
  /** Shows the unread count next to the label. */
  badge?: 'unread';
}

/** Side menu groups for the portal on wider screens. */
const SIDE_GROUPS: { labelKey: string; items: SideItem[] }[] = [
  {
    labelKey: 'groups.ordering',
    items: [
      { path: '', labelKey: 'home', icon: ICONS.home, permission: 'orders.view' },
      { path: 'orders', labelKey: 'orders', icon: ICONS.orders, permission: 'orders.view' },
    ],
  },
  {
    labelKey: 'groups.business',
    items: [
      {
        path: 'retailers',
        labelKey: 'retailers',
        icon: ICONS.retailers,
        permission: 'retailers.view',
      },
      {
        path: 'retailer-prices',
        labelKey: 'retailerPrices',
        icon: ICONS.prices,
        permission: 'products.view',
      },
      { path: 'crates', labelKey: 'crates', icon: ICONS.crates, permission: 'crates.view' },
      {
        path: 'account',
        labelKey: 'myAccount',
        icon: ICONS.myAccount,
        permission: 'accounts.view',
      },
      { path: 'reports', labelKey: 'reports', icon: ICONS.reports, permission: 'reports.view' },
    ],
  },
  {
    labelKey: 'groups.account',
    items: [
      {
        path: 'notifications',
        labelKey: 'notifications',
        icon: ICONS.notifications,
        permission: 'notifications.view',
        badge: 'unread',
      },
      { path: 'more', labelKey: 'more', icon: ICONS.more, permission: 'profile.view' },
    ],
  },
];

function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation('nav');
  const permissions = useAuth((s) => s.principal?.permissions ?? []);
  const unread = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: ({ signal }) => notifications.unreadCount(signal),
    refetchInterval: 60_000,
  });
  const count = unread.data?.count ?? 0;

  return (
    <nav aria-label={t('portal')} className="flex flex-1 flex-col gap-6 px-4 py-5">
      {SIDE_GROUPS.map((group) => {
        const items = group.items.filter((i) => permissions.includes(i.permission));
        if (items.length === 0) return null;
        return (
          <div key={group.labelKey}>
            <p className="flex items-center gap-2 px-3 pb-2 text-xs font-extrabold uppercase tracking-[0.08em] text-primary-text before:h-3.5 before:w-1 before:rounded-full before:bg-brand before:content-['']">
              {t(group.labelKey)}
            </p>
            <ul className="flex flex-col gap-0.5">
              {items.map((item) => (
                <li key={item.path}>
                  <NavLink
                    to={target(item.path)}
                    end={item.path === ''}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        'relative flex h-10 items-center gap-3 rounded-md px-3 text-sm font-semibold transition-colors',
                        isActive
                          ? "bg-sidebar-active font-bold text-text [&>svg]:text-sidebar-active-icon before:absolute before:-left-4 before:inset-y-2 before:w-[3px] before:rounded-r-[3px] before:bg-sidebar-indicator before:content-['']"
                          : 'text-sidebar-text hover:bg-sidebar-raised hover:text-text [&>svg]:text-sidebar-text',
                      )
                    }
                  >
                    <item.icon className="size-[18px] shrink-0" aria-hidden />
                    <span className="flex-1">{t(item.labelKey)}</span>
                    {item.badge === 'unread' && count > 0 ? (
                      <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-danger-text px-1.5 text-[0.6875rem] font-bold text-text-on-primary tabular">
                        {count > 99 ? '99+' : count}
                      </span>
                    ) : null}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <DistributorCard />
    </nav>
  );
}

/** Who is signed in: firm, code and home route, at the foot of the menu. */
function DistributorCard() {
  const d = useAuth((s) => s.principal?.distributor);
  if (!d) return null;
  const initials = d.firmName
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  return (
    <div className="mt-auto flex items-center gap-3 rounded-xl bg-primary-soft p-3 ring-1 ring-primary-soft-hover">
      <span
        className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-bold text-text-on-primary shadow-sm"
        aria-hidden
      >
        {initials}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold text-text">{d.firmName}</span>
        <span className="block truncate text-caption text-primary-text">
          {[d.code, d.primaryRoute?.name].filter(Boolean).join(' · ')}
        </span>
      </span>
    </div>
  );
}

/**
 * Distributor portal: a side menu on laptops, a drawer on tablets, and bottom
 * tabs on phones so the main actions stay in thumb reach (DESIGN_SYSTEM.md §5).
 */
export function DistributorShell() {
  const { t } = useTranslation(['nav', 'shell', 'common']);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = usePanelRef<HTMLDivElement>(null, 'drawer');
  const location = useLocation();
  useEffect(() => setDrawerOpen(false), [location.pathname]);

  return (
    <div className="flex min-h-dvh bg-bg">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col overflow-y-auto border-r border-border bg-sidebar [scrollbar-color:var(--color-border-strong)_transparent] lg:flex">
        <Link
          to="/app"
          aria-label={t('home')}
          className="flex h-20 shrink-0 items-center border-b border-border px-6"
        >
          <BrandMark />
        </Link>
        <SideNav />
      </aside>

      <DialogPrimitive.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="motion-overlay fixed inset-0 z-40 bg-text/40 lg:hidden" />
          <DialogPrimitive.Content
            ref={drawerRef}
            className="motion-drawer fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col overflow-y-auto bg-sidebar shadow-lg focus:outline-none lg:hidden"
          >
            <DialogPrimitive.Title className="sr-only">{t('shell:menu')}</DialogPrimitive.Title>
            <div className="flex h-20 shrink-0 items-center justify-between border-b border-border px-5">
              <BrandMark />
              <DialogPrimitive.Close
                className="flex size-9 items-center justify-center rounded-full text-text-muted hover:bg-sidebar-raised focus-visible:outline-primary"
                aria-label={t('common:actions.close')}
              >
                <X className="size-5" />
              </DialogPrimitive.Close>
            </div>
            <SideNav onNavigate={() => setDrawerOpen(false)} />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-border bg-surface px-4 sm:px-6 lg:h-20">
          <Button
            variant="ghost"
            size="icon"
            className="hidden bg-bg ring-1 ring-border md:inline-flex lg:hidden"
            aria-label={t('shell:menu')}
            onClick={() => setDrawerOpen(true)}
          >
            <Menu className="size-5" />
          </Button>
          <Link to="/app" aria-label={t('home')} className="lg:hidden">
            <BrandMark compact />
          </Link>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <Button asChild size="sm" className="hidden sm:inline-flex lg:hidden">
              <Link to="/app/orders/new">
                <Plus aria-hidden />
                {t('newOrder')}
              </Link>
            </Button>
            <LanguageSwitch className="hidden sm:inline-flex" />
            <NotificationsButton to="/app/notifications" />
            <UserMenu />
          </div>
        </header>

        <main
          id="main"
          className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-28 pt-6 sm:px-6 md:pb-10 lg:px-8"
        >
          <RouteTransition>
            <Outlet />
          </RouteTransition>
        </main>
      </div>

      <Link
        to="/app/orders/new"
        aria-label={t('newOrder')}
        className="fixed bottom-20 right-4 z-30 flex size-14 items-center justify-center rounded-full bg-primary text-text-on-primary shadow-md sm:hidden"
      >
        <Plus className="size-6" />
      </Link>

      {/* Phones: bottom tabs. */}
      <nav
        aria-label={t('home')}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="grid grid-cols-5">
          {DISTRIBUTOR_NAV.map((item) => (
            <li key={item.path}>
              <NavLink
                to={target(item.path)}
                end={item.path === ''}
                className={({ isActive }) =>
                  cn(
                    'flex h-16 flex-col items-center justify-center gap-1 text-caption',
                    isActive ? 'font-semibold text-primary-text' : 'text-text-muted',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      className={cn(
                        'flex h-7 w-12 items-center justify-center rounded-full',
                        isActive && 'bg-primary-soft',
                      )}
                    >
                      <item.icon className="size-5" aria-hidden />
                    </span>
                    {t(item.labelKey)}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

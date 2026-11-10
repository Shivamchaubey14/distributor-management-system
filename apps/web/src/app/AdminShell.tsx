import * as DialogPrimitive from '@radix-ui/react-dialog';
import { TbMenu2 as Menu, TbX as X } from 'react-icons/tb';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { LanguageSwitch } from '@/components/common/language-switch';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useAuth } from '@/stores/auth';
import { ADMIN_NAV, visibleGroups } from './navigation';
import { BrandMark, NotificationsButton, UserMenu } from './shell-parts';
import { RouteTransition } from '@/components/common/motion';
import { usePanelRef } from '@/components/ui/overlays';
import { useMonitoringConnection } from '@/features/monitoring/feed';
import { SystemAlertBanner } from '@/features/monitoring/SystemAlertBanner';

function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation('nav');
  const permissions = useAuth((s) => s.principal?.permissions ?? []);
  const pages = useAuth((s) => s.principal?.pages ?? null);
  const groups = visibleGroups(ADMIN_NAV, permissions, pages);

  return (
    <nav aria-label={t('administration')} className="flex flex-col gap-6 px-4 py-5">
      {groups.map((group) => (
        <div key={group.labelKey}>
          <p className="flex items-center gap-2 px-3 pb-2 text-xs font-extrabold uppercase tracking-[0.08em] text-primary-text before:h-3.5 before:w-1 before:rounded-full before:bg-brand before:content-['']">
            {t(group.labelKey)}
          </p>
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => (
              <li key={item.path}>
                <NavLink
                  to={item.path ? `/admin/${item.path}` : '/admin'}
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
                  {t(item.labelKey)}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Admin panel frame: sidebar on desktop, drawer below 1024px (DESIGN_SYSTEM.md §5). */
export function AdminShell() {
  const { t } = useTranslation(['shell', 'common']);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = usePanelRef<HTMLDivElement>(null, 'drawer');
  const location = useLocation();
  useEffect(() => setDrawerOpen(false), [location.pathname]);
  // DEC-070: people who watch the system get its alerts on every admin page.
  const watches = useAuth((s) => s.principal?.permissions.includes('monitoring.view') ?? false);
  const navigate = useNavigate();
  useMonitoringConnection(watches, () => void navigate('/admin/system-health'));

  return (
    <div className="flex min-h-dvh bg-bg">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col overflow-y-auto border-r border-border bg-sidebar [scrollbar-color:var(--color-border-strong)_transparent] lg:flex">
        <div className="flex h-20 shrink-0 items-center border-b border-border px-6">
          <BrandMark />
        </div>
        <SidebarNav />
      </aside>

      <DialogPrimitive.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="motion-overlay fixed inset-0 z-40 bg-text/40 lg:hidden" />
          <DialogPrimitive.Content
            ref={drawerRef}
            className="motion-drawer fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col overflow-y-auto bg-sidebar shadow-lg focus:outline-none lg:hidden"
          >
            <DialogPrimitive.Title className="sr-only">{t('menu')}</DialogPrimitive.Title>
            <div className="flex h-20 shrink-0 items-center justify-between border-b border-border px-5">
              <BrandMark />
              <DialogPrimitive.Close
                className="flex size-9 items-center justify-center rounded-full text-text-muted hover:bg-sidebar-raised focus-visible:outline-primary"
                aria-label={t('common:actions.close')}
              >
                <X className="size-5" />
              </DialogPrimitive.Close>
            </div>
            <SidebarNav onNavigate={() => setDrawerOpen(false)} />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-border bg-surface px-4 sm:px-6 lg:h-20">
          <Button
            variant="ghost"
            size="icon"
            className="bg-bg ring-1 ring-border lg:hidden"
            aria-label={t('menu')}
            onClick={() => setDrawerOpen(true)}
          >
            <Menu className="size-5" />
          </Button>
          <span className="lg:hidden">
            <BrandMark compact />
          </span>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <LanguageSwitch className="hidden sm:inline-flex" />
            <NotificationsButton to="/admin/notifications" />
            <UserMenu />
          </div>
        </header>
        {watches ? <SystemAlertBanner /> : null}
        <main id="main" className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <RouteTransition>
            <Outlet />
          </RouteTransition>
        </main>
      </div>
    </div>
  );
}

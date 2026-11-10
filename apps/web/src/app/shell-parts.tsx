import { useQuery } from '@tanstack/react-query';
import {
  TbBell as Bell,
  TbCheck as Check,
  TbChevronDown as ChevronDown,
  TbLogout as LogOut,
  TbUser as UserRound,
} from 'react-icons/tb';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/overlays';
import { logout, notifications } from '@/lib/api';
import { setLanguage, useLanguage } from '@/lib/i18n';
import { LANGUAGES } from '@dms/domain';
import { cn } from '@/lib/utils';
import { useAuth } from '@/stores/auth';

/** Where the brand mark sits: plain page, the dark sidebar, or a blue brand panel. */
export type BrandSurface = 'light' | 'dark' | 'brand';

/**
 * The Shwetdhara logo (public/brand): the full horizontal logo, or the badge
 * alone where space is tight. On a coloured panel it sits on a white plate so
 * the navy wordmark stays readable.
 */
export function BrandMark({
  surface = 'light',
  inverted,
  compact,
}: {
  surface?: BrandSurface;
  /** Same as surface="brand" (kept for the sign-in panel). */
  inverted?: boolean;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const on: BrandSurface = inverted ? 'brand' : surface;
  if (compact) {
    return (
      <img
        src="/brand/shwetdhara-mark.svg"
        alt={t('appName')}
        width={40}
        height={40}
        className="size-10 shrink-0"
      />
    );
  }
  const logo = (
    <img
      src="/brand/shwetdhara-logo.svg"
      alt={t('appName')}
      width={289}
      height={84}
      className={cn('w-auto shrink-0', on === 'light' ? 'h-12' : 'h-16')}
    />
  );
  return on === 'light' ? (
    logo
  ) : (
    <span className="inline-flex self-start rounded-2xl bg-surface px-5 py-3 shadow-md">
      {logo}
    </span>
  );
}

function Avatar({ name, large }: { name: string; large?: boolean }) {
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary-accent to-primary font-semibold text-text-on-primary',
        large ? 'size-11 text-sm' : 'size-9 text-label',
      )}
      aria-hidden
    >
      {initials(name) || <UserRound className="size-4" />}
    </span>
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

export function UserMenu() {
  const { t } = useTranslation(['shell', 'common']);
  const principal = useAuth((s) => s.principal);
  const navigate = useNavigate();
  const lang = useLanguage();
  const [busy, setBusy] = useState(false);
  if (!principal) return null;

  const roleLabel = principal.roles.map((r) => t(`roles.${r}`)).join(', ');
  const subtitle = principal.distributor
    ? [principal.distributor.code, principal.distributor.primaryRoute?.name]
        .filter(Boolean)
        .join(' · ')
    : roleLabel;

  const onLogout = async () => {
    setBusy(true);
    try {
      await logout();
    } finally {
      setBusy(false);
      navigate('/login', { replace: true });
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-2 rounded-full bg-surface p-1 shadow-sm ring-1 ring-primary-soft-hover transition hover:ring-primary-muted md:pr-3"
          aria-label={t('userMenu', { name: principal.fullName })}
        >
          <Avatar name={principal.fullName} />
          <span className="hidden text-left md:block">
            <span className="block text-label font-semibold text-text">{principal.fullName}</span>
            <span className="block text-caption text-text-muted">{subtitle}</span>
          </span>
          <ChevronDown className="hidden size-4 text-text-muted md:block" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64 p-0">
        <div className="flex items-center gap-3 bg-gradient-to-r from-primary-soft to-fresh-soft px-4 py-3">
          <Avatar name={principal.fullName} large />
          <div className="min-w-0">
            <p className="truncate text-label font-semibold text-text">
              {principal.distributor?.firmName ?? principal.fullName}
            </p>
            <p className="truncate text-caption text-text-muted">{subtitle}</p>
          </div>
        </div>
        <div className="p-1">
          {/* Language lives here too, so it can be changed on phones where the header has no room. */}
          <p className="px-3 pb-1 pt-1.5 text-caption font-semibold text-text-muted">
            {t('common:language.label')}
          </p>
          {LANGUAGES.map((code) => (
            <DropdownMenuItem
              key={code}
              lang={code}
              role="menuitemradio"
              aria-checked={lang === code}
              onSelect={() => void setLanguage(code)}
            >
              <Check className={lang === code ? 'opacity-100' : 'opacity-0'} aria-hidden />
              {t(`common:language.${code}`)}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive disabled={busy} onSelect={() => void onLogout()}>
            <LogOut aria-hidden />
            {t('common:actions.logout')}
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Bell with the unread count (FR-DASH-06), refreshed every minute. */
export function NotificationsButton({ to }: { to: string }) {
  const { t } = useTranslation(['nav', 'notifications']);
  const unread = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: ({ signal }) => notifications.unreadCount(signal),
    refetchInterval: 60_000,
  });
  const count = unread.data?.count ?? 0;
  return (
    <Link
      to={to}
      aria-label={count > 0 ? t('notifications:bellUnread', { count }) : t('notifications')}
      className="relative flex size-10 items-center justify-center rounded-full bg-surface text-primary-text shadow-sm ring-1 ring-primary-soft-hover transition hover:bg-primary-soft hover:ring-primary-muted"
    >
      <Bell className="size-5" aria-hidden />
      {count > 0 ? (
        <span
          className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-gradient-to-br from-danger to-danger-text px-1 text-[0.6875rem] font-bold text-text-on-primary ring-2 ring-surface tabular"
          aria-hidden
        >
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </Link>
  );
}

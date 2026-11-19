import { useMutation, useQueryClient } from '@tanstack/react-query';
import { TbEye as Eye, TbLayoutSidebar as SidebarIcon } from 'react-icons/tb';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { permissionsWithPages, type Role, type StaffUser } from '@dms/contracts';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/overlays';
import { Badge, Checkbox, Switch } from '@/components/ui/primitives';
import { ADMIN_NAV, pageKeyOf, visibleGroups } from '@/app/navigation';
import { administration } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { cn } from '@/lib/utils';

/**
 * DEC-063: an admin chooses exactly which admin sidebar pages a staff user can
 * see and open. "Same as their roles" keeps today's behaviour (the roles
 * decide); otherwise the ticked pages are theirs, on top of their roles, and
 * every other page is hidden and blocked. A live preview shows their sidebar.
 */
export function SidebarAccessDialog({
  user,
  roles,
  onClose,
}: {
  user: StaffUser;
  roles: Role[];
  onClose: () => void;
}) {
  const { t } = useTranslation(['administration', 'nav', 'common']);
  const queryClient = useQueryClient();
  // What the user's roles allow on their own.
  const rolePermissions = [
    ...new Set(
      roles.filter((r) => user.roles.some((ur) => ur.id === r.id)).flatMap((r) => r.permissions),
    ),
  ];
  const allItems = ADMIN_NAV.flatMap((g) => g.items);
  const fromRoles = allItems.filter((i) => rolePermissions.includes(i.permission)).map(pageKeyOf);

  const [followRoles, setFollowRoles] = useState(user.pages === null);
  const [ticked, setTicked] = useState<string[]>(user.pages ?? fromRoles);
  const chosen = followRoles ? fromRoles : ticked;

  const toggle = (keys: string[], on: boolean) =>
    setTicked((cur) =>
      on ? [...new Set([...cur, ...keys])] : cur.filter((k) => !keys.includes(k)),
    );

  // The sidebar the user will see, computed the way the app does.
  const pages = followRoles ? null : ticked;
  const preview = visibleGroups(ADMIN_NAV, permissionsWithPages(rolePermissions, pages), pages);
  const added = followRoles ? 0 : ticked.filter((k) => !fromRoles.includes(k)).length;
  const removed = followRoles ? 0 : fromRoles.filter((k) => !ticked.includes(k)).length;

  const save = useMutation({
    mutationFn: () => administration.setUserPages(user.id, followRoles ? null : ticked),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      toast.success(t('users.pages.saved', { name: user.fullName }));
      onClose();
    },
    onError: showApiError,
  });

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      {/* Capped below the screen height so there is always room above and below. */}
      <DialogContent className="max-h-[calc(100dvh-5rem)] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SidebarIcon className="size-5 text-primary" aria-hidden />
            {t('users.pages.title', { name: user.fullName })}
          </DialogTitle>
          <DialogDescription>{t('users.pages.hint', { name: user.fullName })}</DialogDescription>
        </DialogHeader>

        <label className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-border bg-surface-muted p-3">
          <span>
            <span className="block text-sm font-semibold text-text">
              {t('users.pages.followRoles')}
            </span>
            <span className="block text-caption text-text-muted">
              {t('users.pages.followRolesHint')}
            </span>
          </span>
          <Switch
            checked={followRoles}
            onCheckedChange={(v) => {
              setFollowRoles(v);
              // Start choosing from what the roles give today.
              if (!v && user.pages === null) setTicked(fromRoles);
            }}
            aria-label={t('users.pages.followRoles')}
          />
        </label>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_16rem]">
          <div className={cn('flex flex-col gap-4', followRoles && 'opacity-60')}>
            {!followRoles ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-caption text-text-muted">
                  {t('users.pages.count', { count: ticked.length, total: allItems.length })}
                  {added ? ` · ${t('users.pages.addedCount', { count: added })}` : ''}
                  {removed ? ` · ${t('users.pages.removedCount', { count: removed })}` : ''}
                </p>
                <span className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setTicked(allItems.map(pageKeyOf))}
                  >
                    {t('users.pages.all')}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setTicked(fromRoles)}>
                    {t('users.pages.reset')}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setTicked([])}>
                    {t('users.pages.none')}
                  </Button>
                </span>
              </div>
            ) : null}
            {ADMIN_NAV.map((group) => {
              const keys = group.items.map(pageKeyOf);
              const on = keys.filter((k) => chosen.includes(k)).length;
              const groupLabel = t(`nav:${group.labelKey}`);
              return (
                <fieldset
                  key={group.labelKey}
                  className="rounded-xl border border-border"
                  disabled={followRoles}
                >
                  <legend className="sr-only">{groupLabel}</legend>
                  <label className="flex cursor-pointer items-center gap-3 border-b border-border bg-primary-tint px-3 py-2">
                    <Checkbox
                      checked={on === keys.length ? true : on > 0 ? 'indeterminate' : false}
                      onCheckedChange={(v) => toggle(keys, v !== false)}
                      aria-label={t('users.pages.wholeSection', { section: groupLabel })}
                    />
                    <span className="flex-1 text-xs font-extrabold uppercase tracking-[0.08em] text-primary-text">
                      {groupLabel}
                    </span>
                    <span className="text-caption text-text-muted tabular">
                      {on}/{keys.length}
                    </span>
                  </label>
                  <ul className="grid gap-x-4 sm:grid-cols-2">
                    {group.items.map((item) => {
                      const key = pageKeyOf(item);
                      const isOn = chosen.includes(key);
                      const byRole = fromRoles.includes(key);
                      const label = t(`nav:${item.labelKey}`);
                      return (
                        <li key={key}>
                          <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-surface-hover">
                            <Checkbox
                              checked={isOn}
                              onCheckedChange={(v) => toggle([key], v === true)}
                              aria-label={label}
                            />
                            <item.icon className="size-4 shrink-0 text-text-muted" aria-hidden />
                            <span className="min-w-0 flex-1 text-sm text-text">{label}</span>
                            {!followRoles && isOn && !byRole ? (
                              <Badge tone="success">{t('users.pages.added')}</Badge>
                            ) : !followRoles && !isOn && byRole ? (
                              <Badge tone="danger">{t('users.pages.removed')}</Badge>
                            ) : null}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </fieldset>
              );
            })}
          </div>

          {/* Live preview of the sidebar the user will see. */}
          <aside
            aria-label={t('users.pages.preview')}
            className="h-fit rounded-xl border border-border bg-sidebar lg:sticky lg:top-0"
          >
            <p className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-caption font-semibold text-text-muted">
              <Eye className="size-4" aria-hidden />
              {t('users.pages.preview')}
            </p>
            {preview.length === 0 ? (
              <p className="px-4 py-6 text-center text-caption text-danger-text">
                {t('validation:pages.none')}
              </p>
            ) : (
              <div className="flex flex-col gap-4 px-3 py-3">
                {preview.map((g) => (
                  <div key={g.labelKey}>
                    <p className="flex items-center gap-2 px-2 pb-1 text-[0.65rem] font-extrabold uppercase tracking-[0.08em] text-primary-text before:h-3 before:w-1 before:rounded-full before:bg-brand before:content-['']">
                      {t(`nav:${g.labelKey}`)}
                    </p>
                    <ul className="flex flex-col">
                      {g.items.map((i) => (
                        <li
                          key={i.path}
                          className="flex h-8 items-center gap-2.5 rounded-md px-2 text-caption font-semibold text-sidebar-text"
                        >
                          <i.icon className="size-4 shrink-0" aria-hidden />
                          {t(`nav:${i.labelKey}`)}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            loading={save.isPending}
            disabled={!followRoles && ticked.length === 0}
            onClick={() => save.mutate()}
          >
            {t('users.pages.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import { zodResolver } from '@hookform/resolvers/zod';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  TbKey as KeyRound,
  TbLayoutSidebar as SidebarIcon,
  TbLogout as LogOut,
  TbDots as MoreHorizontal,
  TbPencil as Pencil,
  TbPlus as Plus,
  TbPower as Power,
} from 'react-icons/tb';
import { useState } from 'react';
import { Controller, FormProvider, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { staffUserInputSchema, type StaffUser, type StaffUserInput } from '@dms/contracts';
import { formatIndianMobile } from '@dms/domain';
import { localized, translateValidation } from '@dms/i18n';
import { DataTable } from '@/components/common/data-table';
import { TimeText } from '@/components/common/format';
import { ConfirmDialog, FilterBar } from '@/components/common/forms';
import { SwitchField, TextField } from '@/components/common/form-fields';
import { PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';
import { Badge, Checkbox } from '@/components/ui/primitives';
import { administration, masters } from '@/lib/api';
import { handleFormError, showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useAuth, usePermission } from '@/stores/auth';
import { SidebarAccessDialog } from './SidebarAccessDialog';

const ANY = 'any';
type Confirm = { user: StaffUser; kind: 'status' | 'reset' | 'sessions' } | null;

/** Staff users (FR-ADM-07). Admins cannot manage Super Admins (USER_ROLES.md §4). */
export function UsersPage() {
  const { t } = useTranslation(['administration', 'common']);
  const canManage = usePermission('users.manage');
  const me = useAuth((s) => s.principal);
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState(ANY);
  const [roleId, setRoleId] = useState(ANY);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<StaffUser | 'new' | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  // DEC-063: the user whose sidebar pages are being chosen.
  const [sidebarFor, setSidebarFor] = useState<StaffUser | null>(null);

  const roles = useQuery({
    queryKey: ['roles'],
    queryFn: ({ signal }) => administration.roles(signal),
  });
  const query = {
    q: q.trim().length >= 2 ? q.trim() : undefined,
    status: status === ANY ? undefined : status,
    roleId: roleId === ANY ? undefined : Number(roleId),
    page,
    pageSize: 20,
  };
  const list = useQuery({
    queryKey: ['users', query],
    queryFn: ({ signal }) => administration.users(query, signal),
    placeholderData: keepPreviousData,
  });

  const act = useMutation({
    mutationFn: async ({ user, kind }: NonNullable<Confirm>) => {
      if (kind === 'status')
        await administration.setUserStatus(
          user.id,
          user.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
        );
      if (kind === 'reset') await administration.resetPassword(user.id);
      if (kind === 'sessions') await administration.revokeSessions(user.id);
      return { user, kind };
    },
    onSuccess: ({ user, kind }) => {
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      toast.success(t(`users.toast.${kind}`, { name: user.fullName, email: user.email }));
      setConfirm(null);
    },
    onError: showApiError,
  });

  const isSuper = (u: StaffUser) => u.roles.some((r) => r.code === 'SUPER_ADMIN');
  const meIsSuper = !!me?.roles.includes('SUPER_ADMIN');
  const manageable = (u: StaffUser) => canManage && (meIsSuper || !isSuper(u));

  const columns: ColumnDef<StaffUser, unknown>[] = [
    {
      id: 'name',
      header: t('users.columns.name'),
      meta: { wrap: true },
      cell: ({ row }) => (
        <div className="flex min-w-44 flex-col">
          <span className="font-semibold">
            {row.original.fullName}
            {row.original.id === me?.userId ? (
              <span className="ml-2 text-caption font-normal text-text-muted">
                {t('users.you')}
              </span>
            ) : null}
          </span>
          <span className="text-caption text-text-muted">{row.original.email}</span>
          {row.original.pages ? (
            <span className="mt-1">
              <Badge tone="warning">
                {t('users.pages.badge', { count: row.original.pages.length })}
              </Badge>
            </span>
          ) : null}
        </div>
      ),
    },
    {
      id: 'mobile',
      header: t('users.columns.mobile'),
      meta: { hideBelow: 'md' },
      cell: ({ row }) => <span className="tabular">{formatIndianMobile(row.original.mobile)}</span>,
    },
    {
      id: 'roles',
      header: t('users.columns.roles'),
      meta: { wrap: true },
      cell: ({ row }) => (
        <span className="flex flex-wrap gap-1">
          {row.original.roles.map((r) => (
            <Badge key={r.id} tone="info">
              {roleName(roles.data, r.id, r.name)}
            </Badge>
          ))}
        </span>
      ),
    },
    {
      id: 'scope',
      header: t('users.columns.scope'),
      meta: { hideBelow: 'lg' },
      cell: ({ row }) =>
        row.original.routeIds.length === 0
          ? t('users.allRoutes')
          : t('users.routeCount', { count: row.original.routeIds.length }),
    },
    {
      id: 'lastLogin',
      header: t('users.columns.lastLogin'),
      meta: { hideBelow: 'lg' },
      cell: ({ row }) =>
        row.original.lastLoginAt ? (
          <TimeText value={row.original.lastLoginAt} withDate />
        ) : (
          t('users.never')
        ),
    },
    {
      id: 'status',
      header: t('users.columns.status'),
      cell: ({ row }) => (
        <Badge
          tone={
            row.original.status === 'ACTIVE'
              ? 'success'
              : row.original.status === 'LOCKED'
                ? 'danger'
                : 'neutral'
          }
        >
          {t(`users.status.${row.original.status}`)}
        </Badge>
      ),
    },
    {
      id: 'actions',
      header: () => <span className="sr-only">{t('ui:table.rowActions')}</span>,
      meta: { align: 'right' },
      cell: ({ row }) =>
        manageable(row.original) ? (
          <div onClick={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('users.actionsFor', { name: row.original.fullName })}
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setEditing(row.original)}>
                  <Pencil aria-hidden />
                  {t('common:actions.edit')}
                </DropdownMenuItem>
                {/* Nobody changes their own sidebar (no lock-out); the server checks too. */}
                {row.original.id !== me?.userId ? (
                  <DropdownMenuItem onSelect={() => setSidebarFor(row.original)}>
                    <SidebarIcon aria-hidden />
                    {t('users.actions.pages')}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem
                  onSelect={() => setConfirm({ user: row.original, kind: 'reset' })}
                >
                  <KeyRound aria-hidden />
                  {t('users.actions.reset')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => setConfirm({ user: row.original, kind: 'sessions' })}
                >
                  <LogOut aria-hidden />
                  {t('users.actions.sessions')}
                </DropdownMenuItem>
                {row.original.id !== me?.userId ? (
                  <DropdownMenuItem
                    destructive={row.original.status === 'ACTIVE'}
                    onSelect={() => setConfirm({ user: row.original, kind: 'status' })}
                  >
                    <Power aria-hidden />
                    {row.original.status === 'ACTIVE'
                      ? t('users.actions.deactivate')
                      : t('users.actions.activate')}
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('users.title')}
        description={t('users.description')}
        actions={
          canManage ? (
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden />
              {t('users.add')}
            </Button>
          ) : null
        }
      />
      <FilterBar
        search={q}
        onSearch={(v) => {
          setQ(v);
          setPage(1);
        }}
        placeholder={t('users.searchPlaceholder')}
      >
        <Select
          value={roleId}
          onValueChange={(v) => {
            setRoleId(v);
            setPage(1);
          }}
        >
          <SelectTrigger
            variant="tinted"
            className="w-full sm:w-52"
            aria-label={t('users.columns.roles')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('users.allRoles')}</SelectItem>
            {(roles.data ?? [])
              .filter((r) => r.code !== 'DISTRIBUTOR')
              .map((r) => (
                <SelectItem key={r.id} value={String(r.id)}>
                  {roleName(roles.data, r.id, r.nameEn)}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        >
          <SelectTrigger
            variant="tinted"
            className="w-full sm:w-44"
            aria-label={t('users.columns.status')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('masters:list.allStatuses')}</SelectItem>
            <SelectItem value="ACTIVE">{t('users.status.ACTIVE')}</SelectItem>
            <SelectItem value="INACTIVE">{t('users.status.INACTIVE')}</SelectItem>
            <SelectItem value="LOCKED">{t('users.status.LOCKED')}</SelectItem>
          </SelectContent>
        </Select>
      </FilterBar>
      <DataTable
        columns={columns}
        data={list.data?.data ?? []}
        total={list.data?.meta.total ?? 0}
        page={page}
        pageSize={20}
        onPageChange={setPage}
        loading={list.isPending}
        error={list.isError}
        onRetry={() => void list.refetch()}
        getRowId={(u) => String(u.id)}
        onRowClick={(u) => manageable(u) && setEditing(u)}
        caption={t('users.title')}
        renderCard={(u) => (
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-semibold">{u.fullName}</span>
              <span className="text-caption text-text-muted">
                {u.roles.map((r) => roleName(roles.data, r.id, r.name)).join(', ')}
              </span>
              {u.pages ? (
                <span>
                  <Badge tone="warning">{t('users.pages.badge', { count: u.pages.length })}</Badge>
                </span>
              ) : null}
            </div>
            <Badge tone={u.status === 'ACTIVE' ? 'success' : 'neutral'}>
              {t(`users.status.${u.status}`)}
            </Badge>
          </div>
        )}
      />
      {editing !== null ? (
        <UserDialog
          user={editing === 'new' ? null : editing}
          meIsSuper={meIsSuper}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {sidebarFor && roles.data ? (
        <SidebarAccessDialog
          user={sidebarFor}
          roles={roles.data}
          onClose={() => setSidebarFor(null)}
        />
      ) : null}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={
          confirm
            ? t(
                `users.confirm.${confirm.kind}${confirm.kind === 'status' ? (confirm.user.status === 'ACTIVE' ? 'Off' : 'On') : ''}`,
                { name: confirm.user.fullName },
              )
            : ''
        }
        description={
          confirm
            ? t(
                `users.confirm.${confirm.kind}Body${confirm.kind === 'status' ? (confirm.user.status === 'ACTIVE' ? 'Off' : 'On') : ''}`,
                { email: confirm.user.email },
              )
            : ''
        }
        confirmLabel={
          confirm?.kind === 'status'
            ? confirm.user.status === 'ACTIVE'
              ? t('users.actions.deactivate')
              : t('users.actions.activate')
            : confirm?.kind === 'reset'
              ? t('users.actions.reset')
              : t('users.actions.sessions')
        }
        destructive={confirm?.kind !== 'status' || confirm.user.status === 'ACTIVE'}
        loading={act.isPending}
        onConfirm={() => confirm && act.mutate(confirm)}
      />
    </div>
  );
}

const SYSTEM_ROLE_KEYS = ['SUPER_ADMIN', 'ADMIN', 'OPS_STAFF', 'REPORTING', 'DISTRIBUTOR'];

/** Role names: system roles from translations, custom roles in their stored language. */
export function useRoleName() {
  const { t } = useTranslation('shell');
  const lang = useLanguage();
  return (role: { code: string; nameEn: string; nameHi: string | null }) =>
    SYSTEM_ROLE_KEYS.includes(role.code)
      ? t(`roles.${role.code}`)
      : localized(role.nameEn, role.nameHi, lang);
}

function roleName(
  roles: { id: number; code: string; nameEn: string; nameHi: string | null }[] | undefined,
  id: number,
  fallback: string,
) {
  const role = roles?.find((r) => r.id === id);
  return role ? <RoleName role={role} /> : fallback;
}

function RoleName({ role }: { role: { code: string; nameEn: string; nameHi: string | null } }) {
  return <>{useRoleName()(role)}</>;
}

function UserDialog({
  user,
  meIsSuper,
  onClose,
}: {
  user: StaffUser | null;
  meIsSuper: boolean;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation(['administration', 'common']);
  const lang = useLanguage();
  const queryClient = useQueryClient();
  const roleLabel = useRoleName();
  const roles = useQuery({
    queryKey: ['roles'],
    queryFn: ({ signal }) => administration.roles(signal),
  });
  const routes = useQuery({
    queryKey: ['masters', 'routes'],
    queryFn: ({ signal }) => masters.routes.list(signal),
  });
  const defaults: StaffUserInput = user
    ? {
        fullName: user.fullName,
        mobile: formatIndianMobile(user.mobile),
        email: user.email ?? '',
        roleIds: user.roles.map((r) => r.id),
        routeIds: user.routeIds,
        twoFactorEnabled: user.twoFactorEnabled,
      }
    : {
        fullName: '',
        mobile: '',
        email: '',
        roleIds: [],
        routeIds: [],
        twoFactorEnabled: false,
      };
  const form = useForm<StaffUserInput>({
    resolver: zodResolver(staffUserInputSchema),
    defaultValues: defaults,
  });
  const save = useMutation({
    mutationFn: (v: StaffUserInput) =>
      user ? administration.updateUser(user.id, v) : administration.createUser(v),
    onSuccess: (u) => {
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      void queryClient.invalidateQueries({ queryKey: ['roles'] });
      toast.success(
        t(user ? 'users.toast.saved' : 'users.toast.created', { name: u.fullName, email: u.email }),
      );
      onClose();
    },
    onError: (e) => handleFormError(form, e, Object.keys(defaults)),
  });
  const assignable = (roles.data ?? []).filter(
    (r) => r.code !== 'DISTRIBUTOR' && (meIsSuper || r.code !== 'SUPER_ADMIN'),
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {user ? t('users.editTitle', { name: user.fullName }) : t('users.add')}
          </DialogTitle>
          <DialogDescription>
            {user ? t('users.editHint') : t('users.createHint')}
          </DialogDescription>
        </DialogHeader>
        <FormProvider {...form}>
          <form
            noValidate
            className="flex flex-col gap-5"
            onSubmit={form.handleSubmit((v) => save.mutate(v))}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField<StaffUserInput>
                name="fullName"
                label={t('users.columns.name')}
                required
                className="sm:col-span-2"
              />
              <TextField<StaffUserInput>
                name="email"
                type="email"
                label={t('users.fields.email')}
                required
              />
              <TextField<StaffUserInput>
                name="mobile"
                label={t('users.columns.mobile')}
                inputMode="tel"
                leading="+91"
                required
              />
            </div>
            <Controller
              control={form.control}
              name="roleIds"
              render={({ field, fieldState }) => (
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-label text-text">
                    {t('users.columns.roles')}
                    <span className="ml-0.5 text-danger-text" aria-hidden>
                      *
                    </span>
                  </legend>
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {assignable.map((r) => {
                      const checked = field.value.includes(r.id);
                      return (
                        <li
                          key={r.id}
                          className={cn(
                            'flex items-start gap-3 rounded-lg border px-3 py-2.5',
                            checked ? 'border-primary/40 bg-primary-soft/60' : 'border-border',
                          )}
                        >
                          <Checkbox
                            id={`role-${r.id}`}
                            checked={checked}
                            onCheckedChange={() =>
                              field.onChange(
                                checked
                                  ? field.value.filter((x) => x !== r.id)
                                  : [...field.value, r.id],
                              )
                            }
                          />
                          <label htmlFor={`role-${r.id}`} className="cursor-pointer">
                            <span className="block text-sm font-semibold">{roleLabel(r)}</span>
                            {r.description ? (
                              <span className="block text-caption text-text-muted">
                                {r.description}
                              </span>
                            ) : null}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                  {fieldState.error?.message ? (
                    <p role="alert" className="text-caption text-danger-text">
                      {translateValidation(i18n, fieldState.error.message)}
                    </p>
                  ) : null}
                </fieldset>
              )}
            />
            <Controller
              control={form.control}
              name="routeIds"
              render={({ field }) => {
                const value = field.value ?? [];
                return (
                  <fieldset className="flex flex-col gap-2">
                    <legend className="mb-1 text-label text-text">{t('users.fields.scope')}</legend>
                    <p className="text-caption text-text-muted">{t('users.fields.scopeHelper')}</p>
                    <div className="flex flex-wrap gap-2">
                      {(routes.data ?? [])
                        .filter((tr) => tr.isActive || value.includes(tr.id))
                        .map((tr) => {
                          const on = value.includes(tr.id);
                          return (
                            <button
                              key={tr.id}
                              type="button"
                              aria-pressed={on}
                              onClick={() =>
                                field.onChange(
                                  on ? value.filter((x) => x !== tr.id) : [...value, tr.id],
                                )
                              }
                              className={cn(
                                'rounded-full px-3 py-1.5 text-label transition-colors',
                                on
                                  ? 'bg-primary text-text-on-primary'
                                  : 'bg-surface text-text ring-1 ring-border-strong hover:ring-primary',
                              )}
                            >
                              {localized(tr.nameEn, tr.nameHi, lang)}
                            </button>
                          );
                        })}
                    </div>
                  </fieldset>
                );
              }}
            />

            <SwitchField<StaffUserInput>
              name="twoFactorEnabled"
              label={t('users.fields.twoFactor')}
              helper={t('users.fields.twoFactorHelper')}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t('common:actions.cancel')}
              </Button>
              <Button type="submit" loading={save.isPending}>
                {user ? t('common:actions.save') : t('users.create')}
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

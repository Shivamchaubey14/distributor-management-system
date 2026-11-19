import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TbLock as Lock,
  TbPlus as Plus,
  TbShieldCheck as ShieldCheck,
  TbTrash as Trash2,
  TbUsers as Users,
} from 'react-icons/tb';
import { useState } from 'react';
import { Controller, FormProvider, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { isApiError } from '@dms/api-client';
import {
  PERMISSION_GROUPS,
  roleInputSchema,
  type Permission,
  type Role,
  type RoleInput,
} from '@dms/contracts';
import { translateValidation } from '@dms/i18n';
import { ConfirmDialog } from '@/components/common/forms';
import { TextField } from '@/components/common/form-fields';
import { ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/overlays';
import { Badge, Card, Checkbox, Skeleton } from '@/components/ui/primitives';
import { administration } from '@/lib/api';
import { handleFormError, showApiError } from '@/lib/form-errors';
import { cn } from '@/lib/utils';
import { usePermission } from '@/stores/auth';
import { useRoleName } from './UsersPage';

/** Roles built from the permission catalogue (FR-ADM-08). System roles are read-only. */
export function RolesPage() {
  const { t } = useTranslation(['administration', 'common']);
  const canManage = usePermission('roles.manage');
  const roleName = useRoleName();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<Role | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Role | null>(null);
  const roles = useQuery({
    queryKey: ['roles'],
    queryFn: ({ signal }) => administration.roles(signal),
  });
  const remove = useMutation({
    mutationFn: (r: Role) => administration.deleteRole(r.id),
    onSuccess: (_, r) => {
      void queryClient.invalidateQueries({ queryKey: ['roles'] });
      toast.success(t('roles.toast.deleted', { name: roleName(r) }));
      setDeleting(null);
    },
    onError: (e) => {
      if (isApiError(e, 'INVALID_STATUS_TRANSITION')) toast.error(t('roles.inUse'));
      else showApiError(e);
    },
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('roles.title')}
        description={t('roles.description')}
        actions={
          canManage ? (
            <Button onClick={() => setOpen('new')}>
              <Plus aria-hidden />
              {t('roles.add')}
            </Button>
          ) : null
        }
      />
      {roles.isError ? (
        <ErrorState onRetry={() => void roles.refetch()} />
      ) : roles.isPending ? (
        <Skeleton className="h-64" />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {roles.data.map((r) => (
            <li key={r.id}>
              <Card
                className={cn(
                  'flex h-full flex-col gap-3 bg-gradient-to-br to-surface p-5',
                  r.isSystem
                    ? 'from-primary-soft border-primary/20'
                    : 'from-success-soft border-fresh/30',
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span
                      className={cn(
                        'flex size-10 items-center justify-center rounded-xl text-text-on-primary shadow-sm',
                        r.isSystem
                          ? 'bg-gradient-to-br from-primary-accent to-primary'
                          : 'bg-gradient-to-br from-fresh to-success-text',
                      )}
                      aria-hidden
                    >
                      <ShieldCheck className="size-5" />
                    </span>
                    <div>
                      <h2 className="text-subheading text-text">{roleName(r)}</h2>
                      <p className="text-caption text-text-muted tabular">{r.code}</p>
                    </div>
                  </div>
                  {r.isSystem ? (
                    <Badge>
                      <Lock aria-hidden />
                      {t('roles.system')}
                    </Badge>
                  ) : (
                    <Badge tone="success">{t('roles.custom')}</Badge>
                  )}
                </div>
                {r.description ? <p className="text-sm text-text-muted">{r.description}</p> : null}
                <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <span>{t('roles.permissionCount', { count: r.permissions.length })}</span>
                  <span className="inline-flex items-center gap-1 text-text-muted">
                    <Users className="size-4" aria-hidden />
                    {t('roles.userCount', { count: r.userCount })}
                  </span>
                </div>
                <div className="flex justify-end gap-2">
                  {canManage && !r.isSystem ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('roles.deleteLabel', { name: roleName(r) })}
                      onClick={() => setDeleting(r)}
                    >
                      <Trash2 />
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant={r.isSystem || !canManage ? 'outline' : 'secondary'}
                    onClick={() => setOpen(r)}
                  >
                    {r.isSystem || !canManage ? t('common:actions.view') : t('common:actions.edit')}
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {open !== null ? (
        <RoleDialog
          role={open === 'new' ? null : open}
          readOnly={!canManage || (open !== 'new' && open.isSystem)}
          onClose={() => setOpen(null)}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={deleting ? t('roles.deleteTitle', { name: roleName(deleting) }) : ''}
        description={
          deleting && deleting.userCount > 0
            ? t('roles.inUse')
            : t('common:confirmDialog.irreversible')
        }
        confirmLabel={t('common:actions.delete')}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
      />
    </div>
  );
}

function RoleDialog({
  role,
  readOnly,
  onClose,
}: {
  role: Role | null;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation(['administration', 'common']);
  const roleName = useRoleName();
  const queryClient = useQueryClient();
  const defaults: RoleInput = role
    ? {
        code: role.code,
        nameEn: role.nameEn,
        nameHi: role.nameHi ?? '',
        description: role.description,
        permissions: role.permissions,
      }
    : { code: '', nameEn: '', nameHi: '', description: null, permissions: [] };
  const form = useForm<RoleInput>({
    resolver: zodResolver(roleInputSchema),
    defaultValues: defaults,
  });
  const save = useMutation({
    mutationFn: (v: RoleInput) =>
      role ? administration.updateRole(role.id, v) : administration.createRole(v),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['roles'] });
      toast.success(t('roles.toast.saved', { name: roleName(r) }));
      onClose();
    },
    onError: (e) => handleFormError(form, e, Object.keys(defaults)),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{role ? roleName(role) : t('roles.add')}</DialogTitle>
          <DialogDescription>
            {readOnly ? t('roles.readOnlyHint') : t('roles.formHint')}
          </DialogDescription>
        </DialogHeader>
        <FormProvider {...form}>
          <form
            noValidate
            className="flex flex-col gap-5"
            onSubmit={form.handleSubmit((v) => save.mutate(v))}
          >
            {readOnly ? null : (
              <div className="grid gap-4 sm:grid-cols-3">
                <TextField<RoleInput>
                  name="code"
                  label={t('roles.fields.code')}
                  helper={t('roles.fields.codeHelper')}
                  autoCapitalize="characters"
                  required
                />
                <TextField<RoleInput> name="nameEn" label={t('roles.fields.nameEn')} required />
                <TextField<RoleInput>
                  name="nameHi"
                  label={t('roles.fields.nameHi')}
                  lang="hi"
                  required
                />
                <TextField<RoleInput>
                  name="description"
                  label={t('roles.fields.description')}
                  optional
                  className="sm:col-span-3"
                />
              </div>
            )}
            <Controller
              control={form.control}
              name="permissions"
              render={({ field, fieldState }) => {
                const value = field.value as Permission[];
                const toggle = (p: Permission) =>
                  field.onChange(value.includes(p) ? value.filter((x) => x !== p) : [...value, p]);
                return (
                  <fieldset className="flex flex-col gap-3" disabled={readOnly}>
                    <legend className="mb-1 text-label text-text">
                      {t('roles.fields.permissions')}
                    </legend>
                    <div className="grid gap-3 md:grid-cols-2">
                      {PERMISSION_GROUPS.map((g) => {
                        const all = g.permissions.every((p) => value.includes(p));
                        const some = !all && g.permissions.some((p) => value.includes(p));
                        return (
                          <div key={g.module} className="rounded-lg border border-border p-3">
                            <div className="mb-2 flex items-center gap-2">
                              <Checkbox
                                id={`group-${g.module}`}
                                checked={all ? true : some ? 'indeterminate' : false}
                                onCheckedChange={() =>
                                  field.onChange(
                                    all
                                      ? value.filter((p) => !g.permissions.includes(p))
                                      : [...new Set([...value, ...g.permissions])],
                                  )
                                }
                              />
                              <label
                                htmlFor={`group-${g.module}`}
                                className="cursor-pointer text-sm font-semibold"
                              >
                                {t(`permissions.groups.${g.module}`)}
                              </label>
                            </div>
                            <ul className="flex flex-col gap-1.5 pl-6">
                              {g.permissions.map((p) => (
                                <li key={p} className="flex items-start gap-2">
                                  <Checkbox
                                    id={`perm-${p}`}
                                    checked={value.includes(p)}
                                    onCheckedChange={() => toggle(p)}
                                  />
                                  <label
                                    htmlFor={`perm-${p}`}
                                    className="cursor-pointer text-sm leading-5"
                                  >
                                    {t(`permissions.items.${p.replace(/\./g, '_')}`)}
                                  </label>
                                </li>
                              ))}
                            </ul>
                          </div>
                        );
                      })}
                    </div>
                    {fieldState.error ? (
                      <p role="alert" className="text-caption text-danger-text">
                        {translateValidation(i18n, 'validation.role.permission')}
                      </p>
                    ) : null}
                  </fieldset>
                );
              }}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {readOnly ? t('common:actions.close') : t('common:actions.cancel')}
              </Button>
              {readOnly ? null : (
                <Button type="submit" loading={save.isPending}>
                  {t('common:actions.save')}
                </Button>
              )}
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

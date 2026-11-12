import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  TbDots as MoreHorizontal,
  TbPencil as Pencil,
  TbPlus as Plus,
  TbPower as Power,
} from 'react-icons/tb';
import { useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { FormProvider, useForm, type DefaultValues, type FieldValues } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { z } from 'zod';
import type { Permission } from '@dms/contracts';
import type { Language } from '@dms/domain';
import { localized } from '@dms/i18n';
import { DataTable } from '@/components/common/data-table';
import { BilingualNameFields, TextField } from '@/components/common/form-fields';
import { ConfirmDialog, FilterBar } from '@/components/common/forms';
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
import { Badge } from '@/components/ui/primitives';
import { handleFormError, showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { usePermission } from '@/stores/auth';

export interface MasterRecord {
  id: number;
  code: string;
  nameEn: string;
  nameHi: string | null;
  isActive: boolean;
}

export interface MasterResourceApi<T, I> {
  list: (signal?: AbortSignal) => Promise<T[]>;
  create: (input: I) => Promise<T>;
  update: (id: number, input: I) => Promise<T>;
  setActive: (id: number, isActive: boolean) => Promise<T>;
}

export interface MasterPageConfig<T extends MasterRecord, V extends FieldValues> {
  /** React Query key and i18n key prefix ("masters:routes.*"). */
  key: string;
  resource: MasterResourceApi<T, V>;
  managePermission: Permission;
  schema: z.ZodType<unknown, V>;
  defaults: V;
  toValues: (row: T) => V;
  /** Form body; the code and bilingual name fields are rendered before it. */
  Fields?: ComponentType;
  /** Columns between the name and the status. */
  extraColumns?: (
    t: (key: string, opts?: Record<string, unknown>) => string,
    lang: Language,
  ) => ColumnDef<T, unknown>[];
  /** Extra text matched by the search box. */
  searchText?: (row: T) => (string | null)[];
  /** Line under the name on phone cards. */
  cardDetail?: (row: T, lang: Language) => ReactNode;
}

type StatusFilter = 'all' | 'active' | 'inactive';

/**
 * List + create/edit dialog + activate/deactivate for one master list
 * (FR-ADM-06). Lists are small, so search, filter and paging run on the
 * client over the full list the API returns.
 */
export function MasterListPage<T extends MasterRecord, V extends FieldValues>({
  config,
}: {
  config: MasterPageConfig<T, V>;
}) {
  const { t } = useTranslation(['masters', 'common']);
  const lang = useLanguage();
  const canManage = usePermission(config.managePermission);
  const queryClient = useQueryClient();
  const queryKey = ['masters', config.key];
  const query = useQuery({ queryKey, queryFn: ({ signal }) => config.resource.list(signal) });

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [editing, setEditing] = useState<T | 'new' | null>(null);
  const [toggling, setToggling] = useState<T | null>(null);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (query.data ?? []).filter((row) => {
      if (status === 'active' && !row.isActive) return false;
      if (status === 'inactive' && row.isActive) return false;
      if (needle.length < 2) return true;
      return [row.code, row.nameEn, row.nameHi, ...(config.searchText?.(row) ?? [])].some((v) =>
        v?.toLowerCase().includes(needle),
      );
    });
  }, [query.data, search, status, config]);

  const toggle = useMutation({
    mutationFn: (row: T) => config.resource.setActive(row.id, !row.isActive),
    onSuccess: (row) => {
      void queryClient.invalidateQueries({ queryKey });
      toast.success(
        row.isActive
          ? t('toast.activated', { name: localized(row.nameEn, row.nameHi, lang) })
          : t('toast.deactivated', { name: localized(row.nameEn, row.nameHi, lang) }),
      );
      setToggling(null);
    },
    onError: showApiError,
  });

  const tk = (key: string, opts?: Record<string, unknown>) => t(key, opts ?? {});
  const columns: ColumnDef<T, unknown>[] = [
    {
      id: 'code',
      header: t('fields.code'),
      cell: ({ row }) => <span className="font-semibold tabular">{row.original.code}</span>,
    },
    {
      id: 'name',
      header: t('fields.name'),
      meta: { wrap: true },
      cell: ({ row }) => (
        <div className="flex min-w-40 flex-col">
          <span>{localized(row.original.nameEn, row.original.nameHi, lang)}</span>
          {lang === 'en' && row.original.nameHi ? (
            <span lang="hi" className="text-caption text-text-muted">
              {row.original.nameHi}
            </span>
          ) : null}
        </div>
      ),
    },
    ...(config.extraColumns?.(tk, lang) ?? []),
    {
      id: 'status',
      header: t('fields.status'),
      cell: ({ row }) => <StatusBadge active={row.original.isActive} />,
    },
    ...(canManage
      ? [
          {
            id: 'actions',
            header: () => <span className="sr-only">{t('ui:table.rowActions')}</span>,
            meta: { align: 'right' as const },
            cell: ({ row }: { row: { original: T } }) => (
              <RowActions
                row={row.original}
                onEdit={() => setEditing(row.original)}
                onToggle={() => setToggling(row.original)}
              />
            ),
          } satisfies ColumnDef<T, unknown>,
        ]
      : []),
  ];

  const name = (row: T) => localized(row.nameEn, row.nameHi, lang);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t(`${config.key}.title`)}
        description={t(`${config.key}.description`)}
        actions={
          canManage ? (
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden />
              {t(`${config.key}.add`)}
            </Button>
          ) : null
        }
      />
      <FilterBar
        search={search}
        onSearch={(v) => {
          setSearch(v);
          setPage(1);
        }}
        placeholder={t('list.searchPlaceholder')}
      >
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v as StatusFilter);
            setPage(1);
          }}
        >
          <SelectTrigger
            variant="tinted"
            className="w-full sm:w-44"
            aria-label={t('fields.status')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('list.allStatuses')}</SelectItem>
            <SelectItem value="active">{t('common:status.active')}</SelectItem>
            <SelectItem value="inactive">{t('common:status.inactive')}</SelectItem>
          </SelectContent>
        </Select>
      </FilterBar>
      <DataTable
        columns={columns}
        data={filtered.slice((page - 1) * pageSize, page * pageSize)}
        total={filtered.length}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setPage(1);
        }}
        loading={query.isPending}
        error={query.isError}
        onRetry={() => void query.refetch()}
        getRowId={(row) => String(row.id)}
        caption={t(`${config.key}.title`)}
        onRowClick={canManage ? (row) => setEditing(row) : undefined}
        renderCard={(row) => (
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-semibold">{name(row)}</span>
              <span className="text-caption text-text-muted tabular">{row.code}</span>
              {config.cardDetail ? (
                <span className="text-caption text-text-muted">{config.cardDetail(row, lang)}</span>
              ) : null}
            </div>
            <StatusBadge active={row.isActive} />
          </div>
        )}
      />

      {editing !== null ? (
        <MasterFormDialog
          config={config}
          row={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => void queryClient.invalidateQueries({ queryKey })}
        />
      ) : null}

      <ConfirmDialog
        open={toggling !== null}
        onOpenChange={(open) => !open && setToggling(null)}
        title={
          toggling
            ? t(toggling.isActive ? 'confirm.deactivateTitle' : 'confirm.activateTitle', {
                name: name(toggling),
              })
            : ''
        }
        description={toggling?.isActive ? t('confirm.deactivateBody') : t('confirm.activateBody')}
        confirmLabel={toggling?.isActive ? t('actions.deactivate') : t('actions.activate')}
        destructive={!!toggling?.isActive}
        loading={toggle.isPending}
        onConfirm={() => toggling && toggle.mutate(toggling)}
      />
    </div>
  );
}

export function StatusBadge({ active }: { active: boolean }) {
  const { t } = useTranslation('common');
  return (
    <Badge tone={active ? 'success' : 'neutral'}>
      {active ? t('status.active') : t('status.inactive')}
    </Badge>
  );
}

function RowActions({
  row,
  onEdit,
  onToggle,
}: {
  row: MasterRecord;
  onEdit: () => void;
  onToggle: () => void;
}) {
  const { t } = useTranslation(['masters', 'ui']);
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('actions.rowMenu', { code: row.code })}
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onEdit}>
            <Pencil aria-hidden />
            {t('common:actions.edit')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onToggle}>
            <Power aria-hidden />
            {row.isActive ? t('actions.deactivate') : t('actions.activate')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function MasterFormDialog<T extends MasterRecord, V extends FieldValues>({
  config,
  row,
  onClose,
  onSaved,
}: {
  config: MasterPageConfig<T, V>;
  row: T | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation(['masters', 'common']);
  const lang = useLanguage();
  const form = useForm<V>({
    resolver: zodResolver(config.schema as never),
    defaultValues: (row ? config.toValues(row) : config.defaults) as DefaultValues<V>,
  });
  const save = useMutation({
    mutationFn: (values: V) =>
      row ? config.resource.update(row.id, values) : config.resource.create(values),
    onSuccess: (saved) => {
      toast.success(t('toast.saved', { name: localized(saved.nameEn, saved.nameHi, lang) }));
      onSaved();
      onClose();
    },
    onError: (error) => handleFormError(form, error, Object.keys(config.defaults)),
  });
  const { Fields } = config;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {row
              ? t('form.editTitle', { name: localized(row.nameEn, row.nameHi, lang) })
              : t(`${config.key}.add`)}
          </DialogTitle>
          <DialogDescription>{t('form.requiredHint')}</DialogDescription>
        </DialogHeader>
        <FormProvider {...form}>
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={form.handleSubmit((values) => save.mutate(values as V))}
          >
            <MasterCodeField />
            <MasterNameFields />
            {Fields ? <Fields /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t('common:actions.cancel')}
              </Button>
              <Button type="submit" loading={save.isPending}>
                {t('common:actions.save')}
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

function MasterCodeField() {
  const { t } = useTranslation('masters');
  return (
    <TextField
      name="code"
      label={t('fields.code')}
      helper={t('fields.codeHelper')}
      className="sm:max-w-60"
      autoCapitalize="characters"
      required
    />
  );
}

function MasterNameFields() {
  return <BilingualNameFields />;
}

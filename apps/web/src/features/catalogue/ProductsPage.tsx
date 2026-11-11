import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import {
  TbBan as Ban,
  TbCircleCheck as CheckCircle2,
  TbDots as MoreHorizontal,
  TbPackage as Package,
  TbPencil as Pencil,
  TbPlus as Plus,
  TbPower as Power,
} from 'react-icons/tb';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { Product } from '@dms/contracts';
import { localized } from '@dms/i18n';
import { DataTable } from '@/components/common/data-table';
import { Money } from '@/components/common/format';
import { ConfirmDialog, FilterBar, type FilterChip } from '@/components/common/forms';
import { PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import {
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
import { catalogueAdmin, masters } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { usePermission } from '@/stores/auth';
import { UnavailableDialog } from './UnavailableDialog';

const ANY = 'any';

export function ProductThumb({ product, size = 'sm' }: { product: Product; size?: 'sm' | 'lg' }) {
  const image = product.images.find((i) => i.isPrimary) ?? product.images[0];
  const box = size === 'sm' ? 'size-10' : 'size-16';
  return image ? (
    <img
      src={image.thumbUrl}
      alt=""
      className={`${box} shrink-0 rounded-sm border border-border bg-surface object-contain`}
    />
  ) : (
    <span
      className={`${box} flex shrink-0 items-center justify-center rounded-sm bg-surface-muted text-text-muted`}
      aria-hidden
    >
      <Package className="size-5" strokeWidth={1.5} />
    </span>
  );
}

export function packText(product: Pick<Product, 'packSize' | 'uomCode' | 'packType'>): string {
  return `${product.packSize} ${product.uomCode} · ${product.packType}`;
}

/** Product list with filters (FR-ADM-03). Editing happens on the product page. */
export function ProductsPage() {
  const { t } = useTranslation(['catalogue', 'masters', 'common']);
  const lang = useLanguage();
  const navigate = useNavigate();
  const canManage = usePermission('products.manage');
  const queryClient = useQueryClient();

  const [q, setQ] = useState('');
  const [categoryId, setCategoryId] = useState(ANY);
  const [active, setActive] = useState(ANY);
  const [available, setAvailable] = useState(ANY);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [confirming, setConfirming] = useState<Product | null>(null);
  const [markingUnavailable, setMarkingUnavailable] = useState<Product | null>(null);

  const categories = useQuery({
    queryKey: ['masters', 'categories'],
    queryFn: ({ signal }) => masters.categories.list(signal),
  });
  const sort = sorting[0] ? `${sorting[0].id}:${sorting[0].desc ? 'desc' : 'asc'}` : undefined;
  const query = {
    page,
    pageSize,
    q: q.trim().length >= 2 ? q.trim() : undefined,
    categoryId: categoryId === ANY ? undefined : Number(categoryId),
    isActive: active === ANY ? undefined : (active as 'true' | 'false'),
    isAvailable: available === ANY ? undefined : (available as 'true' | 'false'),
    sort,
  };
  const products = useQuery({
    queryKey: ['products', query],
    queryFn: ({ signal }) => catalogueAdmin.products(query, signal),
    placeholderData: keepPreviousData,
  });

  const setStatus = useMutation({
    mutationFn: ({ id, ...status }: { id: number; isActive?: boolean; isAvailable?: boolean }) =>
      catalogueAdmin.setProductStatus(id, status),
    onSuccess: (p) => {
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      toast.success(t('products.toast.updated', { name: localized(p.nameEn, p.nameHi, lang) }));
      setConfirming(null);
    },
    onError: showApiError,
  });

  const name = (p: Product) => localized(p.nameEn, p.nameHi, lang);
  const categoryName = (p: Product) => {
    const c = categories.data?.find((x) => x.id === p.categoryId);
    return c ? localized(c.nameEn, c.nameHi, lang) : p.categoryName;
  };

  const columns: ColumnDef<Product, unknown>[] = [
    {
      id: 'nameEn',
      header: t('products.columns.product'),
      enableSorting: true,
      meta: { wrap: true },
      cell: ({ row }) => (
        <div className="flex min-w-52 items-center gap-3">
          <ProductThumb product={row.original} />
          <div className="flex flex-col">
            <span className="font-semibold">{name(row.original)}</span>
            <span className="text-caption text-text-muted">{packText(row.original)}</span>
          </div>
        </div>
      ),
    },
    {
      id: 'sku',
      header: t('products.columns.sku'),
      enableSorting: true,
      cell: ({ row }) => <span className="tabular">{row.original.sku}</span>,
    },
    {
      id: 'category',
      header: t('products.columns.category'),
      enableSorting: false,
      meta: { hideBelow: 'md' },
      cell: ({ row }) => categoryName(row.original),
    },
    {
      id: 'basePrice',
      header: t('products.columns.basePrice'),
      enableSorting: false,
      meta: { align: 'right' },
      cell: ({ row }) =>
        row.original.basePrice ? (
          <Money value={row.original.basePrice} />
        ) : (
          <Badge tone="warning">{t('products.noPrice')}</Badge>
        ),
    },
    {
      id: 'ordering',
      header: t('products.columns.ordering'),
      enableSorting: false,
      meta: { hideBelow: 'lg' },
      cell: ({ row }) =>
        row.original.orderMultiple > 1
          ? t('products.multipleOf', { n: row.original.orderMultiple })
          : t('products.minQty', { n: row.original.minOrderQty }),
    },
    {
      id: 'status',
      header: t('masters:fields.status'),
      enableSorting: false,
      cell: ({ row }) => <ProductStatusBadges product={row.original} />,
    },
    ...(canManage
      ? [
          {
            id: 'actions',
            enableSorting: false,
            header: () => <span className="sr-only">{t('ui:table.rowActions')}</span>,
            meta: { align: 'right' as const },
            cell: ({ row }: { row: { original: Product } }) => (
              <div onClick={(e) => e.stopPropagation()}>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t('masters:actions.rowMenu', { code: row.original.sku })}
                    >
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => navigate(String(row.original.id))}>
                      <Pencil aria-hidden />
                      {t('common:actions.edit')}
                    </DropdownMenuItem>
                    {row.original.isAvailable ? (
                      <DropdownMenuItem onSelect={() => setMarkingUnavailable(row.original)}>
                        <Ban aria-hidden />
                        {t('products.actions.markUnavailable')}
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem
                        onSelect={() =>
                          setStatus.mutate({ id: row.original.id, isAvailable: true })
                        }
                      >
                        <CheckCircle2 aria-hidden />
                        {t('products.actions.markAvailable')}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem onSelect={() => setConfirming(row.original)}>
                      <Power aria-hidden />
                      {row.original.isActive
                        ? t('masters:actions.deactivate')
                        : t('masters:actions.activate')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ),
          } satisfies ColumnDef<Product, unknown>,
        ]
      : []),
  ];

  const chips: FilterChip[] = [];
  if (categoryId !== ANY) {
    const c = categories.data?.find((x) => String(x.id) === categoryId);
    if (c) chips.push({ key: 'category', label: localized(c.nameEn, c.nameHi, lang) });
  }
  if (active !== ANY)
    chips.push({
      key: 'active',
      label: active === 'true' ? t('common:status.active') : t('common:status.inactive'),
    });
  if (available !== ANY)
    chips.push({
      key: 'available',
      label: available === 'true' ? t('products.available') : t('products.unavailable'),
    });
  const clear = (key: string) => {
    if (key === 'category') setCategoryId(ANY);
    if (key === 'active') setActive(ANY);
    if (key === 'available') setAvailable(ANY);
    setPage(1);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('products.title')}
        description={t('products.description')}
        actions={
          canManage ? (
            <Button asChild>
              <Link to="new">
                <Plus aria-hidden />
                {t('products.add')}
              </Link>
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
        placeholder={t('products.searchPlaceholder')}
        chips={chips}
        onRemoveChip={clear}
        onClearAll={() => {
          setCategoryId(ANY);
          setActive(ANY);
          setAvailable(ANY);
          setPage(1);
        }}
      >
        <FilterSelect
          label={t('products.columns.category')}
          value={categoryId}
          onChange={(v) => {
            setCategoryId(v);
            setPage(1);
          }}
          options={[
            { value: ANY, label: t('products.allCategories') },
            ...(categories.data ?? []).map((c) => ({
              value: String(c.id),
              label: localized(c.nameEn, c.nameHi, lang),
            })),
          ]}
        />
        <FilterSelect
          label={t('masters:fields.status')}
          value={active}
          onChange={(v) => {
            setActive(v);
            setPage(1);
          }}
          options={[
            { value: ANY, label: t('masters:list.allStatuses') },
            { value: 'true', label: t('common:status.active') },
            { value: 'false', label: t('common:status.inactive') },
          ]}
        />
        <FilterSelect
          label={t('products.availability')}
          value={available}
          onChange={(v) => {
            setAvailable(v);
            setPage(1);
          }}
          options={[
            { value: ANY, label: t('products.anyAvailability') },
            { value: 'true', label: t('products.available') },
            { value: 'false', label: t('products.unavailable') },
          ]}
        />
      </FilterBar>
      <DataTable
        columns={columns}
        data={products.data?.data ?? []}
        total={products.data?.meta.total ?? 0}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(s) => {
          setPageSize(s);
          setPage(1);
        }}
        sorting={sorting}
        onSortingChange={(s) => {
          setSorting(s);
          setPage(1);
        }}
        loading={products.isPending}
        error={products.isError}
        onRetry={() => void products.refetch()}
        getRowId={(p) => String(p.id)}
        onRowClick={(p) => navigate(String(p.id))}
        caption={t('products.title')}
        renderCard={(p) => (
          <div className="flex items-center gap-3">
            <ProductThumb product={p} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="font-semibold">{name(p)}</span>
              <span className="text-caption text-text-muted">
                {p.sku} · {packText(p)}
              </span>
              <div className="mt-1">
                <ProductStatusBadges product={p} />
              </div>
            </div>
            {p.basePrice ? <Money value={p.basePrice} className="font-semibold" /> : null}
          </div>
        )}
      />

      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={
          confirming
            ? t(
                confirming.isActive
                  ? 'masters:confirm.deactivateTitle'
                  : 'masters:confirm.activateTitle',
                { name: `${name(confirming)} (${confirming.sku})` },
              )
            : ''
        }
        description={
          confirming?.isActive ? t('products.deactivateBody') : t('masters:confirm.activateBody')
        }
        confirmLabel={
          confirming?.isActive ? t('masters:actions.deactivate') : t('masters:actions.activate')
        }
        destructive={!!confirming?.isActive}
        loading={setStatus.isPending}
        onConfirm={() =>
          confirming && setStatus.mutate({ id: confirming.id, isActive: !confirming.isActive })
        }
      />
      {markingUnavailable ? (
        <UnavailableDialog
          product={markingUnavailable}
          onClose={() => setMarkingUnavailable(null)}
        />
      ) : null}
    </div>
  );
}

export function ProductStatusBadges({ product }: { product: Product }) {
  const { t } = useTranslation(['catalogue', 'common']);
  return (
    <span className="flex flex-wrap gap-1">
      {product.isActive ? (
        product.isAvailable ? (
          <Badge tone="success">{t('products.available')}</Badge>
        ) : (
          <Badge tone="warning">{t('products.unavailable')}</Badge>
        )
      ) : (
        <Badge>{t('common:status.inactive')}</Badge>
      )}
    </span>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger variant="tinted" className="w-full sm:w-48" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

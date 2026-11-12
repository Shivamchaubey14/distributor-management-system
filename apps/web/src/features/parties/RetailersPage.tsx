import { zodResolver } from '@hookform/resolvers/zod';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  TbCircleCheck as CircleCheck,
  TbCircleOff as CircleSlash,
  TbMapPinOff as MapPinOff,
  TbPlus as Plus,
  TbBuildingStore as Store,
} from 'react-icons/tb';
import { useMemo, useState } from 'react';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  idSchema,
  mobileInputSchema,
  optionalText,
  pincodeSchema,
  requiredText,
  type Retailer,
} from '@dms/contracts';
import { formatIndianMobile } from '@dms/domain';
import { localized } from '@dms/i18n';
import { StatCard } from '@/components/common/cards';
import { DataTable } from '@/components/common/data-table';
import { FilterBar } from '@/components/common/forms';
import { SelectField, TextField, toId } from '@/components/common/form-fields';
import { SearchSelect } from '@/components/common/search-select';
import { PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';
import { Badge } from '@/components/ui/primitives';
import { catalogueAdmin, distributors, masters, profile, retailersAdmin } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { useAuth, usePermission } from '@/stores/auth';
import { Mobile, RetailerStatusBadge } from './shared';
import { ICONS } from '@/lib/icons';

const ANY = 'any';
type Tile = 'all' | 'ACTIVE' | 'INACTIVE' | 'missing';

/** All retailers across distributors (FR-RET-01..03, FR-RET-10). */
export function RetailersPage() {
  const { t } = useTranslation('parties');
  const canCreate = usePermission('retailers.create');
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('retailers.title')}
        description={t('retailers.description')}
        actions={
          canCreate ? (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden />
              {t('retailers.add')}
            </Button>
          ) : null
        }
      />
      <RetailersTable showDistributorFilter />
      {adding ? <RetailerFormDialog retailer={null} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

/** Tiles + filters + table; also embedded on a distributor's page. */
export function RetailersTable({
  distributorId: fixedDistributor,
  showDistributorFilter,
}: {
  distributorId?: number;
  showDistributorFilter?: boolean;
}) {
  const { t } = useTranslation(['parties', 'common']);
  const lang = useLanguage();
  const navigate = useNavigate();
  const areaBase = useAreaBase();
  const [params] = useSearchParams();
  const [q, setQ] = useState('');
  // The home screen's alert links here with ?missingLocation=true.
  const [tile, setTile] = useState<Tile>(
    params.get('missingLocation') === 'true' ? 'missing' : 'all',
  );
  const [routeId, setRouteId] = useState(ANY);
  const [distributorId, setDistributorId] = useState(ANY);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const routes = useQuery({
    queryKey: ['masters', 'routes'],
    queryFn: ({ signal }) => masters.routes.list(signal),
  });
  const options = useQuery({
    queryKey: ['distributors', 'options'],
    queryFn: ({ signal }) => catalogueAdmin.distributorOptions(signal),
    enabled: !!showDistributorFilter,
  });

  const base = {
    q: q.trim().length >= 2 ? q.trim() : undefined,
    routeId: routeId === ANY ? undefined : Number(routeId),
    distributorId: fixedDistributor ?? (distributorId === ANY ? undefined : Number(distributorId)),
  };
  const stats = useQuery({
    queryKey: ['retailers', 'stats', base],
    queryFn: ({ signal }) => retailersAdmin.stats(base, signal),
  });
  const query = {
    ...base,
    status: tile === 'ACTIVE' || tile === 'INACTIVE' ? tile : undefined,
    missingLocation: tile === 'missing' ? 'true' : undefined,
    page,
    pageSize,
  };
  const list = useQuery({
    queryKey: ['retailers', 'list', query],
    queryFn: ({ signal }) => retailersAdmin.list(query, signal),
    placeholderData: keepPreviousData,
  });

  const tName = (r: Retailer) => {
    const tr = routes.data?.find((x) => x.id === r.routeId);
    return tr ? localized(tr.nameEn, tr.nameHi, lang) : r.routeName;
  };

  const columns: ColumnDef<Retailer, unknown>[] = [
    {
      id: 'shop',
      header: t('retailers.columns.shop'),
      meta: { wrap: true },
      cell: ({ row }) => (
        <div className="flex min-w-44 flex-col">
          <span className="font-semibold">{row.original.shopName}</span>
          <span className="text-caption text-text-muted">
            {[row.original.code, row.original.ownerName].filter(Boolean).join(' · ')}
          </span>
        </div>
      ),
    },
    {
      id: 'mobile',
      header: t('distributors.columns.mobile'),
      cell: ({ row }) => <Mobile value={row.original.mobile} />,
    },
    ...(fixedDistributor
      ? []
      : [
          {
            id: 'distributor',
            header: t('retailers.columns.distributor'),
            meta: { hideBelow: 'md' as const, wrap: true },
            cell: ({ row }: { row: { original: Retailer } }) => row.original.distributorName,
          } satisfies ColumnDef<Retailer, unknown>,
        ]),
    {
      id: 'route',
      header: t('distributors.columns.route'),
      meta: { hideBelow: 'lg' },
      cell: ({ row }) => tName(row.original),
    },
    {
      id: 'location',
      header: t('retailers.columns.location'),
      meta: { hideBelow: 'lg' },
      cell: ({ row }) =>
        row.original.latitude === null ? (
          <Badge tone="warning">{t('retailers.missingLocation')}</Badge>
        ) : (
          <span className="text-caption text-text-muted">
            {t('retailers.accuracy', { m: row.original.locationAccuracyM ?? '—' })}
          </span>
        ),
    },
    {
      id: 'status',
      header: t('distributors.columns.status'),
      cell: ({ row }) => <RetailerStatusBadge status={row.original.status} />,
    },
  ];

  const tiles: {
    key: Tile;
    label: string;
    value?: number;
    icon: typeof Store;
    tone: 'info' | 'success' | 'neutral' | 'warning';
  }[] = [
    {
      key: 'all',
      label: t('retailers.tiles.total'),
      value: stats.data?.total,
      icon: Store,
      tone: 'info',
    },
    {
      key: 'ACTIVE',
      label: t('common:status.active'),
      value: stats.data?.active,
      icon: CircleCheck,
      tone: 'success',
    },
    {
      key: 'INACTIVE',
      label: t('common:status.inactive'),
      value: stats.data?.inactive,
      icon: CircleSlash,
      tone: 'neutral',
    },
    {
      key: 'missing',
      label: t('retailers.tiles.missing'),
      value: stats.data?.missingLocation,
      icon: MapPinOff,
      tone: 'warning',
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {tiles.map((x) => (
          <StatCard
            key={x.key}
            label={x.label}
            value={x.value ?? '—'}
            icon={x.icon}
            tone={x.tone}
            selected={tile === x.key}
            onSelect={() => {
              setTile(tile === x.key ? 'all' : x.key);
              setPage(1);
            }}
          />
        ))}
      </div>
      <FilterBar
        search={q}
        onSearch={(v) => {
          setQ(v);
          setPage(1);
        }}
        placeholder={t('retailers.searchPlaceholder')}
      >
        {showDistributorFilter ? (
          <SearchSelect
            variant="tinted"
            icon={ICONS.distributors}
            className="w-full sm:w-64"
            aria-label={t('retailers.columns.distributor')}
            value={distributorId}
            onChange={(v) => {
              setDistributorId(v);
              setPage(1);
            }}
            options={[
              { value: ANY, label: t('retailers.allDistributors') },
              ...(options.data ?? []).map((d) => ({
                value: String(d.id),
                label: d.firmName,
                hint: d.code,
              })),
            ]}
          />
        ) : null}
        <Select
          value={routeId}
          onValueChange={(v) => {
            setRouteId(v);
            setPage(1);
          }}
        >
          <SelectTrigger
            variant="tinted"
            className="w-full sm:w-48"
            aria-label={t('distributors.columns.route')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('distributors.allRoutes')}</SelectItem>
            {(routes.data ?? []).map((tr) => (
              <SelectItem key={tr.id} value={String(tr.id)}>
                {localized(tr.nameEn, tr.nameHi, lang)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterBar>
      <DataTable
        columns={columns}
        data={list.data?.data ?? []}
        total={list.data?.meta.total ?? 0}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(s) => {
          setPageSize(s);
          setPage(1);
        }}
        loading={list.isPending}
        error={list.isError}
        onRetry={() => void list.refetch()}
        getRowId={(r) => String(r.id)}
        onRowClick={(r) => navigate(`${areaBase}/retailers/${r.id}`)}
        caption={t('retailers.title')}
        renderCard={(r) => (
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-semibold">{r.shopName}</span>
              <span className="text-caption text-text-muted">
                {[r.code, formatIndianMobile(r.mobile), fixedDistributor ? null : r.distributorName]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {r.latitude === null ? (
                <span>
                  <Badge tone="warning">{t('retailers.missingLocation')}</Badge>
                </span>
              ) : null}
            </div>
            <RetailerStatusBadge status={r.status} />
          </div>
        )}
      />
    </div>
  );
}

const retailerFormSchema = z.object({
  distributorId: idSchema,
  routeId: idSchema,
  shopName: requiredText(150),
  ownerName: optionalText(120),
  mobile: mobileInputSchema,
  altMobile: mobileInputSchema.nullish(),
  address: optionalText(255),
  locality: optionalText(100),
  city: optionalText(80),
  pincode: pincodeSchema.nullish(),
});
type RetailerFormValues = z.input<typeof retailerFormSchema>;

/** Add a retailer for a distributor, or edit one (FR-RET-04, FR-RET-05). */
export function RetailerFormDialog({
  retailer,
  onClose,
}: {
  retailer: Retailer | null;
  onClose: () => void;
}) {
  const { t } = useTranslation(['parties', 'common', 'errors']);
  const queryClient = useQueryClient();
  const idempotencyKey = useMemo(() => crypto.randomUUID(), []);
  const ownDistributor = useAuth((s) => s.principal?.distributor?.id ?? null);
  const isDistributor = ownDistributor !== null;
  const options = useQuery({
    queryKey: ['distributors', 'options'],
    queryFn: ({ signal }) => catalogueAdmin.distributorOptions(signal),
    enabled: !isDistributor,
  });
  // A distributor picks from their own routes (D-07), read from their profile.
  const me = useQuery({
    queryKey: ['me', 'profile'],
    queryFn: ({ signal }) => profile.me(signal),
    enabled: isDistributor,
  });
  const defaults: RetailerFormValues = retailer
    ? {
        distributorId: retailer.distributorId,
        routeId: retailer.routeId,
        shopName: retailer.shopName,
        ownerName: retailer.ownerName,
        mobile: formatIndianMobile(retailer.mobile),
        altMobile: retailer.altMobile ? formatIndianMobile(retailer.altMobile) : null,
        address: retailer.address,
        locality: retailer.locality,
        city: retailer.city,
        pincode: retailer.pincode,
      }
    : {
        distributorId: ownDistributor ?? 0,
        routeId: 0,
        shopName: '',
        ownerName: null,
        mobile: '',
        altMobile: null,
        address: null,
        locality: null,
        city: null,
        pincode: null,
      };
  const form = useForm<RetailerFormValues>({
    resolver: zodResolver(retailerFormSchema),
    defaultValues: defaults,
  });
  const distributorId = Number(useWatch({ control: form.control, name: 'distributorId' })) || null;
  const owner = useQuery({
    queryKey: ['distributors', 'detail', distributorId],
    queryFn: ({ signal }) => distributors.get(distributorId!, signal),
    enabled: distributorId !== null && !isDistributor,
  });
  const routeOptions = (isDistributor ? me.data?.distributor.routes : owner.data?.routes) ?? [];

  const save = useMutation({
    mutationFn: (v: RetailerFormValues) => {
      const { distributorId: dId, ...rest } = retailerFormSchema.parse(v);
      return retailer
        ? retailersAdmin.update(retailer.id, { ...rest, version: retailer.version })
        : retailersAdmin.create({ ...rest, distributorId: dId }, idempotencyKey);
    },
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['retailers'] });
      queryClient.setQueryData(['retailers', 'detail', r.id], r);
      toast.success(
        t(retailer ? 'retailers.toast.saved' : 'retailers.toast.added', { name: r.shopName }),
      );
      onClose();
    },
    onError: (e) => handleFormError(form, e, Object.keys(defaults)),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {retailer ? t('retailers.editTitle', { name: retailer.shopName }) : t('retailers.add')}
          </DialogTitle>
          <DialogDescription>{t('retailers.formHint')}</DialogDescription>
        </DialogHeader>
        <FormProvider {...form}>
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={form.handleSubmit((v) => save.mutate(v))}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {retailer || isDistributor ? null : (
                <SelectField<RetailerFormValues>
                  name="distributorId"
                  label={t('retailers.columns.distributor')}
                  required
                  options={(options.data ?? []).map((d) => ({
                    value: String(d.id),
                    label: `${d.firmName} (${d.code})`,
                  }))}
                  toValue={(v) => {
                    form.setValue('routeId', 0);
                    return toId(v) ?? 0;
                  }}
                />
              )}
              <SelectField<RetailerFormValues>
                key={distributorId ?? 'none'}
                name="routeId"
                label={t('distributors.columns.route')}
                helper={t('retailers.routeHelper')}
                required
                options={routeOptions.map((tr) => ({
                  value: String(tr.id),
                  label: tr.name,
                }))}
                toValue={(v) => toId(v) ?? 0}
              />
              <TextField<RetailerFormValues>
                name="shopName"
                label={t('retailers.columns.shop')}
                required
              />
              <TextField<RetailerFormValues>
                name="ownerName"
                label={t('retailers.fields.owner')}
                optional
              />
              <TextField<RetailerFormValues>
                name="mobile"
                label={t('distributors.columns.mobile')}
                helper={t('retailers.mobileHelper')}
                inputMode="tel"
                leading="+91"
                required
              />
              <TextField<RetailerFormValues>
                name="altMobile"
                label={t('distributors.fields.altMobile')}
                inputMode="tel"
                leading="+91"
                optional
              />
              <TextField<RetailerFormValues>
                name="address"
                label={t('distributors.fields.address1')}
                optional
              />
              <TextField<RetailerFormValues>
                name="locality"
                label={t('distributors.fields.locality')}
                optional
              />
              <TextField<RetailerFormValues>
                name="city"
                label={t('distributors.fields.city')}
                optional
              />
              <TextField<RetailerFormValues>
                name="pincode"
                label={t('distributors.fields.pincode')}
                inputMode="numeric"
                maxLength={6}
                optional
              />
            </div>
            <p className="text-caption text-text-muted">{t('retailers.locationNote')}</p>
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

/** "/admin" or "/app", so shared screens link within the area they are shown in. */
export function useAreaBase(): '/admin' | '/app' {
  return useLocation().pathname.startsWith('/app') ? '/app' : '/admin';
}

/** Distributor portal: my retailers (FR-RET-01..05). */
export function PortalRetailersPage() {
  const { t } = useTranslation('parties');
  const distributorId = useAuth((s) => s.principal?.distributor?.id);
  const canCreate = usePermission('retailers.create');
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('retailers.portalTitle')}
        description={t('retailers.portalDescription')}
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/app/retailer-prices">
                <ICONS.prices aria-hidden />
                {t('nav:retailerPrices')}
              </Link>
            </Button>
            {canCreate ? (
              <Button onClick={() => setAdding(true)}>
                <Plus aria-hidden />
                {t('retailers.add')}
              </Button>
            ) : null}
          </>
        }
      />
      {distributorId ? <RetailersTable distributorId={distributorId} /> : null}
      {adding ? <RetailerFormDialog retailer={null} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

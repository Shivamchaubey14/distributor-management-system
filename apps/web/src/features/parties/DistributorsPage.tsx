import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import type { TbTruck as Truck } from 'react-icons/tb';
import {
  TbBan as Ban,
  TbCircleCheck as CircleCheck,
  TbClockHour3 as Clock3,
  TbPlus as Plus,
  TbCircleX as XCircle,
} from 'react-icons/tb';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import type { Distributor } from '@dms/contracts';
import { localized } from '@dms/i18n';
import { StatCard } from '@/components/common/cards';
import { DataTable } from '@/components/common/data-table';
import { NumberText } from '@/components/common/format';
import { FilterBar } from '@/components/common/forms';
import { PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';
import { distributors, masters } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { usePermission } from '@/stores/auth';
import { DistributorStatusBadge, Mobile } from './shared';
import { ICONS } from '@/lib/icons';

const ANY = 'any';
type Tile = 'all' | 'ACTIVE' | 'PENDING_APPROVAL' | 'INACTIVE' | 'SUSPENDED' | 'REJECTED';

/** Distributor list with status tiles, search and a route filter (FR-ADM-01). */
export function DistributorsPage() {
  const { t } = useTranslation(['parties', 'common']);
  const lang = useLanguage();
  const navigate = useNavigate();
  const canCreate = usePermission('distributors.create');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<Tile>('all');
  const [routeId, setRouteId] = useState(ANY);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [sorting, setSorting] = useState<SortingState>([]);

  const routes = useQuery({
    queryKey: ['masters', 'routes'],
    queryFn: ({ signal }) => masters.routes.list(signal),
  });
  const filter = {
    q: q.trim().length >= 2 ? q.trim() : undefined,
    routeId: routeId === ANY ? undefined : Number(routeId),
  };
  const stats = useQuery({
    queryKey: ['distributors', 'stats', filter],
    queryFn: ({ signal }) => distributors.stats(filter, signal),
  });
  const query = {
    ...filter,
    status: status === 'all' ? undefined : status,
    page,
    pageSize,
    sort: sorting[0] ? `${sorting[0].id}:${sorting[0].desc ? 'desc' : 'asc'}` : undefined,
  };
  const list = useQuery({
    queryKey: ['distributors', 'list', query],
    queryFn: ({ signal }) => distributors.list(query, signal),
    placeholderData: keepPreviousData,
  });

  const primary = (d: Distributor) => d.routes.find((x) => x.isPrimary);
  const routeName = (id: number, fallback: string) => {
    const tr = routes.data?.find((x) => x.id === id);
    return tr ? localized(tr.nameEn, tr.nameHi, lang) : fallback;
  };

  const columns: ColumnDef<Distributor, unknown>[] = [
    {
      id: 'firmName',
      header: t('distributors.columns.firm'),
      meta: { wrap: true },
      cell: ({ row }) => (
        <div className="flex min-w-48 flex-col">
          <span className="font-semibold">{row.original.firmName}</span>
          <span className="text-caption text-text-muted">{row.original.ownerName}</span>
        </div>
      ),
    },
    {
      id: 'code',
      header: t('distributors.columns.code'),
      cell: ({ row }) => <span className="tabular">{row.original.code ?? '—'}</span>,
    },
    {
      id: 'route',
      header: t('distributors.columns.route'),
      enableSorting: false,
      meta: { hideBelow: 'md' },
      cell: ({ row }) => {
        const p = primary(row.original);
        if (!p) return '—';
        const more = row.original.routes.length - 1;
        return (
          <span>
            {routeName(p.id, p.name)}
            {more > 0 ? (
              <span className="ml-1 text-caption text-text-muted">
                {t('distributors.moreRoutes', { count: more })}
              </span>
            ) : null}
          </span>
        );
      },
    },
    {
      id: 'mobile',
      header: t('distributors.columns.mobile'),
      enableSorting: false,
      meta: { hideBelow: 'lg' },
      cell: ({ row }) => <Mobile value={row.original.mobile} />,
    },
    {
      id: 'retailers',
      header: t('distributors.columns.retailers'),
      enableSorting: false,
      meta: { align: 'right', hideBelow: 'lg' },
      cell: ({ row }) => <NumberText value={row.original.retailerCount} />,
    },
    {
      id: 'status',
      header: t('distributors.columns.status'),
      enableSorting: false,
      cell: ({ row }) => <DistributorStatusBadge status={row.original.status} />,
    },
  ];

  const tiles: {
    key: Tile;
    value: number | undefined;
    icon: typeof Truck;
    tone: 'info' | 'success' | 'warning' | 'danger' | 'neutral';
  }[] = [
    { key: 'all', value: stats.data?.total, icon: ICONS.distributors, tone: 'info' },
    { key: 'ACTIVE', value: stats.data?.active, icon: CircleCheck, tone: 'success' },
    { key: 'PENDING_APPROVAL', value: stats.data?.pendingApproval, icon: Clock3, tone: 'warning' },
    { key: 'SUSPENDED', value: stats.data?.suspended, icon: Ban, tone: 'danger' },
    { key: 'INACTIVE', value: stats.data?.inactive, icon: XCircle, tone: 'neutral' },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('distributors.title')}
        description={t('distributors.description')}
        actions={
          canCreate ? (
            <Button asChild>
              <Link to="new">
                <Plus aria-hidden />
                {t('distributors.add')}
              </Link>
            </Button>
          ) : null
        }
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {tiles.map((tile) => (
          <StatCard
            key={tile.key}
            label={
              tile.key === 'all' ? t('distributors.tiles.all') : t(`distributorStatus.${tile.key}`)
            }
            value={tile.value ?? '—'}
            icon={tile.icon}
            tone={tile.tone}
            selected={status === tile.key}
            onSelect={() => {
              setStatus(status === tile.key ? 'all' : tile.key);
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
        placeholder={t('distributors.searchPlaceholder')}
      >
        <Select
          value={routeId}
          onValueChange={(v) => {
            setRouteId(v);
            setPage(1);
          }}
        >
          <SelectTrigger
            variant="tinted"
            className="w-full sm:w-52"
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
        {status === 'REJECTED' ? null : (
          <Button
            variant="ghost"
            onClick={() => {
              setStatus('REJECTED');
              setPage(1);
            }}
          >
            {t('distributors.showRejected', { count: stats.data?.rejected ?? 0 })}
          </Button>
        )}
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
        sorting={sorting}
        onSortingChange={setSorting}
        loading={list.isPending}
        error={list.isError}
        onRetry={() => void list.refetch()}
        getRowId={(d) => String(d.id)}
        onRowClick={(d) => navigate(String(d.id))}
        caption={t('distributors.title')}
        emptyTitle={status === 'PENDING_APPROVAL' ? t('registrations.empty') : undefined}
        renderCard={(d) => (
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-semibold">{d.firmName}</span>
              <span className="text-caption text-text-muted">
                {[d.code, d.ownerName, primary(d)?.name].filter(Boolean).join(' · ')}
              </span>
            </div>
            <DistributorStatusBadge status={d.status} />
          </div>
        )}
      />
    </div>
  );
}

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  TbFileSpreadsheet as FileSpreadsheet,
  TbStack2 as Layers,
  TbPlus as Plus,
} from 'react-icons/tb';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Price } from '@dms/contracts';
import { PRICE_SCOPES } from '@dms/domain';
import { localized } from '@dms/i18n';
import { DataTable } from '@/components/common/data-table';
import { Money, TimeText } from '@/components/common/format';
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
import { Badge, Tabs, TabsList, TabsTrigger } from '@/components/ui/primitives';
import { catalogueAdmin } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { usePermission } from '@/stores/auth';
import { AddPriceDialog, PriceImportDialog } from './PriceDialogs';

type View = 'current' | 'history';
const ANY = 'any';

/**
 * Price list (FR-ADM-05). "Current" shows the rows in force now at every
 * level; "History" shows every row including scheduled ones. Rows are never
 * edited: a new price is added with a start date and the previous one ends.
 */
export function PricesPage() {
  const { t } = useTranslation(['catalogue', 'common']);
  const lang = useLanguage();
  const canManage = usePermission('prices.manage');
  const [view, setView] = useState<View>('current');
  const [q, setQ] = useState('');
  const [scope, setScope] = useState(ANY);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [dialog, setDialog] = useState<'add' | 'import' | null>(null);
  // Fixed per page view so the "current" query key stays stable.
  const now = useMemo(() => new Date().toISOString(), []);

  const query = {
    page,
    pageSize,
    q: q.trim().length >= 2 ? q.trim() : undefined,
    scope: scope === ANY ? undefined : (scope as Price['scope']),
    at: view === 'current' ? now : undefined,
  };
  const prices = useQuery({
    queryKey: ['prices', query],
    queryFn: ({ signal }) => catalogueAdmin.prices(query, signal),
    placeholderData: keepPreviousData,
  });

  const nowMs = Date.parse(now);
  const columns: ColumnDef<Price, unknown>[] = [
    {
      id: 'product',
      header: t('prices.columns.product'),
      meta: { wrap: true },
      cell: ({ row }) => (
        <div className="flex min-w-48 flex-col">
          <span className="font-semibold">
            {localized(row.original.productNameEn, row.original.productNameHi, lang)}{' '}
            {row.original.productPack}
          </span>
          <span className="text-caption text-text-muted tabular">{row.original.productSku}</span>
        </div>
      ),
    },
    {
      id: 'level',
      header: t('prices.columns.level'),
      cell: ({ row }) => <ScopeBadge price={row.original} />,
    },
    {
      id: 'price',
      header: t('prices.columns.price'),
      meta: { align: 'right' },
      cell: ({ row }) => <Money value={row.original.price} className="font-semibold" />,
    },
    {
      id: 'retail',
      header: t('prices.columns.retail'),
      meta: { align: 'right', hideBelow: 'sm' },
      cell: ({ row }) =>
        row.original.retailPrice ? <Money value={row.original.retailPrice} /> : '—',
    },
    {
      id: 'purchase',
      header: t('prices.columns.purchase'),
      meta: { align: 'right', hideBelow: 'md' },
      cell: ({ row }) =>
        row.original.purchasePrice ? (
          <Money value={row.original.purchasePrice} className="text-text-secondary" />
        ) : (
          '—'
        ),
    },
    {
      id: 'mrp',
      header: t('prices.columns.mrp'),
      meta: { align: 'right', hideBelow: 'md' },
      cell: ({ row }) => (row.original.mrp ? <Money value={row.original.mrp} /> : '—'),
    },
    {
      id: 'gst',
      header: t('prices.columns.gst'),
      meta: { align: 'right', hideBelow: '2xl' },
      cell: ({ row }) => <span className="tabular">{row.original.taxRate}%</span>,
    },
    {
      id: 'from',
      header: t('prices.columns.effectiveFrom'),
      meta: { hideBelow: 'sm' },
      cell: ({ row }) => <TimeText value={row.original.effectiveFrom} withDate />,
    },
    ...(view === 'history'
      ? ([
          {
            id: 'to',
            header: t('prices.columns.effectiveTo'),
            meta: { hideBelow: 'md' },
            cell: ({ row }) =>
              row.original.effectiveTo ? (
                <TimeText value={row.original.effectiveTo} withDate />
              ) : (
                '—'
              ),
          },
          {
            id: 'state',
            header: t('prices.columns.state'),
            cell: ({ row }) => <PriceState price={row.original} nowMs={nowMs} />,
          },
          {
            id: 'by',
            header: t('prices.columns.createdBy'),
            meta: { hideBelow: 'lg' },
            cell: ({ row }) => row.original.createdBy,
          },
        ] satisfies ColumnDef<Price, unknown>[])
      : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('prices.title')}
        description={t('prices.description')}
        actions={
          canManage ? (
            <>
              <Button onClick={() => setDialog('import')}>
                <FileSpreadsheet aria-hidden />
                {t('prices.import.open')}
              </Button>
              <Button onClick={() => setDialog('add')}>
                <Plus aria-hidden />
                {t('prices.add')}
              </Button>
            </>
          ) : null
        }
      />
      <Tabs
        value={view}
        onValueChange={(v) => {
          setView(v as View);
          setPage(1);
        }}
      >
        <TabsList>
          <TabsTrigger value="current">{t('prices.tabs.current')}</TabsTrigger>
          <TabsTrigger value="history">{t('prices.tabs.history')}</TabsTrigger>
        </TabsList>
      </Tabs>
      <FilterBar
        search={q}
        onSearch={(v) => {
          setQ(v);
          setPage(1);
        }}
        placeholder={t('prices.searchPlaceholder')}
      >
        <Select
          value={scope}
          onValueChange={(v) => {
            setScope(v);
            setPage(1);
          }}
        >
          <SelectTrigger
            variant="tinted"
            icon={Layers}
            className="w-full sm:w-52"
            aria-label={t('prices.columns.level')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('prices.allLevels')}</SelectItem>
            {PRICE_SCOPES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`prices.scope.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterBar>
      <DataTable
        columns={columns}
        data={prices.data?.data ?? []}
        total={prices.data?.meta.total ?? 0}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(s) => {
          setPageSize(s);
          setPage(1);
        }}
        loading={prices.isPending}
        error={prices.isError}
        onRetry={() => void prices.refetch()}
        getRowId={(p) => String(p.id)}
        caption={t('prices.title')}
        renderCard={(p) => (
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="font-semibold">
                {localized(p.productNameEn, p.productNameHi, lang)} {p.productPack}
              </span>
              <ScopeBadge price={p} />
              <span className="text-caption text-text-muted">
                {t('prices.fromShort')} <TimeText value={p.effectiveFrom} withDate />
              </span>
            </div>
            <Money value={p.price} className="font-semibold" />
          </div>
        )}
      />
      {dialog === 'add' ? <AddPriceDialog onClose={() => setDialog(null)} /> : null}
      {dialog === 'import' ? <PriceImportDialog onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

function ScopeBadge({ price }: { price: Price }) {
  const { t } = useTranslation('catalogue');
  const tone = price.scope === 'BASE' ? 'neutral' : price.scope === 'ROUTE' ? 'info' : 'warning';
  return (
    <Badge tone={tone}>
      {t(`prices.scope.${price.scope}`)}
      {price.scopeLabel ? ` · ${price.scopeLabel}` : ''}
    </Badge>
  );
}

function PriceState({ price, nowMs }: { price: Price; nowMs: number }) {
  const { t } = useTranslation('catalogue');
  if (Date.parse(price.effectiveFrom) > nowMs)
    return <Badge tone="info">{t('prices.state.scheduled')}</Badge>;
  if (price.effectiveTo && Date.parse(price.effectiveTo) <= nowMs)
    return <Badge>{t('prices.state.ended')}</Badge>;
  return <Badge tone="success">{t('prices.state.current')}</Badge>;
}

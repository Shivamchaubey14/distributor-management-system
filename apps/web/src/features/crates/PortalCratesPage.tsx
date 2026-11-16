import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  TbAlertTriangle as AlertTriangle,
  TbArrowBarToDown as ArrowDownToLine,
  TbArrowBarUp as ArrowUpFromLine,
  TbBox as Boxes,
  TbBuildingStore as Store,
} from 'react-icons/tb';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { isApiError } from '@dms/api-client';
import type { CrateTxn } from '@dms/contracts';
import { addDays, businessDateOf } from '@dms/domain';
import { formatBusinessDate } from '@dms/i18n';
import { DataTable } from '@/components/common/data-table';
import { DatePicker } from '@/components/common/date-picker';
import { ConfirmDialog, FormField } from '@/components/common/forms';
import { SearchSelect } from '@/components/common/search-select';
import { PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/primitives';
import { crates, retailersAdmin } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useAuth } from '@/stores/auth';
import {
  CrateLinesEditor,
  CrateStatusBadge,
  CrateTypeName,
  linesToItems,
  useCrateTypes,
} from './shared';
import { DailyCrates } from './DailyCrates';

type Kind = 'RETAILER_RETURN' | 'RETAILER_ISSUE';

/** Distributor crates: balances, record a return or issue, history (FR-CRT-01..10). */
export function PortalCratesPage() {
  const { t } = useTranslation('crates');
  const [tab, setTab] = useState('record');
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('portal.title')} description={t('portal.description')} />
      <Balances />
      <Tabs value={tab} onValueChange={setTab} className="flex flex-col gap-4">
        <TabsList className="self-start">
          <TabsTrigger value="record">{t('portal.tabs.record')}</TabsTrigger>
          <TabsTrigger value="daily">{t('portal.tabs.daily')}</TabsTrigger>
          <TabsTrigger value="history">{t('portal.tabs.history')}</TabsTrigger>
        </TabsList>
        <TabsContent value="record">
          <RecordForm onDone={() => setTab('history')} />
        </TabsContent>
        <TabsContent value="daily">
          <DailyCrates />
        </TabsContent>
        <TabsContent value="history">
          <History />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Balances() {
  const { t } = useTranslation('crates');
  const distributorId = useAuth((s) => s.principal?.distributor?.id);
  const types = useCrateTypes();
  const mine = useQuery({
    queryKey: ['crates', 'balances', 'DISTRIBUTOR', distributorId],
    queryFn: ({ signal }) =>
      crates.balances({ partyType: 'DISTRIBUTOR', page: 1, pageSize: 1 }, signal),
  });
  const shops = useQuery({
    queryKey: ['crates', 'balances', 'RETAILER', 'all'],
    queryFn: ({ signal }) =>
      crates.balances({ partyType: 'RETAILER', page: 1, pageSize: 100 }, signal),
  });
  const held = mine.data?.data[0];
  const withShops = new Map<number, number>();
  for (const r of shops.data?.data ?? [])
    for (const b of r.balances)
      withShops.set(b.crateTypeId, (withShops.get(b.crateTypeId) ?? 0) + b.balance);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="border-primary/20 bg-gradient-to-br from-primary-soft to-surface to-60%">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Boxes className="size-5 text-primary" aria-hidden />
            {t('portal.held')}
          </CardTitle>
          <span className="font-display text-title tabular">{held?.total ?? '—'}</span>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col gap-2">
            {(types.data ?? []).map((ct) => (
              <li key={ct.id} className="flex items-center justify-between text-sm">
                <CrateTypeName type={ct} />
                <span className="font-semibold tabular">
                  {held?.balances.find((b) => b.crateTypeId === ct.id)?.balance ?? 0}
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <Card className="border-fresh/30 bg-gradient-to-br from-success-soft to-surface to-60%">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Store className="size-5 text-success-text" aria-hidden />
            {t('portal.withRetailers')}
          </CardTitle>
          <span className="font-display text-title tabular">
            {[...withShops.values()].reduce((a, b) => a + b, 0)}
          </span>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col gap-2">
            {(types.data ?? []).map((ct) => (
              <li key={ct.id} className="flex items-center justify-between text-sm">
                <CrateTypeName type={ct} />
                <span className="font-semibold tabular">{withShops.get(ct.id) ?? 0}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

function RecordForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation(['crates', 'common', 'errors']);
  const queryClient = useQueryClient();
  const today = businessDateOf(new Date());
  const [kind, setKind] = useState<Kind>('RETAILER_RETURN');
  const [retailerId, setRetailerId] = useState('');
  const [date, setDate] = useState(today);
  const [lines, setLines] = useState<Record<number, number>>({});
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmNegative, setConfirmNegative] = useState(false);
  const key = useRef(crypto.randomUUID());
  // Only active retailers can be chosen (FR-RET-07).
  const retailers = useQuery({
    queryKey: ['retailers', 'list', { status: 'ACTIVE', pageSize: 100 }],
    queryFn: ({ signal }) =>
      retailersAdmin.list({ status: 'ACTIVE', page: 1, pageSize: 100 }, signal),
  });
  const balance = useQuery({
    queryKey: ['crates', 'balances', 'RETAILER', Number(retailerId)],
    queryFn: ({ signal }) =>
      crates.balances(
        { partyType: 'RETAILER', retailerId: Number(retailerId), page: 1, pageSize: 1 },
        signal,
      ),
    enabled: !!retailerId,
  });
  const current = balance.data?.data[0];
  const hints = useMemo(
    () =>
      current
        ? Object.fromEntries(
            current.balances.map((b) => [b.crateTypeId, t('record.holds', { count: b.balance })]),
          )
        : undefined,
    [current, t],
  );
  // FR-CRT-14: warn (do not block) when a return would take the shop below zero.
  const goesNegative =
    kind === 'RETAILER_RETURN' &&
    !!current &&
    Object.entries(lines).some(
      ([id, q]) =>
        q > 0 && (current.balances.find((b) => b.crateTypeId === Number(id))?.balance ?? 0) - q < 0,
    );

  const save = useMutation({
    mutationFn: () => {
      const input = {
        retailerId: Number(retailerId),
        txnDate: date,
        items: linesToItems(lines),
        notes: notes.trim() || null,
      };
      return kind === 'RETAILER_RETURN'
        ? crates.recordReturn(input, key.current)
        : crates.recordIssue(input, key.current);
    },
    onSuccess: (txn) => {
      key.current = crypto.randomUUID();
      setLines({});
      setNotes('');
      void queryClient.invalidateQueries({ queryKey: ['crates'] });
      void queryClient.invalidateQueries({ queryKey: ['orders', 'demand'] });
      toast.success(
        t(kind === 'RETAILER_RETURN' ? 'record.returnSaved' : 'record.issueSaved', {
          number: txn.txnNumber,
        }),
      );
      onDone();
    },
    onError: (e) => {
      if (isApiError(e, 'BACKDATE_LIMIT_EXCEEDED')) {
        setError(t('errors:BACKDATE_LIMIT_EXCEEDED'));
        return;
      }
      showApiError(e);
    },
  });

  const submit = () => {
    if (!retailerId || linesToItems(lines).length === 0) {
      setError(t('record.missing'));
      return;
    }
    setError(null);
    if (goesNegative) setConfirmNegative(true);
    else save.mutate();
  };

  return (
    <Card className="p-4 sm:p-6">
      <div className="flex flex-col gap-5">
        <div role="radiogroup" aria-label={t('record.kind')} className="grid gap-3 sm:grid-cols-2">
          {(
            [
              ['RETAILER_RETURN', ArrowDownToLine, 'from-success-soft border-fresh/40'],
              ['RETAILER_ISSUE', ArrowUpFromLine, 'from-warning-soft border-warning/40'],
            ] as const
          ).map(([value, Icon, tone]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={kind === value}
              onClick={() => setKind(value)}
              className={cn(
                'flex items-center gap-3 rounded-xl border p-4 text-left transition-colors',
                kind === value
                  ? `bg-gradient-to-br to-surface ring-2 ring-primary/25 ${tone}`
                  : 'border-border bg-surface hover:border-primary/40',
              )}
            >
              <span
                className="flex size-11 items-center justify-center rounded-xl bg-gradient-to-br from-primary-accent to-primary text-text-on-primary shadow-sm"
                aria-hidden
              >
                <Icon className="size-5" />
              </span>
              <span>
                <span className="block font-semibold">{t(`kinds.${value}`)}</span>
                <span className="block text-caption text-text-muted">
                  {t(`kindsHint.${value}`)}
                </span>
              </span>
            </button>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t('record.retailer')} required>
            <SearchSelect
              value={retailerId}
              onChange={(v) => {
                setRetailerId(v);
                setError(null);
              }}
              placeholder={t('record.chooseRetailer')}
              options={(retailers.data?.data ?? []).map((r) => ({
                value: String(r.id),
                label: r.shopName,
                hint: `${r.code} · ${r.ownerName ?? ''}`,
              }))}
            />
          </FormField>
          <FormField label={t('record.date')} helper={t('record.dateHelper')} required>
            {/* The server enforces the back-dating setting (Q-16 default: 3 days). */}
            <DatePicker value={date} min={addDays(today, -3)} max={today} onChange={setDate} />
          </FormField>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-label text-text">{t('record.crates')}</legend>
          <CrateLinesEditor
            lines={lines}
            onChange={(l) => {
              setLines(l);
              setError(null);
            }}
            hints={hints}
          />
        </fieldset>
        {goesNegative ? (
          <p className="flex items-center gap-2 rounded-md bg-warning-soft px-3 py-2 text-sm text-warning-text">
            <AlertTriangle className="size-4 shrink-0" aria-hidden />
            {t('record.negativeWarning')}
          </p>
        ) : null}
        <FormField label={t('record.notes')}>
          <Textarea
            rows={2}
            maxLength={500}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </FormField>
        {error ? (
          <p role="alert" className="text-caption text-danger-text">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end">
          <Button loading={save.isPending} onClick={submit}>
            {t(kind === 'RETAILER_RETURN' ? 'record.saveReturn' : 'record.saveIssue')}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={confirmNegative}
        onOpenChange={setConfirmNegative}
        title={t('record.negativeTitle')}
        description={t('record.negativeWarning')}
        confirmLabel={t('record.saveAnyway')}
        destructive={false}
        onConfirm={() => {
          setConfirmNegative(false);
          save.mutate();
        }}
      />
    </Card>
  );
}

function History() {
  const { t } = useTranslation(['crates', 'common']);
  const lang = useLanguage();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [cancelling, setCancelling] = useState<CrateTxn | null>(null);
  const query = { page, pageSize: 20 };
  const list = useQuery({
    queryKey: ['crates', 'txns', 'portal', query],
    queryFn: ({ signal }) => crates.transactions(query, signal),
    placeholderData: keepPreviousData,
  });
  const cancel = useMutation({
    mutationFn: (txn: CrateTxn) => crates.cancel(txn.id),
    onSuccess: (txn) => {
      void queryClient.invalidateQueries({ queryKey: ['crates'] });
      void queryClient.invalidateQueries({ queryKey: ['orders', 'demand'] });
      toast.success(t('history.cancelled', { number: txn.txnNumber }));
      setCancelling(null);
    },
    onError: showApiError,
  });
  const columns: ColumnDef<CrateTxn, unknown>[] = [
    {
      id: 'number',
      header: t('history.number'),
      cell: ({ row }) => <span className="font-semibold tabular">{row.original.txnNumber}</span>,
    },
    {
      id: 'date',
      header: t('history.date'),
      cell: ({ row }) => formatBusinessDate(row.original.txnDate, lang),
    },
    {
      id: 'kind',
      header: t('history.kind'),
      cell: ({ row }) => t(`kinds.${row.original.txnType}`),
    },
    {
      id: 'party',
      header: t('history.party'),
      meta: { wrap: true },
      cell: ({ row }) =>
        row.original.retailer?.name ??
        (row.original.orderNumber
          ? t('history.forOrder', { number: row.original.orderNumber })
          : t('history.dairy')),
    },
    {
      id: 'items',
      header: t('history.crates'),
      meta: { wrap: true },
      cell: ({ row }) =>
        row.original.items
          .map((i) => `${i.crateTypeName} × ${i.verifiedQuantity ?? i.quantity}`)
          .join(', '),
    },
    {
      id: 'status',
      header: t('history.status'),
      cell: ({ row }) => <CrateStatusBadge status={row.original.status} />,
    },
    {
      id: 'actions',
      header: () => <span className="sr-only">{t('ui:table.rowActions')}</span>,
      meta: { align: 'right' },
      cell: ({ row }) =>
        row.original.canCancel ? (
          <Button size="sm" variant="ghost" onClick={() => setCancelling(row.original)}>
            {t('common:actions.cancel')}
          </Button>
        ) : null,
    },
  ];
  return (
    <>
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
        getRowId={(x) => String(x.id)}
        emptyTitle={t('history.empty')}
        caption={t('portal.tabs.history')}
        renderCard={(x) => (
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-semibold tabular">{x.txnNumber}</span>
              <span className="text-caption text-text-muted">
                {t(`kinds.${x.txnType}`)} · {x.retailer?.name ?? t('history.dairy')} ·{' '}
                {formatBusinessDate(x.txnDate, lang)}
              </span>
            </div>
            <CrateStatusBadge status={x.status} />
          </div>
        )}
      />
      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={t('history.cancelTitle', { number: cancelling?.txnNumber ?? '' })}
        description={t('history.cancelBody')}
        confirmLabel={t('history.cancelConfirm')}
        loading={cancel.isPending}
        onConfirm={() => cancelling && cancel.mutate(cancelling)}
      />
    </>
  );
}

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { TbCircleCheck as CheckCircle2, TbScale as Scale, TbTruck as Truck } from 'react-icons/tb';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { CrateBalance, CrateTxn } from '@dms/contracts';
import { businessDateOf, CRATE_TXN_STATUSES, CRATE_TXN_TYPES } from '@dms/domain';
import { formatBusinessDate } from '@dms/i18n';
import { DataTable } from '@/components/common/data-table';
import { DatePicker } from '@/components/common/date-picker';
import { FilterBar, FormField } from '@/components/common/forms';
import { SearchSelect } from '@/components/common/search-select';
import { PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives';
import { DailyCrates } from './DailyCrates';
import { catalogueAdmin, crates, retailersAdmin } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { usePermission } from '@/stores/auth';
import {
  BalanceChips,
  CrateLinesEditor,
  CrateStatusBadge,
  linesToItems,
  useCrateTypes,
} from './shared';
import { ICONS } from '@/lib/icons';

const ANY = 'any';

/** Crates for staff: balances, the movement ledger with verification, dairy movements and adjustments (FR-CRT-07..13). */
export function AdminCratesPage() {
  const { t } = useTranslation('crates');
  const canDairy = usePermission('crates.dairy');
  const canAdjust = usePermission('crates.adjust');
  const [dialog, setDialog] = useState<'dairy' | 'adjust' | null>(null);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('admin.title')}
        description={t('admin.description')}
        actions={
          <>
            {canAdjust ? (
              <Button variant="outline" onClick={() => setDialog('adjust')}>
                <Scale aria-hidden />
                {t('adjust.open')}
              </Button>
            ) : null}
            {canDairy ? (
              <Button onClick={() => setDialog('dairy')}>
                <Truck aria-hidden />
                {t('dairy.open')}
              </Button>
            ) : null}
          </>
        }
      />
      <Tabs defaultValue="balances" className="flex flex-col gap-4">
        <TabsList className="self-start">
          <TabsTrigger value="balances">{t('admin.tabs.balances')}</TabsTrigger>
          <TabsTrigger value="movements">{t('admin.tabs.movements')}</TabsTrigger>
          <TabsTrigger value="daily">{t('admin.tabs.daily')}</TabsTrigger>
        </TabsList>
        <TabsContent value="balances">
          <BalancesTab />
        </TabsContent>
        <TabsContent value="movements">
          <MovementsTab />
        </TabsContent>
        <TabsContent value="daily">
          <DailyCrates staff />
        </TabsContent>
      </Tabs>
      {dialog === 'dairy' ? <DairyMovementDialog onClose={() => setDialog(null)} /> : null}
      {dialog === 'adjust' ? <AdjustmentDialog onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

function useDistributorOptions() {
  return useQuery({
    queryKey: ['distributors', 'options'],
    queryFn: ({ signal }) => catalogueAdmin.distributorOptions(signal),
  });
}

function BalancesTab() {
  const { t } = useTranslation('crates');
  const types = useCrateTypes();
  const options = useDistributorOptions();
  const [party, setParty] = useState<'RETAILER' | 'DISTRIBUTOR'>('RETAILER');
  const [distributorId, setDistributorId] = useState(ANY);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const query = {
    partyType: party,
    distributorId: distributorId === ANY ? undefined : Number(distributorId),
    q: q.trim().length >= 2 ? q.trim() : undefined,
    page,
    pageSize: 20,
  };
  const list = useQuery({
    queryKey: ['crates', 'balances', 'admin', query],
    queryFn: ({ signal }) => crates.balances(query, signal),
    placeholderData: keepPreviousData,
  });
  const columns: ColumnDef<CrateBalance, unknown>[] = [
    {
      id: 'party',
      header: party === 'RETAILER' ? t('balances.retailer') : t('balances.distributor'),
      meta: { wrap: true },
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span className="font-semibold">{row.original.partyName}</span>
          <span className="text-caption text-text-muted tabular">{row.original.partyCode}</span>
        </span>
      ),
    },
    {
      id: 'chips',
      header: t('balances.byType'),
      meta: { wrap: true },
      cell: ({ row }) => <BalanceChips balance={row.original} types={types.data} />,
    },
    {
      id: 'total',
      header: t('balances.total'),
      meta: { align: 'right' },
      cell: ({ row }) => <span className="font-semibold tabular">{row.original.total}</span>,
    },
  ];
  return (
    <div className="flex flex-col gap-4">
      <FilterBar
        search={q}
        onSearch={(v) => {
          setQ(v);
          setPage(1);
        }}
        placeholder={t('balances.search')}
      >
        <Select
          value={party}
          onValueChange={(v) => {
            setParty(v as typeof party);
            setPage(1);
          }}
        >
          <SelectTrigger
            variant="tinted"
            className="w-full sm:w-48"
            aria-label={t('balances.partyType')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="RETAILER">{t('balances.retailers')}</SelectItem>
            <SelectItem value="DISTRIBUTOR">{t('balances.distributors')}</SelectItem>
          </SelectContent>
        </Select>
        <SearchSelect
          variant="tinted"
          icon={ICONS.distributors}
          className="w-full sm:w-64"
          aria-label={t('balances.distributor')}
          value={distributorId}
          onChange={(v) => {
            setDistributorId(v);
            setPage(1);
          }}
          options={[
            { value: ANY, label: t('balances.allDistributors') },
            ...(options.data ?? []).map((d) => ({
              value: String(d.id),
              label: d.firmName,
              hint: d.code,
            })),
          ]}
        />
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
        getRowId={(b) => `${b.partyType}-${b.partyId}`}
        caption={t('admin.tabs.balances')}
        renderCard={(b) => (
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between">
              <span className="font-semibold">{b.partyName}</span>
              <span className="font-semibold tabular">{b.total}</span>
            </span>
            <BalanceChips balance={b} types={types.data} />
          </div>
        )}
      />
    </div>
  );
}

function MovementsTab() {
  const { t } = useTranslation(['crates', 'common']);
  const lang = useLanguage();
  const canVerify = usePermission('crates.verify');
  const options = useDistributorOptions();
  const [type, setType] = useState(ANY);
  const [status, setStatus] = useState(ANY);
  const [distributorId, setDistributorId] = useState(ANY);
  const [page, setPage] = useState(1);
  const [verifying, setVerifying] = useState<CrateTxn | null>(null);
  const query = {
    txnType: type === ANY ? undefined : type,
    status: status === ANY ? undefined : status,
    distributorId: distributorId === ANY ? undefined : Number(distributorId),
    page,
    pageSize: 20,
  };
  const list = useQuery({
    queryKey: ['crates', 'txns', 'admin', query],
    queryFn: ({ signal }) => crates.transactions(query, signal),
    placeholderData: keepPreviousData,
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
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span className="font-semibold">{row.original.distributor.name}</span>
          <span className="text-caption text-text-muted">
            {row.original.retailer?.name ?? row.original.orderNumber ?? ''}
          </span>
        </span>
      ),
    },
    {
      id: 'items',
      header: t('history.crates'),
      meta: { wrap: true, hideBelow: 'md' },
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
        canVerify &&
        row.original.txnType === 'RETAILER_RETURN' &&
        row.original.status === 'SUBMITTED' ? (
          <Button size="sm" variant="secondary" onClick={() => setVerifying(row.original)}>
            <CheckCircle2 aria-hidden />
            {t('verify.open')}
          </Button>
        ) : null,
    },
  ];
  const pick = (
    label: string,
    value: string,
    set: (v: string) => void,
    items: { value: string; label: string }[],
  ) => (
    <Select
      value={value}
      onValueChange={(v) => {
        set(v);
        setPage(1);
      }}
    >
      <SelectTrigger variant="tinted" className="w-full sm:w-52" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        {pick(t('history.kind'), type, setType, [
          { value: ANY, label: t('movements.allKinds') },
          ...CRATE_TXN_TYPES.map((k) => ({ value: k, label: t(`kinds.${k}`) })),
        ])}
        {pick(t('history.status'), status, setStatus, [
          { value: ANY, label: t('movements.allStatuses') },
          ...CRATE_TXN_STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) })),
        ])}
        <SearchSelect
          variant="tinted"
          icon={ICONS.distributors}
          className="w-full sm:w-64"
          aria-label={t('balances.distributor')}
          value={distributorId}
          onChange={(v) => {
            setDistributorId(v);
            setPage(1);
          }}
          options={[
            { value: ANY, label: t('balances.allDistributors') },
            ...(options.data ?? []).map((d) => ({
              value: String(d.id),
              label: d.firmName,
              hint: d.code,
            })),
          ]}
        />
      </div>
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
        caption={t('admin.tabs.movements')}
        renderCard={(x) => (
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-semibold tabular">{x.txnNumber}</span>
              <span className="text-caption text-text-muted">
                {t(`kinds.${x.txnType}`)} · {x.distributor.name}
              </span>
            </div>
            <CrateStatusBadge status={x.status} />
          </div>
        )}
      />
      {verifying ? <VerifyDialog txn={verifying} onClose={() => setVerifying(null)} /> : null}
    </div>
  );
}

/** FR-CRT-07: verify (optionally correcting quantities, with a reason) or reject a return. */
function VerifyDialog({ txn, onClose }: { txn: CrateTxn; onClose: () => void }) {
  const { t } = useTranslation(['crates', 'common']);
  const queryClient = useQueryClient();
  const [counts, setCounts] = useState<Record<number, string>>(
    Object.fromEntries(txn.items.map((i) => [i.crateTypeId, String(i.quantity)])),
  );
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState<string | null>(null);
  const corrected = txn.items.some((i) => Number(counts[i.crateTypeId]) !== i.quantity);
  const decide = useMutation({
    mutationFn: (decision: 'VERIFIED' | 'REJECTED') =>
      crates.verify(txn.id, {
        decision,
        items:
          decision === 'VERIFIED'
            ? txn.items.map((i) => ({
                crateTypeId: i.crateTypeId,
                verifiedQuantity: Number(counts[i.crateTypeId] ?? i.quantity),
              }))
            : undefined,
        remarks: remarks.trim() || null,
      }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['crates'] });
      void queryClient.invalidateQueries({ queryKey: ['orders', 'demand'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success(
        t(r.status === 'VERIFIED' ? 'verify.verified' : 'verify.rejected', { number: r.txnNumber }),
      );
      onClose();
    },
    onError: showApiError,
  });
  const go = (decision: 'VERIFIED' | 'REJECTED') => {
    if ((decision === 'REJECTED' || corrected) && !remarks.trim()) {
      setError(t('verify.reasonNeeded'));
      return;
    }
    decide.mutate(decision);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('verify.title', { number: txn.txnNumber })}</DialogTitle>
          <DialogDescription>
            {t('verify.hint', {
              shop: txn.retailer?.name ?? '',
              distributor: txn.distributor.name,
            })}
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-2">
          {txn.items.map((i) => (
            <li key={i.crateTypeId} className="flex items-center justify-between gap-3 text-sm">
              <span>
                {i.crateTypeName}{' '}
                <span className="text-text-muted">
                  · {t('verify.recorded', { count: i.quantity })}
                </span>
              </span>
              <Input
                className="h-9 w-20 text-right tabular"
                inputMode="numeric"
                aria-label={t('verify.counted', { name: i.crateTypeName })}
                value={counts[i.crateTypeId] ?? ''}
                onChange={(e) =>
                  setCounts((c) => ({ ...c, [i.crateTypeId]: e.target.value.replace(/\D/g, '') }))
                }
              />
            </li>
          ))}
        </ul>
        <FormField
          label={t('verify.remarks')}
          helper={corrected ? t('verify.correctedHint') : undefined}
        >
          <Textarea
            rows={2}
            maxLength={255}
            value={remarks}
            onChange={(e) => {
              setRemarks(e.target.value);
              setError(null);
            }}
          />
        </FormField>
        {error ? (
          <p role="alert" className="text-caption text-danger-text">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            variant="outline"
            loading={decide.isPending && decide.variables === 'REJECTED'}
            onClick={() => go('REJECTED')}
          >
            {t('verify.reject')}
          </Button>
          <Button
            loading={decide.isPending && decide.variables === 'VERIFIED'}
            onClick={() => go('VERIFIED')}
          >
            {corrected ? t('verify.verifyCorrected') : t('verify.verify')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** FR-CRT-11/12: crates sent with an order or returned at the depot. */
export function DairyMovementDialog({
  onClose,
  preset,
}: {
  onClose: () => void;
  preset?: {
    distributorId: number;
    orderId: number;
    orderNumber: string | null;
    lines: Record<number, number>;
    date: string;
  };
}) {
  const { t } = useTranslation(['crates', 'common']);
  const queryClient = useQueryClient();
  const options = useDistributorOptions();
  const today = businessDateOf(new Date());
  const [type, setType] = useState<'DAIRY_ISSUE' | 'DAIRY_RETURN'>('DAIRY_ISSUE');
  const [distributorId, setDistributorId] = useState(preset ? String(preset.distributorId) : '');
  const [date, setDate] = useState(preset ? (preset.date <= today ? preset.date : today) : today);
  const [lines, setLines] = useState<Record<number, number>>(preset?.lines ?? {});
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const key = useRef(crypto.randomUUID());
  const save = useMutation({
    mutationFn: () =>
      crates.recordDairyMovement(
        {
          type: preset ? 'DAIRY_ISSUE' : type,
          distributorId: Number(distributorId),
          orderId: preset?.orderId,
          txnDate: date,
          items: linesToItems(lines),
          notes: notes.trim() || null,
        },
        key.current,
      ),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['crates'] });
      void queryClient.invalidateQueries({ queryKey: ['orders', 'demand'] });
      toast.success(t('dairy.saved', { number: r.txnNumber }));
      onClose();
    },
    onError: showApiError,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {preset ? t('dairy.forOrder', { number: preset.orderNumber ?? '' }) : t('dairy.title')}
          </DialogTitle>
          <DialogDescription>{preset ? t('dairy.prefilled') : t('dairy.hint')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          {preset ? null : (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label={t('dairy.type')} required>
                <Select value={type} onValueChange={(v) => setType(v as typeof type)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DAIRY_ISSUE">{t('kinds.DAIRY_ISSUE')}</SelectItem>
                    <SelectItem value="DAIRY_RETURN">{t('kinds.DAIRY_RETURN')}</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label={t('balances.distributor')} required>
                <SearchSelect
                  value={distributorId}
                  onChange={setDistributorId}
                  options={(options.data ?? []).map((d) => ({
                    value: String(d.id),
                    label: d.firmName,
                    hint: d.code,
                  }))}
                />
              </FormField>
            </div>
          )}
          <FormField label={t('record.date')} required className="sm:max-w-72">
            <DatePicker value={date} max={today} onChange={setDate} />
          </FormField>
          <CrateLinesEditor
            lines={lines}
            onChange={(l) => {
              setLines(l);
              setError(null);
            }}
          />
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
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            loading={save.isPending}
            onClick={() => {
              if (!distributorId || linesToItems(lines).length === 0)
                return setError(t('record.missing'));
              save.mutate();
            }}
          >
            {t('common:actions.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** FR-CRT-13: signed correction with a reason; audited. */
function AdjustmentDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(['crates', 'common']);
  const queryClient = useQueryClient();
  const options = useDistributorOptions();
  const today = businessDateOf(new Date());
  const [party, setParty] = useState<'RETAILER' | 'DISTRIBUTOR'>('RETAILER');
  const [distributorId, setDistributorId] = useState('');
  const [retailerId, setRetailerId] = useState('');
  const [lines, setLines] = useState<Record<number, number>>({});
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const shops = useQuery({
    queryKey: ['retailers', 'list', { distributorId, pageSize: 100 }],
    queryFn: ({ signal }) =>
      retailersAdmin.list({ distributorId: Number(distributorId), page: 1, pageSize: 100 }, signal),
    enabled: party === 'RETAILER' && !!distributorId,
  });
  const save = useMutation({
    mutationFn: () =>
      crates.adjust({
        partyType: party,
        partyId: Number(party === 'RETAILER' ? retailerId : distributorId),
        txnDate: today,
        items: linesToItems(lines).map((l) => ({ crateTypeId: l.crateTypeId, delta: l.quantity })),
        reason: reason.trim(),
      }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['crates'] });
      void queryClient.invalidateQueries({ queryKey: ['orders', 'demand'] });
      toast.success(t('adjust.saved', { number: r.txnNumber }));
      onClose();
    },
    onError: showApiError,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('adjust.title')}</DialogTitle>
          <DialogDescription>{t('adjust.hint')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t('balances.partyType')} required>
              <Select value={party} onValueChange={(v) => setParty(v as typeof party)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="RETAILER">{t('balances.retailer')}</SelectItem>
                  <SelectItem value="DISTRIBUTOR">{t('balances.distributor')}</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label={t('balances.distributor')} required>
              <SearchSelect
                value={distributorId}
                onChange={(v) => {
                  setDistributorId(v);
                  setRetailerId('');
                }}
                options={(options.data ?? []).map((d) => ({
                  value: String(d.id),
                  label: d.firmName,
                  hint: d.code,
                }))}
              />
            </FormField>
          </div>
          {party === 'RETAILER' ? (
            <FormField label={t('balances.retailer')} required>
              <SearchSelect
                value={retailerId}
                onChange={setRetailerId}
                disabled={!distributorId}
                options={(shops.data?.data ?? []).map((r) => ({
                  value: String(r.id),
                  label: r.shopName,
                  hint: r.code,
                }))}
              />
            </FormField>
          ) : null}
          <CrateLinesEditor signed lines={lines} onChange={setLines} />
          <FormField label={t('adjust.reason')} required>
            <Textarea
              rows={2}
              maxLength={255}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setError(null);
              }}
            />
          </FormField>
          {error ? (
            <p role="alert" className="text-caption text-danger-text">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            loading={save.isPending}
            onClick={() => {
              const partyId = party === 'RETAILER' ? retailerId : distributorId;
              if (!partyId || linesToItems(lines).length === 0 || !reason.trim())
                return setError(t('adjust.missing'));
              save.mutate();
            }}
          >
            {t('common:actions.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

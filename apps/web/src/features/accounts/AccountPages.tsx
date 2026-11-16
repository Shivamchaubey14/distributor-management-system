import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  TbArrowLeft as ArrowLeft,
  TbCash as Banknote,
  TbReceipt as Receipt,
  TbReceiptRefund as ReceiptRefund,
  TbScale as Scale,
  TbQrcode as Qrcode,
  TbWallet as Wallet,
} from 'react-icons/tb';
import { useMemo, useRef, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import {
  paymentInputSchema,
  type AccountEntry,
  type AccountStatement,
  type AccountSummary,
  type AccountTotals,
  type PaymentInput,
} from '@dms/contracts';
import { businessDateOf, PAYMENT_MODES, toPaise } from '@dms/domain';
import { formatBusinessDate, formatMoney } from '@dms/i18n';
import { StatCard } from '@/components/common/cards';
import { DataTable } from '@/components/common/data-table';
import { DateField, MoneyField, SelectField, TextField } from '@/components/common/form-fields';
import { FilterBar } from '@/components/common/forms';
import { DateText, Money } from '@/components/common/format';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/overlays';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Label,
  Skeleton,
  Switch,
} from '@/components/ui/primitives';
import { accounts } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { usePermission } from '@/stores/auth';
import { PaymentWindow } from './PaymentWindow';

const isAdvance = (amount: string) => toPaise(amount) < 0;
const abs = (amount: string) => amount.replace(/^-/, '');

/** Billed, credit, paid and outstanding as four tiles (Q-29, Q-14). */
export function AccountTotalsGrid({ totals }: { totals: AccountTotals }) {
  const { t } = useTranslation('accounts');
  const advance = isAdvance(totals.outstanding);
  const owing = toPaise(totals.outstanding) > 0;
  return (
    <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
      <StatCard
        label={t('totals.billed')}
        value={<Money value={totals.billed} />}
        icon={Receipt}
        tone="info"
      />
      <StatCard
        label={t('totals.credit')}
        value={<Money value={totals.credit} />}
        icon={ReceiptRefund}
        tone="warning"
      />
      <StatCard
        label={t('totals.paid')}
        value={<Money value={totals.paid} />}
        icon={Banknote}
        tone="success"
      />
      <StatCard
        label={advance ? t('totals.advance') : t('totals.outstanding')}
        value={<Money value={abs(totals.outstanding)} />}
        icon={advance ? Wallet : Scale}
        tone={owing ? 'danger' : 'success'}
      />
    </div>
  );
}

/** One line of text describing an entry. */
function useEntryText() {
  const { t } = useTranslation('accounts');
  return (e: AccountEntry) => {
    const number = e.order?.orderNumber ?? '';
    if (e.kind === 'BILL' && e.extraUnits) return t('entry.extra', { count: e.extraUnits, number });
    if (e.kind === 'BILL') return t('entry.bill', { number });
    if (e.kind === 'CREDIT') return t('entry.credit', { count: e.shortUnits ?? 0, number });
    return t('entry.payment', { mode: t(`mode.${e.mode ?? 'CASH'}`) });
  };
}

function EntryDetails({ entry, orderBase }: { entry: AccountEntry; orderBase: string }) {
  const { t } = useTranslation('accounts');
  const text = useEntryText();
  const extra = [
    entry.reference ? t('entry.reference', { reference: entry.reference }) : null,
    entry.recordedBy ? t('entry.recordedBy', { name: entry.recordedBy }) : null,
    entry.note,
  ].filter(Boolean);
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex flex-wrap items-center gap-2">
        <Badge
          tone={entry.kind === 'BILL' ? 'info' : entry.kind === 'CREDIT' ? 'warning' : 'success'}
        >
          {t(`kind.${entry.kind}`)}
        </Badge>
        {entry.order ? (
          <Link
            to={`${orderBase}/orders/${entry.order.id}`}
            className="font-semibold text-primary-text hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            {text(entry)}
          </Link>
        ) : (
          <span className="font-semibold">{text(entry)}</span>
        )}
      </span>
      {extra.length ? (
        <span className="text-caption text-text-muted">{extra.join(' · ')}</span>
      ) : null}
    </span>
  );
}

function Balance({ value }: { value: string }) {
  const { t } = useTranslation('accounts');
  return isAdvance(value) ? (
    <span className="text-primary-text">
      <Money value={abs(value)} /> <span className="text-caption">({t('totals.advance')})</span>
    </span>
  ) : (
    <Money value={value} />
  );
}

const PAGE_SIZE = 20;

/** Running statement, newest first, paged on the client. */
export function StatementCard({
  statement,
  orderBase,
}: {
  statement: AccountStatement;
  orderBase: '/app' | '/admin';
}) {
  const { t } = useTranslation('accounts');
  const [pageNo, setPageNo] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const rows = statement.entries.slice((pageNo - 1) * pageSize, pageNo * pageSize);

  const columns = useMemo<ColumnDef<AccountEntry, unknown>[]>(
    () => [
      {
        id: 'date',
        header: t('columns.date'),
        cell: ({ row }) => <DateText value={row.original.date} />,
      },
      {
        id: 'details',
        header: t('columns.details'),
        meta: { wrap: true },
        cell: ({ row }) => <EntryDetails entry={row.original} orderBase={orderBase} />,
      },
      {
        id: 'debit',
        header: t('columns.debit'),
        meta: { align: 'right' },
        cell: ({ row }) =>
          row.original.kind === 'BILL' ? <Money value={row.original.amount} /> : null,
      },
      {
        id: 'credit',
        header: t('columns.credit'),
        meta: { align: 'right' },
        cell: ({ row }) =>
          row.original.kind === 'BILL' ? null : (
            <Money value={row.original.amount} className="text-primary-text" />
          ),
      },
      {
        id: 'balance',
        header: t('columns.balance'),
        meta: { align: 'right', hideBelow: 'md' },
        cell: ({ row }) => <Balance value={row.original.balance} />,
      },
    ],
    [t, orderBase],
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('statement')}</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {statement.entries.length === 0 ? (
          <EmptyState icon={Receipt} title={t('noEntries')} description={t('noEntriesHint')} />
        ) : (
          <DataTable
            columns={columns}
            data={rows}
            total={statement.entries.length}
            page={pageNo}
            pageSize={pageSize}
            onPageChange={setPageNo}
            onPageSizeChange={(s) => {
              setPageSize(s);
              setPageNo(1);
            }}
            getRowId={(e) => e.id}
            caption={t('statement')}
            renderCard={(e) => (
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <EntryDetails entry={e} orderBase={orderBase} />
                  <span className="mt-1 block text-caption text-text-muted">
                    <DateText value={e.date} />
                  </span>
                </span>
                <span className="text-right">
                  <Money
                    value={e.kind === 'BILL' ? e.amount : `-${e.amount}`}
                    className={cn('font-semibold', e.kind !== 'BILL' && 'text-primary-text')}
                  />
                  <span className="block text-caption text-text-muted">
                    <Balance value={e.balance} />
                  </span>
                </span>
              </div>
            )}
          />
        )}
      </CardContent>
    </Card>
  );
}

/** Distributor: own bills, credits and payments (`/app/account`). */
export function PortalAccountPage() {
  const { t } = useTranslation('accounts');
  const [paying, setPaying] = useState(false);
  const statement = useQuery({
    queryKey: ['accounts', 'me'],
    queryFn: ({ signal }) => accounts.mine(signal),
  });
  const s = statement.data?.summary;
  const owing = s && toPaise(s.outstanding) > 0;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('title')}
        description={t('hint')}
        actions={
          owing ? (
            <Button onClick={() => setPaying(true)}>
              <Qrcode aria-hidden />
              {t('pay.open')}
            </Button>
          ) : null
        }
      />
      {s && owing ? <PaymentWindow open={paying} onOpenChange={setPaying} /> : null}
      {statement.isError ? (
        <ErrorState onRetry={() => void statement.refetch()} />
      ) : statement.isPending ? (
        <StatementSkeleton />
      ) : (
        <>
          <AccountTotalsGrid totals={statement.data.summary} />
          <StatementCard statement={statement.data} orderBase="/app" />
        </>
      )}
    </div>
  );
}

function StatementSkeleton() {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
      <Skeleton className="h-96" />
    </>
  );
}

/** Staff: every distributor's position, most owed first (`/admin/accounts`). */
export function AdminAccountsPage() {
  const { t } = useTranslation(['accounts', 'common']);
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [owing, setOwing] = useState(false);
  const [pageNo, setPageNo] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const overview = useQuery({
    queryKey: ['accounts', 'overview'],
    queryFn: ({ signal }) => accounts.overview(signal),
  });
  const query = {
    page: pageNo,
    pageSize,
    q: q.trim().length >= 2 ? q.trim() : undefined,
    owing: owing ? ('true' as const) : undefined,
  };
  const list = useQuery({
    queryKey: ['accounts', 'list', query],
    queryFn: ({ signal }) => accounts.list(query, signal),
    placeholderData: (prev) => prev,
  });

  const columns = useMemo<ColumnDef<AccountSummary, unknown>[]>(
    () => [
      {
        id: 'distributor',
        header: t('columns.distributor'),
        cell: ({ row }) => (
          <span className="flex flex-col">
            <span className="font-semibold">{row.original.distributor.name}</span>
            <span className="text-caption text-text-muted">{row.original.distributor.code}</span>
          </span>
        ),
      },
      {
        id: 'route',
        header: t('columns.route'),
        meta: { hideBelow: 'lg' },
        cell: ({ row }) => row.original.route?.name ?? '—',
      },
      {
        id: 'billed',
        header: t('totals.billed'),
        meta: { align: 'right', hideBelow: 'md' },
        cell: ({ row }) => <Money value={row.original.billed} />,
      },
      {
        id: 'credit',
        header: t('totals.credit'),
        meta: { align: 'right', hideBelow: 'md' },
        cell: ({ row }) => <Money value={row.original.credit} />,
      },
      {
        id: 'paid',
        header: t('totals.paid'),
        meta: { align: 'right', hideBelow: 'lg' },
        cell: ({ row }) => <Money value={row.original.paid} />,
      },
      {
        id: 'outstanding',
        header: t('totals.outstanding'),
        meta: { align: 'right' },
        cell: ({ row }) => <OutstandingText value={row.original.outstanding} />,
      },
      {
        id: 'lastPayment',
        header: t('columns.lastPayment'),
        meta: { hideBelow: 'lg' },
        cell: ({ row }) =>
          row.original.lastPaymentDate ? (
            <DateText value={row.original.lastPaymentDate} />
          ) : (
            <span className="text-text-muted">{t('never')}</span>
          ),
      },
    ],
    [t],
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('adminTitle')} description={t('adminHint')} />
      {overview.data ? (
        <AccountTotalsGrid totals={overview.data} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      )}
      <FilterBar
        search={q}
        onSearch={(v) => {
          setQ(v);
          setPageNo(1);
        }}
        placeholder={t('search')}
      >
        <div className="flex h-11 items-center gap-2 rounded-md border border-border bg-surface px-3">
          <Switch
            id="owing-only"
            checked={owing}
            onCheckedChange={(v) => {
              setOwing(v);
              setPageNo(1);
            }}
          />
          <Label htmlFor="owing-only">{t('owingOnly')}</Label>
        </div>
      </FilterBar>
      {overview.data ? (
        <p className="text-sm text-text-muted">
          {t('owingCount', { count: overview.data.owingCount })}
        </p>
      ) : null}
      <DataTable
        columns={columns}
        data={list.data?.data ?? []}
        total={list.data?.meta.total ?? 0}
        page={pageNo}
        pageSize={pageSize}
        onPageChange={setPageNo}
        onPageSizeChange={(s) => {
          setPageSize(s);
          setPageNo(1);
        }}
        loading={list.isPending}
        error={list.isError}
        onRetry={() => void list.refetch()}
        onRowClick={(a) => navigate(`/admin/accounts/${a.distributor.id}`)}
        getRowId={(a) => String(a.distributor.id)}
        emptyTitle={t('noAccounts')}
        caption={t('adminTitle')}
        renderCard={(a) => (
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="block truncate font-semibold">{a.distributor.name}</span>
              <span className="block text-caption text-text-muted">
                {[a.distributor.code, a.route?.name].filter(Boolean).join(' · ')}
              </span>
            </span>
            <OutstandingText value={a.outstanding} />
          </div>
        )}
      />
    </div>
  );
}

function OutstandingText({ value }: { value: string }) {
  const { t } = useTranslation('accounts');
  if (isAdvance(value))
    return (
      <span className="font-semibold text-primary-text">
        <Money value={abs(value)} /> <span className="text-caption">({t('totals.advance')})</span>
      </span>
    );
  return (
    <Money
      value={value}
      className={cn('font-semibold', toPaise(value) > 0 ? 'text-danger-text' : 'text-text')}
    />
  );
}

/** Staff: one distributor's statement, with Record payment (`/admin/accounts/:id`). */
export function AdminAccountDetailPage() {
  const { id } = useParams();
  const distributorId = Number(id);
  const { t } = useTranslation(['accounts', 'common']);
  const canRecord = usePermission('accounts.payments.record');
  const [recording, setRecording] = useState(false);
  const statement = useQuery({
    queryKey: ['accounts', 'statement', distributorId],
    queryFn: ({ signal }) => accounts.statement(distributorId, signal),
  });
  const s = statement.data?.summary;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <Button asChild variant="link" size="sm">
          <Link to="/admin/accounts">
            <ArrowLeft aria-hidden />
            {t('back')}
          </Link>
        </Button>
      </div>
      <PageHeader
        title={s ? s.distributor.name : t('adminTitle')}
        description={
          s ? [s.distributor.code, s.route?.name].filter(Boolean).join(' · ') : undefined
        }
        actions={
          canRecord && s ? (
            <Button onClick={() => setRecording(true)}>
              <Banknote aria-hidden />
              {t('record')}
            </Button>
          ) : null
        }
      />
      {statement.isError ? (
        <ErrorState onRetry={() => void statement.refetch()} />
      ) : statement.isPending ? (
        <StatementSkeleton />
      ) : (
        <>
          <AccountTotalsGrid totals={statement.data.summary} />
          <StatementCard statement={statement.data} orderBase="/admin" />
        </>
      )}
      {recording && s ? <PaymentDialog summary={s} onClose={() => setRecording(false)} /> : null}
    </div>
  );
}

const FIELDS = ['amount', 'date', 'mode', 'reference', 'note'] as const;

function PaymentDialog({ summary, onClose }: { summary: AccountSummary; onClose: () => void }) {
  const { t } = useTranslation(['accounts', 'common']);
  const lang = useLanguage();
  const queryClient = useQueryClient();
  const idempotencyKey = useRef(crypto.randomUUID());
  const today = businessDateOf(new Date());
  const form = useForm<PaymentInput>({
    resolver: zodResolver(paymentInputSchema),
    defaultValues: {
      amount: toPaise(summary.outstanding) > 0 ? summary.outstanding : '',
      date: today,
      mode: 'UPI',
      reference: null,
      note: null,
    },
  });
  const save = useMutation({
    mutationFn: (v: PaymentInput) =>
      accounts.recordPayment(summary.distributor.id, v, idempotencyKey.current),
    onSuccess: (statement, v) => {
      queryClient.setQueryData(['accounts', 'statement', summary.distributor.id], statement);
      void queryClient.invalidateQueries({ queryKey: ['accounts', 'list'] });
      void queryClient.invalidateQueries({ queryKey: ['accounts', 'overview'] });
      toast.success(t('payment.saved', { amount: formatMoney(v.amount, lang) }), {
        description: t('payment.outstandingNow', {
          amount: formatMoney(statement.summary.outstanding, lang),
        }),
      });
      onClose();
    },
    onError: (e) => handleFormError(form, e, FIELDS),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('payment.title', { name: summary.distributor.name })}</DialogTitle>
          <DialogDescription>{t('payment.hint')}</DialogDescription>
        </DialogHeader>
        <p className="rounded-md bg-surface-muted px-3 py-2 text-sm">
          {t('totals.outstanding')}: <OutstandingText value={summary.outstanding} />
          {summary.lastPaymentDate ? (
            <span className="text-text-muted">
              {' · '}
              {t('columns.lastPayment')}: {formatBusinessDate(summary.lastPaymentDate, lang)}
            </span>
          ) : null}
        </p>
        <FormProvider {...form}>
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={form.handleSubmit((v) => save.mutate(v))}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <MoneyField<PaymentInput> name="amount" label={t('payment.amount')} required />
              <DateField<PaymentInput> name="date" label={t('payment.date')} max={today} required />
              <SelectField<PaymentInput>
                name="mode"
                label={t('payment.mode')}
                required
                options={PAYMENT_MODES.map((m) => ({ value: m, label: t(`mode.${m}`) }))}
              />
              <TextField<PaymentInput>
                name="reference"
                label={t('payment.reference')}
                optional
                maxLength={60}
              />
              <TextField<PaymentInput>
                name="note"
                label={t('payment.note')}
                optional
                maxLength={255}
                className="sm:col-span-2"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t('common:actions.cancel')}
              </Button>
              <Button type="submit" loading={save.isPending}>
                {t('record')}
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

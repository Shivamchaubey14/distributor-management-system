import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  TbArrowLeft as ArrowLeft,
  TbCircleCheck as CheckCircle2,
  TbQrcode as Qrcode,
  TbClipboardList as ClipboardList,
  TbClock as Clock,
  TbHourglassHigh as Hourglass,
  TbCopy as Copy,
  TbHash as Hash,
  TbLock as Lock,
  TbPencil as Pencil,
  TbPlus as Plus,
  TbSend as Send,
  TbTrash as Trash2,
  TbCircleX as XCircle,
  TbCircleCheck as CheckCircle,
} from 'react-icons/tb';
import { useState, type ReactNode } from 'react';
import type { IconType } from 'react-icons';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { isApiError } from '@dms/api-client';
import type { OrderSummary } from '@dms/contracts';
import { ORDER_STATUSES, awaitsPayment } from '@dms/domain';
import { formatBusinessDate, formatDateTime, localized } from '@dms/i18n';
import { DataTable } from '@/components/common/data-table';
import { DatePicker } from '@/components/common/date-picker';
import { ConfirmDialog, FilterBar, FormField } from '@/components/common/forms';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';
import { Card, Skeleton } from '@/components/ui/primitives';
import { orders } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { ICONS } from '@/lib/icons';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useCart } from '@/stores/cart';
import { PaymentWindow } from '../accounts/PaymentWindow';
import { ReasonDialog } from '../parties/shared';
import {
  AcceptanceNotice,
  OrderFacts,
  OrderState,
  OrderValue,
  OrderLinesCard,
  OrderPaymentCard,
  OrderTimeline,
  useCycleName,
} from '../orders/shared';
import { DeliverySlips } from '../orders/dispatch-slips';

const ANY = 'any';

/** FR-ORD-09: number, slot, value and "changeable until". */
export function OrderPlacedPage() {
  const { id } = useParams();
  const { t } = useTranslation(['portal', 'orders', 'accounts']);
  const lang = useLanguage();
  const cycleName = useCycleName();
  // As soon as the order is placed, the payment window opens.
  const [paying, setPaying] = useState(true);
  const order = useQuery({
    queryKey: ['orders', 'detail', Number(id)],
    queryFn: ({ signal }) => orders.get(Number(id), signal),
  });
  if (order.isPending) return <Skeleton className="h-80" />;
  if (order.isError) return <ErrorState onRetry={() => void order.refetch()} />;
  const o = order.data;
  const unpaid = !!o.payment && o.payment.status !== 'PAID';
  // DEC-061: until it is paid the order is saved but not placed with the dairy.
  const awaiting = awaitsPayment({ status: o.status, payment: o.payment });
  const facts: [IconType, string, ReactNode][] = [
    [Hash, t('orders:fields.orderNumber'), <span className="tabular">{o.orderNumber}</span>],
    [ICONS.accounts, t('orders:fields.orderValue'), <OrderValue order={o} />],
    [ICONS.routes, t('orders:fields.route'), o.route.name],
    [ICONS.products, t('portal:placed.items'), t('common:units.items', { count: o.lineCount })],
  ];
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5 py-4">
      <Card
        className={cn(
          'relative overflow-hidden p-5 text-center sm:p-6',
          awaiting
            ? 'border-warning/30 bg-gradient-to-br from-warning-soft to-surface'
            : 'border-primary-soft-hover bg-primary-soft',
        )}
      >
        <span
          className="pointer-events-none absolute -right-10 -top-12 size-44 rounded-full bg-accent/15"
          aria-hidden
        />
        <span
          className="pointer-events-none absolute -bottom-14 -left-10 size-36 rounded-full bg-accent/10"
          aria-hidden
        />
        <span
          className={cn(
            'relative mx-auto flex size-18 items-center justify-center rounded-full bg-gradient-to-br text-text-on-primary shadow-md ring-8 ring-surface/70',
            awaiting ? 'from-warning to-warning-text' : 'from-primary-accent to-primary',
          )}
        >
          {awaiting ? (
            <Hourglass className="size-9" aria-hidden />
          ) : (
            <CheckCircle2 className="size-9" aria-hidden />
          )}
        </span>
        <h1 className="relative mt-4 font-display text-title text-text">
          {awaiting ? t('orders:confirmation.awaitingTitle') : t('orders:confirmation.title')}
        </h1>
        <p className="relative mx-auto mt-2 max-w-md text-sm text-text-muted">
          {t(awaiting ? 'orders:confirmation.awaitingBody' : 'orders:confirmation.body', {
            number: o.orderNumber,
            cycle: cycleName(o.deliveryCycle.code),
            date: formatBusinessDate(o.deliveryDate, lang, 'long'),
          })}
        </p>
        {o.allowedActions.includes('MODIFY') || o.allowedActions.includes('CANCEL') ? (
          <p className="relative mx-auto mt-4 flex w-fit items-center gap-2 rounded-full border border-primary/20 bg-surface/80 px-3 py-1.5 text-label font-semibold text-primary-text">
            <Clock className="size-4 shrink-0" aria-hidden />
            {t('portal:placed.changeUntil', { time: formatDateTime(o.editableUntil, lang) })}
          </p>
        ) : o.payment?.status === 'PAID' ? (
          <p className="relative mx-auto mt-4 flex w-fit items-center gap-2 rounded-full border border-success-border bg-surface/80 px-3 py-1.5 text-label font-semibold text-success-text">
            <Lock className="size-4 shrink-0" aria-hidden />
            {t('portal:placed.paidLocked')}
          </p>
        ) : null}
      </Card>

      <dl className="grid grid-cols-2 gap-3">
        {facts.map(([Icon, label, value]) => (
          <div
            key={label}
            className="flex items-start gap-3 rounded-xl border border-primary/20 bg-gradient-to-br from-primary-soft to-surface p-3 sm:p-4"
          >
            <span
              className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary-accent to-primary text-text-on-primary shadow-sm"
              aria-hidden
            >
              <Icon className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <dt className="text-caption font-semibold text-text-muted">{label}</dt>
              <dd className="mt-0.5 text-subheading font-semibold break-words text-text">
                {value}
              </dd>
            </div>
          </div>
        ))}
      </dl>

      <div className="flex flex-col gap-2 sm:flex-row">
        {unpaid ? (
          <Button className="sm:flex-1" onClick={() => setPaying(true)}>
            <Qrcode aria-hidden />
            {t('accounts:pay.open')}
          </Button>
        ) : null}
        <Button
          asChild
          variant={unpaid ? 'secondary' : 'primary'}
          className={unpaid ? 'border border-primary/20 sm:flex-1' : 'sm:flex-1'}
        >
          <Link to={`/app/orders/${o.id}`}>
            <ICONS.orders aria-hidden />
            {t('portal:placed.viewOrder')}
          </Link>
        </Button>
        <Button asChild variant="secondary" className="border border-primary/20 sm:flex-1">
          <Link to="/app">
            <ICONS.home aria-hidden />
            {t('portal:placed.home')}
          </Link>
        </Button>
      </div>
      <PaymentWindow open={paying} onOpenChange={setPaying} orderId={o.id} />
    </div>
  );
}

/** FR-ORD-13: history with date range, cycle, status and route filters. */
export function PortalOrdersPage() {
  const { t } = useTranslation(['portal', 'orders', 'common']);
  const lang = useLanguage();
  const navigate = useNavigate();
  const cycleName = useCycleName();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState(ANY);
  const [cycle] = useState(ANY);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const query = {
    q: q.trim().length >= 2 ? q.trim() : undefined,
    status: status === ANY ? undefined : status,
    deliveryCycle: cycle === ANY ? undefined : cycle,
    deliveryDateFrom: from || undefined,
    deliveryDateTo: to || undefined,
    page,
    pageSize: 20,
  };
  const list = useQuery({
    queryKey: ['orders', 'list', query],
    queryFn: ({ signal }) => orders.list(query, signal),
    placeholderData: keepPreviousData,
  });
  const columns: ColumnDef<OrderSummary, unknown>[] = [
    {
      id: 'number',
      header: t('orders:fields.orderNumber'),
      cell: ({ row }) => (
        <span className="font-semibold tabular">
          {row.original.orderNumber ?? t('orders:status.DRAFT')}
        </span>
      ),
    },
    {
      id: 'date',
      header: t('orders:fields.deliveryDate'),
      cell: ({ row }) => formatBusinessDate(row.original.deliveryDate, lang),
    },
    {
      id: 'cycle',
      header: t('orders:fields.cycle'),
      cell: ({ row }) => cycleName(row.original.deliveryCycle.code),
    },
    {
      id: 'route',
      header: t('orders:fields.route'),
      meta: { hideBelow: 'md' },
      cell: ({ row }) => row.original.route.name,
    },
    {
      id: 'value',
      header: t('orders:fields.orderValue'),
      meta: { align: 'right' },
      cell: ({ row }) => <OrderValue order={row.original} className="font-semibold" />,
    },
    {
      id: 'status',
      header: t('orders:fields.status'),
      cell: ({ row }) => <OrderState order={row.original} />,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('orders:history')}
        description={t('history.description')}
        actions={
          <Button asChild>
            <Link to="/app/orders/new">
              <Plus aria-hidden />
              {t('nav:newOrder')}
            </Link>
          </Button>
        }
      />
      <FilterBar
        search={q}
        onSearch={(v) => {
          setQ(v);
          setPage(1);
        }}
        placeholder={t('history.search')}
      >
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
            aria-label={t('orders:fields.status')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('history.allStatuses')}</SelectItem>
            {ORDER_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`orders:status.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FormField label={t('history.from')} className="w-full sm:w-52 [&>label]:sr-only">
          <DatePicker
            variant="tinted"
            label={t('history.from')}
            value={from}
            max={to || undefined}
            onChange={(v) => {
              setFrom(v);
              setPage(1);
            }}
            placeholder={t('history.anyDate')}
          />
        </FormField>
        <FormField label={t('history.to')} className="w-full sm:w-52 [&>label]:sr-only">
          <DatePicker
            variant="tinted"
            label={t('history.to')}
            value={to}
            min={from || undefined}
            onChange={(v) => {
              setTo(v);
              setPage(1);
            }}
            placeholder={t('history.anyDate')}
          />
        </FormField>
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
        getRowId={(o) => String(o.id)}
        onRowClick={(o) => navigate(`/app/orders/${o.id}`)}
        emptyTitle={t('history.empty')}
        caption={t('orders:history')}
        renderCard={(o) => (
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-semibold tabular">
                {o.orderNumber ?? t('orders:status.DRAFT')}
              </span>
              <span className="text-caption text-text-muted">
                {formatBusinessDate(o.deliveryDate, lang)} · {cycleName(o.deliveryCycle.code)} ·{' '}
                <OrderValue order={o} />
              </span>
            </div>
            <OrderState order={o} />
          </div>
        )}
      />
    </div>
  );
}

/** Distributor's order detail with the actions allowed right now (FR-ORD-11, FR-ORD-14). */
export function PortalOrderDetailPage() {
  const { id } = useParams();
  const orderId = Number(id);
  const { t } = useTranslation(['portal', 'orders', 'common', 'errors']);
  const lang = useLanguage();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const cart = useCart();
  const [dialog, setDialog] = useState<'cancel' | 'delete' | 'accept' | 'pay' | null>(null);
  const detail = useQuery({
    queryKey: ['orders', 'detail', orderId],
    queryFn: ({ signal }) => orders.get(orderId, signal),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const cancel = useMutation({
    mutationFn: (reason: string) => orders.cancel(orderId, reason || undefined),
    onSuccess: (o) => {
      queryClient.setQueryData(['orders', 'detail', orderId], o);
      refresh();
      toast.success(t('detail.cancelled', { number: o.orderNumber }));
      setDialog(null);
    },
    onError: showApiError,
  });
  const remove = useMutation({
    mutationFn: () => orders.remove(orderId),
    onSuccess: () => {
      refresh();
      toast.success(t('detail.draftDeleted'));
      navigate('/app/orders', { replace: true });
    },
    onError: showApiError,
  });
  const submit = useMutation({
    mutationFn: async () => {
      const catalogue = await orders.catalogue(detail.data!.route.id);
      return orders.submit(orderId, catalogue.priceListVersion);
    },
    onSuccess: (o) => {
      queryClient.setQueryData(['orders', 'detail', orderId], o);
      refresh();
      navigate(`/app/orders/${o.id}/placed`);
    },
    onError: (e) => {
      if (isApiError(e, 'PRICE_CHANGED')) {
        toast.error(t('detail.pricesMovedEdit'));
        return;
      }
      showApiError(e);
    },
  });
  // D-14: confirming the delivery arrived opens the next order.
  const accept = useMutation({
    mutationFn: () => orders.accept(orderId),
    onSuccess: (o) => {
      queryClient.setQueryData(['orders', 'detail', orderId], o);
      refresh();
      toast.success(t('orders:acceptance.accepted', { number: o.orderNumber }));
      setDialog(null);
    },
    onError: showApiError,
  });
  const repeat = useMutation({
    mutationFn: () => orders.repeatCart(orderId),
    onSuccess: (r) => {
      // The slot is chosen again on the ordering page; only lines carry over.
      useCart.setState({
        slot: null,
        editing: null,
        lines: Object.fromEntries(r.lines.map((l) => [l.productId, l.quantity])),
      });
      if (r.skippedProductIds.length)
        toast.message(t('detail.repeatSkipped', { count: r.skippedProductIds.length }));
      navigate('/app/orders/new');
    },
    onError: showApiError,
  });

  if (detail.isPending) return <Skeleton className="h-96" />;
  if (detail.isError)
    return isApiError(detail.error, 'NOT_FOUND') ? (
      <EmptyState icon={ClipboardList} title={t('detail.notFound')} />
    ) : (
      <ErrorState onRetry={() => void detail.refetch()} />
    );
  const o = detail.data;
  const can = (a: string) => o.allowedActions.includes(a as never);
  const productName = (pid: number) => {
    const l = o.lines.find((x) => x.productId === pid);
    return l ? `${localized(l.nameEn, l.nameHi, lang)} ${l.packLabel}` : t('detail.removedProduct');
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Button asChild variant="link" size="sm">
          <Link to="/app/orders">
            <ArrowLeft aria-hidden />
            {t('orders:history')}
          </Link>
        </Button>
      </div>
      <AcceptanceNotice
        order={o}
        audience="distributor"
        action={
          <Button onClick={() => setDialog('accept')}>
            <CheckCircle aria-hidden />
            {t('orders:acceptance.accept')}
          </Button>
        }
      />
      <DeliverySlips
        slips={o.dispatchSlips}
        awaiting={(o.status === 'DISPATCHED' || o.status === 'DELIVERED') && !o.acceptance}
      />
      <Card className="flex flex-col gap-4 bg-gradient-to-br from-primary-soft to-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-title tabular text-text">
                {o.orderNumber ?? t('detail.draftTitle')}
              </h1>
              <OrderState order={o} />
            </div>
            {can('MODIFY') || can('CANCEL') ? (
              <p className="mt-1 text-sm font-semibold text-primary-text">
                {t('portal:placed.changeUntil', { time: formatDateTime(o.editableUntil, lang) })}
              </p>
            ) : o.status === 'CONFIRMED' && o.payment?.status === 'PAID' ? (
              <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-success-text">
                <Lock className="size-4 shrink-0" aria-hidden />
                {t('portal:placed.paidLocked')}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {can('DELETE_DRAFT') ? (
              <Button variant="outline" onClick={() => setDialog('delete')}>
                <Trash2 aria-hidden />
                {t('orders:action.DELETE_DRAFT')}
              </Button>
            ) : null}
            {can('CANCEL') ? (
              <Button variant="outline" onClick={() => setDialog('cancel')}>
                <XCircle aria-hidden />
                {t('orders:action.CANCEL')}
              </Button>
            ) : null}
            {can('MODIFY') ? (
              <Button
                variant={can('SUBMIT') ? 'outline' : 'primary'}
                onClick={() => {
                  cart.clear();
                  navigate(`/app/orders/${o.id}/edit`);
                }}
              >
                <Pencil aria-hidden />
                {t('orders:action.MODIFY')}
              </Button>
            ) : null}
            {can('SUBMIT') ? (
              <Button loading={submit.isPending} onClick={() => submit.mutate()}>
                <Send aria-hidden />
                {t('orders:action.SUBMIT')}
              </Button>
            ) : null}
            {o.payment && o.payment.status !== 'PAID' ? (
              <Button onClick={() => setDialog('pay')}>
                <Qrcode aria-hidden />
                {t('accounts:pay.open')}
              </Button>
            ) : null}
            {o.status !== 'DRAFT' ? (
              <Button
                variant="secondary"
                loading={repeat.isPending}
                onClick={() => repeat.mutate()}
              >
                <Copy aria-hidden />
                {t('detail.repeat')}
              </Button>
            ) : null}
          </div>
        </div>
        <OrderFacts order={o} />
        {o.cancelReason || o.rejectReason ? (
          <p className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-text">
            {t('orders:fields.reason')}: {o.rejectReason ?? o.cancelReason}
          </p>
        ) : null}
      </Card>
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <OrderLinesCard order={o} />
        <div className="flex flex-col gap-6">
          <OrderPaymentCard
            payment={o.payment}
            action={
              <Button onClick={() => setDialog('pay')}>
                <Qrcode aria-hidden />
                {t('accounts:pay.open')}
              </Button>
            }
          />
          <OrderTimeline history={o.history} productName={productName} payment={o.payment} />
        </div>
      </div>
      <ReasonDialog
        open={dialog === 'cancel'}
        onOpenChange={(v) => !v && setDialog(null)}
        title={t('detail.cancelTitle', { number: o.orderNumber })}
        description={t('detail.cancelBody')}
        label={t('detail.cancelReason')}
        confirmLabel={t('orders:action.CANCEL')}
        optional
        loading={cancel.isPending}
        onConfirm={(reason) => cancel.mutate(reason)}
      />
      <PaymentWindow
        open={dialog === 'pay'}
        onOpenChange={(v) => setDialog(v ? 'pay' : null)}
        orderId={o.id}
      />
      <ConfirmDialog
        open={dialog === 'accept'}
        onOpenChange={(v) => !v && setDialog(null)}
        title={t('orders:acceptance.confirmTitle', { number: o.orderNumber })}
        description={t('orders:acceptance.confirmBody')}
        confirmLabel={t('orders:acceptance.accept')}
        destructive={false}
        loading={accept.isPending}
        onConfirm={() => accept.mutate()}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={(v) => !v && setDialog(null)}
        title={t('detail.deleteTitle')}
        description={t('common:confirmDialog.irreversible')}
        confirmLabel={t('orders:action.DELETE_DRAFT')}
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}

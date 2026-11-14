import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TbArrowLeft as ArrowLeft,
  TbBox as Boxes,
  TbCircleCheck as CheckCircle2,
  TbClipboardList as ClipboardList,
  TbPackageImport as PackageCheck,
  TbPencil as Pencil,
  TbQrcode as Qrcode,
  TbBoxOff as PackageOpen,
  TbTruck as Truck,
  TbCircleX as XCircle,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { isApiError } from '@dms/api-client';
import type { OrderDetail, StaffTransitionInput } from '@dms/contracts';
import {
  fromPaise,
  orderActionNeedsReason,
  shortSupplyCredit,
  suggestedDispatchCrates,
  type OrderAction,
} from '@dms/domain';
import { formatDateTime, formatMoney, localized } from '@dms/i18n';
import { FormField } from '@/components/common/forms';
import { OrderStatusBadge } from '@/components/common/status-badge';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/overlays';
import { Badge, Card, Skeleton } from '@/components/ui/primitives';
import { catalogueAdmin, orders } from '@/lib/api';
import { DairyMovementDialog } from '../crates/AdminCratesPage';
import { showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { usePermission } from '@/stores/auth';
import { ReasonDialog } from '../parties/shared';
import { PaymentWindow } from '../accounts/PaymentWindow';
import {
  AcceptanceNotice,
  OrderFacts,
  OrderLinesCard,
  OrderPaymentCard,
  OrderTimeline,
} from './shared';
import { DeliverySlips } from './dispatch-slips';
import { StaffEditOrderDialog } from './StaffEditOrderDialog';

type StaffAction = StaffTransitionInput['action'];
const ACTIONS: {
  action: StaffAction;
  icon: IconType;
  variant: 'primary' | 'outline' | 'destructive' | 'danger-outline';
}[] = [
  { action: 'CONFIRM', icon: CheckCircle2, variant: 'primary' },
  { action: 'START_PROCESSING', icon: PackageOpen, variant: 'primary' },
  { action: 'DISPATCH', icon: Truck, variant: 'primary' },
  { action: 'DELIVER', icon: PackageCheck, variant: 'primary' },
  { action: 'REJECT', icon: XCircle, variant: 'danger-outline' },
  { action: 'CANCEL', icon: XCircle, variant: 'destructive' },
];

/** Staff view of one order, with the transitions the state machine allows (FR-ORD-14, FR-ORD-17, FR-ORD-19). */
export function AdminOrderDetailPage() {
  const { id } = useParams();
  const orderId = Number(id);
  const { t } = useTranslation(['adminOrders', 'orders', 'portal', 'common']);
  const lang = useLanguage();
  const queryClient = useQueryClient();
  const canFulfil = usePermission('orders.fulfil');
  const canDairy = usePermission('crates.dairy');
  const canOverride = usePermission('orders.override');
  const canDispatch = usePermission('orders.dispatch');
  const canRecordPayments = usePermission('accounts.payments.record');
  const [editing, setEditing] = useState(false);
  const [askingBalance, setAskingBalance] = useState(false);
  const [acceptingFor, setAcceptingFor] = useState(false);
  const [cratesOpen, setCratesOpen] = useState(false);
  // Products carry the crate type and units per crate used for the pre-fill (Q-33).
  const products = useQuery({
    queryKey: ['products', { pageSize: 100 }],
    queryFn: ({ signal }) => catalogueAdmin.products({ page: 1, pageSize: 100 }, signal),
    enabled: canDairy,
  });
  const [asking, setAsking] = useState<StaffAction | null>(null);
  const [delivered, setDelivered] = useState<'deliver' | 'correct' | null>(null);
  const detail = useQuery({
    queryKey: ['orders', 'detail', orderId],
    queryFn: ({ signal }) => orders.get(orderId, signal),
  });

  const move = useMutation({
    mutationFn: (input: StaffTransitionInput) => orders.transition(orderId, input),
    onSuccess: (o, input) => {
      queryClient.setQueryData(['orders', 'detail', orderId], o);
      void queryClient.invalidateQueries({ queryKey: ['orders', 'admin'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success(
        t('detail.moved', { number: o.orderNumber, status: t(`orders:status.${o.status}`) }),
      );
      if (input.action === asking) setAsking(null);
    },
    onError: showApiError,
  });

  // D-14: staff accept for a distributor who cannot, with a reason.
  const acceptFor = useMutation({
    mutationFn: (reason: string) => orders.acceptOnBehalf(orderId, reason),
    onSuccess: (o) => {
      queryClient.setQueryData(['orders', 'detail', orderId], o);
      void queryClient.invalidateQueries({ queryKey: ['orders', 'admin'] });
      toast.success(t('orders:acceptance.accepted', { number: o.orderNumber }));
      setAcceptingFor(false);
    },
    onError: showApiError,
  });

  if (detail.isPending) return <Skeleton className="h-96" />;
  if (detail.isError)
    return isApiError(detail.error, 'NOT_FOUND') ? (
      <EmptyState icon={ClipboardList} title={t('portal:detail.notFound')} />
    ) : (
      <ErrorState onRetry={() => void detail.refetch()} />
    );
  const o = detail.data;
  const beforeCutoff = Date.parse(o.editableUntil) > Date.now();
  // Opens the Dispatch screen on this order, where quantities can be changed (DEC-048).
  const dispatchable = canDispatch && ['CONFIRMED', 'PROCESSING', 'DISPATCHED'].includes(o.status);
  const allowed = ACTIONS.filter((a) => o.allowedActions.includes(a.action as OrderAction));
  const productName = (pid: number) => {
    const l = o.lines.find((x) => x.productId === pid);
    return l
      ? `${localized(l.nameEn, l.nameHi, lang)} ${l.packLabel}`
      : t('portal:detail.removedProduct');
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Button asChild variant="link" size="sm">
          <Link to="/admin/orders">
            <ArrowLeft aria-hidden />
            {t('title')}
          </Link>
        </Button>
      </div>
      <Card className="flex flex-col gap-4 bg-gradient-to-br from-primary-soft to-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-title tabular text-text">{o.orderNumber}</h1>
              <OrderStatusBadge status={o.status} />
              {o.source === 'ADMIN' ? <Badge tone="warning">{t('source.ADMIN')}</Badge> : null}
            </div>
            <p className="mt-1 text-sm">
              <Link
                to={`/admin/distributors/${o.distributor.id}`}
                className="font-semibold text-primary-text hover:underline"
              >
                {o.distributor.name}
              </Link>{' '}
              <span className="text-text-muted">· {o.distributor.code}</span>
            </p>
            <p className="mt-1 text-caption text-text-muted">
              {beforeCutoff
                ? t('detail.cutoffAt', { time: formatDateTime(o.editableUntil, lang) })
                : t('detail.cutoffPassed', { time: formatDateTime(o.editableUntil, lang) })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {/* Q-28 / DEC-060: staff change what the distributor ordered. */}
            {canOverride && o.allowedActions.includes('MODIFY') ? (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil aria-hidden />
                {t('edit.open')}
              </Button>
            ) : null}
            {allowed.map(({ action, icon: Icon, variant }) => (
              <Button
                key={action}
                variant={variant}
                loading={move.isPending && move.variables?.action === action}
                onClick={() =>
                  action === 'DELIVER'
                    ? setDelivered('deliver')
                    : orderActionNeedsReason(action as OrderAction, 'STAFF', beforeCutoff)
                      ? setAsking(action)
                      : move.mutate({ action })
                }
              >
                <Icon aria-hidden />
                {t(`orders:action.${action}`)}
              </Button>
            ))}
            {dispatchable ? (
              <Button asChild variant={o.status === 'DISPATCHED' ? 'secondary' : 'primary'}>
                <Link
                  to={`/admin/dispatch?${new URLSearchParams({
                    date: o.deliveryDate,
                    cycle: o.deliveryCycle.code,
                    order: String(o.id),
                  }).toString()}`}
                >
                  <Truck aria-hidden />
                  {o.status === 'DISPATCHED' ? t('dispatch.openSent') : t('dispatch.open')}
                </Link>
              </Button>
            ) : null}
            {canDairy && ['PROCESSING', 'DISPATCHED', 'DELIVERED'].includes(o.status) ? (
              <Button variant="secondary" onClick={() => setCratesOpen(true)}>
                <Boxes aria-hidden />
                {t('crates:dairy.recordForOrder')}
              </Button>
            ) : null}
            {canFulfil && o.status === 'DELIVERED' ? (
              <Button variant="outline" onClick={() => setDelivered('correct')}>
                {t('delivered.open')}
              </Button>
            ) : null}
          </div>
        </div>
        <OrderFacts order={o} />
        <AcceptanceNotice
          order={o}
          audience="staff"
          action={
            canOverride ? (
              <Button variant="outline" onClick={() => setAcceptingFor(true)}>
                {t('orders:acceptance.acceptFor')}
              </Button>
            ) : null
          }
        />
        {o.overrideReason || o.rejectReason || o.cancelReason ? (
          <p className="rounded-md bg-surface/80 px-3 py-2 text-sm">
            <span className="font-semibold">{t('orders:fields.reason')}: </span>
            {o.rejectReason ?? o.cancelReason ?? o.overrideReason}
          </p>
        ) : null}
      </Card>
      <DeliverySlips
        slips={o.dispatchSlips}
        awaiting={(o.status === 'DISPATCHED' || o.status === 'DELIVERED') && !o.acceptance}
      />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <OrderLinesCard order={o} />
        <div className="flex flex-col gap-6">
          <OrderPaymentCard
            payment={o.payment}
            action={
              canRecordPayments ? (
                <Button onClick={() => setAskingBalance(true)}>
                  <Qrcode aria-hidden />
                  {t('balanceQr.open')}
                </Button>
              ) : null
            }
          />
          <OrderTimeline history={o.history} productName={productName} payment={o.payment} />
        </div>
      </div>
      {editing ? <StaffEditOrderDialog order={o} onClose={() => setEditing(false)} /> : null}
      <PaymentWindow open={askingBalance} onOpenChange={setAskingBalance} orderId={o.id} asStaff />
      <ReasonDialog
        open={asking !== null}
        onOpenChange={(v) => !v && setAsking(null)}
        title={
          asking
            ? t('detail.reasonTitle', {
                action: t(`orders:action.${asking}`),
                number: o.orderNumber,
              })
            : ''
        }
        description={asking === 'REJECT' ? t('detail.rejectBody') : t('detail.cancelBody')}
        label={t('orders:fields.reason')}
        confirmLabel={asking ? t(`orders:action.${asking}`) : ''}
        loading={move.isPending}
        onConfirm={(reason) => asking && move.mutate({ action: asking, reason })}
      />
      <ReasonDialog
        open={acceptingFor}
        onOpenChange={setAcceptingFor}
        title={t('orders:acceptance.acceptForTitle', { number: o.orderNumber })}
        description={t('orders:acceptance.acceptForBody')}
        label={t('orders:fields.reason')}
        confirmLabel={t('orders:acceptance.acceptFor')}
        loading={acceptFor.isPending}
        onConfirm={(reason) => acceptFor.mutate(reason)}
      />
      {delivered ? (
        <DeliveredDialog order={o} mode={delivered} onClose={() => setDelivered(null)} />
      ) : null}
      {cratesOpen ? (
        <DairyMovementDialog
          onClose={() => setCratesOpen(false)}
          preset={{
            distributorId: o.distributor.id,
            orderId: o.id,
            orderNumber: o.orderNumber,
            date: o.deliveryDate,
            lines: Object.fromEntries(
              suggestedDispatchCrates(
                o.lines.map((l) => {
                  const p = products.data?.data.find((x) => x.id === l.productId);
                  return {
                    quantity: l.quantity,
                    crateTypeId: p?.crateTypeId ?? null,
                    unitsPerCrate: p?.unitsPerCrate ?? null,
                  };
                }),
              ),
            ),
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * FR-ORD-19 / Q-29: what actually reached the distributor. Used when marking
 * an order delivered and to correct it afterwards; units not delivered are
 * credited to the distributor's account at the order price.
 */
function DeliveredDialog({
  order,
  mode,
  onClose,
}: {
  order: OrderDetail;
  mode: 'deliver' | 'correct';
  onClose: () => void;
}) {
  const { t } = useTranslation(['adminOrders', 'orders', 'common']);
  const lang = useLanguage();
  const queryClient = useQueryClient();
  const [values, setValues] = useState<Record<number, string>>(
    Object.fromEntries(order.lines.map((l) => [l.id, String(l.deliveredQuantity ?? l.quantity)])),
  );
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const entered = order.lines.map((l) => ({
    lineId: l.id,
    deliveredQuantity: Number(values[l.id] || 0),
  }));
  const over = order.lines.some((l, i) => entered[i]!.deliveredQuantity > l.quantity);
  const short = order.lines.some((l, i) => entered[i]!.deliveredQuantity < l.quantity);
  const credit = over
    ? 0
    : shortSupplyCredit(
        order.lines.map((l, i) => ({
          quantity: l.quantity,
          deliveredQuantity: entered[i]!.deliveredQuantity,
          unitPrice: l.unitPrice,
        })),
      );
  // A correction always needs a reason; at delivery only a shortfall does.
  const reasonRequired = mode === 'correct' || short;
  const save = useMutation({
    mutationFn: () =>
      mode === 'deliver'
        ? orders.transition(order.id, {
            action: 'DELIVER',
            deliveredLines: entered,
            reason: reason.trim() || undefined,
          })
        : orders.deliveredQuantities(order.id, entered, reason.trim()),
    onSuccess: (o) => {
      queryClient.setQueryData(['orders', 'detail', o.id], o);
      void queryClient.invalidateQueries({ queryKey: ['orders', 'admin'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['accounts'] });
      toast.success(
        mode === 'deliver'
          ? t('detail.moved', { number: o.orderNumber, status: t(`orders:status.${o.status}`) })
          : t('delivered.saved'),
      );
      onClose();
    },
    onError: showApiError,
  });
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {mode === 'deliver'
              ? t('delivered.deliverTitle', { number: order.orderNumber })
              : t('delivered.title', { number: order.orderNumber })}
          </DialogTitle>
          <DialogDescription>
            {mode === 'deliver' ? t('delivered.deliverHint') : t('delivered.hint')}
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col divide-y divide-border">
          {order.lines.map((l, i) => (
            <li key={l.id} className="flex items-center gap-3 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">
                  {localized(l.nameEn, l.nameHi, lang)}
                </span>
                <span className="block text-caption text-text-muted">
                  {t('delivered.ordered', { qty: l.quantity, pack: l.packLabel })}
                </span>
              </span>
              <Input
                className={cn(
                  'w-24 text-right tabular',
                  entered[i]!.deliveredQuantity < l.quantity &&
                    'border-warning font-semibold text-warning-text',
                )}
                inputMode="numeric"
                aria-label={t('delivered.quantityFor', {
                  name: `${localized(l.nameEn, l.nameHi, lang)} ${l.packLabel}`,
                })}
                value={values[l.id] ?? ''}
                onChange={(e) => {
                  setValues((v) => ({ ...v, [l.id]: e.target.value.replace(/\D/g, '') }));
                  setError(null);
                }}
              />
            </li>
          ))}
        </ul>
        <p
          className={cn(
            'rounded-md px-3 py-2 text-sm font-semibold',
            credit > 0 ? 'bg-warning-soft text-warning-text' : 'bg-primary-soft text-primary-text',
          )}
          aria-live="polite"
        >
          {credit > 0
            ? t('delivered.creditPreview', { amount: formatMoney(fromPaise(credit), lang) })
            : t('delivered.allDelivered')}
        </p>
        {reasonRequired ? (
          <FormField
            label={mode === 'deliver' ? t('delivered.reasonShort') : t('orders:fields.reason')}
            required
          >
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
        ) : null}
        {error ? (
          <p role="alert" className="text-caption text-danger-text">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            loading={save.isPending}
            onClick={() => {
              if (over) return setError(t('delivered.tooMany'));
              if (reasonRequired && !reason.trim()) return setError(t('delivered.reasonNeeded'));
              save.mutate();
            }}
          >
            {mode === 'deliver' ? t('delivered.confirmDeliver') : t('common:actions.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TbAlertTriangle as AlertTriangle,
  TbBox as Boxes,
  TbBoxMultiple as CratesIcon,
  TbChevronRight as ChevronRight,
  TbCircleCheck as CircleCheck,
  TbClockHour3 as Clock,
  TbCurrencyRupee as Rupee,
  TbPackageExport as PackageOut,
  TbPackageImport as PackageIn,
  TbRoute as RouteIcon,
  TbSearch as Search,
  TbTruck as Truck,
  TbTruckDelivery as TruckDelivery,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { isApiError } from '@dms/api-client';
import type { DispatchOrder, DispatchSlip } from '@dms/contracts';
import {
  addDays,
  businessDateOf,
  fromPaise,
  lineTotal,
  suggestedDispatchCrates,
  sumPaise,
  toPaise,
} from '@dms/domain';
import { localized } from '@dms/i18n';
import { CrateQuantityInput, useCrateText } from '@/components/common/crate-quantity';
import { DatePicker } from '@/components/common/date-picker';
import { Money, NumberText } from '@/components/common/format';
import { FormField } from '@/components/common/forms';
import { QuantityStepper } from '@/components/common/quantity-stepper';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/states';
import { OrderStatusBadge } from '@/components/common/status-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
import { Card, Skeleton } from '@/components/ui/primitives';
import { crates as cratesApi, orders } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { usePermission } from '@/stores/auth';
import { CrateLinesEditor, CrateTypeName, linesToItems, useCrateTypes } from '../crates/shared';
import { DispatchSlipList } from './dispatch-slips';

const ALL = 'all';
const ONE = { minOrderQty: 1, orderMultiple: 1 };
type Show = 'all' | 'toSend' | 'sent';

const isSent = (o: DispatchOrder) => o.status === 'DISPATCHED' || o.status === 'DELIVERED';
/** Pieces going out on a line: what the dispatcher set, else what was ordered. */
const sentOf = (l: DispatchOrder['lines'][number]) => l.dispatchedQuantity ?? l.quantity;
/** Crates a load needs: each line rounded up to whole crates. */
const crateCount = (lines: DispatchOrder['lines'], send?: Record<number, number>) =>
  lines.reduce(
    (n, l) =>
      n + (l.unitsPerCrate ? Math.ceil((send?.[l.lineId] ?? sentOf(l)) / l.unitsPerCrate) : 0),
    0,
  );
const total = (lines: readonly { quantity: number }[]) => lines.reduce((n, l) => n + l.quantity, 0);
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

/**
 * Dispatch (DEC-048): the dispatcher picks a delivery, finds a distributor in
 * the list (search by name, code, route or order), opens their order, sets
 * what goes out (more or less than ordered), gives the crates the load travels
 * in, takes back empties and marks the order dispatched. Extra pieces are
 * charged and missing ones credited at the order price.
 */
export function DispatchPage() {
  const { t } = useTranslation(['adminOrders', 'orders']);
  // Opened from an order's Dispatch button: that order's delivery, opened and highlighted.
  const [params] = useSearchParams();
  const focusId = Number(params.get('order')) || null;
  const [date, setDate] = useState(params.get('date') ?? addDays(businessDateOf(new Date()), 1));
  // One morning cycle (DEC-057).
  const [cycle] = useState('AM');
  const [routeId, setRouteId] = useState(ALL);
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<Show>('all');
  const [selectedId, setSelectedId] = useState<number | null>(focusId);
  const query = { date, cycle, routeId: routeId === ALL ? undefined : Number(routeId) };
  const board = useQuery({
    queryKey: ['dispatch', query],
    queryFn: ({ signal }) => orders.dispatchBoard(query, signal),
    placeholderData: keepPreviousData,
  });
  const data = board.data;
  const all = useMemo(() => data?.orders ?? [], [data]);

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter(
      (o) =>
        (show === 'all' || (show === 'sent') === isSent(o)) &&
        (!q ||
          o.distributor.name.toLowerCase().includes(q) ||
          o.distributor.code.toLowerCase().includes(q) ||
          (o.orderNumber ?? '').toLowerCase().includes(q) ||
          (o.route?.name ?? '').toLowerCase().includes(q)),
    );
  }, [all, search, show]);

  // The chosen order; with none chosen yet, the first in the list.
  const selected = all.find((o) => o.orderId === selectedId) ?? list[0];
  const panel = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  useEffect(() => {
    if (!focusId || focused.current || selected?.orderId !== focusId) return;
    focused.current = true;
    panel.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [focusId, selected]);
  const choose = (id: number) => {
    setSelectedId(id);
    // On a phone the order opens below the list: bring it into view.
    if (window.matchMedia?.('(max-width: 1023px)').matches)
      requestAnimationFrame(() =>
        panel.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }),
      );
  };

  // DEC-071: one vehicle usually serves a route; offer what another order on it already has.
  const onRoute = useMemo(() => {
    const map = new Map<number, Vehicle>();
    const latest = all
      .flatMap((o) => o.slips.filter((x) => x.status === 'ISSUED').map((x) => ({ o, x })))
      .sort((a, b) => b.x.issuedAt.localeCompare(a.x.issuedAt));
    for (const { o, x } of latest)
      if (o.route && !map.has(o.route.id))
        map.set(o.route.id, { transporter: x.transporterName, vehicle: x.vehicleNo });
    return map;
  }, [all]);

  const totals = useMemo(
    () => ({
      toSend: all.filter((o) => !isSent(o)).length,
      sent: all.filter(isSent).length,
      crates: all.reduce((n, o) => n + crateCount(o.lines), 0),
      extra: fromPaise(sumPaise(all.map((o) => toPaise(o.extraSupplyCharge)))),
      credit: fromPaise(sumPaise(all.map((o) => toPaise(o.shortSupplyCredit)))),
    }),
    [all],
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('dispatch.title')} description={t('dispatch.description')} />
      <div className="flex flex-wrap items-end gap-3">
        <FormField label={t('orders:fields.deliveryDate')} className="w-full sm:w-60">
          <DatePicker variant="tinted" value={date} onChange={setDate} />
        </FormField>
        <FormField label={t('dispatch.route')} className="w-full sm:w-64">
          <Select value={routeId} onValueChange={setRouteId}>
            <SelectTrigger variant="tinted" aria-label={t('dispatch.route')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('dispatch.allRoutes')}</SelectItem>
              {(data?.routes ?? []).map((r) => (
                <SelectItem key={r.id} value={String(r.id)}>
                  {r.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </div>

      {board.isError ? (
        <ErrorState onRetry={() => void board.refetch()} />
      ) : !data ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile
              icon={Truck}
              label={t('dispatch.tiles.toSend')}
              value={<NumberText value={totals.toSend} />}
            />
            <Tile
              icon={TruckDelivery}
              label={t('dispatch.tiles.sent')}
              value={<NumberText value={totals.sent} />}
              tone="success"
            />
            <Tile
              icon={CratesIcon}
              label={t('dispatch.tiles.crates')}
              value={<NumberText value={totals.crates} />}
            />
            <Tile
              icon={Rupee}
              label={t('dispatch.tiles.adjustments')}
              value={
                <span className="flex flex-col text-sm font-semibold leading-snug">
                  <span className="text-info-text">
                    {t('dispatch.tiles.extra')} <Money value={totals.extra} />
                  </span>
                  <span className="text-warning-text">
                    {t('dispatch.tiles.credit')} <Money value={totals.credit} />
                  </span>
                </span>
              }
            />
          </dl>
          {data.waiting.length > 0 ? (
            <p className="flex items-start gap-2 rounded-lg border border-pending/30 bg-pending-soft p-3 text-sm text-pending-text">
              <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                {t('dispatch.waiting', {
                  count: data.waiting.length,
                  names: data.waiting.map((w) => w.distributor.name).join(', '),
                })}
              </span>
            </p>
          ) : null}
          {all.length === 0 ? (
            <Card>
              <EmptyState icon={Truck} title={t('dispatch.empty')} />
            </Card>
          ) : (
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(18rem,22rem)_minmax(0,1fr)]">
              <Card className="flex min-w-0 flex-col overflow-hidden p-0 lg:sticky lg:top-24">
                <div className="flex flex-col gap-3 border-b border-border bg-gradient-to-br from-primary-soft to-surface p-4">
                  <h2 className="flex items-center gap-2 text-subheading font-semibold">
                    {t('dispatch.distributors')}
                    <span className="rounded-full bg-surface px-2 text-caption font-bold text-primary-text ring-1 ring-primary/20">
                      {all.length}
                    </span>
                  </h2>
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted"
                      aria-hidden
                    />
                    <Input
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={t('dispatch.search')}
                      aria-label={t('dispatch.search')}
                      className="bg-surface pl-9"
                    />
                  </div>
                  <div
                    className="grid grid-cols-3 gap-1 rounded-lg bg-surface p-1 ring-1 ring-border"
                    role="radiogroup"
                    aria-label={t('dispatch.show')}
                  >
                    {(
                      [
                        ['all', t('dispatch.filter.all'), all.length],
                        ['toSend', t('dispatch.filter.toSend'), totals.toSend],
                        ['sent', t('dispatch.filter.sent'), totals.sent],
                      ] as const
                    ).map(([value, label, count]) => (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={show === value}
                        onClick={() => setShow(value)}
                        className={cn(
                          'rounded-md px-2 py-1.5 text-label font-semibold transition-colors',
                          show === value
                            ? 'bg-primary text-text-on-primary shadow-sm'
                            : 'text-text-secondary hover:bg-surface-hover',
                        )}
                      >
                        {label} <span className="tabular opacity-80">{count}</span>
                      </button>
                    ))}
                  </div>
                </div>
                {list.length === 0 ? (
                  <p className="px-4 py-8 text-center text-sm text-text-muted">
                    {t('dispatch.noMatch')}
                  </p>
                ) : (
                  <ul
                    className="flex max-h-[70dvh] flex-col gap-2 overflow-y-auto p-3"
                    aria-label={t('dispatch.distributors')}
                  >
                    {list.map((o) => (
                      <li key={o.orderId}>
                        <DistributorItem
                          order={o}
                          active={selected?.orderId === o.orderId}
                          onSelect={() => choose(o.orderId)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <div ref={panel} className="min-w-0 scroll-mt-24">
                {selected ? (
                  <OrderPanel
                    key={`${selected.orderId}-${selected.version}`}
                    order={selected}
                    suggested={selected.route ? onRoute.get(selected.route.id) : undefined}
                    highlighted={selected.orderId === focusId}
                  />
                ) : (
                  <Card>
                    <EmptyState icon={ChevronRight} title={t('dispatch.select')} />
                  </Card>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Tile({
  icon: Icon,
  label,
  value,
  tone = 'brand',
}: {
  icon: IconType;
  label: string;
  value: ReactNode;
  tone?: 'brand' | 'success';
}) {
  return (
    <div
      className={cn(
        'flex items-center gap-3 rounded-xl border bg-gradient-to-br to-surface p-4',
        tone === 'success'
          ? 'border-success-border from-success-soft'
          : 'border-primary/20 from-primary-soft',
      )}
    >
      <span
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-text-on-primary shadow-sm',
          tone === 'success' ? 'from-success to-success-text' : 'from-primary-accent to-primary',
        )}
        aria-hidden
      >
        <Icon className="size-5" />
      </span>
      <div className="min-w-0">
        <dt className="text-caption font-semibold text-text-muted">{label}</dt>
        <dd className="text-heading font-bold tabular">{value}</dd>
      </div>
    </div>
  );
}

/** A distributor in the list: name first, then code and order, route and the load in crates. */
function DistributorItem({
  order,
  active,
  onSelect,
}: {
  order: DispatchOrder;
  active: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation('adminOrders');
  const given = total(order.crates.given);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active || undefined}
      className={cn(
        'flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors',
        active
          ? 'border-primary bg-primary-soft shadow-sm ring-1 ring-primary'
          : 'border-border bg-surface hover:border-primary/40 hover:bg-primary-soft/40',
      )}
    >
      <span
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-full text-label font-bold',
          active
            ? 'bg-gradient-to-br from-primary-accent to-primary text-text-on-primary'
            : 'bg-primary-soft text-primary-text',
        )}
        aria-hidden
      >
        {initials(order.distributor.name)}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-start justify-between gap-2">
          <span className="font-semibold text-text">{order.distributor.name}</span>
          <OrderStatusBadge status={order.status} />
        </span>
        <span className="text-caption text-text-muted tabular">
          {order.distributor.code} · {order.orderNumber}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-text-secondary">
          {order.route ? (
            <span className="inline-flex items-center gap-1">
              <RouteIcon className="size-3.5 text-primary-accent" aria-hidden />
              {order.route.name}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1">
            <Boxes className="size-3.5 text-primary-accent" aria-hidden />
            {t('dispatch.crateLoad', { count: crateCount(order.lines) })}
          </span>
          {given > 0 ? (
            <span className="inline-flex items-center gap-1 font-semibold text-success-text">
              <CircleCheck className="size-3.5" aria-hidden />
              {t('dispatch.crates.givenShort', { count: given })}
            </span>
          ) : null}
        </span>
      </span>
    </button>
  );
}

/** A vehicle and who drives it, printed on the dispatch slip (DEC-071). */
interface Vehicle {
  transporter: string;
  vehicle: string;
}

/** The chosen distributor's order: what to send, what that does to the account, and the crates. */
function OrderPanel({
  order,
  suggested,
  highlighted = false,
}: {
  order: DispatchOrder;
  suggested?: Vehicle;
  highlighted?: boolean;
}) {
  const { t } = useTranslation(['adminOrders', 'common', 'validation']);
  const lang = useLanguage();
  const crateText = useCrateText();
  const queryClient = useQueryClient();
  const initial = useMemo(
    () =>
      Object.fromEntries(order.lines.map((l) => [l.lineId, l.dispatchedQuantity ?? l.quantity])),
    [order],
  );
  const [send, setSend] = useState<Record<number, number>>(initial);
  const [reason, setReason] = useState(order.changeReason ?? '');
  const [reasonError, setReasonError] = useState(false);
  // DEC-073: once dispatched it is fixed for the dispatcher; administrators may still change it.
  const mayChangeSent = usePermission('orders.dispatched.edit');
  const delivered = order.status === 'DELIVERED';
  const locked = delivered || (order.status === 'DISPATCHED' && !mayChangeSent);
  const sent = order.status === 'DISPATCHED' || delivered;

  const dirty = order.lines.some((l) => send[l.lineId] !== initial[l.lineId]);
  const differs = order.lines.some((l) => send[l.lineId] !== l.quantity);
  const diffPaise = (l: DispatchOrder['lines'][number]) =>
    lineTotal(Math.abs(send[l.lineId]! - l.quantity), toPaise(l.unitPrice)) *
    Math.sign(send[l.lineId]! - l.quantity);
  const extra = sumPaise(order.lines.map((l) => Math.max(0, diffPaise(l))));
  const credit = sumPaise(order.lines.map((l) => Math.max(0, -diffPaise(l))));

  const save = useMutation({
    mutationFn: (markDispatched: boolean) =>
      orders.dispatch(order.orderId, {
        version: order.version,
        lines: order.lines.map((l) => ({ lineId: l.lineId, dispatchedQuantity: send[l.lineId]! })),
        reason: differs ? reason.trim() || undefined : undefined,
        markDispatched,
      }),
    onSuccess: (_, markDispatched) => {
      void queryClient.invalidateQueries({ queryKey: ['dispatch'] });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['accounts'] });
      toast.success(
        t(markDispatched ? 'dispatch.dispatched' : 'dispatch.saved', {
          order: order.orderNumber ?? '',
        }),
      );
    },
    onError: (error) => {
      const field = (path: string) =>
        isApiError(error) ? error.fieldErrors.find((f) => f.path === path) : undefined;
      const below = isApiError(error)
        ? error.fieldErrors.find((f) => f.code === 'validation.belowSlips')
        : undefined;
      if (field('reason')) setReasonError(true);
      // DEC-071: what is on a vehicle's slip cannot be taken off the load here.
      else if (below) toast.error(t('validation:belowSlips', below.params ?? {}));
      else showApiError(error);
    },
  });
  const submit = (markDispatched: boolean) => {
    if (differs && !reason.trim()) {
      setReasonError(true);
      return;
    }
    save.mutate(markDispatched);
  };
  const name = order.distributor.name;
  const canCrates = usePermission('crates.dairy');

  return (
    <div className="flex flex-col gap-4">
      <Card
        id={`dispatch-order-${order.orderId}`}
        tabIndex={-1}
        className={cn(
          'flex scroll-mt-24 flex-col overflow-hidden p-0 outline-none',
          highlighted && 'ring-2 ring-primary',
        )}
        aria-label={name}
        role="group"
      >
        <div className="relative flex flex-wrap items-center gap-x-4 gap-y-2 overflow-hidden border-b border-primary-soft-hover bg-primary-soft px-5 py-4">
          <span
            className="pointer-events-none absolute -right-8 -top-10 size-32 rounded-full bg-accent/15"
            aria-hidden
          />
          <span
            className="relative flex size-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary-accent to-primary font-bold text-text-on-primary shadow-sm"
            aria-hidden
          >
            {initials(name)}
          </span>
          <div className="relative flex min-w-0 flex-col">
            <h2 className="font-display text-heading text-text">{name}</h2>
            <span className="text-sm text-text-muted tabular">
              {order.distributor.code} · {order.orderNumber}
              {order.route ? ` · ${order.route.name}` : ''}
            </span>
          </div>
          <div className="relative ml-auto">
            <OrderStatusBadge status={order.status} />
          </div>
        </div>
        <h3 className="flex items-center gap-2 px-5 pt-4 text-subheading font-semibold">
          <PackageOut className="size-5 text-primary-accent" aria-hidden />
          {t('dispatch.sendTitle')}
          <span className="text-sm font-normal text-text-muted">
            · {t('dispatch.crateLoad', { count: crateCount(order.lines, send) })}
          </span>
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{t('dispatch.linesOf', { name })}</caption>
            <thead className="text-label text-text-neutral">
              <tr>
                <th scope="col" className="px-4 py-2 text-left">
                  {t('dispatch.columns.product')}
                </th>
                <th scope="col" className="px-4 py-2 text-right">
                  {t('dispatch.columns.ordered')}
                </th>
                <th scope="col" className="px-4 py-2 text-right">
                  {t('dispatch.columns.send')}
                </th>
                <th scope="col" className="px-4 py-2 text-right">
                  {t('dispatch.columns.change')}
                </th>
              </tr>
            </thead>
            <tbody>
              {order.lines.map((l) => {
                const label = `${localized(l.nameEn, l.nameHi, lang)} ${l.packLabel}`;
                const value = send[l.lineId]!;
                const delta = value - l.quantity;
                const money = diffPaise(l);
                return (
                  <tr key={l.lineId} className="border-t border-border align-top">
                    <td className="px-4 py-2.5">
                      <span className="block font-semibold">
                        {localized(l.nameEn, l.nameHi, lang)}
                      </span>
                      <span className="block text-caption text-text-muted">
                        {l.packLabel} · {l.sku}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular">
                      <NumberText value={l.quantity} />
                      {l.unitsPerCrate ? (
                        <span className="block text-caption text-text-muted">
                          {crateText(l.quantity, l.unitsPerCrate)}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {locked ? (
                        <NumberText value={value} />
                      ) : l.unitsPerCrate ? (
                        <CrateQuantityInput
                          value={value}
                          onChange={(v) => setSend((s) => ({ ...s, [l.lineId]: v }))}
                          unitsPerCrate={l.unitsPerCrate}
                          rule={ONE}
                          name={label}
                        />
                      ) : (
                        <QuantityStepper
                          value={value}
                          onChange={(v) => setSend((s) => ({ ...s, [l.lineId]: v }))}
                          rule={ONE}
                          name={label}
                        />
                      )}
                    </td>
                    <td
                      className={cn(
                        'px-4 py-2.5 text-right tabular',
                        delta > 0 && 'font-semibold text-info-text',
                        delta < 0 && 'font-semibold text-warning-text',
                      )}
                    >
                      {delta === 0 ? (
                        <span className="text-text-muted">—</span>
                      ) : (
                        <>
                          <span className="block">
                            {delta > 0 ? '+' : '−'}
                            {t('dispatch.pieces', { count: Math.abs(delta) })}
                          </span>
                          <span className="block text-caption">
                            {money > 0 ? '+' : '−'}
                            <Money value={fromPaise(Math.abs(money))} />
                          </span>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex flex-col gap-3 border-t border-border px-4 py-3">
          {extra > 0 || credit > 0 ? (
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              {extra > 0 ? (
                <span className="text-info-text">
                  {t('dispatch.extraCharge')}:{' '}
                  <Money value={fromPaise(extra)} className="font-semibold" />
                </span>
              ) : null}
              {credit > 0 ? (
                <span className="text-warning-text">
                  {t('dispatch.credit')}:{' '}
                  <Money value={fromPaise(credit)} className="font-semibold" />
                </span>
              ) : null}
            </div>
          ) : null}
          {differs && !locked ? (
            <FormField
              label={t('dispatch.reason')}
              required
              error={reasonError ? 'validation.required' : undefined}
            >
              <Input
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setReasonError(false);
                }}
                placeholder={t('dispatch.reasonPlaceholder')}
                maxLength={255}
              />
            </FormField>
          ) : null}
          {locked ? (
            <p className="text-caption text-text-muted">
              {delivered ? t('dispatch.delivered') : t('dispatch.slip.lockedOrder')}
            </p>
          ) : (
            <div className="flex flex-wrap justify-end gap-2">
              {sent ? null : (
                <Button
                  variant="outline"
                  disabled={!dirty}
                  loading={save.isPending && save.variables === false}
                  onClick={() => submit(false)}
                >
                  {t('dispatch.save')}
                </Button>
              )}
              {sent ? (
                <Button disabled={!dirty} loading={save.isPending} onClick={() => submit(false)}>
                  {t('dispatch.saveChanges')}
                </Button>
              ) : (
                <Button
                  loading={save.isPending && save.variables === true}
                  onClick={() => submit(true)}
                >
                  <TruckDelivery aria-hidden />
                  {t('dispatch.markDispatched')}
                </Button>
              )}
            </div>
          )}
          {differs && !locked ? (
            <p className="flex items-start gap-1.5 text-caption text-text-muted">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {t('dispatch.accountNote')}
            </p>
          ) : null}
        </div>
      </Card>
      <VehiclesCard
        order={order}
        suggested={suggested}
        unsaved={dirty}
        canLoad={!locked && !(order.status === 'DELIVERED')}
      />
      {canCrates ? <CratesCard order={order} send={send} /> : null}
    </div>
  );
}

/**
 * Vehicles and dispatch slips (DEC-071): the order can go out on several
 * vehicles. Each time a vehicle is loaded the dispatcher gives the transporter,
 * the vehicle number and what goes on it (filled in with what is left to
 * load), and a numbered dispatch slip is issued for the distributor. Slips can
 * be downloaded as PDF or cancelled with a reason; their pieces can then be
 * loaded again.
 */
function VehiclesCard({
  order,
  suggested,
  unsaved,
  canLoad,
}: {
  order: DispatchOrder;
  suggested?: Vehicle;
  unsaved: boolean;
  canLoad: boolean;
}) {
  const { t } = useTranslation(['adminOrders', 'validation']);
  const lang = useLanguage();
  const queryClient = useQueryClient();
  const crateText = useCrateText();
  const id = `vehicles-${order.orderId}`;
  const issued = order.slips.filter((x) => x.status === 'ISSUED');
  // Pieces of each line already on a vehicle, and what is left to load.
  const onSlips = useMemo(() => {
    const map = new Map<number, number>();
    for (const x of issued)
      for (const l of x.lines) map.set(l.lineId, (map.get(l.lineId) ?? 0) + l.quantity);
    return map;
  }, [issued]);
  const leftOf = (l: DispatchOrder['lines'][number]) =>
    Math.max(0, sentOf(l) - (onSlips.get(l.lineId) ?? 0));
  const toLoad = order.lines.filter((l) => leftOf(l) > 0);
  const [vehicle, setVehicle] = useState<Vehicle>(suggested ?? { transporter: '', vehicle: '' });
  const [load, setLoad] = useState<Record<number, number>>(() =>
    Object.fromEntries(order.lines.map((l) => [l.lineId, leftOf(l)])),
  );
  const [errors, setErrors] = useState<
    Record<string, { code: string; params?: Record<string, unknown> }>
  >({});
  const [cancelling, setCancelling] = useState<DispatchSlip | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['dispatch'] });
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
  };
  const issue = useMutation({
    mutationFn: () =>
      orders.issueDispatchSlip(order.orderId, {
        transporterName: vehicle.transporter.trim(),
        vehicleNo: vehicle.vehicle.trim(),
        lines: toLoad.map((l) => ({ lineId: l.lineId, quantity: load[l.lineId] ?? 0 })),
      }),
    onSuccess: (slip) => {
      refresh();
      setErrors({});
      toast.success(
        t('dispatch.slip.issued', { number: slip.slipNumber, vehicle: slip.vehicleNo }),
      );
    },
    onError: (error) => {
      if (!isApiError(error) || error.fieldErrors.length === 0) return showApiError(error);
      setErrors(
        Object.fromEntries(
          error.fieldErrors.map((f) => {
            // lines.2.quantity → the line's id, so the message sits on its row.
            const m = /^lines\.(\d+)\./.exec(f.path);
            const key = m ? `line-${toLoad[Number(m[1])]?.lineId}` : f.path;
            return [key, { code: f.code, params: f.params }];
          }),
        ),
      );
    },
  });
  const submit = () => {
    const missing: typeof errors = {};
    if (!vehicle.transporter.trim()) missing.transporterName = { code: 'validation.required' };
    if (!vehicle.vehicle.trim()) missing.vehicleNo = { code: 'validation.required' };
    if (!toLoad.some((l) => (load[l.lineId] ?? 0) > 0))
      missing.lines = { code: 'validation.slipEmpty' };
    setErrors(missing);
    if (Object.keys(missing).length === 0) issue.mutate();
  };

  return (
    <Card className="flex flex-col overflow-hidden p-0" role="group" aria-labelledby={id}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-gradient-to-br from-primary-soft to-surface px-5 py-4">
        <span
          className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary-accent to-primary text-text-on-primary shadow-sm"
          aria-hidden
        >
          <Truck className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={id} className="text-subheading font-semibold">
            {t('dispatch.slip.title')}
          </h3>
          <p className="text-caption text-text-muted">{t('dispatch.slip.hint')}</p>
        </div>
      </div>

      {order.slips.length > 0 ? (
        <div className="border-b border-border p-4">
          <DispatchSlipList
            slips={order.slips}
            onCancel={canLoad ? (slip) => setCancelling(slip) : undefined}
          />
        </div>
      ) : null}

      {!canLoad ? null : toLoad.length === 0 ? (
        <p className="flex items-center gap-2 px-5 py-4 text-sm font-semibold text-success-text">
          <CircleCheck className="size-4 shrink-0" aria-hidden />
          {t('dispatch.slip.allLoaded')}
        </p>
      ) : (
        <section className="flex flex-col gap-4 p-5" aria-labelledby={`${id}-load`}>
          <h4 id={`${id}-load`} className="flex items-center gap-2 font-semibold">
            <PackageOut className="size-5 text-primary-accent" aria-hidden />
            {issued.length ? t('dispatch.slip.loadAnother') : t('dispatch.slip.load')}
          </h4>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label={t('dispatch.slip.transporter')}
              required
              error={errors.transporterName?.code}
            >
              <Input
                value={vehicle.transporter}
                onChange={(e) => setVehicle({ ...vehicle, transporter: e.target.value })}
                placeholder={t('dispatch.slip.transporterPlaceholder')}
                maxLength={120}
              />
            </FormField>
            <FormField label={t('dispatch.slip.vehicle')} required error={errors.vehicleNo?.code}>
              <Input
                value={vehicle.vehicle}
                onChange={(e) => setVehicle({ ...vehicle, vehicle: e.target.value.toUpperCase() })}
                placeholder={t('dispatch.slip.vehiclePlaceholder')}
                maxLength={20}
                autoCapitalize="characters"
              />
            </FormField>
          </div>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('dispatch.slip.load')}</caption>
              <thead className="bg-surface-hover text-label text-text-neutral">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left">
                    {t('dispatch.columns.product')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right">
                    {t('dispatch.slip.left')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right">
                    {t('dispatch.slip.onVehicle')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {toLoad.map((l) => {
                  const label = `${localized(l.nameEn, l.nameHi, lang)} ${l.packLabel}`;
                  const left = leftOf(l);
                  const value = Math.min(load[l.lineId] ?? 0, left);
                  const err = errors[`line-${l.lineId}`];
                  const set = (v: number) =>
                    setLoad((s) => ({ ...s, [l.lineId]: Math.min(v, left) }));
                  return (
                    <tr key={l.lineId} className="border-t border-border align-top">
                      <td className="px-3 py-2">
                        <span className="block font-semibold">{label}</span>
                        {err ? (
                          <span role="alert" className="block text-caption text-danger-text">
                            {t(err.code.replace(/^validation\./, 'validation:'), err.params ?? {})}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right tabular">
                        <NumberText value={left} />
                        {l.unitsPerCrate ? (
                          <span className="block text-caption text-text-muted">
                            {crateText(left, l.unitsPerCrate)}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {l.unitsPerCrate ? (
                          <CrateQuantityInput
                            value={value}
                            onChange={set}
                            unitsPerCrate={l.unitsPerCrate}
                            rule={ONE}
                            name={label}
                          />
                        ) : (
                          <QuantityStepper value={value} onChange={set} rule={ONE} name={label} />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {errors.lines ? (
            <p role="alert" className="text-caption text-danger-text">
              {t('validation:slipEmpty')}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-3">
            {unsaved ? (
              <p className="mr-auto flex items-start gap-1.5 text-caption text-text-muted">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {t('dispatch.slip.saveFirst')}
              </p>
            ) : null}
            <Button disabled={unsaved} loading={issue.isPending} onClick={submit}>
              <Truck aria-hidden />
              {t('dispatch.slip.issue')}
            </Button>
          </div>
        </section>
      )}
      <CancelSlipDialog
        orderId={order.orderId}
        slip={cancelling}
        onClose={() => setCancelling(null)}
        onDone={refresh}
      />
    </Card>
  );
}

/** Cancel a dispatch slip with a reason (DEC-071). */
function CancelSlipDialog({
  orderId,
  slip,
  onClose,
  onDone,
}: {
  orderId: number;
  slip: DispatchSlip | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation(['adminOrders', 'common']);
  const [reason, setReason] = useState('');
  const [error, setError] = useState(false);
  const cancel = useMutation({
    mutationFn: () => orders.cancelDispatchSlip(orderId, slip!.id, reason.trim()),
    onSuccess: (x) => {
      onDone();
      onClose();
      setReason('');
      toast.success(t('dispatch.slip.cancelled', { number: x.slipNumber }));
    },
    onError: showApiError,
  });
  return (
    <Dialog open={slip !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('dispatch.slip.cancelTitle', { number: slip?.slipNumber ?? '' })}
          </DialogTitle>
          <DialogDescription>{t('dispatch.slip.cancelBody')}</DialogDescription>
        </DialogHeader>
        <FormField
          label={t('dispatch.reason')}
          required
          error={error ? 'validation.required' : undefined}
        >
          <Input
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setError(false);
            }}
            maxLength={255}
          />
        </FormField>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:actions.back')}
          </Button>
          <Button
            variant="destructive"
            loading={cancel.isPending}
            onClick={() => (reason.trim() ? cancel.mutate() : setError(true))}
          >
            {t('dispatch.slip.cancel')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Crates for this order (FR-CRT-11/12): give the crates the load travels in,
 * filled in from what is being sent, and take back the empty crates the
 * distributor returns. Given crates are one record per order; a correction is
 * an adjustment on the Crates page.
 */
function CratesCard({ order, send }: { order: DispatchOrder; send: Record<number, number> }) {
  const { t } = useTranslation(['adminOrders', 'crates']);
  const queryClient = useQueryClient();
  const types = useCrateTypes();
  const name = order.distributor.name;
  const suggested = useMemo(
    () =>
      Object.fromEntries(
        suggestedDispatchCrates(
          order.lines.map((l) => ({
            quantity: send[l.lineId] ?? sentOf(l),
            crateTypeId: l.crateTypeId,
            unitsPerCrate: l.unitsPerCrate,
          })),
        ),
      ),
    [order.lines, send],
  );
  const given = order.crates.givenNumber !== null;
  const [give, setGive] = useState<Record<number, number> | null>(null);
  const [back, setBack] = useState<Record<number, number>>({});
  const [error, setError] = useState<'give' | 'back' | null>(null);
  // Crates follow the quantities until the dispatcher edits them here.
  const giving = give ?? suggested;
  // Crates move at the depot today (a record cannot be dated ahead).
  const txnDate = businessDateOf(new Date());

  const record = useMutation({
    mutationFn: (type: 'DAIRY_ISSUE' | 'DAIRY_RETURN') =>
      cratesApi.recordDairyMovement(
        {
          type,
          distributorId: order.distributor.id,
          orderId: order.orderId,
          txnDate,
          items: linesToItems(type === 'DAIRY_ISSUE' ? giving : back),
          notes: null,
        },
        crypto.randomUUID(),
      ),
    onSuccess: (r, type) => {
      const count = r.items.reduce((n, i) => n + i.quantity, 0);
      for (const key of [['dispatch'], ['crates'], ['orders', 'demand']])
        void queryClient.invalidateQueries({ queryKey: key });
      if (type === 'DAIRY_RETURN') setBack({});
      toast.success(
        t(type === 'DAIRY_ISSUE' ? 'dispatch.crates.givenToast' : 'dispatch.crates.takenToast', {
          count,
          name,
        }),
      );
    },
    onError: showApiError,
  });
  const submit = (type: 'DAIRY_ISSUE' | 'DAIRY_RETURN') => {
    if (linesToItems(type === 'DAIRY_ISSUE' ? giving : back).length === 0)
      return setError(type === 'DAIRY_ISSUE' ? 'give' : 'back');
    setError(null);
    record.mutate(type);
  };
  const typeOf = (id: number) => types.data?.find((x) => x.id === id);

  return (
    <Card
      className="flex flex-col overflow-hidden p-0"
      role="group"
      aria-label={t('dispatch.crates.title')}
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-gradient-to-br from-primary-soft to-surface px-5 py-4">
        <span
          className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary-accent to-primary text-text-on-primary shadow-sm"
          aria-hidden
        >
          <CratesIcon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-subheading font-semibold">{t('dispatch.crates.title')}</h3>
          <p className="text-caption text-text-muted">{t('dispatch.crates.hint')}</p>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-px border-b border-border bg-border sm:grid-cols-4">
        {(
          [
            ['suggested', total(linesToItems(suggested))],
            ['given', total(order.crates.given)],
            ['takenBack', total(order.crates.takenBack)],
            ['balance', order.crates.balance],
          ] as const
        ).map(([key, value]) => (
          <div key={key} className="bg-surface px-4 py-3">
            <dt className="text-caption font-semibold text-text-muted">
              {t(`dispatch.crates.${key}`)}
            </dt>
            <dd className="text-heading font-bold tabular">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-px bg-border 2xl:grid-cols-2">
        <section
          className="flex flex-col gap-3 bg-surface p-5"
          aria-labelledby={`give-${order.orderId}`}
        >
          <h4 id={`give-${order.orderId}`} className="flex items-center gap-2 font-semibold">
            <PackageOut className="size-5 text-primary-accent" aria-hidden />
            {t('dispatch.crates.giveTitle')}
          </h4>
          {given ? (
            <div className="flex flex-col gap-2 rounded-lg border border-success-border bg-success-soft p-3">
              <p className="flex items-center gap-2 text-sm font-semibold text-success-text">
                <CircleCheck className="size-4 shrink-0" aria-hidden />
                {t('dispatch.crates.givenDone', { number: order.crates.givenNumber })}
              </p>
              <ul className="flex flex-col gap-1 text-sm">
                {order.crates.given.map((g) => (
                  <li key={g.crateTypeId} className="flex items-center justify-between gap-2">
                    <CrateTypeName type={typeOf(g.crateTypeId)} />
                    <span className="font-semibold tabular">{g.quantity}</span>
                  </li>
                ))}
              </ul>
              <p className="text-caption text-text-muted">{t('dispatch.crates.givenFix')}</p>
            </div>
          ) : (
            <>
              <p className="text-caption text-text-muted">{t('dispatch.crates.giveHint')}</p>
              <CrateLinesEditor
                lines={giving}
                onChange={(l) => {
                  setGive(l);
                  setError(null);
                }}
              />
              {error === 'give' ? (
                <p role="alert" className="text-caption text-danger-text">
                  {t('dispatch.crates.nothing')}
                </p>
              ) : null}
              <Button
                className="self-end"
                loading={record.isPending && record.variables === 'DAIRY_ISSUE'}
                onClick={() => submit('DAIRY_ISSUE')}
              >
                <PackageOut aria-hidden />
                {t('dispatch.crates.give', { count: total(linesToItems(giving)) })}
              </Button>
            </>
          )}
        </section>
        <section
          className="flex flex-col gap-3 bg-surface p-5"
          aria-labelledby={`back-${order.orderId}`}
        >
          <h4 id={`back-${order.orderId}`} className="flex items-center gap-2 font-semibold">
            <PackageIn className="size-5 text-primary-accent" aria-hidden />
            {t('dispatch.crates.takeTitle')}
          </h4>
          <p className="text-caption text-text-muted">{t('dispatch.crates.takeHint')}</p>
          <CrateLinesEditor
            lines={back}
            onChange={(l) => {
              setBack(l);
              setError(null);
            }}
          />
          {error === 'back' ? (
            <p role="alert" className="text-caption text-danger-text">
              {t('dispatch.crates.nothing')}
            </p>
          ) : null}
          <Button
            variant="secondary"
            className="self-end border border-primary/20"
            loading={record.isPending && record.variables === 'DAIRY_RETURN'}
            onClick={() => submit('DAIRY_RETURN')}
          >
            <PackageIn aria-hidden />
            {t('dispatch.crates.take')}
          </Button>
        </section>
      </div>
    </Card>
  );
}

import {
  TbCircleCheck as CircleCheck,
  TbHistory as History,
  TbPackage as Package,
  TbPencil as Pencil,
  TbTruckDelivery as TruckDelivery,
  TbWallet as Wallet,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { orderStatusTone, type StatusTone } from '@dms/design-tokens';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { OrderDetail, OrderHistoryEntry } from '@dms/contracts';
import { awaitsPayment, fromPaise, lineTotal, toPaise } from '@dms/domain';
import { formatBusinessDate, formatDateTime, formatMoney, localized } from '@dms/i18n';
import { Money, NumberText, TimeText } from '@/components/common/format';
import { useCrateText } from '@/components/common/crate-quantity';
import { OrderStatusBadge } from '@/components/common/status-badge';
import { Badge, Card } from '@/components/ui/primitives';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** "Morning", "शाम" … from the cycle code, falling back to the code. */
export function useCycleName() {
  const { t } = useTranslation('common');
  return (code: string) => t(`cycle.${code}`, { defaultValue: code });
}

/** Number, status and the slot facts at the top of an order. */
export function OrderFacts({ order }: { order: OrderDetail }) {
  const { t } = useTranslation(['orders', 'common']);
  const lang = useLanguage();
  const cycleName = useCycleName();
  const facts = [
    {
      label: t('fields.deliveryDate'),
      value: formatBusinessDate(order.deliveryDate, lang, 'long'),
    },
    { label: t('fields.cycle'), value: cycleName(order.deliveryCycle.code) },
    { label: t('fields.route'), value: order.route.name },
    { label: t('fields.totalQuantity'), value: <NumberText value={order.totalQuantity} /> },
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
      {facts.map((f) => (
        <div key={f.label}>
          <dt className="text-caption font-semibold text-text-muted">{f.label}</dt>
          <dd className="text-sm text-text">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The order's value as supplied (DEC-049). When the dispatcher sent more or less
 * than was ordered, the ordered value is shown struck through beside it.
 */
export function OrderValue({
  order,
  className,
}: {
  order: { grandTotal: string; billedTotal: string };
  className?: string;
}) {
  const { t } = useTranslation('orders');
  if (toPaise(order.billedTotal) === toPaise(order.grandTotal))
    return <Money value={order.grandTotal} className={className} />;
  return (
    <span className="inline-flex flex-wrap items-baseline justify-end gap-x-1.5">
      <Money value={order.billedTotal} className={className} />
      <s className="text-caption font-normal text-text-muted">
        <span className="sr-only">{t('fields.orderedValue')}: </span>
        <Money value={order.grandTotal} />
      </s>
    </span>
  );
}

/** Status badge, plus "To accept" while a dispatched or delivered order waits for the distributor (D-14, DEC-049). */
export function OrderState({
  order,
}: {
  order: {
    status: OrderDetail['status'];
    acceptedAt: string | null;
    payment?: OrderDetail['payment'];
  };
}) {
  const { t } = useTranslation('orders');
  // DEC-061: submitted but unpaid is not placed yet; the payment badge says so alone.
  const unpaid = awaitsPayment({ status: order.status, payment: order.payment ?? null });
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1">
      {unpaid ? null : <OrderStatusBadge status={order.status} />}
      {(order.status === 'DISPATCHED' || order.status === 'DELIVERED') && !order.acceptedAt ? (
        <Badge tone="warning">{t('acceptance.toAccept')}</Badge>
      ) : null}
      {order.payment ? <PaymentBadge payment={order.payment} /> : null}
    </span>
  );
}

const PAYMENT_TONE = { PAID: 'success', PART_PAID: 'pending', PENDING: 'danger' } as const;

/** Paid, Part paid or Payment pending (DEC-042). */
export function PaymentBadge({ payment }: { payment: NonNullable<OrderDetail['payment']> }) {
  const { t } = useTranslation('orders');
  return <Badge tone={PAYMENT_TONE[payment.status]}>{t(`payment.${payment.status}`)}</Badge>;
}

/**
 * DEC-060: how an order's money stands after staff or the dispatcher changed
 * it: what it is worth now, what was paid for it, credit used from the
 * account, any excess credited back, and the balance left to pay. Shown once
 * anything has been paid or credited; before that the badge says enough.
 */
export function OrderPaymentCard({
  payment,
  action,
}: {
  payment: OrderDetail['payment'];
  /** E.g. "Pay balance" for the distributor, "QR for balance" for staff. */
  action?: ReactNode;
}) {
  const { t } = useTranslation('orders');
  if (!payment) return null;
  const paid = toPaise(payment.paid);
  const fromCredit = toPaise(payment.fromCredit);
  const credited = toPaise(payment.credited);
  if (paid === 0 && credited === 0) return null;
  const balance = Math.max(0, toPaise(payment.due) - paid);
  const rows: { label: string; value: number; sign?: '-'; tone?: string; hint?: string }[] = [
    { label: t('paymentCard.due'), value: toPaise(payment.due) },
    { label: t('paymentCard.paidForOrder'), value: paid - fromCredit, sign: '-' },
  ];
  if (fromCredit > 0)
    rows.push({ label: t('paymentCard.fromCredit'), value: fromCredit, sign: '-' });
  return (
    <Card className="flex flex-col gap-3 p-5" aria-labelledby="order-payment-title">
      <div className="flex items-center justify-between gap-2">
        <h2 id="order-payment-title" className="flex items-center gap-2 text-heading text-text">
          <Wallet className="size-5 text-primary" aria-hidden />
          {t('paymentCard.title')}
        </h2>
        <PaymentBadge payment={payment} />
      </div>
      <dl className="flex flex-col gap-1.5 text-sm">
        {rows.map((r) => (
          <div key={r.label} className="flex justify-between gap-4">
            <dt className="text-text-secondary">{r.label}</dt>
            <dd className="tabular">
              <Money value={`${r.sign ?? ''}${fromPaise(r.value)}`} />
            </dd>
          </div>
        ))}
        <div className="mt-1 flex justify-between gap-4 border-t border-border pt-2">
          <dt className="font-semibold text-text">{t('paymentCard.balance')}</dt>
          <dd
            className={cn(
              'font-semibold tabular',
              balance > 0 ? 'text-danger-text' : 'text-success-text',
            )}
          >
            {balance > 0 ? <Money value={fromPaise(balance)} /> : t('paymentCard.settled')}
          </dd>
        </div>
      </dl>
      {credited > 0 ? (
        <div className="rounded-md bg-success-soft px-3 py-2 text-sm text-success-text">
          <p className="flex justify-between gap-4 font-semibold">
            <span>{t('paymentCard.credited')}</span>
            <Money value={fromPaise(credited)} />
          </p>
          <p className="text-caption">{t('paymentCard.creditedHint')}</p>
        </div>
      ) : null}
      {balance > 0 && action ? <div className="flex flex-wrap gap-2">{action}</div> : null}
    </Card>
  );
}

/**
 * D-14: a delivered order waits for the distributor to accept it. Shows the
 * waiting notice with the given action, or who accepted it and when.
 */
export function AcceptanceNotice({
  order,
  audience,
  action,
}: {
  order: OrderDetail;
  audience: 'distributor' | 'staff';
  action?: ReactNode;
}) {
  const { t } = useTranslation('orders');
  const lang = useLanguage();
  if (order.status !== 'DISPATCHED' && order.status !== 'DELIVERED') return null;
  const a = order.acceptance;
  if (a)
    return (
      <p className="flex items-start gap-2 rounded-md bg-primary-soft px-3 py-2 text-sm text-primary-text">
        <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        {a.byStaff
          ? t('acceptance.acceptedForLine', {
              name: a.acceptedBy,
              time: formatDateTime(a.acceptedAt, lang),
              reason: a.reason ?? '',
            })
          : t('acceptance.acceptedLine', {
              name: a.acceptedBy,
              time: formatDateTime(a.acceptedAt, lang),
            })}
      </p>
    );
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-lg border border-accent/40 bg-gradient-to-br from-accent-soft to-surface p-4">
      <span
        className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-surface text-warning ring-1 ring-accent/40"
        aria-hidden
      >
        <TruckDelivery className="size-6" />
      </span>
      <div className="min-w-[14rem] flex-1">
        {audience === 'distributor' ? (
          <>
            <p className="font-semibold text-text">{t('acceptance.waitingTitle')}</p>
            <p className="text-sm text-text-muted">{t('acceptance.waitingBody')}</p>
          </>
        ) : (
          <p className="text-sm font-semibold text-warning-text">{t('acceptance.waitingStaff')}</p>
        )}
      </div>
      {action}
    </div>
  );
}

/** Card title bar used on order pages: soft orange band, icon chip, title and a note. */
export function SectionBar({
  icon: Icon,
  title,
  note,
}: {
  icon: IconType;
  title: string;
  note?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-primary/15 bg-gradient-to-r from-primary-soft via-primary-soft/60 to-surface px-5 py-3.5">
      <div className="flex items-center gap-3">
        <span
          className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary-accent to-primary text-text-on-primary shadow-sm"
          aria-hidden
        >
          <Icon className="size-5" />
        </span>
        <h2 className="text-subheading text-text">{title}</h2>
      </div>
      {note ? <div className="text-sm text-text-secondary">{note}</div> : null}
    </div>
  );
}

/** Lines with snapshot prices, totals and GST included (FR-ORD-14). */
export function OrderLinesCard({ order }: { order: OrderDetail }) {
  const { t } = useTranslation(['orders', 'portal']);
  const lang = useLanguage();
  const crateText = useCrateText();
  const showDelivered = order.lines.some(
    (l) => l.deliveredQuantity !== null && l.deliveredQuantity !== l.quantity,
  );
  // DEC-048: the dispatcher may send more or less than ordered.
  const showSent = order.lines.some((l) => l.dispatchedQuantity !== null);
  // Q-29: units not supplied are credited, and extra units charged, at the order price.
  const credit =
    order.shortSupplyCredit && toPaise(order.shortSupplyCredit) > 0
      ? order.shortSupplyCredit
      : null;
  const extra =
    order.extraSupplyCharge && toPaise(order.extraSupplyCharge) > 0
      ? order.extraSupplyCharge
      : null;
  const extraCols = (showSent ? 1 : 0) + (showDelivered ? 1 : 0);
  return (
    <Card className="overflow-hidden border-primary/20 p-0">
      <SectionBar
        icon={Package}
        title={t('portal:detail.lines', { count: order.lineCount })}
        note={<OrderValue order={order} className="font-bold text-text" />}
      />
      <div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">
              {t('portal:detail.lines', { count: order.lineCount })}
            </caption>
            <thead className="bg-surface-muted text-label text-text-neutral">
              <tr>
                <th scope="col" className="px-4 py-2 text-left">
                  {t('portal:detail.product')}
                </th>
                <th scope="col" className="px-4 py-2 text-right">
                  {t('portal:detail.quantity')}
                </th>
                {showSent ? (
                  <th scope="col" className="px-4 py-2 text-right">
                    {t('portal:detail.sent')}
                  </th>
                ) : null}
                {showDelivered ? (
                  <th scope="col" className="px-4 py-2 text-right">
                    {t('portal:detail.delivered')}
                  </th>
                ) : null}
                <th scope="col" className="hidden px-4 py-2 text-right sm:table-cell">
                  {t('portal:detail.unitPrice')}
                </th>
                <th scope="col" className="px-4 py-2 text-right">
                  {t('portal:detail.lineTotal')}
                </th>
              </tr>
            </thead>
            <tbody>
              {order.lines.map((l) => (
                <tr key={l.id} className="border-t border-border">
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
                      <span className="block text-caption text-primary-text">
                        {crateText(l.quantity, l.unitsPerCrate)}
                      </span>
                    ) : null}
                  </td>
                  {showSent ? (
                    <td
                      className={cn(
                        'px-4 py-2.5 text-right tabular',
                        l.dispatchedQuantity !== null &&
                          (l.dispatchedQuantity < l.quantity
                            ? 'font-semibold text-warning-text'
                            : 'font-semibold text-info-text'),
                      )}
                    >
                      <NumberText value={l.dispatchedQuantity ?? l.quantity} />
                    </td>
                  ) : null}
                  {showDelivered ? (
                    <td
                      className={cn(
                        'px-4 py-2.5 text-right tabular',
                        l.deliveredQuantity !== null &&
                          l.deliveredQuantity < l.quantity &&
                          'font-semibold text-warning-text',
                      )}
                    >
                      {l.deliveredQuantity === null ? (
                        '—'
                      ) : (
                        <NumberText value={l.deliveredQuantity} />
                      )}
                    </td>
                  ) : null}
                  <td className="hidden px-4 py-2.5 text-right sm:table-cell">
                    <Money value={l.unitPrice} />
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold">
                    {(l.deliveredQuantity ?? l.dispatchedQuantity ?? l.quantity) !== l.quantity ? (
                      // DEC-049: the line is worth what was supplied.
                      <span className="flex flex-col items-end">
                        <Money
                          value={fromPaise(
                            lineTotal(
                              l.deliveredQuantity ?? l.dispatchedQuantity ?? l.quantity,
                              toPaise(l.unitPrice),
                            ),
                          )}
                        />
                        <s className="text-caption font-normal text-text-muted">
                          <span className="sr-only">{t('fields.orderedValue')}: </span>
                          <Money value={l.lineTotal} />
                        </s>
                      </span>
                    ) : (
                      <Money value={l.lineTotal} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-primary-soft-hover bg-primary-tint">
              <tr>
                <th
                  scope="row"
                  colSpan={2 + extraCols}
                  className="px-4 pt-3 text-left font-semibold sm:hidden"
                >
                  {credit || extra ? t('fields.orderedValue') : t('fields.orderValue')}
                </th>
                <th
                  scope="row"
                  colSpan={3 + extraCols}
                  className="hidden px-4 pt-3 text-left font-semibold sm:table-cell"
                >
                  {credit || extra ? t('fields.orderedValue') : t('fields.orderValue')}
                </th>
                <td className="px-4 pt-3 text-right text-subheading">
                  <Money value={order.grandTotal} />
                </td>
              </tr>
              {extra ? (
                <tr>
                  <td colSpan={6} className="px-4 pt-1">
                    <span className="flex items-center justify-between gap-3 text-info-text">
                      <span className="font-semibold">{t('fields.extraSupplyCharge')}</span>
                      <Money value={extra} className="font-semibold" />
                    </span>
                  </td>
                </tr>
              ) : null}
              {credit ? (
                <tr>
                  <td colSpan={6} className="px-4 pt-1">
                    <span className="flex items-center justify-between gap-3 text-warning-text">
                      <span className="font-semibold">{t('fields.shortSupplyCredit')}</span>
                      <Money value={`-${credit}`} className="font-semibold" />
                    </span>
                  </td>
                </tr>
              ) : null}
              {credit || extra ? (
                <tr>
                  <td colSpan={6} className="px-4 pt-1">
                    <span className="flex items-center justify-between gap-3">
                      <span className="font-semibold">{t('fields.netPayable')}</span>
                      <Money value={order.billedTotal} className="text-subheading" />
                    </span>
                  </td>
                </tr>
              ) : null}
              <tr>
                <td colSpan={6} className="px-4 pb-3 text-right text-caption text-text-muted">
                  {t('fields.gstIncluded', { amount: formatMoney(order.taxTotal, lang) })}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </Card>
  );
}

/** Who did what and when, with line changes for modifications (FR-ORD-11, FR-ORD-14). */
export function OrderTimeline({
  history,
  productName,
  payment,
}: {
  history: OrderHistoryEntry[];
  productName: (productId: number) => string;
  /** Shown as the latest step: paid, part paid or payment pending (DEC-042). */
  payment?: OrderDetail['payment'];
}) {
  const { t } = useTranslation(['orders', 'portal']);
  const lang = useLanguage();
  return (
    <Card className="overflow-hidden border-primary/20 p-0">
      <SectionBar
        icon={History}
        title={t('timeline')}
        note={t('portal:detail.events', { count: history.length })}
      />
      <ol className="flex flex-col px-5 py-4">
        {payment ? (
          <li className="relative flex gap-3 pb-4">
            <span className="flex flex-col items-center">
              <span
                className={cn(
                  'mt-1 flex size-6 shrink-0 items-center justify-center rounded-full ring-4 ring-surface',
                  DOT[PAYMENT_TONE[payment.status]],
                )}
                aria-hidden
              >
                <Wallet className="size-3.5" />
              </span>
              {history.length ? (
                <span className="mt-1 w-0.5 flex-1 bg-primary-soft-hover" aria-hidden />
              ) : null}
            </span>
            <div
              className={cn(
                'min-w-0 flex-1 rounded-lg border px-3 py-2',
                payment.status === 'PAID'
                  ? 'border-success-border bg-success-soft/60'
                  : payment.status === 'PART_PAID'
                    ? 'border-border-subtle bg-pending-soft/60'
                    : 'border-danger-border bg-danger-soft/60',
              )}
            >
              <PaymentBadge payment={payment} />
              <p className="mt-1 text-caption text-text-secondary">
                {payment.status === 'PAID'
                  ? payment.paidOn
                    ? t('payment.paidLine', { date: formatBusinessDate(payment.paidOn, lang) })
                    : t('payment.nothingDue')
                  : payment.status === 'PART_PAID'
                    ? t('payment.partLine', {
                        paid: formatMoney(payment.paid, lang),
                        left: formatMoney(
                          fromPaise(toPaise(payment.due) - toPaise(payment.paid)),
                          lang,
                        ),
                      })
                    : t('payment.pendingLine', { amount: formatMoney(payment.due, lang) })}
              </p>
            </div>
          </li>
        ) : null}
        {[...history].reverse().map((h, i, all) => {
          const accepted = h.event === 'ACCEPTED';
          const changed = !accepted && h.fromStatus === h.toStatus;
          const tone: StatusTone = accepted
            ? 'success'
            : changed
              ? 'neutral'
              : orderStatusTone[h.toStatus];
          return (
            <li key={h.id} className="relative flex gap-3 pb-4 last:pb-0">
              {/* Dot in the step's colour, joined to the next step by a line. */}
              <span className="flex flex-col items-center">
                <span
                  className={cn(
                    'mt-1 flex size-6 shrink-0 items-center justify-center rounded-full ring-4 ring-surface',
                    DOT[tone],
                  )}
                  aria-hidden
                >
                  {changed ? <Pencil className="size-3.5" /> : <CircleCheck className="size-3.5" />}
                </span>
                {i < all.length - 1 ? (
                  <span className="mt-1 w-0.5 flex-1 bg-primary-soft-hover" aria-hidden />
                ) : null}
              </span>
              <div className="min-w-0 flex-1 rounded-lg border border-border-subtle bg-surface-muted px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  {accepted ? (
                    <Badge tone="success">{t('acceptance.timeline')}</Badge>
                  ) : h.event === 'PAID_CONFIRMED' ? (
                    <>
                      <OrderStatusBadge status={h.toStatus} />
                      <span className="text-sm font-semibold text-success-text">
                        {t('portal:detail.paidConfirmed')}
                      </span>
                    </>
                  ) : h.event === 'DISPATCH_CHANGED' ? (
                    <span className="text-sm font-semibold">
                      {t('portal:detail.dispatchChanged')}
                    </span>
                  ) : changed ? (
                    <span className="text-sm font-semibold">
                      {t('portal:detail.changed', { revision: h.revision })}
                    </span>
                  ) : (
                    <OrderStatusBadge status={h.toStatus} />
                  )}
                </div>
                <p className="mt-1 text-caption text-text-muted">
                  {h.actorType === 'SYSTEM' ? t('portal:detail.system') : h.actorName} ·{' '}
                  <TimeText value={h.createdAt} withDate />
                </p>
                {h.reason ? <p className="mt-1 text-sm text-text-secondary">{h.reason}</p> : null}
                {h.diff ? (
                  <ul className="mt-1 flex flex-col gap-0.5 text-caption text-text-muted">
                    {Object.entries(h.diff).map(([id, [from, to]]) => (
                      <li key={id}>
                        {productName(Number(id))}: <span className="tabular">{from}</span> →{' '}
                        <span className="tabular font-semibold text-text">{to}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/** Timeline dot colour per status tone. */
const DOT: Record<StatusTone, string> = {
  neutral: 'bg-surface-hover text-text-secondary',
  info: 'bg-info-soft text-info-text',
  success: 'bg-success-soft text-success-text',
  warning: 'bg-warning-soft text-warning-text',
  danger: 'bg-danger-soft text-danger-text',
  pending: 'bg-pending-soft text-pending-text',
};

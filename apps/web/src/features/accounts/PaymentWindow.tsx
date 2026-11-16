import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TbCircleCheckFilled as CheckFilled,
  TbCopy as Copy,
  TbDownload as Download,
  TbFlask as Flask,
  TbQrcode as Qrcode,
  TbWallet as Wallet,
} from 'react-icons/tb';
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { isApiError } from '@dms/api-client';
import type { PaymentIntent } from '@dms/contracts';
import { fromPaise, toPaise } from '@dms/domain';
import { amountInWords, formatDateTime, formatMoney } from '@dms/i18n';
import { Money } from '@/components/common/format';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/overlays';
import { Checkbox, Skeleton } from '@/components/ui/primitives';
import { accounts } from '@/lib/api';
import { MOCKS_ENABLED } from '@/lib/env';
import { showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';

/**
 * UPI QR the distributor pays into. For now a single QR supplied by the
 * business (DEC-041); a payment provider's dynamic QR or virtual account
 * replaces it in Phase 3 (DEC-043).
 */
export const PAYMENT_QR = '/brand/payment/upi-qr.jpg';

/** How often the window asks whether the money has arrived. */
const POLL_MS = 3000;

/**
 * Payment window. Opening it starts a payment request for the order (or the
 * outstanding balance) and then checks every few seconds until the money
 * arrives, when it turns into a receipt. In production the payment provider
 * confirms the payment through our webhook; the demo has a button for that.
 *
 * DEC-061: when a distributor pays for an order and has credit, "Use my
 * credit" is offered, ticked by default. Ticked, the credit goes first and the
 * QR is for the rest; if the credit covers everything the order is paid from
 * credit with one button. Unticked, the credit is kept and the QR is for the
 * full balance.
 */
export function PaymentWindow({
  open,
  onOpenChange,
  orderId,
  asStaff = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pay for this order; without it, pay the account's outstanding balance. */
  orderId?: number;
  /**
   * DEC-060: staff ask for the order's balance (orderId required). The
   * distributor is notified and the QR can be shown to them at the depot.
   */
  asStaff?: boolean;
}) {
  const { t } = useTranslation(['accounts', 'errors']);
  const lang = useLanguage();
  const queryClient = useQueryClient();
  // The distributor paying for one of their orders can choose to use credit.
  const ownOrder = !!orderId && !asStaff;
  const options = useQuery({
    queryKey: ['payments', 'options', orderId],
    queryFn: ({ signal }) => accounts.paymentOptions(orderId!, signal),
    enabled: open && ownOrder,
    staleTime: 0,
  });
  const [useCredit, setUseCredit] = useState(true);
  const [done, setDone] = useState(false);
  const [creditPaid, setCreditPaid] = useState<{ amount: string; left: string } | null>(null);
  useEffect(() => {
    if (open) return;
    setUseCredit(true);
    setDone(false);
    setCreditPaid(null);
  }, [open]);

  const credit = options.data ? toPaise(options.data.creditAvailable) : 0;
  const balance = options.data ? toPaise(options.data.balance) : 0;
  const applyCredit = ownOrder && useCredit && credit > 0 && balance > 0;
  const covered = applyCredit && credit >= balance;
  const ready = !ownOrder || options.isSuccess;

  const start = useMutation({
    mutationFn: (withCredit: boolean) =>
      asStaff && orderId
        ? accounts.requestOrderBalance(orderId)
        : accounts.createIntent(orderId, withCredit),
  });
  const { mutate, reset } = start;
  useEffect(() => {
    if (!open) {
      reset();
      return;
    }
    // Keep the receipt on screen once paid; wait for the options before asking for a QR.
    if (done || !ready) return;
    if (covered) reset();
    else mutate(applyCredit);
  }, [open, done, ready, covered, applyCredit, mutate, reset]);

  const id = start.data?.id;
  const live = useQuery({
    queryKey: ['payments', 'intent', id],
    queryFn: ({ signal }) => accounts.intent(id!, signal),
    enabled: open && !!id,
    initialData: start.data,
    refetchInterval: (q) => (q.state.data?.status === 'PENDING' ? POLL_MS : false),
  });
  const intent = live.data ?? start.data;

  // Once the money is in, everything that shows payments refreshes.
  const paid = intent?.status === 'PAID';
  useEffect(() => {
    if (!paid && !creditPaid) return;
    setDone(true);
    for (const key of ['orders', 'accounts', 'dashboard', 'notifications', 'payments'])
      void queryClient.invalidateQueries({ queryKey: [key] });
  }, [paid, creditPaid, queryClient]);

  const simulate = useMutation({
    mutationFn: () => accounts.simulateIntent(id!),
    onSuccess: (i) => queryClient.setQueryData(['payments', 'intent', i.id], i),
  });

  const payFromCredit = useMutation({
    mutationFn: () => accounts.payWithCredit(orderId!),
    onSuccess: (after) =>
      setCreditPaid({ amount: fromPaise(balance), left: after.creditAvailable }),
    onError: showApiError,
  });

  const nothingToPay =
    (start.isError && isApiError(start.error, 'NOTHING_TO_PAY')) ||
    (ownOrder && options.isSuccess && balance <= 0 && !done);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Capped below the screen height so there is always room above and below. */}
      <DialogContent className="max-h-[calc(100dvh-5rem)] max-w-md overflow-y-auto">
        {creditPaid && options.data ? (
          <CreditReceipt
            amount={creditPaid.amount}
            left={creditPaid.left}
            orderNumber={options.data.orderNumber}
            onDone={() => onOpenChange(false)}
          />
        ) : paid && intent ? (
          <Receipt intent={intent} onDone={() => onOpenChange(false)} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Qrcode className="size-5 text-primary" aria-hidden />
                {asStaff ? t('pay.staffTitle') : t('pay.title')}
              </DialogTitle>
              <DialogDescription>{asStaff ? t('pay.staffHint') : t('pay.hint')}</DialogDescription>
            </DialogHeader>
            {nothingToPay ? (
              <p className="rounded-md bg-success-soft px-3 py-3 text-sm font-semibold text-success-text">
                {t('errors:NOTHING_TO_PAY')}
              </p>
            ) : start.isError ? (
              <p className="rounded-md bg-danger-soft px-3 py-3 text-sm text-danger-text">
                {t('pay.failed')}
              </p>
            ) : (
              <>
                {ownOrder && credit > 0 && balance > 0 ? (
                  <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-success-border bg-gradient-to-br from-success-soft to-surface p-3">
                    <Checkbox
                      checked={useCredit}
                      onCheckedChange={(v) => setUseCredit(v === true)}
                      className="mt-0.5"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="text-sm font-semibold text-text">
                          {t('pay.useCredit')}
                        </span>
                        <span className="text-caption font-semibold text-success-text">
                          {t('pay.creditAvailable', {
                            amount: formatMoney(options.data!.creditAvailable, lang),
                          })}
                        </span>
                      </span>
                      {useCredit ? (
                        <span className="mt-0.5 block text-caption text-text-secondary">
                          {covered
                            ? t('pay.creditCovers')
                            : t('pay.creditPart', {
                                credit: formatMoney(fromPaise(credit), lang),
                                rest: formatMoney(fromPaise(balance - credit), lang),
                              })}
                        </span>
                      ) : null}
                    </span>
                  </label>
                ) : null}
                {covered ? (
                  <div className="flex flex-col items-center gap-4">
                    <div className="w-full rounded-xl bg-primary-tint px-4 py-3 text-center ring-1 ring-primary-soft-hover">
                      <p className="text-caption font-semibold text-text-muted">
                        {t('pay.balance')}
                      </p>
                      <Money
                        value={fromPaise(balance)}
                        className="font-display text-[2rem] font-bold text-text"
                      />
                    </div>
                    <Button
                      size="lg"
                      className="w-full"
                      loading={payFromCredit.isPending}
                      onClick={() => payFromCredit.mutate()}
                    >
                      <Wallet aria-hidden />
                      {t('pay.payFromCredit', { amount: formatMoney(fromPaise(balance), lang) })}
                    </Button>
                  </div>
                ) : !intent || start.isPending ? (
                  <Skeleton className="h-96" />
                ) : (
                  <Waiting
                    intent={intent}
                    onSimulate={MOCKS_ENABLED ? () => simulate.mutate() : undefined}
                    simulating={simulate.isPending}
                  />
                )}
              </>
            )}
            <DialogFooter>
              {covered ? null : (
                <Button asChild>
                  <a href={PAYMENT_QR} download="shwetdhara-payment-qr.jpg">
                    <Download aria-hidden />
                    {t('pay.download')}
                  </a>
                </Button>
              )}
              {/* Downloads are filled across the app; closing is the quieter choice. */}
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                {asStaff ? t('pay.close') : t('pay.later')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** DEC-061: the order was paid entirely from the distributor's credit. */
function CreditReceipt({
  amount,
  left,
  orderNumber,
  onDone,
}: {
  amount: string;
  left: string;
  orderNumber: string | null;
  onDone: () => void;
}) {
  const { t } = useTranslation('accounts');
  const lang = useLanguage();
  const reduce = useReducedMotion();
  return (
    <div className="flex flex-col gap-5">
      <DialogHeader className="sr-only">
        <DialogTitle>{t('pay.creditPaid')}</DialogTitle>
        <DialogDescription>
          {t('pay.creditPaidBody', { amount: formatMoney(amount, lang), number: orderNumber })}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col items-center gap-2 pt-2 text-center">
        <motion.span
          initial={reduce ? false : { scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', bounce: 0.45, duration: 0.6 }}
          className="text-success"
          aria-hidden
        >
          <CheckFilled className="size-20" />
        </motion.span>
        <p className="text-sm font-semibold text-success-text">{t('pay.creditPaid')}</p>
        <Money value={amount} className="font-display text-[2.5rem] font-bold leading-none" />
      </div>
      <p className="rounded-md bg-success-soft px-3 py-2 text-center text-sm text-success-text">
        {t('pay.creditPaidBody', { amount: formatMoney(amount, lang), number: orderNumber })}
      </p>
      <p className="text-center text-caption text-text-muted">
        {t('pay.creditLeft', { amount: formatMoney(left, lang) })}
      </p>
      <Button size="lg" onClick={onDone}>
        {t('pay.done')}
      </Button>
    </div>
  );
}

function Waiting({
  intent,
  onSimulate,
  simulating,
}: {
  intent: PaymentIntent;
  onSimulate?: () => void;
  simulating: boolean;
}) {
  const { t } = useTranslation('accounts');
  const lang = useLanguage();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(intent.reference);
      toast.success(t('pay.copied', { reference: intent.reference }));
    } catch {
      toast.message(intent.reference);
    }
  };
  const expired = intent.status === 'EXPIRED';
  return (
    <div className="flex flex-col items-center gap-4">
      <div className="w-full rounded-xl bg-primary-tint px-4 py-3 text-center ring-1 ring-primary-soft-hover">
        <p className="text-caption font-semibold text-text-muted">{t('pay.amount')}</p>
        <Money value={intent.amount} className="font-display text-[2rem] font-bold text-text" />
      </div>
      {/* DEC-060: shown when credit was used or something was already paid. */}
      {intent.breakdown &&
      (Number(intent.breakdown.fromCredit) > 0 ||
        Number(intent.breakdown.paidForOrder) > 0 ||
        Number(intent.creditUsed) > 0) ? (
        <dl className="w-full space-y-1 rounded-lg border border-border px-3 py-2 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-text-secondary">{t('pay.orderValue')}</dt>
            <dd className="tabular">
              <Money value={intent.breakdown.due} />
            </dd>
          </div>
          {Number(intent.breakdown.paidForOrder) > 0 ? (
            <div className="flex justify-between gap-4">
              <dt className="text-text-secondary">{t('pay.paidForOrder')}</dt>
              <dd className="tabular">
                <Money value={`-${intent.breakdown.paidForOrder}`} />
              </dd>
            </div>
          ) : null}
          {Number(intent.breakdown.fromCredit) > 0 ? (
            <div className="flex justify-between gap-4 font-semibold text-success-text">
              <dt>{t('pay.fromCredit')}</dt>
              <dd className="tabular">
                <Money value={`-${intent.breakdown.fromCredit}`} />
              </dd>
            </div>
          ) : null}
          {/* DEC-061: credit the distributor ticked; taken when this payment arrives. */}
          {Number(intent.creditUsed) > 0 ? (
            <div className="flex justify-between gap-4 font-semibold text-success-text">
              <dt>{t('pay.creditUsed')}</dt>
              <dd className="tabular">
                <Money value={`-${intent.creditUsed}`} />
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      <img
        src={PAYMENT_QR}
        alt={t('pay.qrAlt', { amount: formatMoney(intent.amount, lang) })}
        width={260}
        height={264}
        className="size-64 rounded-lg object-contain"
      />
      <ol className="w-full list-decimal space-y-1 pl-5 text-sm text-text-secondary">
        <li>{t('pay.step1')}</li>
        <li>{t('pay.step2', { amount: formatMoney(intent.amount, lang) })}</li>
        <li>
          {t('pay.step3')}{' '}
          <button
            type="button"
            onClick={() => void copy()}
            className="inline-flex items-center gap-1 rounded-sm bg-surface-hover px-1.5 font-bold text-text tabular hover:bg-primary-soft"
            aria-label={t('pay.copy', { reference: intent.reference })}
          >
            {intent.reference}
            <Copy className="size-3.5" aria-hidden />
          </button>
        </li>
      </ol>
      {/* Live status: the window checks until the payment provider confirms. */}
      <div
        className="flex w-full items-center gap-3 rounded-lg border border-border bg-surface-muted px-3 py-2.5"
        role="status"
        aria-live="polite"
      >
        {expired ? (
          <span className="text-sm font-semibold text-danger-text">{t('pay.expired')}</span>
        ) : (
          <>
            <span className="relative flex size-3 shrink-0" aria-hidden>
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand/60" />
              <span className="relative inline-flex size-3 rounded-full bg-brand" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-text">{t('pay.waiting')}</span>
              <span className="block text-caption text-text-muted">{t('pay.waitingHint')}</span>
            </span>
          </>
        )}
      </div>
      {onSimulate && !expired ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-center border border-dashed border-border-strong"
          loading={simulating}
          onClick={onSimulate}
        >
          <Flask aria-hidden />
          {t('pay.simulate')}
        </Button>
      ) : null}
    </div>
  );
}

/** "Payment received" receipt, modelled on a UPI app's confirmation. */
function Receipt({ intent, onDone }: { intent: PaymentIntent; onDone: () => void }) {
  const { t } = useTranslation('accounts');
  const lang = useLanguage();
  const reduce = useReducedMotion();
  const p = intent.paid!;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(p.utr);
      toast.success(t('pay.copied', { reference: p.utr }));
    } catch {
      toast.message(p.utr);
    }
  };
  return (
    <div className="flex flex-col gap-5">
      <DialogHeader className="sr-only">
        <DialogTitle>{t('pay.receivedTitle')}</DialogTitle>
        <DialogDescription>{t('pay.receivedHint')}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col items-center gap-2 pt-2 text-center">
        <motion.span
          initial={reduce ? false : { scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', bounce: 0.45, duration: 0.6 }}
          className="text-success"
          aria-hidden
        >
          <CheckFilled className="size-20" />
        </motion.span>
        <p className="text-sm font-semibold text-success-text">{t('pay.receivedTitle')}</p>
        <Money
          value={intent.amount}
          className="font-display text-[2.5rem] font-bold leading-none"
        />
        {lang === 'en' ? (
          <p className="text-sm text-text-secondary">{amountInWords(intent.amount)}</p>
        ) : null}
      </div>
      <dl className="flex flex-col divide-y divide-border rounded-xl border border-border text-sm">
        <Row label={t('pay.from')}>
          <span className="font-semibold">{p.payerName}</span>
          <span className="block text-caption text-text-muted">
            {t('pay.upiId', { id: p.payerVpa })}
          </span>
        </Row>
        <Row label={t('pay.to')}>
          <span className="font-semibold">{p.payeeName}</span>
        </Row>
        {intent.orderNumber ? (
          <Row label={t('pay.forOrder')}>
            <span className="font-semibold tabular">{intent.orderNumber}</span>
          </Row>
        ) : null}
        <Row label={t('pay.receivedAt')}>{formatDateTime(p.at, lang)}</Row>
        <Row label={t('pay.utr')}>
          <button
            type="button"
            onClick={() => void copy()}
            className="inline-flex items-center gap-1 font-semibold tabular text-primary-text hover:underline"
            aria-label={t('pay.copy', { reference: p.utr })}
          >
            {p.utr}
            <Copy className="size-3.5" aria-hidden />
          </button>
        </Row>
      </dl>
      <p className="rounded-md bg-success-soft px-3 py-2 text-center text-sm text-success-text">
        {intent.orderNumber
          ? t('pay.orderPaid', { number: intent.orderNumber })
          : t('pay.accountUpdated')}
      </p>
      <Button size="lg" onClick={onDone}>
        {t('pay.done')}
      </Button>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <dt className="text-text-muted">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

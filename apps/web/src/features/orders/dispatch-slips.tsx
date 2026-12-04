import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TbFileDownload as FileDownload, TbTruck as Truck, TbX as X } from 'react-icons/tb';
import { toast } from 'sonner';
import { SIGNATURE_BOX, type DispatchSlip } from '@dms/contracts';
import { formatDateTime, localized } from '@dms/i18n';
import { useCrateText } from '@/components/common/crate-quantity';
import { Badge, Card } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { downloadDispatchSlip, slipCrates } from './dispatch-slip';

/**
 * The vehicles a delivery comes on (DEC-071): one card per dispatch slip with
 * the vehicle, transporter, what it carries and the slip as PDF. Shown to the
 * dispatcher (with Cancel), staff and the distributor, next to "Did this
 * delivery arrive?" so they can check what each vehicle brought.
 */
export function DispatchSlipList({
  slips,
  onCancel,
  className,
}: {
  slips: readonly DispatchSlip[];
  /** Given to the dispatcher: cancel an issued slip. */
  onCancel?: (slip: DispatchSlip) => void;
  className?: string;
}) {
  if (slips.length === 0) return null;
  return (
    <ul className={cn('grid gap-3 xl:grid-cols-2', className)}>
      {slips.map((s) => (
        <li key={s.id}>
          <SlipCard slip={s} onCancel={onCancel} />
        </li>
      ))}
    </ul>
  );
}

function SlipCard({
  slip,
  onCancel,
}: {
  slip: DispatchSlip;
  onCancel?: (slip: DispatchSlip) => void;
}) {
  const { t, i18n } = useTranslation(['adminOrders', 'stock']);
  const lang = useLanguage();
  const crateText = useCrateText();
  const [busy, setBusy] = useState(false);
  const cancelled = slip.status === 'CANCELLED';
  const crates = slipCrates(slip);
  const pdf = async () => {
    setBusy(true);
    try {
      await downloadDispatchSlip(
        slip,
        lang,
        i18n.getFixedT(lang, 'adminOrders'),
        i18n.getFixedT(lang, 'stock'),
      );
    } catch {
      toast.error(t('dispatch.slip.failed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <article
      className={cn(
        'flex h-full flex-col gap-3 rounded-xl border p-4',
        cancelled ? 'border-border bg-surface-muted' : 'border-primary/20 bg-surface',
      )}
      aria-label={t('dispatch.slip.slipLabel', { number: slip.slipNumber })}
    >
      <header className="flex flex-wrap items-start gap-3">
        <span
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-xl',
            cancelled
              ? 'bg-surface-hover text-text-muted'
              : 'bg-gradient-to-br from-primary-accent to-primary text-text-on-primary shadow-sm',
          )}
          aria-hidden
        >
          <Truck className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className={cn('font-semibold tabular', cancelled && 'line-through')}>
            {slip.vehicleNo}
            <span className="font-normal text-text-muted"> · {slip.transporterName}</span>
          </p>
          <p className="text-caption text-text-muted tabular">
            {slip.slipNumber} · {formatDateTime(slip.issuedAt, lang)} · {slip.issuedBy}
          </p>
        </div>
        {cancelled ? (
          <Badge tone="danger">{t('dispatch.slip.statusCancelled')}</Badge>
        ) : (
          <Badge tone="info">{t('dispatch.slip.crates', { count: crates.net })}</Badge>
        )}
      </header>
      {cancelled ? (
        <p className="text-caption text-danger-text">
          {t('dispatch.slip.doc.cancelledBy', {
            name: slip.cancelledBy ?? '',
            reason: slip.cancelReason ?? '',
          })}
        </p>
      ) : null}
      <ul className={cn('flex flex-col divide-y divide-border text-sm', cancelled && 'opacity-70')}>
        {slip.lines.map((l) => (
          <li key={l.lineId} className="flex items-baseline justify-between gap-3 py-1.5">
            <span className="min-w-0">
              {localized(l.nameEn, l.nameHi, lang)}{' '}
              <span className="text-text-muted">{l.packLabel}</span>
            </span>
            <span className="shrink-0 text-right font-semibold tabular">
              {l.unitsPerCrate
                ? crateText(l.quantity, l.unitsPerCrate)
                : t('dispatch.pieces', { count: l.quantity })}
            </span>
          </li>
        ))}
      </ul>
      {!cancelled ? <Signatures slip={slip} /> : null}
      <footer className="mt-auto flex flex-wrap justify-end gap-2">
        {onCancel && !cancelled ? (
          <Button variant="danger-outline" size="sm" onClick={() => onCancel(slip)}>
            <X aria-hidden />
            {t('dispatch.slip.cancel')}
          </Button>
        ) : null}
        <Button variant="outline" size="sm" loading={busy} onClick={() => void pdf()}>
          <FileDownload aria-hidden />
          {t('dispatch.slip.download')}
        </Button>
      </footer>
    </article>
  );
}

/** DEC-072/073: the driver's and the dispatcher's signatures, or that they are still to come. */
function Signatures({ slip }: { slip: DispatchSlip }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <SignatureLine
        path={slip.driverSignature}
        at={slip.driverSignedAt}
        signed="dispatch.slip.driverSigned"
        missing="dispatch.slip.driverNotSigned"
      />
      <SignatureLine
        path={slip.dispatcherSignature}
        at={slip.dispatcherSignedAt}
        by={slip.dispatcherSignedBy}
        signed="dispatch.slip.dispatcherSigned"
        missing="dispatch.slip.dispatcherNotSigned"
      />
    </div>
  );
}

function SignatureLine({
  path,
  at,
  by,
  signed,
  missing,
}: {
  path: string | null;
  at: string | null;
  by?: string | null;
  signed: 'dispatch.slip.driverSigned' | 'dispatch.slip.dispatcherSigned';
  missing: 'dispatch.slip.driverNotSigned' | 'dispatch.slip.dispatcherNotSigned';
}) {
  const { t } = useTranslation('adminOrders');
  const lang = useLanguage();
  if (!path) return <p className="text-caption text-text-muted">{t(missing)}</p>;
  return (
    <div className="flex items-center gap-3">
      <svg
        viewBox={`0 0 ${SIGNATURE_BOX.width} ${SIGNATURE_BOX.height}`}
        className="h-12 w-36 shrink-0 rounded-md border border-border bg-surface"
        role="img"
        aria-label={t(signed)}
      >
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          strokeWidth={5}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-info-text"
        />
      </svg>
      <p className="text-caption text-text-muted">
        <span className="font-semibold text-success-text">{t(signed)}</span>
        {by ? <> · {by}</> : null}
        {at ? <> · {formatDateTime(at, lang)}</> : null}
      </p>
    </div>
  );
}

/**
 * DEC-071: on an order, the vehicles its delivery came on. While the delivery
 * waits to be accepted it sits right under "Did this delivery arrive?",
 * highlighted, so the distributor can check each vehicle's goods first.
 */
export function DeliverySlips({
  slips,
  awaiting,
}: {
  slips: readonly DispatchSlip[];
  awaiting: boolean;
}) {
  const { t } = useTranslation('adminOrders');
  if (slips.length === 0) return null;
  return (
    <Card
      className={cn('flex flex-col gap-3 p-5', awaiting && 'ring-2 ring-warning-border')}
      role="region"
      aria-label={t('dispatch.slip.forDistributor')}
    >
      <div className="flex items-start gap-3">
        <Truck className="mt-0.5 size-5 shrink-0 text-primary-accent" aria-hidden />
        <div>
          <h2 className="text-subheading font-semibold">{t('dispatch.slip.forDistributor')}</h2>
          {awaiting ? (
            <p className="text-caption text-text-muted">{t('dispatch.slip.forDistributorHint')}</p>
          ) : null}
        </div>
      </div>
      <DispatchSlipList slips={slips} />
    </Card>
  );
}

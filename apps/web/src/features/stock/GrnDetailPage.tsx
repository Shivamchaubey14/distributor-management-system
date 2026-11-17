import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import {
  TbArrowLeft as ArrowLeft,
  TbArrowBackUp as ArrowBack,
  TbBottle as Bottle,
  TbBox as Box,
  TbDownload as Download,
  TbEdit as Edit,
  TbSignature as SignatureIcon,
  TbSum as Sum,
  TbTruck as Truck,
  TbX as X,
} from 'react-icons/tb';
import { toast } from 'sonner';
import { SIGNATURE_BOX, type Grn } from '@dms/contracts';
import { formatDateTime } from '@dms/i18n';
import { StatCard } from '@/components/common/cards';
import { FormField } from '@/components/common/forms';
import { SignaturePad } from '@/components/common/signature-pad';
import { ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/overlays';
import { Card, Skeleton } from '@/components/ui/primitives';
import { grn } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { usePermission } from '@/stores/auth';
import { GrnDocument } from './GrnDocument';
import { grnBookPage, localizeGrn } from './grn-book';
import { downloadGrnPdf } from './grn-pdf';
import { GrnStatusBadge, useGrnProducts } from './shared';

/**
 * One GRN as it prints (the GRN book's layout), with Download PDF; a draft
 * can be edited and posted; a GRN can be cancelled with a reason (grn.cancel),
 * which takes it out of stock.
 */
export function GrnDetailPage() {
  const { t, i18n } = useTranslation(['stock', 'common']);
  const lang = useLanguage();
  const { id } = useParams();
  const canCreate = usePermission('grn.create');
  const canCancel = usePermission('grn.cancel');
  const products = useGrnProducts();
  const doc = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [signing, setSigning] = useState(false);
  const g = useQuery({
    queryKey: ['grns', 'detail', Number(id)],
    queryFn: ({ signal }) => grn.get(Number(id), signal),
  });
  if (g.isError) return <ErrorState onRetry={() => void g.refetch()} />;
  if (g.isPending || products.isPending) return <Skeleton className="h-[40rem]" />;
  const data = g.data;
  // DEC-075: whoever records GRNs can have the receiver sign one not yet signed
  // (or a draft); replacing a posted GRN's signature is for an administrator.
  const canSign =
    canCreate &&
    data.status !== 'CANCELLED' &&
    (!data.receiverSignature || data.status === 'DRAFT' || canCancel);
  // DEC-065: the GRN, on screen and as PDF, in the language the user has chosen,
  // product names included (Hindi names from the catalogue when Hindi is on).
  const local = localizeGrn(data, products.data ?? [], lang, (code) =>
    t(`doc.uom.${code}`, { defaultValue: code }),
  );

  // DEC-064: the PDF is the GRN book page, drawn directly.
  const pdf = async () => {
    setBusy(true);
    try {
      await downloadGrnPdf(
        local.grn,
        grnBookPage(local.grn, local.products),
        i18n.getFixedT(lang, 'stock'),
      );
    } catch {
      toast.error(t('grn.pdfFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Button asChild variant="link" size="sm">
          <Link to="/admin/grn">
            <ArrowLeft aria-hidden />
            {t('grn.back')}
          </Link>
        </Button>
      </div>
      <PageHeader
        title={data.grnNumber}
        description={`${data.transporterName} · ${data.vehicleNo} · ${formatDateTime(data.receivedAt, lang)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <GrnStatusBadge status={data.status} />
            {data.status === 'DRAFT' && canCreate ? (
              <Button asChild variant="outline">
                <Link to={`/admin/grn/${data.id}/edit`}>
                  <Edit aria-hidden />
                  {t('grn.editPost')}
                </Link>
              </Button>
            ) : null}
            {canSign ? (
              <Button variant="outline" onClick={() => setSigning(true)}>
                <SignatureIcon aria-hidden />
                {data.receiverSignature ? t('grn.signAgain') : t('grn.signReceiver')}
              </Button>
            ) : null}
            {data.status !== 'CANCELLED' && canCancel ? (
              <Button variant="outline" onClick={() => setCancelling(true)}>
                <X aria-hidden />
                {t('grn.cancel')}
              </Button>
            ) : null}
            <Button loading={busy} onClick={() => void pdf()}>
              <Download aria-hidden />
              {t('grn.downloadPdf')}
            </Button>
          </div>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={t('grn.totals.milk')}
          value={data.totals.milkCrates}
          icon={Bottle}
          tone="info"
        />
        <StatCard
          label={t('grn.totals.product')}
          value={data.totals.productCrates}
          icon={Box}
          tone="warning"
        />
        <StatCard
          label={t('grn.totals.net')}
          value={data.totals.netCrates}
          icon={Sum}
          tone="success"
        />
        <StatCard
          label={t('grn.emptyCrates')}
          value={data.emptyCratesSent}
          icon={data.totals.returnedCrates ? ArrowBack : Truck}
          tone="neutral"
        />
      </div>
      <ReceiverSignature grn={data} />
      {/* The GRN book page, on a tinted desk like a sheet of paper. */}
      <Card className="overflow-x-auto border-primary/15 bg-gradient-to-br from-primary-soft/70 via-surface-muted to-surface p-4 sm:p-6">
        <div className="mx-auto w-fit shadow-lg ring-1 ring-border">
          <GrnDocument ref={doc} grn={local.grn} products={local.products} />
        </div>
      </Card>
      {signing ? (
        <SignDialog id={data.id} number={data.grnNumber} onClose={() => setSigning(false)} />
      ) : null}
      {cancelling ? (
        <CancelDialog id={data.id} number={data.grnNumber} onClose={() => setCancelling(false)} />
      ) : null}
    </div>
  );
}

/** DEC-075: the receiver's signature on this GRN, or that it is still to come. */
function ReceiverSignature({ grn: g }: { grn: Grn }) {
  const { t } = useTranslation('stock');
  const lang = useLanguage();
  if (g.status === 'CANCELLED' && !g.receiverSignature) return null;
  if (!g.receiverSignature)
    return (
      <p className="rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-caption text-warning-text">
        {t('grn.receiverNotSigned')}
      </p>
    );
  return (
    <div className="flex items-center gap-3">
      <svg
        viewBox={`0 0 ${SIGNATURE_BOX.width} ${SIGNATURE_BOX.height}`}
        className="h-12 w-36 shrink-0 rounded-md border border-border bg-surface"
        role="img"
        aria-label={t('grn.receiverSigned')}
      >
        <path
          d={g.receiverSignature}
          fill="none"
          stroke="currentColor"
          strokeWidth={5}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-info-text"
        />
      </svg>
      <p className="text-caption text-text-muted">
        <span className="font-semibold text-success-text">{t('grn.receiverSigned')}</span>
        {g.receiverSignedBy ? <> · {g.receiverSignedBy}</> : null}
        {g.receiverSignedAt ? <> · {formatDateTime(g.receiverSignedAt, lang)}</> : null}
      </p>
    </div>
  );
}

function SignDialog({ id, number, onClose }: { id: number; number: string; onClose: () => void }) {
  const { t } = useTranslation(['stock', 'common']);
  const queryClient = useQueryClient();
  const [path, setPath] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const sign = useMutation({
    mutationFn: () => grn.sign(id, path!),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['grns'] });
      toast.success(t('grn.toast.signed', { number }));
      onClose();
    },
    onError: showApiError,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('grn.signTitle', { number })}</DialogTitle>
          <DialogDescription>{t('grn.signBody')}</DialogDescription>
        </DialogHeader>
        <SignaturePad
          value={null}
          onChange={(p) => {
            setPath(p);
            setError(false);
          }}
          label={t('grn.receiverSign')}
        />
        {error ? (
          <p role="alert" className="text-caption text-danger-text">
            {t('grn.signNeeded')}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button loading={sign.isPending} onClick={() => (path ? sign.mutate() : setError(true))}>
            {t('grn.saveSignature')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({
  id,
  number,
  onClose,
}: {
  id: number;
  number: string;
  onClose: () => void;
}) {
  const { t } = useTranslation(['stock', 'common']);
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState(false);
  const cancel = useMutation({
    mutationFn: () => grn.cancel(id, reason.trim()),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['grns'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      toast.success(t('grn.toast.cancelled', { number }));
      onClose();
    },
    onError: showApiError,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('grn.cancelTitle', { number })}</DialogTitle>
          <DialogDescription>{t('grn.cancelBody')}</DialogDescription>
        </DialogHeader>
        <FormField label={t('grn.cancelReason')} required>
          <Textarea
            rows={2}
            maxLength={255}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setError(false);
            }}
          />
        </FormField>
        {error ? (
          <p role="alert" className="text-caption text-danger-text">
            {t('grn.reasonNeeded')}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            variant="destructive"
            loading={cancel.isPending}
            onClick={() => (reason.trim() ? cancel.mutate() : setError(true))}
          >
            {t('grn.cancel')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

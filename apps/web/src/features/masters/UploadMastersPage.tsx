import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  TbAlertTriangle as AlertTriangle,
  TbArrowRight as ArrowRight,
  TbBox as Box,
  TbBuildingStore as Store,
  TbBuildingWarehouse as Warehouse,
  TbCircleCheck as CheckCircle2,
  TbCurrencyRupee as Rupee,
  TbDownload as Download,
  TbMapPinCheck as MapPin,
  TbPackage as Package,
  TbPencil as Pencil,
  TbPlayerSkipForward as Skip,
  TbTags as Tags,
  TbUpload as Upload,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { isApiError } from '@dms/api-client';
import {
  MASTER_IMPORT_KINDS,
  MASTER_IMPORT_PERMISSION,
  type MasterImportKind,
  type MasterImportPreview,
  type MasterImportRow,
} from '@dms/contracts';
import { PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/overlays';
import { Badge, Card, Label, Switch } from '@/components/ui/primitives';
import { downloadFile, imports } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { cn } from '@/lib/utils';
import { useAuth } from '@/stores/auth';

const ICON: Record<MasterImportKind, IconType> = {
  routes: MapPin,
  categories: Tags,
  products: Package,
  distributors: Warehouse,
  retailers: Store,
  crateBalances: Box,
};

/** Query keys refreshed after each master is applied. */
const REFRESH: Record<MasterImportKind, string[][]> = {
  routes: [['masters']],
  categories: [['masters'], ['products']],
  products: [['products'], ['prices'], ['orders']],
  distributors: [['distributors']],
  retailers: [['retailers']],
  crateBalances: [['crates']],
};

/**
 * Masters upload for go-live (DEC-047): download each template, fill it in,
 * upload it, check the result row by row and apply. Masters go in order,
 * because later ones refer to codes from earlier ones.
 */
export function UploadMastersPage() {
  const { t } = useTranslation(['masters', 'common']);
  const permissions = useAuth((s) => s.principal?.permissions ?? []);
  const allowed = MASTER_IMPORT_KINDS.filter((k) =>
    permissions.includes(MASTER_IMPORT_PERMISSION[k]),
  );
  const canPrices = permissions.includes('prices.manage');
  const [open, setOpen] = useState<{ kind: MasterImportKind; file: File } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [picking, setPicking] = useState<MasterImportKind | null>(null);

  const template = useMutation({
    mutationFn: (kind: MasterImportKind) =>
      downloadFile(`/imports/${kind}/template`, `${kind}-upload-template.xlsx`),
    onError: showApiError,
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('upload.title')} description={t('upload.description')} />
      <input
        ref={input}
        type="file"
        hidden
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        data-testid="masters-upload-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file && picking) setOpen({ kind: picking, file });
        }}
      />
      <ol className="grid gap-4 lg:grid-cols-2">
        {allowed.map((kind, i) => {
          const Icon = ICON[kind];
          return (
            <li key={kind}>
              <Card className="flex h-full flex-col gap-4 p-5">
                <div className="flex items-start gap-4">
                  <span className="relative grid size-11 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-accent">
                    <Icon className="size-6" aria-hidden />
                    <span className="absolute -top-2 -left-2 grid size-6 place-items-center rounded-full bg-primary text-caption font-bold text-text-on-primary">
                      {i + 1}
                    </span>
                  </span>
                  <div className="flex min-w-0 flex-col gap-1">
                    <h2 className="text-subheading font-semibold">
                      {t(`upload.kinds.${kind}.title`)}
                    </h2>
                    <p className="text-sm text-text-muted">{t(`upload.kinds.${kind}.hint`)}</p>
                  </div>
                </div>
                <div className="mt-auto flex flex-wrap gap-2">
                  <Button
                    onClick={() => template.mutate(kind)}
                    loading={template.isPending && template.variables === kind}
                    aria-label={t('upload.templateFor', { name: t(`upload.kinds.${kind}.title`) })}
                  >
                    <Download aria-hidden />
                    {t('upload.template')}
                  </Button>
                  <Button
                    onClick={() => {
                      setPicking(kind);
                      input.current?.click();
                    }}
                    aria-label={t('upload.uploadFor', { name: t(`upload.kinds.${kind}.title`) })}
                  >
                    <Upload aria-hidden />
                    {t('upload.upload')}
                  </Button>
                </div>
              </Card>
            </li>
          );
        })}
        {canPrices ? (
          <li>
            <Card className="flex h-full flex-col gap-4 p-5">
              <div className="flex items-start gap-4">
                <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-accent">
                  <Rupee className="size-6" aria-hidden />
                </span>
                <div className="flex min-w-0 flex-col gap-1">
                  <h2 className="text-subheading font-semibold">{t('upload.prices.title')}</h2>
                  <p className="text-sm text-text-muted">{t('upload.prices.hint')}</p>
                </div>
              </div>
              <div className="mt-auto">
                <Button variant="outline" asChild>
                  <Link to="/admin/prices">
                    {t('upload.prices.open')}
                    <ArrowRight aria-hidden />
                  </Link>
                </Button>
              </div>
            </Card>
          </li>
        ) : null}
      </ol>
      {open ? (
        <UploadDialog
          key={`${open.kind}-${open.file.name}-${open.file.lastModified}`}
          kind={open.kind}
          file={open.file}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}

const ACTION_TONE = {
  CREATE: 'success',
  UPDATE: 'info',
  SKIP: 'neutral',
  ERROR: 'danger',
} as const;

function UploadDialog({
  kind,
  file,
  onClose,
}: {
  kind: MasterImportKind;
  file: File;
  onClose: () => void;
}) {
  const { t } = useTranslation(['masters', 'common', 'validation']);
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState<MasterImportPreview | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [problemsOnly, setProblemsOnly] = useState(false);
  const idempotencyKey = useMemo(() => crypto.randomUUID(), [preview?.importId]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = t(`upload.kinds.${kind}.title`);

  const check = useMutation({
    mutationFn: () => imports.preview(kind, file),
    onSuccess: (p) => {
      setPreview(p);
      setProblemsOnly(p.counts.error > 0);
    },
    onError: (error) => {
      const field = isApiError(error) ? error.fieldErrors[0] : undefined;
      if (field?.path === 'file') setFileError(field.code);
      else showApiError(error);
    },
  });
  const apply = useMutation({
    mutationFn: () => imports.commit(kind, preview!.importId, idempotencyKey),
    onSuccess: (r) => {
      for (const key of REFRESH[kind]) void queryClient.invalidateQueries({ queryKey: key });
      toast.success(t('upload.applied', { name, ...r }));
      onClose();
    },
    onError: showApiError,
  });

  // Check as soon as the dialog opens with the chosen file (once, also under StrictMode).
  const started = useRef(false);
  const { mutate: runCheck } = check;
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    runCheck();
  }, [runCheck]);

  const message = (code: string) =>
    code.startsWith('validation.')
      ? t(code.slice('validation.'.length), { ns: 'validation' })
      : t(code);
  const rows = preview ? preview.rows.filter((r) => !problemsOnly || r.action === 'ERROR') : [];
  const toApply = preview ? preview.counts.create + preview.counts.update : 0;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('upload.dialogTitle', { name })}</DialogTitle>
          <DialogDescription>{t('upload.dialogHint', { file: file.name })}</DialogDescription>
        </DialogHeader>

        {fileError ? (
          <p role="alert" className="rounded-md bg-danger-soft p-3 text-sm text-danger-text">
            {message(fileError)}
          </p>
        ) : !preview ? (
          <p className="py-8 text-center text-sm text-text-muted" role="status">
            {t('upload.checking')}
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="success" className="text-label">
                <CheckCircle2 aria-hidden />
                {t('upload.counts.create', { count: preview.counts.create })}
              </Badge>
              {preview.counts.update > 0 ? (
                <Badge tone="info" className="text-label">
                  <Pencil aria-hidden />
                  {t('upload.counts.update', { count: preview.counts.update })}
                </Badge>
              ) : null}
              {preview.counts.skip > 0 ? (
                <Badge tone="neutral" className="text-label">
                  <Skip aria-hidden />
                  {t('upload.counts.skip', { count: preview.counts.skip })}
                </Badge>
              ) : null}
              {preview.counts.error > 0 ? (
                <Badge tone="danger" className="text-label">
                  <AlertTriangle aria-hidden />
                  {t('upload.counts.error', { count: preview.counts.error })}
                </Badge>
              ) : null}
              {preview.counts.error > 0 ? (
                <div className="ml-auto flex items-center gap-2">
                  <Switch
                    id="problems-only"
                    checked={problemsOnly}
                    onCheckedChange={setProblemsOnly}
                  />
                  <Label htmlFor="problems-only">{t('upload.problemsOnly')}</Label>
                </div>
              ) : null}
            </div>
            {preview.rows.length === 0 ? (
              <p className="py-6 text-center text-sm text-text-muted">{t('upload.noRows')}</p>
            ) : (
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('upload.dialogTitle', { name })}</caption>
                  <thead className="bg-surface-muted text-label text-text-neutral">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-right">
                        {t('upload.columns.row')}
                      </th>
                      <th scope="col" className="px-3 py-2 text-left">
                        {t('upload.columns.record')}
                      </th>
                      <th scope="col" className="px-3 py-2 text-left">
                        {t('upload.columns.result')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <ResultRow key={r.rowNumber} row={r} message={message} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {preview.counts.error > 0 ? (
              <p className="text-caption text-text-muted">{t('upload.errorsNote')}</p>
            ) : null}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            disabled={!preview || toApply === 0}
            loading={apply.isPending}
            onClick={() => apply.mutate()}
          >
            <CheckCircle2 aria-hidden />
            {t('upload.apply', { count: toApply })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResultRow({ row, message }: { row: MasterImportRow; message: (code: string) => string }) {
  const { t } = useTranslation('masters');
  return (
    <tr
      className={cn(
        'border-t border-border align-top',
        row.action === 'ERROR' && 'bg-danger-soft/40',
      )}
    >
      <td className="px-3 py-2 text-right tabular text-text-muted">{row.rowNumber}</td>
      <td className="px-3 py-2">
        <span className="block font-semibold">{row.label || '—'}</span>
        <span className="block text-caption text-text-muted tabular">{row.key}</span>
      </td>
      <td className="px-3 py-2">
        <Badge tone={ACTION_TONE[row.action]}>{t(`upload.actions.${row.action}`)}</Badge>
        {row.note ? (
          <span className="mt-1 block text-caption text-text-muted">{t(row.note)}</span>
        ) : null}
        {row.errors.map((e) => (
          <span key={`${e.column}-${e.code}`} className="mt-1 block text-caption text-danger-text">
            <span className="font-semibold">{e.column}:</span> {message(e.code)}
          </span>
        ))}
      </td>
    </tr>
  );
}

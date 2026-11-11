import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TbAlertTriangle as AlertTriangle,
  TbCircleCheck as CheckCircle2,
  TbDownload as Download,
  TbFileSpreadsheet as FileSpreadsheet,
  TbUpload as Upload,
} from 'react-icons/tb';
import { useMemo, useRef, useState } from 'react';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { z } from 'zod';
import { isApiError } from '@dms/api-client';
import { businessDateSchema, idSchema, moneySchema, type PriceImportPreview } from '@dms/contracts';
import { addDays, businessDateOf, PRICE_SCOPES, type PriceScope } from '@dms/domain';
import { formatBusinessDate, formatNumber, localized } from '@dms/i18n';
import { Money } from '@/components/common/format';
import { DatePicker } from '@/components/common/date-picker';
import { FormField } from '@/components/common/forms';
import {
  DateField,
  MoneyField,
  SelectField,
  TextField,
  toId,
} from '@/components/common/form-fields';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/overlays';
import { Badge, Label, Switch } from '@/components/ui/primitives';
import { catalogueAdmin, downloadFile, masters } from '@/lib/api';
import { handleFormError, showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** A business date's start in IST, as the API's timestamp (prices change at midnight). */
export function istMidnight(date: string): string {
  return `${date}T00:00:00+05:30`;
}

const priceFormSchema = z
  .object({
    productId: idSchema,
    scope: z.enum(PRICE_SCOPES),
    scopeRefId: idSchema.nullable(),
    price: moneySchema,
    mrp: moneySchema.nullish(),
    retailPrice: moneySchema.nullish(),
    purchasePrice: moneySchema.nullish(),
    taxRate: z.string().regex(/^\d{1,2}(\.\d{1,2})?$/, { error: 'validation.taxRate' }),
    effectiveDate: businessDateSchema,
  })
  .refine((v) => (v.scope === 'BASE') === (v.scopeRefId === null), {
    error: 'validation.priceScopeRef',
    path: ['scopeRefId'],
  });
type PriceFormValues = z.input<typeof priceFormSchema>;

/** Adds an effective-dated price at one level (FR-ADM-05, D-06). */
export function AddPriceDialog({
  onClose,
  productId,
}: {
  onClose: () => void;
  productId?: number;
}) {
  const { t } = useTranslation(['catalogue', 'common']);
  const lang = useLanguage();
  const queryClient = useQueryClient();
  const today = businessDateOf(new Date());

  const products = useQuery({
    queryKey: ['products', { pageSize: 100, isActive: 'true', sort: 'sortOrder:asc' }],
    queryFn: ({ signal }) =>
      catalogueAdmin.products({ page: 1, pageSize: 100, isActive: 'true' }, signal),
  });
  const routes = useQuery({
    queryKey: ['masters', 'routes'],
    queryFn: ({ signal }) => masters.routes.list(signal),
  });
  const distributors = useQuery({
    queryKey: ['distributors', 'options'],
    queryFn: ({ signal }) => catalogueAdmin.distributorOptions(signal),
  });

  const defaults: PriceFormValues = {
    productId: productId ?? 0,
    scope: 'BASE',
    scopeRefId: null,
    price: '',
    mrp: null,
    retailPrice: null,
    purchasePrice: null,
    taxRate: '0',
    effectiveDate: addDays(today, 1),
  };
  const form = useForm<PriceFormValues>({
    resolver: zodResolver(priceFormSchema),
    defaultValues: defaults,
  });
  const scope = useWatch({ control: form.control, name: 'scope' });

  const save = useMutation({
    mutationFn: (v: PriceFormValues) =>
      catalogueAdmin.createPrice({
        productId: Number(v.productId),
        scope: v.scope,
        scopeRefId: v.scopeRefId === null ? null : Number(v.scopeRefId),
        price: v.price,
        mrp: v.mrp ?? null,
        retailPrice: v.retailPrice ?? null,
        purchasePrice: v.purchasePrice ?? null,
        taxRate: v.taxRate,
        effectiveFrom: istMidnight(v.effectiveDate),
      }),
    onSuccess: (p) => {
      void queryClient.invalidateQueries({ queryKey: ['prices'] });
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      toast.success(
        t('prices.toast.added', {
          name: `${localized(p.productNameEn, p.productNameHi, lang)} ${p.productPack}`,
        }),
      );
      onClose();
    },
    onError: (error) => {
      // The API speaks in effectiveFrom; the form field is the date.
      if (isApiError(error)) {
        const f = error.fieldErrors.find((x) => x.path === 'effectiveFrom');
        if (f) {
          form.setError('effectiveDate', { type: 'server', message: f.code });
          return;
        }
      }
      handleFormError(form, error, Object.keys(defaults));
    },
  });

  const refOptions =
    scope === 'ROUTE'
      ? (routes.data ?? [])
          .filter((tr) => tr.isActive)
          .map((tr) => ({
            value: String(tr.id),
            label: `${localized(tr.nameEn, tr.nameHi, lang)} (${tr.code})`,
          }))
      : (distributors.data ?? []).map((d) => ({
          value: String(d.id),
          label: `${d.firmName} (${d.code})`,
        }));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('prices.add')}</DialogTitle>
          <DialogDescription>{t('prices.addHint')}</DialogDescription>
        </DialogHeader>
        <FormProvider {...form}>
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={form.handleSubmit((v) => save.mutate(v))}
          >
            <SelectField<PriceFormValues>
              name="productId"
              label={t('prices.columns.product')}
              required
              options={(products.data?.data ?? []).map((p) => ({
                value: String(p.id),
                label: `${localized(p.nameEn, p.nameHi, lang)} ${p.packSize} ${p.uomCode} (${p.sku})`,
              }))}
              toValue={(v) => toId(v) ?? 0}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField<PriceFormValues>
                name="scope"
                label={t('prices.columns.level')}
                helper={t(`prices.scopeHelp.${scope}`)}
                required
                options={PRICE_SCOPES.map((s) => ({ value: s, label: t(`prices.scope.${s}`) }))}
                toValue={(v) => {
                  form.setValue('scopeRefId', null);
                  return v as PriceScope;
                }}
              />
              {scope !== 'BASE' ? (
                <SelectField<PriceFormValues>
                  key={scope}
                  name="scopeRefId"
                  label={scope === 'ROUTE' ? t('prices.route') : t('prices.distributor')}
                  required
                  options={refOptions}
                  toValue={toId}
                />
              ) : null}
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <MoneyField<PriceFormValues>
                name="price"
                label={t('prices.columns.price')}
                helper={t('prices.gstInclusive')}
                required
              />
              <MoneyField<PriceFormValues> name="mrp" label={t('prices.columns.mrp')} optional />
              <TextField<PriceFormValues>
                name="taxRate"
                label={t('prices.columns.gst')}
                inputMode="decimal"
                trailing={<span className="pr-3 text-sm text-text-muted">%</span>}
                required
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <MoneyField<PriceFormValues>
                name="retailPrice"
                label={t('prices.columns.retail')}
                helper={t('prices.retailHelper')}
                optional
              />
              <MoneyField<PriceFormValues>
                name="purchasePrice"
                label={t('prices.columns.purchase')}
                helper={t('prices.purchaseHelper')}
                optional
              />
            </div>
            <DateField<PriceFormValues>
              name="effectiveDate"
              min={today}
              label={t('prices.columns.effectiveFrom')}
              helper={t('prices.effectiveHelper')}
              className="sm:max-w-72"
              required
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t('common:actions.cancel')}
              </Button>
              <Button type="submit" loading={save.isPending}>
                {t('prices.save')}
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Bulk price upload: download the template, upload it with an effective
 * date, review the differences and errors, then apply the valid rows
 * (FR-ADM-05). Nothing changes until "Apply" is pressed.
 */
export function PriceImportDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(['catalogue', 'common', 'validation']);
  const lang = useLanguage();
  const queryClient = useQueryClient();
  const today = businessDateOf(new Date());
  const [date, setDate] = useState(addDays(today, 1));
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PriceImportPreview | null>(null);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const idempotencyKey = useMemo(() => crypto.randomUUID(), [preview?.importId]); // eslint-disable-line react-hooks/exhaustive-deps

  const template = useMutation({
    mutationFn: () => downloadFile('/prices/import/template', 'price-import-template.xlsx'),
    onError: showApiError,
  });
  const check = useMutation({
    mutationFn: () => catalogueAdmin.previewPriceImport(file!, istMidnight(date)),
    onSuccess: (p) => {
      setPreview(p);
      setErrorsOnly(p.errorCount > 0);
    },
    onError: (error) => {
      const field = isApiError(error) ? error.fieldErrors[0] : undefined;
      if (field && (field.path === 'file' || field.path === 'effectiveFrom')) {
        setFileError(field.code);
        return;
      }
      showApiError(error);
    },
  });
  const commit = useMutation({
    mutationFn: () => catalogueAdmin.commitPriceImport(preview!.importId, idempotencyKey),
    onSuccess: ({ created }) => {
      void queryClient.invalidateQueries({ queryKey: ['prices'] });
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      toast.success(t('prices.import.applied', { count: created }));
      onClose();
    },
    onError: showApiError,
  });

  const rows = preview ? preview.rows.filter((r) => !errorsOnly || r.errors.length > 0) : [];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('prices.import.title')}</DialogTitle>
          <DialogDescription>
            {preview
              ? t('prices.import.previewHint', {
                  date: formatBusinessDate(
                    businessDateOf(new Date(preview.effectiveFrom)),
                    lang,
                    'long',
                  ),
                })
              : t('prices.import.hint')}
          </DialogDescription>
        </DialogHeader>

        {!preview ? (
          <div className="flex flex-col gap-5">
            <ol className="flex flex-col gap-4">
              <li className="flex flex-col gap-2">
                <span className="text-label font-semibold">{t('prices.import.step1')}</span>
                <p className="text-sm text-text-muted">{t('prices.import.step1Hint')}</p>
                <div>
                  <Button onClick={() => template.mutate()} loading={template.isPending}>
                    <Download aria-hidden />
                    {t('prices.import.template')}
                  </Button>
                </div>
              </li>
              <li className="flex flex-col gap-2">
                <span className="text-label font-semibold">{t('prices.import.step2')}</span>
                <FormField
                  label={t('prices.columns.effectiveFrom')}
                  required
                  className="sm:max-w-72"
                >
                  <DatePicker
                    min={today}
                    value={date}
                    onChange={(v) => {
                      setDate(v);
                      setFileError(null);
                    }}
                  />
                </FormField>
              </li>
              <li className="flex flex-col gap-2">
                <span className="text-label font-semibold">{t('prices.import.step3')}</span>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  hidden
                  data-testid="price-import-input"
                  onChange={(e) => {
                    setFile(e.target.files?.[0] ?? null);
                    setFileError(null);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  className="flex items-center gap-3 rounded-md border border-dashed border-border-strong p-4 text-left hover:bg-surface-muted"
                >
                  <FileSpreadsheet className="size-8 shrink-0 text-primary-accent" aria-hidden />
                  <span className="flex flex-col">
                    <span className="font-semibold">
                      {file ? file.name : t('prices.import.choose')}
                    </span>
                    <span className="text-caption text-text-muted">
                      {t('prices.import.fileRule')}
                    </span>
                  </span>
                </button>
                {fileError ? (
                  <p role="alert" className="text-caption text-danger-text">
                    {t(fileError.replace(/^validation\./, ''), { ns: 'validation' })}
                  </p>
                ) : null}
              </li>
            </ol>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                {t('common:actions.cancel')}
              </Button>
              <Button
                disabled={!file || !date}
                loading={check.isPending}
                onClick={() => check.mutate()}
              >
                <Upload aria-hidden />
                {t('prices.import.check')}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <Badge tone="success" className="text-label">
                <CheckCircle2 aria-hidden />
                {t('prices.import.validCount', { count: preview.validCount })}
              </Badge>
              {preview.errorCount > 0 ? (
                <Badge tone="danger" className="text-label">
                  <AlertTriangle aria-hidden />
                  {t('prices.import.errorCount', { count: preview.errorCount })}
                </Badge>
              ) : null}
              <div className="ml-auto flex items-center gap-2">
                <Switch id="errors-only" checked={errorsOnly} onCheckedChange={setErrorsOnly} />
                <Label htmlFor="errors-only">{t('prices.import.errorsOnly')}</Label>
              </div>
            </div>
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('prices.import.title')}</caption>
                <thead className="bg-surface-muted text-label text-text-neutral">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-right">
                      {t('prices.import.row')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-left">
                      {t('prices.columns.product')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-left">
                      {t('prices.columns.level')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-right">
                      {t('prices.import.old')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-right">
                      {t('prices.import.new')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-right">
                      {t('prices.import.change')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.rowNumber}
                      className={cn(
                        'border-t border-border align-top',
                        r.errors.length > 0 && 'bg-danger-soft/40',
                      )}
                    >
                      <td className="px-3 py-2 text-right tabular text-text-muted">
                        {r.rowNumber}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-col">
                          <span className="font-semibold">{r.productName ?? r.sku}</span>
                          <span className="text-caption text-text-muted tabular">{r.sku}</span>
                          {r.errors.map((e) => (
                            <span key={e} className="text-caption text-danger-text">
                              {t(`prices.${e}`)}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {t(`prices.scope.${r.scope}`)}
                        {r.scopeCode ? ` · ${r.scopeCode}` : ''}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {r.oldPrice ? <Money value={r.oldPrice} /> : '—'}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap font-semibold">
                        {r.errors.length === 0 ? <Money value={r.newPrice} /> : '—'}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <ChangeText
                          value={r.changePercent}
                          isNew={!r.oldPrice && r.errors.length === 0}
                        />
                      </td>
                    </tr>
                  ))}
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-text-muted">
                        {t('prices.import.noRows')}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            {preview.errorCount > 0 && preview.validCount > 0 ? (
              <p className="text-sm text-warning-text">
                {t('prices.import.skipWarning', { count: preview.errorCount })}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  setPreview(null);
                  setFile(null);
                }}
              >
                {t('prices.import.uploadAgain')}
              </Button>
              <Button
                disabled={preview.validCount === 0}
                loading={commit.isPending}
                onClick={() => commit.mutate()}
              >
                {t('prices.import.apply', { count: preview.validCount })}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ChangeText({ value, isNew }: { value: string | null; isNew: boolean }) {
  const { t } = useTranslation('catalogue');
  const lang = useLanguage();
  if (isNew) return <Badge tone="info">{t('prices.import.newPrice')}</Badge>;
  if (value === null) return <>—</>;
  const n = Number(value);
  return (
    <span className={cn('tabular', n === 0 ? 'text-text-muted' : 'text-text')}>
      {`${n > 0 ? '+' : ''}${formatNumber(n, lang)}%`}
    </span>
  );
}

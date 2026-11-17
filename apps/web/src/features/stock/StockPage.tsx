import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import {
  TbAdjustmentsHorizontal as Adjust,
  TbBox as Boxes,
  TbCheck as Check,
  TbFileSpreadsheet as FileSpreadsheet,
  TbHash as Hash,
  TbArrowBackUp as ArrowBack,
  TbBuildingWarehouse as Warehouse,
  TbDownload as Download,
  TbTruckDelivery as TruckIn,
  TbTruck as TruckOut,
} from 'react-icons/tb';
import { toast } from 'sonner';
import type { StockRow } from '@dms/contracts';
import { businessDateOf } from '@dms/domain';
import { formatBusinessDate, localized } from '@dms/i18n';
import { StatCard } from '@/components/common/cards';
import { DatePicker } from '@/components/common/date-picker';
import { FormField } from '@/components/common/forms';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/states';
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
import { Card, Skeleton } from '@/components/ui/primitives';
import { grn } from '@/lib/api';
import { COMPANY } from '@/lib/company';
import { showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { saveExcel } from '@/lib/excel';
import { downloadElementAsPdf } from '@/lib/pdf';
import { cn } from '@/lib/utils';
import { usePermission } from '@/stores/auth';
import { crateText } from './shared';

type Unit = 'crates' | 'pieces';
const COLS = ['opening', 'received', 'sold', 'returned', 'adjusted', 'closing'] as const;

/**
 * The stock register (DEC-059): for a day, per product, opening (the day
 * before's closing), received on posted GRNs, sold (sent to distributors),
 * returned to the supplier, corrections, and closing; in crates or pieces.
 * A closing below zero means a receipt is missing. Download as PDF; staff
 * with stock.adjust enter opening balances and corrections.
 */
export function StockPage() {
  const { t } = useTranslation(['stock', 'common']);
  const lang = useLanguage();
  const canAdjust = usePermission('stock.adjust');
  const [date, setDate] = useState(businessDateOf(new Date()));
  const [unit, setUnit] = useState<Unit>('crates');
  const [movedOnly, setMovedOnly] = useState(true);
  const [adjusting, setAdjusting] = useState<StockRow | null>(null);
  const [busy, setBusy] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const stock = useQuery({
    queryKey: ['stock', date],
    queryFn: ({ signal }) => grn.stock(date, signal),
  });
  const rows = (stock.data?.rows ?? []).filter((r) => !movedOnly || COLS.some((c) => r[c] !== 0));
  // Whole crates per column, summed over products (as the book counts crates).
  const crateSum = (c: (typeof COLS)[number]) =>
    (stock.data?.rows ?? []).reduce(
      (n, r) => n + (r.unitsPerCrate ? Math.trunc(r[c] / r.unitsPerCrate) : 0),
      0,
    );
  const exportExcel = useMutation({
    mutationFn: () => {
      const crates = unit === 'crates';
      const columns = [
        { header: t('register.product'), width: 34 },
        { header: t('register.excel.perCrate'), width: 12 },
        ...COLS.flatMap((c) =>
          crates
            ? [
                { header: `${t(`register.cols.${c}`)}\n${t('register.excel.crates')}`, width: 12 },
                { header: `${t(`register.cols.${c}`)}\n${t('register.excel.loose')}`, width: 12 },
              ]
            : [{ header: `${t(`register.cols.${c}`)}\n${t('register.excel.pieces')}`, width: 14 }],
        ),
      ];
      // Whole crates and loose pieces (signed), or all in pieces.
      const split = (r: StockRow, v: number) => {
        if (!crates) return [v];
        if (!r.unitsPerCrate) return [0, v];
        const sign = v < 0 ? -1 : 1;
        const abs = Math.abs(v);
        return [sign * Math.floor(abs / r.unitsPerCrate), sign * (abs % r.unitsPerCrate)];
      };
      return saveExcel({
        fileName: `stock-register-${date}.xlsx`,
        sheetName: t('register.title'),
        title: `${COMPANY.name} · ${t('register.title')}`,
        subtitle: `${t('register.sheetTitle', { date: formatBusinessDate(date, lang, 'long') })} · ${t(`register.in.${unit}`)}`,
        columns,
        rows: rows.map((r) => [
          `${localized(r.nameEn, r.nameHi, lang)} ${r.pack}`,
          r.unitsPerCrate ?? '',
          ...COLS.flatMap((c) => split(r, r[c])),
        ]),
      });
    },
    onError: () => toast.error(t('register.excelFailed')),
  });
  const show = (r: StockRow, v: number) =>
    unit === 'pieces'
      ? t('pieces', { count: v })
      : crateText(v, r.unitsPerCrate, (k, o) => t(k as never, o as never) as unknown as string);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('register.title')}
        description={t('register.description')}
        actions={
          <div className="flex flex-wrap gap-2">
            {/* Filled, like Download PDF beside it. */}
            <Button
              loading={exportExcel.isPending}
              disabled={!stock.data || rows.length === 0}
              onClick={() => exportExcel.mutate()}
            >
              <FileSpreadsheet aria-hidden />
              {t('register.downloadExcel')}
            </Button>
            <Button
              loading={busy}
              disabled={!stock.data}
              onClick={async () => {
                if (!sheet.current) return;
                setBusy(true);
                try {
                  await downloadElementAsPdf(sheet.current, `stock-${date}.pdf`);
                } catch {
                  toast.error(t('grn.pdfFailed'));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Download aria-hidden />
              {t('grn.downloadPdf')}
            </Button>
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <DatePicker
          variant="tinted"
          label={t('register.date')}
          aria-label={t('register.date')}
          className="w-full sm:w-60"
          value={date}
          onChange={setDate}
        />
        {/* Crates and pieces / Pieces: one switch, the chosen side filled. */}
        <div
          role="group"
          aria-label={t('register.unit')}
          className="inline-flex h-11 items-center gap-1 rounded-lg border border-primary/25 bg-primary-tint p-1"
        >
          {(['crates', 'pieces'] as Unit[]).map((u) => (
            <button
              key={u}
              type="button"
              aria-pressed={unit === u}
              onClick={() => setUnit(u)}
              className={cn(
                'inline-flex h-full items-center gap-1.5 rounded-md px-4 text-sm font-semibold transition-colors focus-visible:outline-primary',
                unit === u
                  ? 'bg-primary text-text-on-primary shadow-sm'
                  : 'text-primary-text hover:bg-primary-soft',
              )}
            >
              {u === 'crates' ? (
                <Boxes className="size-4" aria-hidden />
              ) : (
                <Hash className="size-4" aria-hidden />
              )}
              {t(`register.in.${u}`)}
            </button>
          ))}
        </div>
        {/* A filter that is on or off, in the same colours as the switch. */}
        <button
          type="button"
          aria-pressed={movedOnly}
          onClick={() => setMovedOnly(!movedOnly)}
          className={cn(
            'inline-flex h-11 items-center gap-2 rounded-lg border px-4 text-sm font-semibold transition-colors focus-visible:outline-primary',
            movedOnly
              ? 'border-primary/25 bg-primary-tint text-primary-text'
              : 'border-border bg-surface text-text-secondary hover:bg-surface-hover',
          )}
        >
          <span
            className={cn(
              'flex size-5 items-center justify-center rounded-[4px] border',
              movedOnly
                ? 'border-primary bg-primary text-text-on-primary'
                : 'border-border-input bg-surface',
            )}
            aria-hidden
          >
            {movedOnly ? <Check className="size-3.5" strokeWidth={3} /> : null}
          </span>
          {t('register.movedOnly')}
        </button>
      </div>

      {stock.isError ? (
        <Card>
          <ErrorState onRetry={() => void stock.refetch()} />
        </Card>
      ) : stock.isPending ? (
        <Skeleton className="h-96" />
      ) : (
        <>
          {stock.data.grns.length ? (
            <p className="text-sm text-text-muted">
              {t('register.grns')}{' '}
              {stock.data.grns.map((g, i) => (
                <span key={g.id}>
                  {i ? ', ' : ''}
                  <Link
                    className="font-semibold text-primary-text hover:underline"
                    to={`/admin/grn/${g.id}`}
                  >
                    {g.grnNumber}
                  </Link>
                </span>
              ))}
            </p>
          ) : (
            <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning-text">
              {t('register.noGrn')}
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label={t('register.tiles.received')}
              value={crateSum('received')}
              icon={TruckIn}
              tone="success"
            />
            <StatCard
              label={t('register.tiles.sold')}
              value={crateSum('sold')}
              icon={TruckOut}
              tone="warning"
            />
            <StatCard
              label={t('register.tiles.returned')}
              value={crateSum('returned')}
              icon={ArrowBack}
              tone="neutral"
            />
            <StatCard
              label={t('register.tiles.closing')}
              value={crateSum('closing')}
              icon={Warehouse}
              tone={(stock.data.rows ?? []).some((r) => r.closing < 0) ? 'danger' : 'info'}
            />
          </div>
          {rows.length === 0 ? (
            <Card>
              <EmptyState icon={Warehouse} title={t('register.empty')} />
            </Card>
          ) : (
            <Card className="overflow-x-auto border-primary/15 p-0">
              <div ref={sheet} className="min-w-[760px] bg-surface p-4">
                <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <p className="font-display text-subheading text-text">{COMPANY.name}</p>
                    <p className="text-caption text-text-muted">
                      {t('register.sheetTitle', { date: formatBusinessDate(date, lang, 'long') })}
                    </p>
                  </div>
                  <p className="text-caption text-text-muted">{t(`register.in.${unit}`)}</p>
                </div>
                <table className="w-full border-collapse text-sm">
                  <caption className="sr-only">{t('register.title')}</caption>
                  <thead>
                    <tr className="bg-primary-tint text-left text-primary-text">
                      <th className="border border-border px-2 py-1.5">{t('register.product')}</th>
                      {COLS.map((c) => (
                        <th key={c} className="border border-border px-2 py-1.5 text-right">
                          {t(`register.cols.${c}`)}
                        </th>
                      ))}
                      {canAdjust ? <th className="border border-border px-2 py-1.5" /> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.productId} className={cn(r.closing < 0 && 'bg-danger-soft')}>
                        <td className="border border-border px-2 py-1.5">
                          <span className="font-semibold text-text">
                            {localized(r.nameEn, r.nameHi, lang)}
                          </span>{' '}
                          <span className="text-text-muted">{r.pack}</span>
                        </td>
                        {COLS.map((c) => (
                          <td
                            key={c}
                            className={cn(
                              'border border-border px-2 py-1.5 text-right tabular',
                              c === 'closing' && 'bg-primary-tint/50 font-semibold',
                              c === 'received' && r[c] !== 0 && 'font-semibold text-success-text',
                              c === 'sold' && r[c] !== 0 && 'font-semibold text-warning-text',
                              c === 'closing' && r.closing < 0 && 'text-danger-text',
                              r[c] === 0 && c !== 'closing' && 'text-text-disabled',
                            )}
                          >
                            {show(r, r[c])}
                          </td>
                        ))}
                        {canAdjust ? (
                          <td className="border border-border px-1 text-center">
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={t('register.adjustFor', { name: r.nameEn })}
                              onClick={() => setAdjusting(r)}
                            >
                              <Adjust aria-hidden />
                            </Button>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-caption text-text-muted">{t('register.formula')}</p>
              </div>
            </Card>
          )}
        </>
      )}
      {adjusting ? (
        <AdjustDialog row={adjusting} date={date} onClose={() => setAdjusting(null)} />
      ) : null}
    </div>
  );
}

function AdjustDialog({
  row,
  date,
  onClose,
}: {
  row: StockRow;
  date: string;
  onClose: () => void;
}) {
  const { t } = useTranslation(['stock', 'common']);
  const lang = useLanguage();
  const queryClient = useQueryClient();
  const [crates, setCrates] = useState('');
  const [pieces, setPieces] = useState('');
  const [sign, setSign] = useState<1 | -1>(1);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const total = sign * ((Number(crates) || 0) * (row.unitsPerCrate ?? 1) + (Number(pieces) || 0));
  const save = useMutation({
    mutationFn: () =>
      grn.adjust({ date, productId: row.productId, pieces: total, reason: reason.trim() }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      toast.success(t('register.adjusted'));
      onClose();
    },
    onError: showApiError,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('register.adjustTitle', {
              name: `${localized(row.nameEn, row.nameHi, lang)} ${row.pack}`,
            })}
          </DialogTitle>
          <DialogDescription>{t('register.adjustBody')}</DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <Button size="sm" variant={sign === 1 ? 'primary' : 'outline'} onClick={() => setSign(1)}>
            {t('register.add')}
          </Button>
          <Button
            size="sm"
            variant={sign === -1 ? 'primary' : 'outline'}
            onClick={() => setSign(-1)}
          >
            {t('register.remove')}
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {row.unitsPerCrate ? (
            <FormField label={t('grn.cr')}>
              <Input
                inputMode="numeric"
                value={crates}
                onChange={(e) => setCrates(e.target.value.replace(/\D/g, ''))}
              />
            </FormField>
          ) : null}
          <FormField label={t('grn.pc')}>
            <Input
              inputMode="numeric"
              value={pieces}
              onChange={(e) => setPieces(e.target.value.replace(/\D/g, ''))}
            />
          </FormField>
        </div>
        <FormField label={t('register.reason')} required>
          <Textarea
            rows={2}
            maxLength={255}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </FormField>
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
              if (!total) return setError(t('register.needQty'));
              if (!reason.trim()) return setError(t('grn.reasonNeeded'));
              save.mutate();
            }}
          >
            {t('common:actions.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

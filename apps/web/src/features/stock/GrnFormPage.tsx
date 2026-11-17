import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import {
  TbArrowBackUp as ArrowBack,
  TbArrowLeft as ArrowLeft,
  TbBox as Box,
  TbBottle as Bottle,
  TbNotes as Notes,
  TbPackage as Package,
  TbPencil as Pencil,
  TbPlus as Plus,
  TbSearch as Search,
  TbSum as Sum,
  TbTrash as Trash,
  TbTruckDelivery as Truck,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { toast } from 'sonner';
import type { Grn, GrnInput } from '@dms/contracts';
import { businessDateOf } from '@dms/domain';
import { DatePicker } from '@/components/common/date-picker';
import { ConfirmDialog, FormField } from '@/components/common/forms';
import { SignaturePad } from '@/components/common/signature-pad';
import { ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';
import { Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { grn } from '@/lib/api';
import { COMPANY } from '@/lib/company';
import { showApiError } from '@/lib/form-errors';
import { cn } from '@/lib/utils';
import { bookSide } from './grn-book';
import { useGrnProducts } from './shared';

type Qty = { crates: string; pieces: string };

/** Card title with a coloured icon chip, as the other admin screens use. */
function SectionTitle({
  icon: Icon,
  tone,
  title,
  hint,
}: {
  icon: IconType;
  tone: 'orange' | 'primary' | 'warning' | 'info';
  title: string;
  hint?: string;
}) {
  const chip = {
    orange: 'from-orange to-orange-text',
    primary: 'from-primary-accent to-primary',
    warning: 'from-warning to-warning-text',
    info: 'from-info to-info-text',
  }[tone];
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <span
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-text-on-primary shadow-sm',
          chip,
        )}
        aria-hidden
      >
        <Icon className="size-5" />
      </span>
      <div className="min-w-0">
        <CardTitle>{title}</CardTitle>
        {hint ? <p className="text-caption text-text-muted">{hint}</p> : null}
      </div>
    </div>
  );
}

/** Category washes, cycled, so each group of products reads as its own block. */
const WASH = [
  'border-info/25 from-info-soft/70',
  'border-orange/30 from-orange-soft',
  'border-success/25 from-success-soft/70',
  'border-warning/30 from-warning-soft/70',
] as const;
type Extra = { name: string; crates: string };
type Ret = { productId: string; crates: string; pieces: string; reason: string };

const num = (s: string) => (/^\d{1,5}$/.test(s.trim()) ? Number(s.trim()) : 0);
const nowTime = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(11, 16);
const istParts = (iso: string) => {
  const d = new Date(Date.parse(iso) + 330 * 60_000).toISOString();
  return { date: d.slice(0, 10), time: d.slice(11, 16) };
};

/**
 * Record a GRN (grn.create), as in the GRN book: the truck (supplier,
 * transporter, vehicle, date and time), crates received per product with
 * what distributors ordered beside it, items written in, empty crates sent
 * back, goods returned to the supplier with the reason, and remarks. Save as
 * a draft to finish later, or post it: then it counts in stock.
 */
export function GrnFormPage() {
  const { id } = useParams();
  const existing = useQuery({
    queryKey: ['grns', 'detail', Number(id)],
    queryFn: ({ signal }) => grn.get(Number(id), signal),
    enabled: !!id,
  });
  if (id && existing.isError) return <ErrorState onRetry={() => void existing.refetch()} />;
  if (id && existing.isPending) return <Skeleton className="h-96" />;
  return <GrnForm key={id ?? 'new'} initial={id ? existing.data! : null} />;
}

function GrnForm({ initial }: { initial: Grn | null }) {
  const { t } = useTranslation(['stock', 'common']);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const products = useGrnProducts();
  const today = businessDateOf(new Date());
  const at = initial ? istParts(initial.receivedAt) : { date: today, time: nowTime() };
  const [stockDate, setStockDate] = useState(initial?.stockDate ?? today);
  const [receivedDate, setReceivedDate] = useState(at.date);
  const [receivedTime, setReceivedTime] = useState(at.time);
  const [supplier, setSupplier] = useState(initial?.supplierName ?? COMPANY.defaultSupplier);
  const [transporter, setTransporter] = useState(initial?.transporterName ?? '');
  const [vehicle, setVehicle] = useState(initial?.vehicleNo ?? '');
  const [qty, setQty] = useState<Record<number, Qty>>(() =>
    Object.fromEntries(
      (initial?.lines ?? [])
        .filter((l) => l.productId !== null)
        .map((l) => [
          l.productId!,
          { crates: l.crates ? String(l.crates) : '', pieces: l.pieces ? String(l.pieces) : '' },
        ]),
    ),
  );
  const [extras, setExtras] = useState<Extra[]>(
    (initial?.lines ?? [])
      .filter((l) => l.productId === null)
      .map((l) => ({ name: l.name, crates: String(l.crates) })),
  );
  const [returns, setReturns] = useState<Ret[]>(
    (initial?.returns ?? []).map((r) => ({
      productId: String(r.productId ?? ''),
      crates: r.crates ? String(r.crates) : '',
      pieces: r.pieces ? String(r.pieces) : '',
      reason: r.reason,
    })),
  );
  const [empty, setEmpty] = useState(initial ? String(initial.emptyCratesSent) : '');
  const [remarks, setRemarks] = useState(initial?.remarks ?? '');
  // DEC-075: the receiver signs while recording the GRN.
  const [signature, setSignature] = useState<string | null>(initial?.receiverSignature ?? null);
  const [filter, setFilter] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const expected = useQuery({
    queryKey: ['grns', 'expected', stockDate],
    queryFn: ({ signal }) => grn.expected(stockDate, signal),
  });
  const ordered = useMemo(
    () => new Map((expected.data ?? []).map((e) => [e.productId, e])),
    [expected.data],
  );
  // A new GRN starts from what distributors ordered, once, when nothing is typed yet.
  const [prefilled, setPrefilled] = useState(!!initial);
  useEffect(() => {
    if (prefilled || !expected.data) return;
    setPrefilled(true);
    if (Object.keys(qty).length === 0 && expected.data.length)
      setQty(
        Object.fromEntries(
          expected.data
            .filter((e) => e.crates > 0)
            .map((e) => [e.productId, { crates: String(e.crates), pieces: '' }]),
        ),
      );
  }, [expected.data, prefilled, qty]);

  const list = products.data ?? [];
  const isMilk = (p: { categoryName: string }) => p.categoryName.toLowerCase() === 'milk';
  const milkCrates = list.filter(isMilk).reduce((n, p) => n + num(qty[p.id]?.crates ?? ''), 0);
  const productCrates =
    list.filter((p) => !isMilk(p)).reduce((n, p) => n + num(qty[p.id]?.crates ?? ''), 0) +
    extras.reduce((n, e) => n + num(e.crates), 0);
  const returnedCrates = returns.reduce((n, r) => n + num(r.crates), 0);
  const needle = filter.trim().toLowerCase();
  const shown = list.filter((p) => !needle || p.name.toLowerCase().includes(needle));
  const groups = useMemo(() => {
    const m = new Map<string, typeof shown>();
    for (const p of shown) m.set(p.categoryName, [...(m.get(p.categoryName) ?? []), p]);
    // As in the GRN book: the left page's categories, then the right page's.
    const all = [...m.entries()];
    return (['left', 'right'] as const).map(
      (side) => [side, all.filter(([cat]) => bookSide(cat) === side)] as const,
    );
  }, [shown]);

  const input = (post: boolean): GrnInput => ({
    stockDate,
    receivedAt: new Date(`${receivedDate}T${receivedTime || '00:00'}:00+05:30`).toISOString(),
    supplierName: supplier,
    transporterName: transporter,
    vehicleNo: vehicle,
    lines: [
      ...Object.entries(qty).map(([pid, q]) => ({
        productId: Number(pid),
        crates: num(q.crates),
        pieces: num(q.pieces),
      })),
      ...extras.map((e) => ({ productId: null, name: e.name, crates: num(e.crates), pieces: 0 })),
    ],
    returns: returns
      .filter((r) => r.productId)
      .map((r) => ({
        productId: Number(r.productId),
        crates: num(r.crates),
        pieces: num(r.pieces),
        reason: r.reason,
      })),
    emptyCratesSent: num(empty),
    remarks: remarks.trim() || null,
    // Sent only when signed afresh; a draft's earlier signature otherwise stays.
    ...(signature && signature !== initial?.receiverSignature
      ? { receiverSignature: signature }
      : {}),
    post,
  });
  const save = useMutation({
    mutationFn: (post: boolean) =>
      initial ? grn.update(initial.id, input(post)) : grn.create(input(post)),
    onSuccess: (g) => {
      void queryClient.invalidateQueries({ queryKey: ['grns'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      toast.success(
        g.status === 'POSTED'
          ? t('grn.toast.posted', { number: g.grnNumber })
          : t('grn.toast.saved', { number: g.grnNumber }),
      );
      navigate(`/admin/grn/${g.id}`);
    },
    onError: showApiError,
  });
  const check = () => {
    if (!transporter.trim() || !vehicle.trim()) return t('grn.needTruck');
    if (milkCrates + productCrates === 0 && !Object.values(qty).some((q) => num(q.pieces)))
      return t('grn.needGoods');
    if (returns.some((r) => r.productId && !r.reason.trim())) return t('grn.needReturnReason');
    return null;
  };

  if (products.isError) return <ErrorState onRetry={() => void products.refetch()} />;

  return (
    <div className="flex flex-col gap-6 pb-28">
      <div>
        <Button asChild variant="link" size="sm">
          <Link to={initial ? `/admin/grn/${initial.id}` : '/admin/grn'}>
            <ArrowLeft aria-hidden />
            {t('grn.back')}
          </Link>
        </Button>
      </div>
      <PageHeader
        title={initial ? t('grn.editTitle', { number: initial.grnNumber }) : t('grn.new')}
        description={t('grn.formHint')}
      />

      <Card className="border-orange/30 bg-gradient-to-br from-orange-soft to-surface to-60%">
        <CardHeader>
          <SectionTitle icon={Truck} tone="orange" title={t('grn.truck')} />
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label={t('grn.supplier')} required>
            <Input value={supplier} onChange={(e) => setSupplier(e.target.value)} maxLength={120} />
          </FormField>
          <FormField label={t('grn.transporter')} required>
            <Input
              value={transporter}
              onChange={(e) => setTransporter(e.target.value)}
              maxLength={120}
            />
          </FormField>
          <FormField label={t('grn.vehicle')} helper={t('grn.vehicleHelper')} required>
            <Input
              value={vehicle}
              onChange={(e) => setVehicle(e.target.value.toUpperCase())}
              maxLength={14}
            />
          </FormField>
          <FormField label={t('grn.stockDate')} helper={t('grn.stockDateHelper')} required>
            <DatePicker value={stockDate} onChange={setStockDate} />
          </FormField>
          <FormField label={t('grn.receivedDate')} required>
            <DatePicker value={receivedDate} onChange={setReceivedDate} max={today} />
          </FormField>
          <FormField label={t('grn.receivedTime')} required>
            <div className="flex gap-2">
              <Input
                type="time"
                value={receivedTime}
                onChange={(e) => setReceivedTime(e.target.value)}
              />
              <Button type="button" variant="outline" onClick={() => setReceivedTime(nowTime())}>
                {t('grn.now')}
              </Button>
            </div>
          </FormField>
        </CardContent>
      </Card>

      <Card className="border-primary/15 bg-gradient-to-br from-primary-tint to-surface to-40%">
        <CardHeader className="flex-wrap gap-3">
          <SectionTitle
            icon={Package}
            tone="primary"
            title={t('grn.goods')}
            hint={t('grn.goodsHint')}
          />
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted"
              aria-hidden
            />
            <Input
              className="pl-9"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t('grn.filter')}
              aria-label={t('grn.filter')}
            />
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          {products.isPending ? (
            <Skeleton className="h-64" />
          ) : (
            groups.map(([side, cats], sideIndex) =>
              cats.length ? (
                <div key={side} className="flex flex-col gap-4">
                  {/* The book's two pages. */}
                  <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.08em] text-primary-text before:h-3.5 before:w-1 before:rounded-full before:bg-brand before:content-['']">
                    {t(`grn.page.${side}`)}
                  </p>
                  {cats.map(([cat, items], i) => {
                    const filled = items.filter(
                      (p) => num(qty[p.id]?.crates ?? '') > 0 || num(qty[p.id]?.pieces ?? '') > 0,
                    ).length;
                    const crates = items.reduce((n, p) => n + num(qty[p.id]?.crates ?? ''), 0);
                    return (
                      <section
                        key={cat}
                        className={cn(
                          'flex flex-col gap-3 rounded-xl border bg-gradient-to-br to-surface to-60% p-3 sm:p-4',
                          WASH[(i + sideIndex * 2) % WASH.length],
                        )}
                      >
                        <h3 className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-subheading text-text">{cat}</span>
                          <span className="text-caption font-semibold text-text-muted tabular">
                            {t('grn.groupCount', { filled, total: items.length, crates })}
                          </span>
                        </h3>
                        <ul className="grid gap-2 lg:grid-cols-2">
                          {items.map((p) => {
                            const q = qty[p.id] ?? { crates: '', pieces: '' };
                            const o = ordered.get(p.id);
                            const has = num(q.crates) > 0 || num(q.pieces) > 0;
                            const set = (patch: Partial<Qty>) =>
                              setQty((all) => ({ ...all, [p.id]: { ...q, ...patch } }));
                            return (
                              <li
                                key={p.id}
                                className={cn(
                                  'flex items-center gap-3 rounded-lg border px-3 py-2 transition-colors',
                                  has
                                    ? 'border-primary/40 bg-surface shadow-sm ring-1 ring-primary/15'
                                    : 'border-border bg-surface/80',
                                )}
                              >
                                <img
                                  src="/brand/crates/crate-photo.png"
                                  alt=""
                                  aria-hidden
                                  className={cn(
                                    'h-7 w-11 shrink-0 object-contain',
                                    !has && 'opacity-40 grayscale',
                                  )}
                                />
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-sm font-semibold text-text">
                                    {p.name}
                                  </p>
                                  <p
                                    className={cn(
                                      'text-caption',
                                      o ? 'font-semibold text-primary-text' : 'text-text-muted',
                                    )}
                                  >
                                    {o
                                      ? t('grn.ordered', { count: o.crates })
                                      : p.unitsPerCrate
                                        ? t('grn.perCrate', { n: p.unitsPerCrate })
                                        : t('grn.notOrdered')}
                                  </p>
                                </div>
                                <Input
                                  className={cn(
                                    'h-9 w-20 text-right font-semibold tabular',
                                    num(q.crates) > 0 && 'border-primary text-primary-text',
                                  )}
                                  inputMode="numeric"
                                  aria-label={t('grn.cratesOf', { name: p.name })}
                                  placeholder={t('grn.cr')}
                                  value={q.crates}
                                  onChange={(e) =>
                                    set({ crates: e.target.value.replace(/\D/g, '').slice(0, 5) })
                                  }
                                />
                                <Input
                                  className="h-9 w-16 text-right tabular"
                                  inputMode="numeric"
                                  aria-label={t('grn.piecesOf', { name: p.name })}
                                  placeholder={t('grn.pc')}
                                  value={q.pieces}
                                  onChange={(e) =>
                                    set({ pieces: e.target.value.replace(/\D/g, '').slice(0, 5) })
                                  }
                                />
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    );
                  })}
                </div>
              ) : null,
            )
          )}

          <section className="flex flex-col gap-2 rounded-xl border border-dashed border-border-strong p-3 sm:p-4">
            <h3 className="flex items-center gap-2 text-subheading text-text">
              <Pencil className="size-4 text-primary" aria-hidden />
              {t('grn.extras')}
            </h3>
            {extras.map((e, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input
                  className="flex-1"
                  value={e.name}
                  placeholder={t('grn.extraName')}
                  aria-label={t('grn.extraName')}
                  onChange={(ev) =>
                    setExtras((x) =>
                      x.map((y, j) => (j === i ? { ...y, name: ev.target.value } : y)),
                    )
                  }
                />
                <Input
                  className="w-20 text-right tabular"
                  inputMode="numeric"
                  placeholder={t('grn.cr')}
                  aria-label={t('grn.cratesOf', { name: e.name || t('grn.extraName') })}
                  value={e.crates}
                  onChange={(ev) =>
                    setExtras((x) =>
                      x.map((y, j) =>
                        j === i ? { ...y, crates: ev.target.value.replace(/\D/g, '') } : y,
                      ),
                    )
                  }
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('grn.remove')}
                  onClick={() => setExtras((x) => x.filter((_, j) => j !== i))}
                >
                  <Trash aria-hidden />
                </Button>
              </div>
            ))}
            <div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setExtras((x) => [...x, { name: '', crates: '' }])}
              >
                <Plus aria-hidden />
                {t('grn.addExtra')}
              </Button>
            </div>
          </section>
        </CardContent>
      </Card>

      <Card className="border-warning/25 bg-gradient-to-br from-warning-soft/60 to-surface to-50%">
        <CardHeader>
          <SectionTitle
            icon={ArrowBack}
            tone="warning"
            title={t('grn.returnsTitle', { supplier })}
            hint={t('grn.returnsHint')}
          />
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {returns.map((r, i) => {
            const set = (patch: Partial<Ret>) =>
              setReturns((x) => x.map((y, j) => (j === i ? { ...y, ...patch } : y)));
            return (
              <div
                key={i}
                className="grid gap-2 rounded-lg border border-border bg-surface p-2 sm:grid-cols-[minmax(0,2fr)_5rem_5rem_minmax(0,2fr)_auto]"
              >
                <Select value={r.productId} onValueChange={(v) => set({ productId: v })}>
                  <SelectTrigger aria-label={t('grn.returnProduct')}>
                    <SelectValue placeholder={t('grn.returnProduct')} />
                  </SelectTrigger>
                  <SelectContent>
                    {list.map((p) => (
                      <SelectItem key={p.id} value={String(p.id)}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  inputMode="numeric"
                  placeholder={t('grn.cr')}
                  aria-label={t('grn.returnCrates')}
                  value={r.crates}
                  onChange={(e) => set({ crates: e.target.value.replace(/\D/g, '') })}
                />
                <Input
                  inputMode="numeric"
                  placeholder={t('grn.pc')}
                  aria-label={t('grn.returnPieces')}
                  value={r.pieces}
                  onChange={(e) => set({ pieces: e.target.value.replace(/\D/g, '') })}
                />
                <Input
                  placeholder={t('grn.returnReason')}
                  aria-label={t('grn.returnReason')}
                  value={r.reason}
                  onChange={(e) => set({ reason: e.target.value })}
                  maxLength={255}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('grn.remove')}
                  onClick={() => setReturns((x) => x.filter((_, j) => j !== i))}
                >
                  <Trash aria-hidden />
                </Button>
              </div>
            );
          })}
          <div>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setReturns((x) => [...x, { productId: '', crates: '', pieces: '', reason: '' }])
              }
            >
              <Plus aria-hidden />
              {t('grn.addReturn')}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="border-info/20 bg-gradient-to-br from-info-soft/50 to-surface to-50%">
        <CardHeader>
          <SectionTitle icon={Notes} tone="info" title={t('grn.closing')} />
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <FormField label={t('grn.emptyCrates')} helper={t('grn.emptyCratesHelper')}>
            <Input
              inputMode="numeric"
              className="tabular"
              value={empty}
              onChange={(e) => setEmpty(e.target.value.replace(/\D/g, ''))}
            />
          </FormField>
          <FormField label={t('grn.remarks')} helper={t('grn.remarksHelper')}>
            <Textarea
              rows={2}
              maxLength={1000}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
            />
          </FormField>
          <FormField label={t('grn.receiverSign')} helper={t('grn.receiverSignHelper')}>
            <SignaturePad value={signature} onChange={setSignature} label={t('grn.receiverSign')} />
          </FormField>
        </CardContent>
      </Card>

      {/* Totals stay in view, as the book's TOTAL rows. */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface/95 px-4 py-3 shadow-lg backdrop-blur lg:left-64">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-2">
          {(
            [
              ['milk', milkCrates, Bottle, 'from-info-soft text-info-text ring-info/25'],
              [
                'product',
                productCrates,
                Box,
                'from-warning-soft text-warning-text ring-warning/30',
              ],
              [
                'net',
                milkCrates + productCrates,
                Sum,
                'from-success-soft text-success-text ring-success/25',
              ],
              [
                'returned',
                returnedCrates,
                ArrowBack,
                'from-surface-muted text-text-secondary ring-border',
              ],
            ] as const
          ).map(([k, v, Icon, tone]) => (
            <div
              key={k}
              className={cn(
                'flex items-center gap-2.5 rounded-lg bg-gradient-to-br to-surface px-3 py-1.5 ring-1',
                tone,
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden />
              <div>
                <p className="font-display text-subheading leading-tight tabular text-text">{v}</p>
                <p className="text-caption">{t(`grn.totals.${k}`)}</p>
              </div>
            </div>
          ))}
          {error ? (
            <p role="alert" className="text-caption text-danger-text">
              {error}
            </p>
          ) : null}
          <div className="ml-auto flex gap-2">
            <Button
              variant="outline"
              loading={save.isPending && save.variables === false}
              onClick={() => {
                const e = check();
                if (e) return setError(e);
                setError(null);
                save.mutate(false);
              }}
            >
              {t('grn.saveDraft')}
            </Button>
            <Button
              onClick={() => {
                const e = check();
                if (e) return setError(e);
                setError(null);
                setConfirming(true);
              }}
            >
              {t('grn.post')}
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('grn.postTitle')}
        description={t('grn.postBody', {
          net: milkCrates + productCrates,
          returned: returnedCrates,
        })}
        confirmLabel={t('grn.post')}
        destructive={false}
        loading={save.isPending}
        onConfirm={() => save.mutate(true)}
      />
    </div>
  );
}

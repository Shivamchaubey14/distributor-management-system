import type { ColumnDef, SortingState } from '@tanstack/react-table';
import {
  TbCopy as Copy,
  TbMapPinOff as MapPinOff,
  TbDots as MoreHorizontal,
  TbPrinter as Printer,
  TbBuildingStore as Store,
  TbUserCheck as UserCheck,
  TbUserX as UserX,
  TbCircleX as XCircle,
} from 'react-icons/tb';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { colors, typeScale } from '@dms/design-tokens';
import { ORDER_STATUSES, fromPaise, lineTotal, sumPaise, toPaise } from '@dms/domain';
import { LanguageSwitch } from '@/components/common/language-switch';
import { CartBar, ProductRow } from '@/components/common/ordering';
import { CycleCard, StatCard } from '@/components/common/cards';
import { DataTable } from '@/components/common/data-table';
import { DateText, Money } from '@/components/common/format';
import { ConfirmDialog, FilterBar, FormField } from '@/components/common/forms';
import { EmptyState, ErrorState, OfflineBanner, PageHeader } from '@/components/common/states';
import { OrderStatusBadge } from '@/components/common/status-badge';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';
import { Card, Checkbox, Label, Switch } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import { SAMPLE_ORDERS, SAMPLE_PRODUCTS, SAMPLE_ROUTES, type SampleOrder } from './fixtures';

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6">
      <h2 id={`${id}-title`} className="mb-4 text-heading text-text">
        {title}
      </h2>
      {children}
    </section>
  );
}

const TYPE_SAMPLES = [
  'display',
  'title',
  'heading',
  'subheading',
  'body',
  'label',
  'caption',
] as const;
// Written out in full so Tailwind generates each utility.
const TYPE_CLASS: Record<(typeof TYPE_SAMPLES)[number], string> = {
  display: 'text-display',
  title: 'text-title',
  heading: 'text-heading',
  subheading: 'text-subheading',
  body: 'text-body',
  label: 'text-label',
  caption: 'text-caption',
};

const SWATCHES: (keyof typeof colors)[] = [
  'primary',
  'primaryText',
  'primarySoft',
  'primaryAccent',
  'fresh',
  'successText',
  'successSoft',
  'warning',
  'warningText',
  'warningSoft',
  'danger',
  'dangerText',
  'dangerSoft',
  'text',
  'textMuted',
  'border',
  'bg',
  'surface',
];

// A fixed "now" keeps the cycle cards' countdowns stable for review: 1 Sep 2025, 09:10 IST.
const DEMO_NOW = new Date('2025-09-01T03:40:00Z');

export function ShowcasePage() {
  const { t } = useTranslation(['showcase', 'common', 'ui', 'orders']);

  // Forms
  const [mobile, setMobile] = useState('12345');
  const [route, setRoute] = useState<string>();
  const [remind, setRemind] = useState(true);
  const [active, setActive] = useState(true);

  // Retailer stat tiles act as filters
  const [retailerFilter, setRetailerFilter] = useState<'all' | 'active' | 'inactive' | 'missing'>(
    'all',
  );

  // Cart: totals are computed in paise with the shared domain rules, as the real app will.
  const [cart, setCart] = useState<Record<number, number>>({ 11: 20, 12: 10, 21: 15, 31: 20 });
  const cartTotal = useMemo(
    () =>
      fromPaise(sumPaise(SAMPLE_PRODUCTS.map((p) => lineTotal(cart[p.id] ?? 0, toPaise(p.price))))),
    [cart],
  );
  const cartLines = Object.values(cart).filter((q) => q > 0).length;

  // Table: simulated server paging, sorting and search
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [sorting, setSorting] = useState<SortingState>([{ id: 'deliveryDate', desc: true }]);
  const [search, setSearch] = useState('');
  const [tableLoading, setTableLoading] = useState(false);
  const [tableError, setTableError] = useState(false);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toUpperCase();
    const rows = q ? SAMPLE_ORDERS.filter((o) => o.orderNumber.includes(q)) : [...SAMPLE_ORDERS];
    const sort = sorting[0];
    if (sort) {
      rows.sort((a, b) => {
        const key = sort.id as keyof SampleOrder;
        const av = key === 'value' ? Number(a.value) : String(a[key]);
        const bv = key === 'value' ? Number(b.value) : String(b[key]);
        const cmp = av < bv ? -1 : av > bv ? 1 : 0;
        return sort.desc ? -cmp : cmp;
      });
    }
    return rows;
  }, [search, sorting]);
  const pageRows = filteredOrders.slice((page - 1) * pageSize, page * pageSize);

  const columns = useMemo<ColumnDef<SampleOrder, unknown>[]>(
    () => [
      {
        accessorKey: 'orderNumber',
        header: () => t('table.orderNumber'),
        cell: ({ row }) => <span className="font-medium tabular">{row.original.orderNumber}</span>,
      },
      {
        accessorKey: 'distributor',
        header: () => t('table.distributor'),
        meta: { hideBelow: 'md' },
      },
      {
        accessorKey: 'cycle',
        header: () => t('table.cycle'),
        cell: ({ row }) => t(`common:cycle.${row.original.cycle}`),
        meta: { hideBelow: 'sm' },
      },
      {
        accessorKey: 'deliveryDate',
        header: () => t('table.date'),
        cell: ({ row }) => <DateText value={row.original.deliveryDate} />,
      },
      {
        accessorKey: 'value',
        header: () => t('table.value'),
        cell: ({ row }) => <Money value={row.original.value} />,
        meta: { align: 'right' },
      },
      {
        accessorKey: 'status',
        header: () => t('table.status'),
        cell: ({ row }) => <OrderStatusBadge status={row.original.status} />,
        enableSorting: false,
      },
    ],
    [t],
  );

  // Overlays
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const mobileError = /^[6-9]\d{9}$/.test(mobile) ? undefined : 'validation.mobile';

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-12 px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader title={t('title')} description={t('subtitle')} actions={<LanguageSwitch />} />

      <Section id="colours" title={t('sections.colours')}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {SWATCHES.map((name) => (
            <div key={name} className="overflow-hidden rounded-md border border-border bg-surface">
              <div className="h-14" style={{ backgroundColor: colors[name] }} />
              <div className="px-3 py-2">
                <p className="truncate text-label text-text">{name}</p>
                <p className="text-caption text-text-muted tabular">{colors[name]}</p>
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section id="typography" title={t('sections.typography')}>
        <Card className="divide-y divide-border">
          {TYPE_SAMPLES.map((style) => (
            <div key={style} className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-4 py-3">
              <span className="w-28 shrink-0 text-caption text-text-muted tabular">
                {`${style} · ${typeScale[style].size}px`}
              </span>
              <span className={cn(TYPE_CLASS[style], 'text-text')}>{t(`type.${style}`)}</span>
            </div>
          ))}
        </Card>
      </Section>

      <Section id="buttons" title={t('sections.buttons')}>
        <Card className="flex flex-col gap-4 p-4">
          <div className="flex flex-wrap gap-3">
            <Button>{t('buttons.primary')}</Button>
            <Button variant="secondary">{t('buttons.secondary')}</Button>
            <Button variant="outline">{t('buttons.outline')}</Button>
            <Button variant="ghost">{t('buttons.ghost')}</Button>
            <Button variant="destructive">{t('buttons.destructive')}</Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm">{t('buttons.primary')}</Button>
            <Button size="md">{t('buttons.primary')}</Button>
            <Button size="lg">{t('buttons.primary')}</Button>
            <Button loading>{t('buttons.loading')}</Button>
            <Button disabled>{t('buttons.disabled')}</Button>
          </div>
        </Card>
      </Section>

      <Section id="forms" title={t('sections.forms')}>
        <Card className="grid gap-5 p-4 sm:grid-cols-2">
          <FormField
            label={t('form.mobile')}
            helper={t('form.mobileHelper')}
            error={mobileError}
            required
          >
            <Input
              leading="+91"
              inputMode="numeric"
              maxLength={10}
              value={mobile}
              onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))}
            />
          </FormField>
          <FormField label={t('form.shopName')} required>
            <Input defaultValue="Akanksha General Store" />
          </FormField>
          <FormField label={t('form.route')} required>
            <Select value={route} onValueChange={setRoute}>
              <SelectTrigger>
                <SelectValue placeholder={t('form.chooseRoute')} />
              </SelectTrigger>
              <SelectContent>
                {SAMPLE_ROUTES.map((tr) => (
                  <SelectItem key={tr.id} value={String(tr.id)}>
                    {tr.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={t('form.notes')}>
            <Textarea placeholder={t('form.notesPlaceholder')} rows={3} />
          </FormField>
          <div className="flex items-center gap-3">
            <Checkbox id="remind" checked={remind} onCheckedChange={(v) => setRemind(v === true)} />
            <Label htmlFor="remind">{t('form.remember')}</Label>
          </div>
          <div className="flex items-center gap-3">
            <Switch id="active" checked={active} onCheckedChange={setActive} />
            <Label htmlFor="active">{t('form.active')}</Label>
          </div>
        </Card>
      </Section>

      <Section id="badges" title={t('sections.badges')}>
        <Card className="flex flex-wrap gap-2 p-4">
          <OrderStatusBadge status="NOT_PLACED" />
          {ORDER_STATUSES.map((s) => (
            <OrderStatusBadge key={s} status={s} />
          ))}
        </Card>
      </Section>

      <Section id="stats" title={t('sections.stats')}>
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label={t('stats.totalRetailers')}
              value={48}
              icon={Store}
              onSelect={() => setRetailerFilter('all')}
              selected={retailerFilter === 'all'}
            />
            <StatCard
              label={t('stats.activeRetailers')}
              value={42}
              icon={UserCheck}
              tone="success"
              onSelect={() => setRetailerFilter('active')}
              selected={retailerFilter === 'active'}
            />
            <StatCard
              label={t('stats.inactiveRetailers')}
              value={6}
              icon={UserX}
              tone="danger"
              onSelect={() => setRetailerFilter('inactive')}
              selected={retailerFilter === 'inactive'}
            />
            <StatCard
              label={t('stats.missingLocation')}
              value={1}
              icon={MapPinOff}
              tone="warning"
              onSelect={() => setRetailerFilter('missing')}
              selected={retailerFilter === 'missing'}
            />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <CycleCard
              cycleCode="AM"
              nameEn="Morning (AM)"
              nameHi="सुबह (AM)"
              deliveryDate="2025-09-02"
              cutoffAt="2025-09-01T08:30:00.000Z"
              state="SUBMITTED"
              submitted={1}
              expected={1}
              orderValue="2410.00"
              now={DEMO_NOW}
              onAction={() => toast(t('ui:toast.orderSaved'))}
            />
            <CycleCard
              cycleCode="PM"
              nameEn="Evening (PM)"
              nameHi="शाम (PM)"
              deliveryDate="2025-09-02"
              cutoffAt="2025-09-02T02:30:00.000Z"
              state="NOT_PLACED"
              submitted={0}
              expected={1}
              orderValue={null}
              now={DEMO_NOW}
              onAction={() => undefined}
            />
          </div>
        </div>
      </Section>

      <Section id="catalogue" title={t('sections.catalogue')}>
        <Card>
          {SAMPLE_PRODUCTS.map((p) => (
            <ProductRow
              key={p.id}
              nameEn={p.nameEn}
              nameHi={p.nameHi}
              packLabel={p.packLabel}
              packLabelHi={p.packLabelHi}
              price={p.price}
              mrp={p.mrp}
              rule={{ minOrderQty: p.minOrderQty, orderMultiple: p.orderMultiple }}
              isAvailable={p.isAvailable}
              quantity={cart[p.id] ?? 0}
              onQuantityChange={(q) => setCart((c) => ({ ...c, [p.id]: q }))}
            />
          ))}
        </Card>
        <CartBar
          lineCount={cartLines}
          total={cartTotal}
          onOpen={() => toast(t('ui:cart.total', { amount: cartTotal }))}
          className="mt-4"
        />
      </Section>

      <Section id="table" title={t('sections.table')}>
        <div className="flex flex-col gap-3">
          <FilterBar
            search={search}
            onSearch={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder={t('table.searchPlaceholder')}
            chips={search ? [{ key: 'q', label: search }] : []}
            onRemoveChip={() => setSearch('')}
            onClearAll={() => setSearch('')}
          >
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2">
                <Switch id="tbl-loading" checked={tableLoading} onCheckedChange={setTableLoading} />
                <Label htmlFor="tbl-loading">{t('common:states.loading')}</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch id="tbl-error" checked={tableError} onCheckedChange={setTableError} />
                <Label htmlFor="tbl-error">{t('common:states.error')}</Label>
              </div>
            </div>
          </FilterBar>
          <DataTable
            caption={t('table.title')}
            columns={columns}
            data={pageRows}
            total={filteredOrders.length}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
            sorting={sorting}
            onSortingChange={(s) => {
              setSorting(s);
              setPage(1);
            }}
            loading={tableLoading}
            error={tableError}
            onRetry={() => setTableError(false)}
            getRowId={(r) => String(r.id)}
            renderCard={(o) => (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold tabular">{o.orderNumber}</span>
                  <OrderStatusBadge status={o.status} />
                </div>
                <div className="flex items-center justify-between gap-2 text-label text-text-muted">
                  <span>
                    {t(`common:cycle.${o.cycle}`)}
                    {' · '}
                    <DateText value={o.deliveryDate} />
                  </span>
                  <Money value={o.value} className="font-semibold text-text" />
                </div>
                <span className="truncate text-caption text-text-muted">{o.distributor}</span>
              </div>
            )}
          />
        </div>
      </Section>

      <Section id="feedback" title={t('sections.feedback')}>
        <div className="flex flex-col gap-4">
          <Card className="overflow-hidden">
            <OfflineBanner pendingCount={2} />
          </Card>
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <EmptyState
                icon={Store}
                title={t('ui:empty.retailers')}
                description={t('ui:empty.retailersHint')}
                action={<Button>{t('ui:empty.addRetailer')}</Button>}
              />
            </Card>
            <Card>
              <ErrorState title={t('sampleError')} onRetry={() => undefined} />
            </Card>
          </div>
        </div>
      </Section>

      <Section id="overlays" title={t('sections.overlays')}>
        <Card className="flex flex-wrap items-center gap-3 p-4">
          <Button variant="destructive" onClick={() => setConfirmOpen(true)}>
            <XCircle aria-hidden />
            {t('overlays.openConfirm')}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                <MoreHorizontal aria-hidden />
                {t('overlays.openMenu')}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem>
                <Copy aria-hidden />
                {t('overlays.duplicate')}
              </DropdownMenuItem>
              <DropdownMenuItem>
                <Printer aria-hidden />
                {t('overlays.print')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onSelect={() => setConfirmOpen(true)}>
                <XCircle aria-hidden />
                {t('orders:action.CANCEL')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="secondary" onClick={() => toast.success(t('ui:toast.orderSaved'))}>
            {t('overlays.showToast')}
          </Button>
        </Card>
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title={t('overlays.confirmTitle', { number: 'AM250902-000123' })}
          description={t('overlays.confirmBody')}
          confirmLabel={t('orders:action.CANCEL')}
          cancelLabel={t('overlays.keep')}
          loading={confirming}
          onConfirm={() => {
            setConfirming(true);
            setTimeout(() => {
              setConfirming(false);
              setConfirmOpen(false);
            }, 900);
          }}
        />
      </Section>
    </div>
  );
}

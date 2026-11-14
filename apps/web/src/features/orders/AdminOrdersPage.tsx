import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  TbFileSpreadsheet as FileSpreadsheet,
  TbPhoneCall as PhoneCall,
  TbPlus as Plus,
  TbTrash as Trash2,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { isApiError } from '@dms/api-client';
import type { OrderSummary } from '@dms/contracts';
import { addDays, businessDateOf, ORDER_STATUSES } from '@dms/domain';
import { formatBusinessDate, localized, translateValidation } from '@dms/i18n';
import { DataTable } from '@/components/common/data-table';
import { DatePicker } from '@/components/common/date-picker';
import { SearchSelect } from '@/components/common/search-select';
import { NumberText } from '@/components/common/format';
import { FilterBar, FormField } from '@/components/common/forms';
import { PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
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
import { Badge, Card, Checkbox } from '@/components/ui/primitives';
import { catalogueAdmin, distributors, masters, orders } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { saveExcel } from '@/lib/excel';
import { ICONS } from '@/lib/icons';
import { useLanguage } from '@/lib/i18n';
import { usePermission } from '@/stores/auth';
import { OrderState, OrderValue, useCycleName } from './shared';

const ANY = 'any';
type Bulk = 'CONFIRM' | 'START_PROCESSING' | 'DISPATCH' | 'DELIVER';
const BULK_PERMISSION: Record<Bulk, 'orders.confirm' | 'orders.fulfil'> = {
  CONFIRM: 'orders.confirm',
  START_PROCESSING: 'orders.fulfil',
  DISPATCH: 'orders.fulfil',
  DELIVER: 'orders.fulfil',
};

/** All orders across distributors, with bulk transitions and Excel export (FR-ORD-15, FR-ORD-17). */
export function AdminOrdersPage() {
  const { t } = useTranslation(['adminOrders', 'orders', 'common']);
  const lang = useLanguage();
  const navigate = useNavigate();
  const cycleName = useCycleName();
  const queryClient = useQueryClient();
  const can = {
    confirm: usePermission('orders.confirm'),
    fulfil: usePermission('orders.fulfil'),
    override: usePermission('orders.override'),
  };
  const [date, setDate] = useState(addDays(businessDateOf(new Date()), 1));
  const [cycle] = useState(ANY);
  const [status, setStatus] = useState(ANY);
  const [routeId, setRouteId] = useState(ANY);
  const [distributorId, setDistributorId] = useState(ANY);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [onBehalf, setOnBehalf] = useState(false);

  const routes = useQuery({
    queryKey: ['masters', 'routes'],
    queryFn: ({ signal }) => masters.routes.list(signal),
  });
  const options = useQuery({
    queryKey: ['distributors', 'options'],
    queryFn: ({ signal }) => catalogueAdmin.distributorOptions(signal),
  });
  const filter = {
    q: q.trim().length >= 2 ? q.trim() : undefined,
    deliveryDateFrom: date || undefined,
    deliveryDateTo: date || undefined,
    deliveryCycle: cycle === ANY ? undefined : cycle,
    status: status === ANY ? undefined : status,
    routeId: routeId === ANY ? undefined : Number(routeId),
    distributorId: distributorId === ANY ? undefined : Number(distributorId),
  };
  const query = { ...filter, page, pageSize: 50 };
  const list = useQuery({
    queryKey: ['orders', 'admin', query],
    queryFn: ({ signal }) => orders.list(query, signal),
    placeholderData: keepPreviousData,
  });
  const rows = useMemo(() => list.data?.data ?? [], [list.data]);

  const bulk = useMutation({
    mutationFn: (action: Bulk) => orders.bulkTransition(action, [...selected]),
    onSuccess: (r, action) => {
      setSelected(new Set());
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success(
        t('bulk.done', { count: r.updated.length, action: t(`orders:action.${action}`) }),
      );
      if (r.skipped.length) toast.warning(t('bulk.skipped', { count: r.skipped.length }));
    },
    onError: showApiError,
  });

  // Every order matching the filters, as an Excel workbook in the reader's language.
  const exportExcel = useMutation({
    mutationFn: async () => {
      const all: OrderSummary[] = [];
      for (let p = 1; ; p += 1) {
        const res = await orders.list({ ...filter, page: p, pageSize: 100 });
        all.push(...res.data);
        if (all.length >= res.meta.total) break;
      }
      await saveExcel({
        fileName: `orders-${date || 'all'}.xlsx`,
        sheetName: t('export.sheet'),
        title: t('export.title'),
        subtitle: date
          ? t('export.forDate', { date: formatBusinessDate(date, lang, 'long') })
          : t('anyDate'),
        columns: [
          { header: t('export.columns.orderNumber'), width: 18 },
          { header: t('export.columns.deliveryDate'), width: 16 },
          { header: t('export.columns.cycle'), width: 16 },
          { header: t('export.columns.distributorCode'), width: 14 },
          { header: t('export.columns.distributor'), width: 30 },
          { header: t('export.columns.route'), width: 18 },
          { header: t('export.columns.status'), width: 14 },
          { header: t('export.columns.lines'), width: 10 },
          { header: t('export.columns.quantity'), width: 12 },
          { header: t('export.columns.value'), width: 16, money: true },
          { header: t('export.columns.payment'), width: 16 },
          { header: t('export.columns.source'), width: 14 },
        ],
        rows: all.map((o) => [
          o.orderNumber ?? '',
          formatBusinessDate(o.deliveryDate, lang),
          cycleName(o.deliveryCycle.code),
          o.distributor.code,
          o.distributor.name,
          o.route.name,
          t(`orders:status.${o.status}`),
          o.lineCount,
          o.totalQuantity,
          Number(o.billedTotal),
          o.payment ? t(`orders:payment.${o.payment.status}`) : '',
          t(`source.${o.source}`),
        ]),
        total: [
          t('export.total', { count: all.length }),
          '',
          '',
          '',
          '',
          '',
          '',
          all.reduce((n, o) => n + o.lineCount, 0),
          all.reduce((n, o) => n + o.totalQuantity, 0),
          all.reduce((n, o) => n + Number(o.billedTotal), 0),
          '',
          '',
        ],
      });
      return all.length;
    },
    onSuccess: (n) => toast.success(t('export.done', { count: n })),
    onError: showApiError,
  });

  const allOnPage = rows.length > 0 && rows.every((o) => selected.has(o.id));
  const toggle = (id: number) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const columns: ColumnDef<OrderSummary, unknown>[] = [
    ...(can.confirm || can.fulfil
      ? [
          {
            id: 'select',
            header: () => (
              <Checkbox
                aria-label={t('bulk.selectPage')}
                checked={allOnPage}
                onCheckedChange={() =>
                  setSelected((s) => {
                    const next = new Set(s);
                    for (const o of rows) {
                      if (allOnPage) next.delete(o.id);
                      else next.add(o.id);
                    }
                    return next;
                  })
                }
              />
            ),
            cell: ({ row }: { row: { original: OrderSummary } }) => (
              <span onClick={(e) => e.stopPropagation()}>
                <Checkbox
                  aria-label={t('bulk.select', { number: row.original.orderNumber })}
                  checked={selected.has(row.original.id)}
                  onCheckedChange={() => toggle(row.original.id)}
                />
              </span>
            ),
          } satisfies ColumnDef<OrderSummary, unknown>,
        ]
      : []),
    {
      id: 'number',
      header: t('orders:fields.orderNumber'),
      cell: ({ row }) => (
        <span className="flex items-center gap-1.5">
          <span className="font-semibold tabular">{row.original.orderNumber}</span>
          {row.original.source === 'ADMIN' ? (
            <Badge tone="warning">{t('source.ADMIN')}</Badge>
          ) : null}
        </span>
      ),
    },
    {
      id: 'distributor',
      header: t('orders:fields.distributor'),
      meta: { wrap: true },
      cell: ({ row }) => (
        <span className="flex min-w-40 flex-col">
          <span className="font-semibold">{row.original.distributor.name}</span>
          <span className="text-caption text-text-muted tabular">
            {row.original.distributor.code}
          </span>
        </span>
      ),
    },
    {
      id: 'cycle',
      header: t('orders:fields.cycle'),
      cell: ({ row }) => cycleName(row.original.deliveryCycle.code),
    },
    {
      id: 'route',
      header: t('orders:fields.route'),
      meta: { hideBelow: 'md' },
      cell: ({ row }) => row.original.route.name,
    },
    {
      id: 'qty',
      header: t('orders:fields.totalQuantity'),
      meta: { align: 'right', hideBelow: 'lg' },
      cell: ({ row }) => <NumberText value={row.original.totalQuantity} />,
    },
    {
      id: 'value',
      header: t('orders:fields.orderValue'),
      meta: { align: 'right' },
      cell: ({ row }) => <OrderValue order={row.original} className="font-semibold" />,
    },
    {
      id: 'status',
      header: t('orders:fields.status'),
      cell: ({ row }) => <OrderState order={row.original} />,
    },
  ];

  const pick = (
    label: string,
    value: string,
    set: (v: string) => void,
    items: { value: string; label: string; hint?: string }[],
    width = 'sm:w-44 xl:w-auto xl:min-w-0 xl:flex-[1_1_auto]',
    icon?: IconType,
  ) =>
    // Long lists (routes, distributors) get a search box.
    icon ? (
      <SearchSelect
        variant="tinted"
        icon={icon}
        className={`w-full ${width}`}
        aria-label={label}
        value={value}
        options={items}
        onChange={(v) => {
          set(v);
          setPage(1);
          setSelected(new Set());
        }}
      />
    ) : (
      <Select
        value={value}
        onValueChange={(v) => {
          set(v);
          setPage(1);
          setSelected(new Set());
        }}
      >
        <SelectTrigger variant="tinted" className={`w-full ${width}`} aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((i) => (
            <SelectItem key={i.value} value={i.value}>
              {i.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <Button loading={exportExcel.isPending} onClick={() => exportExcel.mutate()}>
              <FileSpreadsheet aria-hidden />
              {t('export.excel')}
            </Button>
            {can.override ? (
              <Button onClick={() => setOnBehalf(true)}>
                <PhoneCall aria-hidden />
                {t('onBehalf.open')}
              </Button>
            ) : null}
          </>
        }
      />
      <FilterBar
        search={q}
        onSearch={(v) => {
          setQ(v);
          setPage(1);
        }}
        placeholder={t('search')}
        singleRow
      >
        {/* Label inside the box, so the date lines up with the other filters. */}
        <DatePicker
          variant="tinted"
          label={t('orders:fields.deliveryDate')}
          aria-label={t('orders:fields.deliveryDate')}
          className="w-full sm:w-60 xl:w-auto xl:min-w-0 xl:flex-[1_1_auto]"
          value={date}
          onChange={(v) => {
            setDate(v);
            setPage(1);
            setSelected(new Set());
          }}
          placeholder={t('anyDate')}
        />
        {pick(t('orders:fields.status'), status, setStatus, [
          { value: ANY, label: t('allStatuses') },
          ...ORDER_STATUSES.filter((s) => s !== 'DRAFT').map((s) => ({
            value: s,
            label: t(`orders:status.${s}`),
          })),
        ])}
        {pick(
          t('orders:fields.route'),
          routeId,
          setRouteId,
          [
            { value: ANY, label: t('allRoutes') },
            ...(routes.data ?? []).map((tr) => ({
              value: String(tr.id),
              label: localized(tr.nameEn, tr.nameHi, lang),
              hint: tr.code,
            })),
          ],
          'sm:w-52 xl:w-auto xl:min-w-0 xl:flex-[1_1_auto]',
          ICONS.routes,
        )}
        {pick(
          t('orders:fields.distributor'),
          distributorId,
          setDistributorId,
          [
            { value: ANY, label: t('allDistributors') },
            ...(options.data ?? []).map((d) => ({
              value: String(d.id),
              label: d.firmName,
              hint: d.code ?? undefined,
            })),
          ],
          'sm:w-64 xl:w-auto xl:min-w-0 xl:flex-[1_1_auto]',
          ICONS.distributors,
        )}
      </FilterBar>

      {selected.size > 0 ? (
        <Card className="sticky top-20 z-20 flex flex-wrap items-center gap-2 border-primary/30 bg-gradient-to-r from-primary-soft to-surface p-3 shadow-md">
          <span className="mr-2 text-sm font-semibold">
            {t('bulk.selected', { count: selected.size })}
          </span>
          {(['CONFIRM', 'START_PROCESSING', 'DISPATCH', 'DELIVER'] as Bulk[])
            .filter((a) => (BULK_PERMISSION[a] === 'orders.confirm' ? can.confirm : can.fulfil))
            .map((a) => (
              <Button
                key={a}
                size="sm"
                variant={a === 'DISPATCH' ? 'primary' : 'secondary'}
                loading={bulk.isPending && bulk.variables === a}
                onClick={() => bulk.mutate(a)}
              >
                {t(`orders:action.${a}`)}
              </Button>
            ))}
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            {t('bulk.clear')}
          </Button>
        </Card>
      ) : null}

      <DataTable
        columns={columns}
        data={rows}
        total={list.data?.meta.total ?? 0}
        page={page}
        pageSize={50}
        onPageChange={setPage}
        loading={list.isPending}
        error={list.isError}
        onRetry={() => void list.refetch()}
        getRowId={(o) => String(o.id)}
        onRowClick={(o) => navigate(`/admin/orders/${o.id}`)}
        emptyTitle={t('empty', { date: date ? formatBusinessDate(date, lang) : '' })}
        caption={t('title')}
        renderCard={(o) => (
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-semibold tabular">{o.orderNumber}</span>
              <span className="text-caption text-text-muted">
                {o.distributor.name} · {cycleName(o.deliveryCycle.code)} · <OrderValue order={o} />
              </span>
            </div>
            <OrderState order={o} />
          </div>
        )}
      />
      {onBehalf ? <OnBehalfDialog onClose={() => setOnBehalf(false)} defaultDate={date} /> : null}
    </div>
  );
}

/** FR-ORD-18: staff place an order for a distributor (phone orders, late changes), with a reason. */
function OnBehalfDialog({ onClose, defaultDate }: { onClose: () => void; defaultDate: string }) {
  const { t, i18n } = useTranslation(['adminOrders', 'orders', 'common']);
  const lang = useLanguage();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [key] = useState(() => crypto.randomUUID());
  const [distributorId, setDistributorId] = useState('');
  const [routeId, setRouteId] = useState('');
  const [cycle] = useState('AM');
  const [date, setDate] = useState(defaultDate || addDays(businessDateOf(new Date()), 1));
  const [lines, setLines] = useState<{ productId: string; quantity: string }[]>([
    { productId: '', quantity: '' },
  ]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const options = useQuery({
    queryKey: ['distributors', 'options'],
    queryFn: ({ signal }) => catalogueAdmin.distributorOptions(signal),
  });
  const target = useQuery({
    queryKey: ['distributors', 'detail', Number(distributorId)],
    queryFn: ({ signal }) => distributors.get(Number(distributorId), signal),
    enabled: !!distributorId,
  });
  const products = useQuery({
    queryKey: ['products', { pageSize: 100, isActive: 'true', isAvailable: 'true' }],
    queryFn: ({ signal }) =>
      catalogueAdmin.products(
        { page: 1, pageSize: 100, isActive: 'true', isAvailable: 'true' },
        signal,
      ),
  });

  const place = useMutation({
    mutationFn: () =>
      orders.onBehalf(
        {
          distributorId: Number(distributorId),
          routeId: Number(routeId),
          deliveryCycle: cycle,
          deliveryDate: date,
          priceListVersion: 0,
          reason: reason.trim(),
          lines: lines
            .filter((l) => l.productId && l.quantity)
            .map((l) => ({ productId: Number(l.productId), quantity: Number(l.quantity) })),
        },
        key,
      ),
    onSuccess: (o) => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      toast.success(t('onBehalf.placed', { number: o.orderNumber }));
      navigate(`/admin/orders/${o.id}`);
    },
    onError: (e) => {
      if (isApiError(e, 'ORDER_SLOT_TAKEN')) {
        setError('slotTaken');
        return;
      }
      if (isApiError(e, 'QUANTITY_RULE_VIOLATION')) {
        const f = e.fieldErrors[0];
        setError(f ? translateValidation(i18n, f.code, f.params) : null);
        return;
      }
      showApiError(e);
    },
  });

  const submit = () => {
    const filled = lines.filter((l) => l.productId && Number(l.quantity) > 0);
    if (!distributorId || !routeId || !date || filled.length === 0 || !reason.trim()) {
      setError('missing');
      return;
    }
    setError(null);
    place.mutate();
  };

  const selectBox = (
    label: string,
    value: string,
    set: (v: string) => void,
    items: { value: string; label: string; hint?: string }[],
    disabled?: boolean,
  ) => (
    <FormField label={label} required>
      {items.length > 4 ? (
        <SearchSelect
          value={value}
          options={items}
          disabled={disabled}
          placeholder={t('masters:form.choose')}
          onChange={(v) => {
            set(v);
            setError(null);
          }}
        />
      ) : (
        <Select
          value={value || undefined}
          onValueChange={(v) => {
            set(v);
            setError(null);
          }}
          disabled={disabled}
        >
          <SelectTrigger>
            <SelectValue placeholder={t('masters:form.choose')} />
          </SelectTrigger>
          <SelectContent>
            {items.map((i) => (
              <SelectItem key={i.value} value={i.value}>
                {i.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </FormField>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('onBehalf.title')}</DialogTitle>
          <DialogDescription>{t('onBehalf.hint')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {selectBox(
              t('orders:fields.distributor'),
              distributorId,
              (v) => {
                setDistributorId(v);
                setRouteId('');
              },
              (options.data ?? []).map((d) => ({
                value: String(d.id),
                label: d.firmName,
                hint: d.code ?? undefined,
              })),
            )}
            {selectBox(
              t('orders:fields.route'),
              routeId,
              setRouteId,
              (target.data?.routes ?? []).map((tr) => ({
                value: String(tr.id),
                label: tr.name,
              })),
              !target.data,
            )}
            <FormField label={t('orders:fields.deliveryDate')} required>
              <DatePicker value={date} min={businessDateOf(new Date())} onChange={setDate} />
            </FormField>
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-label text-text">{t('onBehalf.lines')}</legend>
            {lines.map((l, i) => (
              <div key={i} className="flex items-end gap-2">
                <div className="flex-1">
                  <SearchSelect
                    aria-label={t('onBehalf.product', { n: i + 1 })}
                    value={l.productId}
                    placeholder={t('onBehalf.chooseProduct')}
                    onChange={(v) =>
                      setLines((ls) => ls.map((x, j) => (j === i ? { ...x, productId: v } : x)))
                    }
                    options={(products.data?.data ?? []).map((p) => ({
                      value: String(p.id),
                      label: `${localized(p.nameEn, p.nameHi, lang)} ${p.packSize} ${p.uomCode}`,
                      hint: `${p.sku}${p.orderMultiple > 1 ? ` · ×${p.orderMultiple}` : ''}`,
                    }))}
                  />
                </div>
                <Input
                  className="w-28 tabular"
                  inputMode="numeric"
                  aria-label={t('onBehalf.quantity', { n: i + 1 })}
                  value={l.quantity}
                  onChange={(e) =>
                    setLines((ls) =>
                      ls.map((x, j) =>
                        j === i ? { ...x, quantity: e.target.value.replace(/\D/g, '') } : x,
                      ),
                    )
                  }
                />
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t('onBehalf.removeLine', { n: i + 1 })}
                  disabled={lines.length === 1}
                  onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            <div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setLines((ls) => [...ls, { productId: '', quantity: '' }])}
              >
                <Plus aria-hidden />
                {t('onBehalf.addLine')}
              </Button>
            </div>
          </fieldset>
          <FormField label={t('onBehalf.reason')} helper={t('onBehalf.reasonHelper')} required>
            <Textarea
              rows={2}
              value={reason}
              maxLength={255}
              onChange={(e) => {
                setReason(e.target.value);
                setError(null);
              }}
            />
          </FormField>
          {error ? (
            <p role="alert" className="text-caption text-danger-text">
              {error === 'missing'
                ? t('onBehalf.missing')
                : error === 'slotTaken'
                  ? t('onBehalf.slotTaken')
                  : error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button loading={place.isPending} onClick={submit}>
            {t('onBehalf.place')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

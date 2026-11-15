import { useQuery } from '@tanstack/react-query';
import {
  TbBuildingWarehouse as Warehouse,
  TbChevronDown as ChevronDown,
  TbCircleCheck as CircleCheck,
  TbFileSpreadsheet as FileSpreadsheet,
  TbTruckLoading as TruckLoading,
  TbMapPinCheck as MapPinned,
  TbListCheck as ListChecks,
  TbPrinter as Printer,
} from 'react-icons/tb';
import { useMemo, useState } from 'react';
import type { Category } from '@dms/contracts';
import { useTranslation } from 'react-i18next';
import { addDays, businessDateOf } from '@dms/domain';
import { formatBusinessDate, localized } from '@dms/i18n';
import { DatePicker } from '@/components/common/date-picker';
import { Money, NumberText } from '@/components/common/format';
import { FormField } from '@/components/common/forms';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@/components/ui/primitives';
import { SearchSelect } from '@/components/common/search-select';
import { catalogueAdmin, masters, orders } from '@/lib/api';
import { downloadWorkbook, saveExcel } from '@/lib/excel';
import { ICONS } from '@/lib/icons';
import { useLanguage } from '@/lib/i18n';
import { buildDispatchSheet, dispatchWorkbook, type DispatchSheet } from './dispatch-sheet';
import { useCycleName } from './shared';

const ALL = 'all';
/** How often the open sheet asks for the latest orders and crate movements. */
const LIVE_REFRESH_MS = 5_000;

/**
 * Consolidated demand for a date and cycle (FR-ORD-20): the dispatch sheet in
 * crates per distributor, as the depot prepared it by hand (DEC-046), and the
 * total quantity per product per route. Drafts, cancelled and rejected
 * orders are excluded.
 */
export function DemandSheetPage() {
  const { t } = useTranslation(['adminOrders', 'orders', 'common']);
  const lang = useLanguage();
  const cycleName = useCycleName();
  const [date, setDate] = useState(addDays(businessDateOf(new Date()), 1));
  const [cycle] = useState('AM');
  const [routeId, setRouteId] = useState(ALL);
  const [distributorId, setDistributorId] = useState(ALL);
  const [view, setView] = useState<'dispatch' | 'route'>('dispatch');
  const categories = useQuery({
    queryKey: ['masters', 'categories'],
    queryFn: ({ signal }) => masters.categories.list(signal),
  });
  const distributors = useQuery({
    queryKey: ['distributors', 'options'],
    queryFn: ({ signal }) => catalogueAdmin.distributorOptions(signal),
  });
  const chosen = distributors.data?.find((d) => String(d.id) === distributorId);
  const routes = useQuery({
    queryKey: ['masters', 'routes'],
    queryFn: ({ signal }) => masters.routes.list(signal),
  });
  const query = {
    date,
    cycle,
    routeId: routeId === ALL ? undefined : Number(routeId),
    distributorId: distributorId === ALL ? undefined : Number(distributorId),
  };
  // File names and the sheet's second line say which distributor, when one is chosen.
  const forWhom = chosen ? `-${chosen.code}` : '';
  const subtitle = [
    cycleName(cycle),
    formatBusinessDate(date, lang, 'long'),
    chosen ? `${chosen.firmName} (${chosen.code})` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const sheet = useQuery({
    queryKey: ['orders', 'demand', query],
    queryFn: ({ signal }) => orders.demandSheet(query, signal),
    // Live: new orders, dispatcher changes and crates in or out show without a reload.
    refetchInterval: LIVE_REFRESH_MS,
    refetchOnWindowFocus: 'always',
  });

  const data = sheet.data;
  const dispatch = useMemo(
    () => (data ? buildDispatchSheet(data, categories.data ?? []) : null),
    [data, categories.data],
  );
  const categoryName = (c: Category | null) =>
    c ? localized(c.nameEn, c.nameHi, lang) : t('demand.dispatch.otherCategory');
  // Grand total across routes, per product.
  const totals = new Map<number, { sku: string; name: string; quantity: number }>();
  for (const tr of data?.routes ?? [])
    for (const l of tr.lines) {
      const row = totals.get(l.productId) ?? { sku: l.sku, name: l.name, quantity: 0 };
      row.quantity += l.quantity;
      totals.set(l.productId, row);
    }
  const routeName = (id: number, fallback: string) => {
    const tr = routes.data?.find((x) => x.id === id);
    return tr ? localized(tr.nameEn, tr.nameHi, lang) : fallback;
  };

  /**
   * One row per distributor, one column per product, with row and column
   * totals: the loading list for dispatch.
   */
  const exportByDistributor = async () => {
    if (!data) return;
    const products = data.products;
    const qty = (lines: { productId: number; quantity: number }[], productId: number) =>
      lines.find((l) => l.productId === productId)?.quantity ?? 0;
    const rows = data.distributors.map((d) => {
      const cells = products.map((p) => qty(d.lines, p.productId) || '');
      return [
        d.distributor.code,
        d.distributor.name,
        routeName(d.route.id, d.route.name),
        d.orderNumber ?? '',
        ...cells,
        d.lines.reduce((n, l) => n + l.quantity, 0),
      ];
    });
    await saveExcel({
      fileName: `demand-by-distributor-${cycle}-${date}${forWhom}.xlsx`,
      sheetName: t('demand.byDistributor'),
      title: `${t('demand.title')} · ${t('demand.byDistributor')}`,
      subtitle,
      columns: [
        { header: t('demand.columns.distributorCode'), width: 12 },
        { header: t('demand.columns.distributor'), width: 28 },
        { header: t('demand.columns.route'), width: 16 },
        { header: t('demand.columns.orderNumber'), width: 18 },
        ...products.map((p) => ({ header: `${p.name}\n${p.sku}`, width: 14 })),
        { header: t('demand.columns.total'), width: 12 },
      ],
      rows,
      total: [
        t('demand.columns.totalRow', { count: data.distributors.length }),
        '',
        '',
        '',
        ...products.map((p) =>
          data.distributors.reduce((n, d) => n + qty(d.lines, p.productId), 0),
        ),
        data.distributors.reduce((n, d) => n + d.lines.reduce((m, l) => m + l.quantity, 0), 0),
      ],
    });
  };

  const exportDispatch = async () => {
    if (!dispatch) return;
    const book = await dispatchWorkbook(dispatch, {
      title: `${t('demand.title')} · ${t('demand.dispatch.tab')}`,
      subtitle,
      sheetName: t('demand.dispatch.tab'),
      rate: t('demand.dispatch.rate'),
      litres: t('demand.dispatch.litres'),
      pieces: t('demand.dispatch.pieces'),
      distributor: t('demand.dispatch.distributor'),
      route: t('demand.dispatch.route'),
      total: t('demand.dispatch.total'),
      crates: t('demand.dispatch.crates'),
      totalLitres: t('demand.dispatch.totalLitres'),
      retailRate: t('demand.dispatch.retailRate'),
      sku: t('demand.columns.sku'),
      totalRow: t('demand.dispatch.totalRow'),
      cratesIn: t('demand.dispatch.cratesIn'),
      cratesOut: t('demand.dispatch.cratesOut'),
      milkLitres: t('demand.dispatch.milkLitres'),
      milkWithoutSixLitre: t('demand.dispatch.milkWithoutSixLitre'),
      totalDemandCrates: t('demand.dispatch.totalDemandCrates'),
      totalDemandLitres: t('demand.dispatch.totalDemandLitres'),
      categoryTotal: (name) => t('demand.dispatch.categoryTotal', { name }),
      partCrate: (loose, perCrate) => t('demand.dispatch.partCrate', { loose, perCrate }),
      changed: (ordered, sent) => t('demand.dispatch.changed', { ordered, sent }),
      categoryName,
    });
    await downloadWorkbook(book, `dispatch-sheet-${cycle}-${date}${forWhom}.xlsx`);
  };

  const exportExcel = async () => {
    if (!data) return;
    const rows: (string | number)[][] = [];
    for (const tr of data.routes)
      for (const l of tr.lines)
        rows.push([routeName(tr.route.id, tr.route.name), l.sku, l.name, l.quantity]);
    for (const [, l] of totals) rows.push([t('demand.allRoutes'), l.sku, l.name, l.quantity]);
    await saveExcel({
      fileName: `demand-${cycle}-${date}${forWhom}.xlsx`,
      sheetName: t('demand.title'),
      title: t('demand.title'),
      subtitle,
      columns: [
        { header: t('demand.columns.route'), width: 22 },
        { header: t('demand.columns.sku'), width: 16 },
        { header: t('demand.columns.product'), width: 30 },
        { header: t('demand.columns.quantity'), width: 12 },
      ],
      rows,
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('demand.title')}
        description={t('demand.description')}
        actions={
          <div className="flex gap-2 print:hidden">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button disabled={!data || data.routes.length === 0}>
                  <FileSpreadsheet aria-hidden />
                  {t('demand.download')}
                  <ChevronDown aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-56">
                <DropdownMenuItem onSelect={() => void exportDispatch()}>
                  <TruckLoading aria-hidden />
                  {t('demand.dispatch.excel')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void exportExcel()}>
                  <MapPinned aria-hidden />
                  {t('demand.byRoute')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void exportByDistributor()}>
                  <Warehouse aria-hidden />
                  {t('demand.byDistributor')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button disabled={!data || data.routes.length === 0} onClick={() => window.print()}>
              <Printer aria-hidden />
              {t('demand.print')}
            </Button>
          </div>
        }
      />
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <FormField label={t('orders:fields.deliveryDate')} className="w-full sm:w-60">
          <DatePicker variant="tinted" value={date} onChange={setDate} />
        </FormField>
        <FormField label={t('orders:fields.route')} className="w-full sm:w-56">
          <Select value={routeId} onValueChange={setRouteId}>
            <SelectTrigger variant="tinted" aria-label={t('orders:fields.route')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('allRoutes')}</SelectItem>
              {(routes.data ?? []).map((tr) => (
                <SelectItem key={tr.id} value={String(tr.id)}>
                  {localized(tr.nameEn, tr.nameHi, lang)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label={t('orders:fields.distributor')} className="w-full sm:w-64">
          <SearchSelect
            variant="tinted"
            icon={ICONS.distributors}
            value={distributorId}
            onChange={setDistributorId}
            options={[
              { value: ALL, label: t('allDistributors') },
              ...(distributors.data ?? []).map((d) => ({
                value: String(d.id),
                label: d.firmName,
                hint: d.code,
              })),
            ]}
          />
        </FormField>
      </div>
      <Tabs value={view} onValueChange={(v) => setView(v as typeof view)} className="print:hidden">
        <TabsList>
          <TabsTrigger value="dispatch">{t('demand.dispatch.tab')}</TabsTrigger>
          <TabsTrigger value="route">{t('demand.byRoute')}</TabsTrigger>
        </TabsList>
      </Tabs>
      <p className="hidden text-subheading print:block">{subtitle}</p>
      {sheet.dataUpdatedAt ? (
        <p
          className="flex items-center gap-2 text-caption text-text-muted print:hidden"
          aria-live="off"
        >
          <span
            aria-hidden
            className={`size-2 rounded-full bg-success ${sheet.isFetching ? 'animate-pulse' : ''}`}
          />
          {t('demand.live', {
            time: new Date(sheet.dataUpdatedAt).toLocaleTimeString(
              lang === 'hi' ? 'hi-IN' : 'en-IN',
            ),
          })}
        </p>
      ) : null}

      {sheet.isError ? (
        <ErrorState onRetry={() => void sheet.refetch()} />
      ) : sheet.isPending ? (
        <Skeleton className="h-64" />
      ) : data!.routes.length === 0 ? (
        <Card>
          <EmptyState icon={ListChecks} title={t('demand.empty')} />
        </Card>
      ) : view === 'dispatch' && dispatch ? (
        <DispatchTable sheet={dispatch} categoryName={categoryName} />
      ) : (
        <div className="grid gap-6 xl:grid-cols-2">
          {totals.size > 0 && data!.routes.length > 1 ? (
            <SheetCard
              title={t('demand.allRoutes')}
              subtitle={t('demand.orderCount', {
                count: data!.routes.reduce((n, x) => n + x.orderCount, 0),
              })}
              lines={[...totals.entries()].map(([productId, l]) => ({ productId, ...l }))}
              highlight
            />
          ) : null}
          {data!.routes.map((tr) => (
            <SheetCard
              key={tr.route.id}
              title={routeName(tr.route.id, tr.route.name)}
              subtitle={t('demand.orderCount', { count: tr.orderCount })}
              lines={tr.lines}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function SheetCard({
  title,
  subtitle,
  lines,
  highlight,
}: {
  title: string;
  subtitle: string;
  lines: { productId: number; sku: string; name: string; quantity: number }[];
  highlight?: boolean;
}) {
  const { t } = useTranslation('adminOrders');
  const total = lines.reduce((n, l) => n + l.quantity, 0);
  return (
    <Card
      className={
        highlight
          ? 'border-primary/20 bg-gradient-to-br from-primary-soft to-surface to-60% break-inside-avoid'
          : 'break-inside-avoid'
      }
    >
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <span className="text-caption text-text-muted">{subtitle}</span>
      </CardHeader>
      <CardContent className="p-0">
        <table className="w-full text-sm">
          <caption className="sr-only">{title}</caption>
          <thead className="bg-surface-muted text-label text-text-neutral">
            <tr>
              <th scope="col" className="px-4 py-2 text-left">
                {t('demand.product')}
              </th>
              <th scope="col" className="px-4 py-2 text-right">
                {t('demand.quantity')}
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.productId} className="border-t border-border">
                <td className="px-4 py-2">
                  <span className="block font-semibold">{l.name}</span>
                  <span className="block text-caption text-text-muted tabular">{l.sku}</span>
                </td>
                <td className="px-4 py-2 text-right font-semibold tabular">
                  <NumberText value={l.quantity} />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-border-strong">
            <tr>
              <th scope="row" className="px-4 py-2 text-left">
                {t('demand.total')}
              </th>
              <td className="px-4 py-2 text-right text-subheading tabular">
                <NumberText value={total} />
              </td>
            </tr>
          </tfoot>
        </table>
      </CardContent>
    </Card>
  );
}

const num = (n: number) => (n === 0 ? '' : n.toLocaleString('en-IN', { maximumFractionDigits: 2 }));

/**
 * The dispatch sheet on screen: products down, distributors across, crates in
 * the cells. The product column stays put while the distributors scroll.
 */
function DispatchTable({
  sheet,
  categoryName,
}: {
  sheet: DispatchSheet;
  categoryName: (c: Category | null) => string;
}) {
  const { t } = useTranslation('adminOrders');
  const sticky = 'sticky left-0 z-10 bg-surface';
  const th = 'px-2 py-2 text-center align-bottom';
  const td = 'px-2 py-1.5 text-center tabular';
  const summary = (
    key: string,
    label: string,
    values: number[],
    total: number,
    options: { litres?: number; strong?: boolean; recorded?: boolean[] } = {},
  ) => (
    <tr
      key={key}
      className={
        options.strong ? 'border-t-2 border-border-strong font-semibold' : 'border-t border-border'
      }
    >
      <td colSpan={3} />
      <th scope="row" className={`${sticky} px-3 py-1.5 text-left font-semibold`}>
        {label}
      </th>
      {values.map((v, i) => (
        <td key={sheet.columns[i]!.distributorId} className={td}>
          {num(v)}
          {options.recorded?.[i] ? (
            <span
              className="ml-1 text-caption text-success-text"
              title={t('demand.dispatch.recordedOut')}
            >
              <CircleCheck aria-hidden className="inline size-3.5 align-[-2px]" />
              <span className="sr-only">{t('demand.dispatch.recordedOut')}</span>
            </span>
          ) : null}
        </td>
      ))}
      <td className={`${td} font-semibold`}>{num(total)}</td>
      <td className={td}>{options.litres !== undefined ? num(options.litres) : ''}</td>
      <td colSpan={2} />
    </tr>
  );
  const partCrate = (loose: number, perCrate: number) =>
    t('demand.dispatch.partCrate', { loose, perCrate });
  return (
    <Card className="overflow-hidden">
      <CardContent className="overflow-x-auto p-0">
        <table className="w-full min-w-max text-sm">
          <caption className="sr-only">{t('demand.dispatch.tab')}</caption>
          <thead className="bg-surface-muted text-label text-text-neutral">
            <tr>
              <th scope="col" className={`${th} text-right`}>
                {t('demand.dispatch.rate')}
              </th>
              <th scope="col" className={th}>
                {t('demand.dispatch.litres')}
              </th>
              <th scope="col" className={th}>
                {t('demand.dispatch.pieces')}
              </th>
              <th
                scope="col"
                className="sticky left-0 z-10 bg-surface-muted px-3 py-2 text-left align-bottom"
              >
                {t('demand.dispatch.product')}
              </th>
              {sheet.columns.map((c) => (
                <th key={c.distributorId} scope="col" className={`${th} max-w-32`}>
                  <span className="block font-semibold text-text">{c.name}</span>
                  <span className="block text-caption font-normal text-text-muted">
                    {c.code}
                    {c.route ? ` · ${c.route}` : ''}
                  </span>
                </th>
              ))}
              <th scope="col" className={th}>
                {t('demand.dispatch.totalCrates')}
              </th>
              <th scope="col" className={th}>
                {t('demand.dispatch.totalLitres')}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {t('demand.dispatch.retailRate')}
              </th>
              <th scope="col" className={`${th} text-left`}>
                {t('demand.columns.sku')}
              </th>
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((r) => (
              <tr key={r.product.productId} className="border-t border-border">
                <td className={`${td} text-right text-text-muted`}>
                  {r.product.crateValue ? <Money value={r.product.crateValue} /> : '—'}
                </td>
                <td className={`${td} text-text-muted`}>{num(r.product.litresPerCrate ?? 0)}</td>
                <td className={`${td} text-text-muted`}>{r.product.unitsPerCrate ?? '—'}</td>
                <th scope="row" className={`${sticky} px-3 py-1.5 text-left font-semibold`}>
                  {r.product.name}
                </th>
                {r.cells.map((c, i) => (
                  <td
                    key={sheet.columns[i]!.distributorId}
                    className={c && c.pieces !== c.ordered ? `${td} bg-warning-soft` : td}
                    title={
                      c && c.pieces !== c.ordered
                        ? t('demand.dispatch.changed', { ordered: c.ordered, sent: c.pieces })
                        : undefined
                    }
                  >
                    {c && c.pieces !== c.ordered ? (
                      <span className="sr-only">
                        {t('demand.dispatch.changed', { ordered: c.ordered, sent: c.pieces })}
                      </span>
                    ) : null}
                    {!c ? null : !r.product.unitsPerCrate ? (
                      t('demand.dispatch.piecesValue', { count: c.pieces })
                    ) : (
                      <span
                        title={c.loose ? partCrate(c.loose, r.product.unitsPerCrate) : undefined}
                      >
                        {c.crates}
                        {c.loose ? (
                          <sup className="ml-0.5 text-warning-text">
                            *
                            <span className="sr-only">
                              {partCrate(c.loose, r.product.unitsPerCrate)}
                            </span>
                          </sup>
                        ) : null}
                      </span>
                    )}
                  </td>
                ))}
                <td className={`${td} font-semibold`}>{num(r.crates)}</td>
                <td className={td}>{num(r.litres)}</td>
                <td className={`${td} text-right text-text-muted`}>
                  {r.product.retailCrateValue ? <Money value={r.product.retailCrateValue} /> : '—'}
                </td>
                <td className="px-2 py-1.5 text-caption text-text-muted tabular">
                  {r.product.sku}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {summary(
              'total',
              t('demand.dispatch.totalRow'),
              sheet.cratesPerColumn,
              sheet.totalCrates,
              {
                litres: sheet.totalLitres,
                strong: true,
              },
            )}
            {summary(
              'in',
              t('demand.dispatch.cratesIn'),
              sheet.cratesIn,
              sheet.cratesIn.reduce((a, b) => a + b, 0),
            )}
            {summary('out', t('demand.dispatch.cratesOut'), sheet.cratesOut, sheet.totalCratesOut, {
              recorded: sheet.cratesOutRecorded,
            })}
            {summary(
              'milk',
              t('demand.dispatch.milkLitres'),
              sheet.milk.perColumn,
              sheet.milk.total,
              {
                strong: true,
              },
            )}
            {summary(
              'milk6',
              t('demand.dispatch.milkWithoutSixLitre'),
              sheet.milkWithoutSixLitre.perColumn,
              sheet.milkWithoutSixLitre.total,
            )}
            {sheet.categories.map((c) =>
              summary(
                `c${c.categoryId}`,
                t('demand.dispatch.categoryTotal', { name: categoryName(c.category) }),
                c.perColumn,
                c.total,
              ),
            )}
          </tfoot>
        </table>
        <p className="border-t border-border px-4 py-2 text-caption text-text-muted">
          {t('demand.dispatch.note')}
        </p>
      </CardContent>
    </Card>
  );
}

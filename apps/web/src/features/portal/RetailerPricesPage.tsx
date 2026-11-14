import { useQuery } from '@tanstack/react-query';
import { TbFileSpreadsheet as FileSpreadsheet, TbLock as Lock } from 'react-icons/tb';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CatalogueItem } from '@dms/contracts';
import { businessDateOf, fromPaise, lineTotal, toPaise } from '@dms/domain';
import { formatBusinessDate, localized } from '@dms/i18n';
import { Money, NumberText } from '@/components/common/format';
import { FilterBar } from '@/components/common/forms';
import { ProductPicture } from '@/components/common/ordering';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/primitives';
import { masters, orders } from '@/lib/api';
import { saveExcel } from '@/lib/excel';
import { useLanguage } from '@/lib/i18n';

/** Retail value of a full crate: retail price × pieces per crate. */
function crateValue(i: CatalogueItem): string | null {
  if (!i.retailPrice || !i.unitsPerCrate) return null;
  return fromPaise(lineTotal(i.unitsPerCrate, toPaise(i.retailPrice)));
}

/**
 * Retailer price list (DEC-044): what the distributor sells each product to
 * retailers at, per piece and per crate, with the MRP. The dairy sets these
 * prices in Admin → Prices; the distributor can only read them.
 */
export function RetailerPricesPage() {
  const { t } = useTranslation('portal');
  const lang = useLanguage();
  const [q, setQ] = useState('');

  const catalogue = useQuery({
    queryKey: ['catalogue', undefined],
    queryFn: ({ signal }) => orders.catalogue(undefined, signal),
  });
  const categories = useQuery({
    queryKey: ['masters', 'categories'],
    queryFn: ({ signal }) => masters.categories.list(signal),
  });

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const items = (catalogue.data?.items ?? []).filter(
      (i) =>
        i.retailPrice &&
        (!needle ||
          [i.nameEn, i.nameHi ?? '', i.sku, i.packLabel].some((s) =>
            s.toLowerCase().includes(needle),
          )),
    );
    return [...(categories.data ?? [])]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((c) => ({
        category: c,
        items: items.filter((i) => i.categoryId === c.id).sort((a, b) => a.sortOrder - b.sortOrder),
      }))
      .filter((g) => g.items.length > 0);
  }, [catalogue.data, categories.data, q]);

  const download = async () => {
    const all = groups.flatMap((g) => g.items.map((i) => ({ g, i })));
    await saveExcel({
      fileName: `retailer-price-list-${businessDateOf(new Date())}.xlsx`,
      sheetName: t('retailerPrices.title'),
      title: t('retailerPrices.title'),
      subtitle: t('retailerPrices.asOf', {
        date: formatBusinessDate(businessDateOf(new Date()), lang),
      }),
      columns: [
        { header: t('retailerPrices.columns.category'), width: 22 },
        { header: t('retailerPrices.columns.product'), width: 34 },
        { header: t('retailerPrices.columns.pack'), width: 16 },
        { header: t('retailerPrices.columns.perCrate'), width: 12 },
        { header: t('retailerPrices.columns.retail'), width: 14, money: true },
        { header: t('retailerPrices.columns.crateValue'), width: 14, money: true },
        { header: t('retailerPrices.columns.mrp'), width: 12, money: true },
      ],
      rows: all.map(({ g, i }) => [
        localized(g.category.nameEn, g.category.nameHi, lang),
        localized(i.nameEn, i.nameHi, lang),
        i.packLabel,
        i.unitsPerCrate ?? '',
        Number(i.retailPrice),
        crateValue(i) ? Number(crateValue(i)) : '',
        i.mrp ? Number(i.mrp) : '',
      ]),
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('retailerPrices.title')}
        description={t('retailerPrices.description')}
        actions={
          <Button onClick={() => void download()} disabled={!groups.length}>
            <FileSpreadsheet aria-hidden />
            {t('retailerPrices.excel')}
          </Button>
        }
      />
      <p className="flex items-center gap-2 rounded-lg bg-primary-tint px-3 py-2 text-sm text-primary-text ring-1 ring-primary-soft-hover">
        <Lock className="size-4 shrink-0" aria-hidden />
        {t('retailerPrices.readOnly')}
      </p>
      <FilterBar search={q} onSearch={setQ} placeholder={t('retailerPrices.search')} />
      {catalogue.isPending || categories.isPending ? (
        <Skeleton className="h-96" />
      ) : catalogue.isError ? (
        <ErrorState onRetry={() => void catalogue.refetch()} />
      ) : groups.length === 0 ? (
        <EmptyState title={t('retailerPrices.empty')} />
      ) : (
        groups.map(({ category, items }) => (
          <Card key={category.id} className="overflow-hidden p-0">
            <h2 className="border-b border-border bg-surface-muted px-4 py-2.5 font-display text-sm font-bold text-primary-text">
              {localized(category.nameEn, category.nameHi, lang)}
            </h2>
            <table className="w-full text-sm">
              <caption className="sr-only">
                {localized(category.nameEn, category.nameHi, lang)}
              </caption>
              <thead className="hidden text-caption text-text-muted md:table-header-group">
                <tr className="border-b border-border">
                  <th className="px-4 py-2 text-left font-semibold">
                    {t('retailerPrices.columns.product')}
                  </th>
                  <th className="px-4 py-2 text-right font-semibold">
                    {t('retailerPrices.columns.perCrate')}
                  </th>
                  <th className="px-4 py-2 text-right font-semibold">
                    {t('retailerPrices.columns.retail')}
                  </th>
                  <th className="px-4 py-2 text-right font-semibold">
                    {t('retailerPrices.columns.crateValue')}
                  </th>
                  <th className="px-4 py-2 text-right font-semibold">
                    {t('retailerPrices.columns.mrp')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((i) => {
                  const crate = crateValue(i);
                  return (
                    <tr
                      key={i.productId}
                      className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 md:table-row md:p-0"
                    >
                      <td className="w-full md:w-auto md:px-4 md:py-2.5">
                        <span className="flex items-center gap-3">
                          <ProductPicture
                            imageUrl={i.imageUrl}
                            iconKey={category.iconKey}
                            size="sm"
                          />
                          <span className="min-w-0">
                            <span className="block font-semibold">
                              {localized(i.nameEn, i.nameHi, lang)}
                            </span>
                            <span className="block text-caption text-text-muted">
                              {localized(i.packLabel, i.packLabelHi, lang)}
                            </span>
                          </span>
                        </span>
                      </td>
                      <td className="text-caption text-text-muted md:px-4 md:py-2.5 md:text-right md:text-sm md:text-text">
                        {i.unitsPerCrate ? (
                          <>
                            <span className="md:hidden">
                              {t('retailerPrices.pieces', { n: i.unitsPerCrate })}
                            </span>
                            <NumberText value={i.unitsPerCrate} className="hidden md:inline" />
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="md:px-4 md:py-2.5 md:text-right">
                        <span className="text-caption text-text-muted md:hidden">
                          {t('retailerPrices.columns.retail')}{' '}
                        </span>
                        <Money value={i.retailPrice!} className="font-semibold text-primary-text" />
                      </td>
                      <td className="md:px-4 md:py-2.5 md:text-right">
                        <span className="text-caption text-text-muted md:hidden">
                          {t('retailerPrices.columns.crateValue')}{' '}
                        </span>
                        {crate ? <Money value={crate} /> : '—'}
                      </td>
                      <td className="md:px-4 md:py-2.5 md:text-right">
                        <span className="text-caption text-text-muted md:hidden">
                          {t('retailerPrices.columns.mrp')}{' '}
                        </span>
                        {i.mrp ? <Money value={i.mrp} /> : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        ))
      )}
    </div>
  );
}

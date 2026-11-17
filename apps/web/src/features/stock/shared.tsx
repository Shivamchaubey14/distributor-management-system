import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { GrnStatus } from '@dms/contracts';
import { Badge } from '@/components/ui/primitives';
import { catalogueAdmin } from '@/lib/api';

/** Active products in catalogue order, named as on the GRN book: "Full Cream Milk 500 ML". */
export function useGrnProducts() {
  return useQuery({
    queryKey: ['products', { grn: true }],
    queryFn: ({ signal }) =>
      catalogueAdmin.products(
        { page: 1, pageSize: 100, isActive: 'true', sort: 'sortOrder:asc' },
        signal,
      ),
    select: grnProducts,
    staleTime: 5 * 60_000,
  });
}

/** The product list as the GRN book names it (also for the assistant's GRN PDF, DEC-074). */
export function grnProducts(r: Awaited<ReturnType<typeof catalogueAdmin.products>>) {
  return [...r.data]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((p) => ({
      id: p.id,
      name: `${p.nameEn} ${p.packSize} ${p.uomCode}`.trim(),
      // For the GRN in the reader's language (DEC-065).
      nameEn: p.nameEn,
      nameHi: p.nameHi,
      packSize: p.packSize,
      uomCode: p.uomCode,
      unitsPerCrate: p.unitsPerCrate,
      categoryId: p.categoryId,
      categoryName: p.categoryName,
    }));
}

export function GrnStatusBadge({ status }: { status: GrnStatus }) {
  const { t } = useTranslation('stock');
  return (
    <Badge tone={status === 'POSTED' ? 'success' : status === 'DRAFT' ? 'info' : 'danger'}>
      {t(`status.${status}`)}
    </Badge>
  );
}

/** "12 cr + 4 pc", or pieces alone for products not sold by the crate. */
export function crateText(
  pieces: number,
  perCrate: number | null,
  t: (k: string, o?: Record<string, unknown>) => string,
) {
  if (!perCrate) return t('stock:pieces', { count: pieces });
  const sign = pieces < 0 ? '−' : '';
  const abs = Math.abs(pieces);
  const crates = Math.floor(abs / perCrate);
  const loose = abs % perCrate;
  return `${sign}${
    [
      crates ? t('stock:crates', { count: crates }) : '',
      loose ? t('stock:pieces', { count: loose }) : '',
    ]
      .filter(Boolean)
      .join(' + ') || '0'
  }`;
}

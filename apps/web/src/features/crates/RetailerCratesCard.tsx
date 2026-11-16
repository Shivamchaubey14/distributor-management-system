import { useQuery } from '@tanstack/react-query';
import { TbBox as Boxes } from 'react-icons/tb';
import { useTranslation } from 'react-i18next';
import { formatBusinessDate } from '@dms/i18n';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/primitives';
import { crates } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { CrateStatusBadge, CrateTypeName, useCrateTypes } from './shared';

/** A retailer's crate balance by type and the latest movements behind it (FR-RET-09, FR-CRT-10). */
export function RetailerCratesCard({ retailerId }: { retailerId: number }) {
  const { t } = useTranslation('crates');
  const lang = useLanguage();
  const types = useCrateTypes();
  const balance = useQuery({
    queryKey: ['crates', 'balances', 'RETAILER', retailerId],
    queryFn: ({ signal }) =>
      crates.balances({ partyType: 'RETAILER', retailerId, page: 1, pageSize: 1 }, signal),
  });
  const recent = useQuery({
    queryKey: ['crates', 'txns', 'retailer', retailerId],
    queryFn: ({ signal }) => crates.transactions({ retailerId, page: 1, pageSize: 5 }, signal),
  });
  const b = balance.data?.data[0];
  return (
    <Card className="border-primary/20 bg-gradient-to-br from-primary-soft to-surface to-50%">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Boxes className="size-5 text-primary" aria-hidden />
          {t('retailerCard.title')}
        </CardTitle>
        <span className="font-display text-title tabular">{b?.total ?? '—'}</span>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ul className="flex flex-col gap-1.5">
          {(types.data ?? []).map((ct) => {
            const value = b?.balances.find((x) => x.crateTypeId === ct.id)?.balance ?? 0;
            return (
              <li key={ct.id} className="flex items-center justify-between text-sm">
                <CrateTypeName type={ct} />
                <span className={cn('font-semibold tabular', value < 0 && 'text-danger-text')}>
                  {value}
                </span>
              </li>
            );
          })}
        </ul>
        {recent.data && recent.data.data.length > 0 ? (
          <div>
            <p className="mb-1.5 text-caption font-semibold text-text-muted">
              {t('retailerCard.recent')}
            </p>
            <ul className="flex flex-col gap-2">
              {recent.data.data.map((x) => (
                <li
                  key={x.id}
                  className="flex items-center justify-between gap-2 rounded-md bg-surface/80 px-2.5 py-1.5 text-caption"
                >
                  <span>
                    <span className="font-semibold">{t(`kinds.${x.txnType}`)}</span> ·{' '}
                    {formatBusinessDate(x.txnDate, lang)} ·{' '}
                    <span className="tabular">{x.totalQuantity}</span>
                  </span>
                  <CrateStatusBadge status={x.status} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

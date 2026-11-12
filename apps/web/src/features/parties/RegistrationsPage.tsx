import { useQuery } from '@tanstack/react-query';
import {
  TbArrowRight as ArrowRight,
  TbFileCheck as FileCheck2,
  TbMapPin as MapPin,
  TbPhone as Phone,
} from 'react-icons/tb';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { formatIndianMobile } from '@dms/domain';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/states';
import { TimeText } from '@/components/common/format';
import { Button } from '@/components/ui/button';
import { Card, Skeleton, Tabs, TabsList, TabsTrigger } from '@/components/ui/primitives';
import { distributors } from '@/lib/api';
import { DistributorStatusBadge } from './shared';

type View = 'PENDING_APPROVAL' | 'REJECTED';

/** Applications waiting for review, oldest first (FR-AUTH-13). */
export function RegistrationsPage() {
  const { t } = useTranslation(['parties', 'common']);
  const [view, setView] = useState<View>('PENDING_APPROVAL');
  const query = { status: view, sort: 'submittedAt:asc', page: 1, pageSize: 100 };
  const list = useQuery({
    queryKey: ['distributors', 'list', query],
    queryFn: ({ signal }) => distributors.list(query, signal),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('registrations.title')} description={t('registrations.description')} />
      <Tabs value={view} onValueChange={(v) => setView(v as View)}>
        <TabsList>
          <TabsTrigger value="PENDING_APPROVAL">{t('registrations.tabs.pending')}</TabsTrigger>
          <TabsTrigger value="REJECTED">{t('registrations.tabs.rejected')}</TabsTrigger>
        </TabsList>
      </Tabs>
      {list.isError ? (
        <Card>
          <ErrorState onRetry={() => void list.refetch()} />
        </Card>
      ) : list.isPending ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
        </div>
      ) : list.data.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={FileCheck2}
            title={
              view === 'PENDING_APPROVAL'
                ? t('registrations.empty')
                : t('registrations.emptyRejected')
            }
          />
        </Card>
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {list.data.data.map((d) => (
            <li key={d.id}>
              <Card className="flex h-full flex-col gap-4 bg-gradient-to-br from-warning-soft/70 to-surface p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-subheading text-text">{d.firmName}</h2>
                    <p className="text-sm text-text-muted">{d.ownerName}</p>
                  </div>
                  <DistributorStatusBadge status={d.status} />
                </div>
                <dl className="grid gap-2 text-sm sm:grid-cols-2">
                  <div className="flex items-center gap-2">
                    <Phone className="size-4 text-text-muted" aria-hidden />
                    <dt className="sr-only">{t('distributors.columns.mobile')}</dt>
                    <dd className="tabular">{formatIndianMobile(d.mobile)}</dd>
                  </div>
                  <div className="flex items-center gap-2">
                    <MapPin className="size-4 text-text-muted" aria-hidden />
                    <dt className="sr-only">{t('distributors.fields.city')}</dt>
                    <dd>
                      {d.city}, {d.district}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="inline text-text-muted">{t('registrations.submitted')} </dt>
                    <dd className="inline">
                      <TimeText value={d.createdAt} withDate />
                    </dd>
                  </div>
                </dl>
                {d.statusReason ? (
                  <p className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-text">
                    {d.statusReason}
                  </p>
                ) : null}
                <div className="mt-auto flex justify-end">
                  <Button asChild variant={view === 'PENDING_APPROVAL' ? 'primary' : 'outline'}>
                    <Link to={`/admin/distributors/${d.id}`}>
                      {view === 'PENDING_APPROVAL'
                        ? t('registrations.review')
                        : t('common:actions.view')}
                      <ArrowRight aria-hidden />
                    </Link>
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

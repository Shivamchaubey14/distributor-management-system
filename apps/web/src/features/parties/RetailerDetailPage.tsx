import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TbArrowLeft as ArrowLeft,
  TbArrowsLeftRight as ArrowRightLeft,
  TbMapPin as MapPin,
  TbPencil as Pencil,
  TbPower as Power,
} from 'react-icons/tb';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { isApiError } from '@dms/api-client';
import type { Retailer } from '@dms/contracts';
import { TimeText } from '@/components/common/format';
import { FormField } from '@/components/common/forms';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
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
import { Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { catalogueAdmin, distributors, retailersAdmin } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { usePermission } from '@/stores/auth';
import { RetailerCratesCard } from '../crates/RetailerCratesCard';
import { RetailerFormDialog, useAreaBase } from './RetailersPage';
import { DetailList, Mobile, ReasonDialog, RetailerStatusBadge } from './shared';

export function RetailerDetailPage() {
  const { id } = useParams();
  const retailerId = Number(id);
  const base = useAreaBase();
  const { t } = useTranslation(['parties', 'common']);
  const queryClient = useQueryClient();
  const can = {
    update: usePermission('retailers.update'),
    status: usePermission('retailers.status'),
    reassign: usePermission('retailers.reassign'),
  };
  const [dialog, setDialog] = useState<'edit' | 'status' | 'reassign' | null>(null);
  const detail = useQuery({
    queryKey: ['retailers', 'detail', retailerId],
    queryFn: ({ signal }) => retailersAdmin.get(retailerId, signal),
  });
  const history = useQuery({
    queryKey: ['retailers', 'history', retailerId],
    queryFn: ({ signal }) => retailersAdmin.history(retailerId, signal),
  });
  const status = useMutation({
    mutationFn: ({ r, reason }: { r: Retailer; reason: string }) =>
      retailersAdmin.setStatus(r.id, r.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE', reason),
    onSuccess: (r) => {
      queryClient.setQueryData(['retailers', 'detail', r.id], r);
      void queryClient.invalidateQueries({ queryKey: ['retailers', 'list'] });
      void queryClient.invalidateQueries({ queryKey: ['retailers', 'stats'] });
      toast.success(
        t(r.status === 'ACTIVE' ? 'retailers.toast.activated' : 'retailers.toast.deactivated', {
          name: r.shopName,
        }),
      );
      setDialog(null);
    },
    onError: showApiError,
  });

  if (detail.isPending) return <Skeleton className="h-80" />;
  if (detail.isError)
    return isApiError(detail.error, 'NOT_FOUND') ? (
      <EmptyState title={t('retailers.notFound')} />
    ) : (
      <ErrorState onRetry={() => void detail.refetch()} />
    );
  const r = detail.data;
  const address = [r.address, r.locality, r.city, r.pincode].filter(Boolean).join(', ');

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Button asChild variant="link" size="sm">
          <Link to={`${base}/retailers`}>
            <ArrowLeft aria-hidden />
            {t('retailers.title')}
          </Link>
        </Button>
      </div>
      <Card className="bg-gradient-to-br from-primary-soft to-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-title text-text">{r.shopName}</h1>
              <RetailerStatusBadge status={r.status} />
            </div>
            <p className="mt-1 text-sm text-text-muted">
              {r.code} ·{' '}
              {base === '/admin' ? (
                <Link
                  className="text-primary-text hover:underline"
                  to={`/admin/distributors/${r.distributorId}`}
                >
                  {r.distributorName}
                </Link>
              ) : (
                r.distributorName
              )}{' '}
              · {r.routeName}
            </p>
            {r.status === 'INACTIVE' && r.statusReason ? (
              <p className="mt-3 inline-block rounded-md bg-surface-muted px-3 py-1.5 text-sm">
                {t('distributors.reason', { reason: r.statusReason })}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {can.update ? (
              <Button variant="outline" onClick={() => setDialog('edit')}>
                <Pencil aria-hidden />
                {t('common:actions.edit')}
              </Button>
            ) : null}
            {can.reassign ? (
              <Button variant="outline" onClick={() => setDialog('reassign')}>
                <ArrowRightLeft aria-hidden />
                {t('retailers.reassign')}
              </Button>
            ) : null}
            {can.status ? (
              <Button
                variant={r.status === 'ACTIVE' ? 'destructive' : 'primary'}
                onClick={() => setDialog('status')}
              >
                <Power aria-hidden />
                {r.status === 'ACTIVE'
                  ? t('distributors.actions.deactivate')
                  : t('distributors.actions.reactivate')}
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle>{t('distributors.sections.profile')}</CardTitle>
          </CardHeader>
          <CardContent>
            <DetailList
              items={[
                { label: t('retailers.fields.owner'), value: r.ownerName },
                { label: t('distributors.columns.mobile'), value: <Mobile value={r.mobile} /> },
                {
                  label: t('distributors.fields.altMobile'),
                  value: <Mobile value={r.altMobile} />,
                },
                { label: t('distributors.fields.address'), value: address || '—' },
                {
                  label: t('retailers.columns.location'),
                  value:
                    r.latitude !== null && r.longitude !== null ? (
                      <a
                        className="inline-flex items-center gap-1 text-primary-text hover:underline"
                        href={`https://www.google.com/maps/dir/?api=1&destination=${r.latitude},${r.longitude}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <MapPin className="size-4" aria-hidden />
                        {t('retailers.directions')}
                      </a>
                    ) : (
                      t('retailers.missingLocation')
                    ),
                },
                {
                  label: t('retailers.locationCaptured'),
                  value: r.locationCapturedAt ? (
                    <>
                      <TimeText value={r.locationCapturedAt} withDate />{' '}
                      <span className="text-text-muted">
                        ({t('retailers.accuracy', { m: r.locationAccuracyM ?? '—' })})
                      </span>
                    </>
                  ) : (
                    '—'
                  ),
                },
              ]}
            />
          </CardContent>
        </Card>
        <div className="flex flex-col gap-6">
          <RetailerCratesCard retailerId={r.id} />
          <Card>
            <CardHeader>
              <CardTitle>{t('retailers.history')}</CardTitle>
            </CardHeader>
            <CardContent>
              {history.data && history.data.length > 0 ? (
                <ol className="flex flex-col gap-3">
                  {history.data.map((h) => (
                    <li key={h.id} className="rounded-md bg-surface-muted px-3 py-2 text-sm">
                      <p className="font-semibold">
                        {h.fromDistributorName} → {h.toDistributorName}
                      </p>
                      <p className="text-text-muted">{h.reason}</p>
                      <p className="text-caption text-text-muted">
                        {h.byName} · <TimeText value={h.at} withDate />
                      </p>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-text-muted">{t('retailers.noHistory')}</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {dialog === 'edit' ? (
        <RetailerFormDialog retailer={r} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'reassign' ? (
        <ReassignDialog retailer={r} onClose={() => setDialog(null)} />
      ) : null}
      <ReasonDialog
        open={dialog === 'status'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t(r.status === 'ACTIVE' ? 'retailers.deactivateTitle' : 'retailers.activateTitle', {
          name: r.shopName,
        })}
        description={r.status === 'ACTIVE' ? t('retailers.deactivateBody') : undefined}
        label={t('distributors.statusReason')}
        confirmLabel={
          r.status === 'ACTIVE'
            ? t('distributors.actions.deactivate')
            : t('distributors.actions.reactivate')
        }
        destructive={r.status === 'ACTIVE'}
        loading={status.isPending}
        onConfirm={(reason) => status.mutate({ r, reason })}
      />
    </div>
  );
}

function ReassignDialog({ retailer, onClose }: { retailer: Retailer; onClose: () => void }) {
  const { t, i18n } = useTranslation(['parties', 'common', 'validation']);
  const queryClient = useQueryClient();
  const [distributorId, setDistributorId] = useState('');
  const [routeId, setRouteId] = useState('');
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
  const save = useMutation({
    mutationFn: () =>
      retailersAdmin.reassign(retailer.id, Number(distributorId), Number(routeId), reason.trim()),
    onSuccess: (r) => {
      queryClient.setQueryData(['retailers', 'detail', r.id], r);
      void queryClient.invalidateQueries({ queryKey: ['retailers'] });
      toast.success(t('retailers.toast.reassigned', { name: r.shopName, to: r.distributorName }));
      onClose();
    },
    onError: (e) => {
      if (isApiError(e) && e.fieldErrors[0]) setError(e.fieldErrors[0].code);
      else showApiError(e);
    },
  });
  const submit = () => {
    if (!distributorId || !routeId || !reason.trim()) {
      setError('validation.required');
      return;
    }
    save.mutate();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('retailers.reassignTitle', { name: retailer.shopName })}</DialogTitle>
          <DialogDescription>
            {t('retailers.reassignBody', { from: retailer.distributorName })}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <FormField label={t('retailers.newDistributor')} required>
            <Select
              value={distributorId || undefined}
              onValueChange={(v) => {
                setDistributorId(v);
                setRouteId('');
                setError(null);
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder={t('masters:form.choose')} />
              </SelectTrigger>
              <SelectContent>
                {(options.data ?? [])
                  .filter((d) => d.id !== retailer.distributorId)
                  .map((d) => (
                    <SelectItem key={d.id} value={String(d.id)}>
                      {d.firmName} ({d.code})
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={t('distributors.columns.route')} required>
            <Select
              value={routeId || undefined}
              onValueChange={(v) => {
                setRouteId(v);
                setError(null);
              }}
              disabled={!target.data}
            >
              <SelectTrigger>
                <SelectValue placeholder={t('masters:form.choose')} />
              </SelectTrigger>
              <SelectContent>
                {(target.data?.routes ?? []).map((tr) => (
                  <SelectItem key={tr.id} value={String(tr.id)}>
                    {tr.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={t('retailers.reassignReason')} required>
            <Textarea
              rows={3}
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
              {i18n.t(error.replace(/^validation\./, ''), { ns: 'validation' })}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            {t('retailers.reassign')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TbArrowLeft as ArrowLeft,
  TbBan as Ban,
  TbCircleCheck as CheckCircle2,
  TbEye as Eye,
  TbFileText as FileText,
  TbMapPinCheck as MapPinned,
  TbPencil as Pencil,
  TbArrowBackUp as RotateCcw,
  TbShieldCheck as ShieldCheck,
  TbCircleX as XCircle,
} from 'react-icons/tb';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { isApiError } from '@dms/api-client';
import type { BankAccount, Distributor, DistributorDocument } from '@dms/contracts';
import { localized } from '@dms/i18n';
import { DateText, TimeText } from '@/components/common/format';
import { EmptyState, ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/overlays';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/primitives';
import { distributors, masters } from '@/lib/api';
import { showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { usePermission } from '@/stores/auth';
import { AuditTrail } from '../administration/AuditLogPage';
import { RetailersTable } from './RetailersPage';
import {
  DetailList,
  DistributorStatusBadge,
  Mobile,
  ReasonDialog,
  RoutePicker,
  VerificationBadge,
} from './shared';

type Action = 'approve' | 'reject' | 'suspend' | 'deactivate' | 'reactivate' | 'routes' | null;

/** One distributor: profile, routes, documents, bank details, retailers and history. */
export function DistributorDetailPage() {
  const { id } = useParams();
  const distributorId = Number(id);
  const { t } = useTranslation(['parties', 'common']);
  const queryClient = useQueryClient();
  const [action, setAction] = useState<Action>(null);
  const can = {
    approve: usePermission('distributors.approve'),
    status: usePermission('distributors.status'),
    update: usePermission('distributors.update'),
    routes: usePermission('distributors.routes.assign'),
    audit: usePermission('audit.view'),
  };

  const detail = useQuery({
    queryKey: ['distributors', 'detail', distributorId],
    queryFn: ({ signal }) => distributors.get(distributorId, signal),
  });

  const refresh = (d: Distributor) => {
    queryClient.setQueryData(['distributors', 'detail', distributorId], d);
    void queryClient.invalidateQueries({ queryKey: ['distributors', 'list'] });
    void queryClient.invalidateQueries({ queryKey: ['distributors', 'stats'] });
    void queryClient.invalidateQueries({ queryKey: ['audit'] });
  };

  const statusChange = useMutation({
    mutationFn: ({
      status,
      reason,
    }: {
      status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
      reason?: string;
    }) => distributors.setStatus(distributorId, status, reason),
    onSuccess: (d) => {
      refresh(d);
      toast.success(
        t('distributors.toast.status', {
          name: d.firmName,
          status: t(`distributorStatus.${d.status}`),
        }),
      );
      setAction(null);
    },
    onError: showApiError,
  });
  const reject = useMutation({
    mutationFn: (reason: string) => distributors.reject(distributorId, reason),
    onSuccess: (d) => {
      refresh(d);
      toast.success(t('registrations.toast.rejected', { name: d.firmName }));
      setAction(null);
    },
    onError: showApiError,
  });

  if (detail.isPending) return <Skeleton className="h-96" />;
  if (detail.isError) {
    return isApiError(detail.error, 'NOT_FOUND') ? (
      <EmptyState title={t('distributors.notFound')} />
    ) : (
      <ErrorState onRetry={() => void detail.refetch()} />
    );
  }
  const d = detail.data;
  const pending = d.status === 'PENDING_APPROVAL';

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Button asChild variant="link" size="sm">
          <Link to={pending ? '/admin/registrations' : '/admin/distributors'}>
            <ArrowLeft aria-hidden />
            {pending ? t('registrations.title') : t('distributors.title')}
          </Link>
        </Button>
      </div>

      <Card className="bg-gradient-to-br from-primary-soft to-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-title text-text">{d.firmName}</h1>
              <DistributorStatusBadge status={d.status} />
            </div>
            <p className="mt-1 text-sm text-text-muted">
              {[d.code, d.ownerName, `${d.city}, ${d.district}`].filter(Boolean).join(' · ')}
            </p>
            {d.statusReason ? (
              <p className="mt-3 inline-block rounded-md bg-danger-soft px-3 py-1.5 text-sm text-danger-text">
                {t('distributors.reason', { reason: d.statusReason })}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {pending && can.approve ? (
              <>
                <Button variant="outline" onClick={() => setAction('reject')}>
                  <XCircle aria-hidden />
                  {t('registrations.reject')}
                </Button>
                <Button onClick={() => setAction('approve')}>
                  <CheckCircle2 aria-hidden />
                  {t('registrations.approve')}
                </Button>
              </>
            ) : null}
            {can.update && d.status !== 'REJECTED' ? (
              <Button asChild variant="outline">
                <Link to="edit">
                  <Pencil aria-hidden />
                  {t('common:actions.edit')}
                </Link>
              </Button>
            ) : null}
            {can.status && d.status === 'ACTIVE' ? (
              <>
                <Button variant="outline" onClick={() => setAction('deactivate')}>
                  <XCircle aria-hidden />
                  {t('distributors.actions.deactivate')}
                </Button>
                <Button variant="destructive" onClick={() => setAction('suspend')}>
                  <Ban aria-hidden />
                  {t('distributors.actions.suspend')}
                </Button>
              </>
            ) : null}
            {can.status && (d.status === 'INACTIVE' || d.status === 'SUSPENDED') ? (
              <Button onClick={() => setAction('reactivate')}>
                <RotateCcw aria-hidden />
                {t('distributors.actions.reactivate')}
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      <Tabs defaultValue="overview" className="flex flex-col gap-4">
        <TabsList className="self-start overflow-x-auto">
          <TabsTrigger value="overview">{t('distributors.tabs.overview')}</TabsTrigger>
          <TabsTrigger value="documents">{t('distributors.tabs.documents')}</TabsTrigger>
          <TabsTrigger value="bank">{t('distributors.tabs.bank')}</TabsTrigger>
          {!pending ? (
            <TabsTrigger value="retailers">
              {t('distributors.tabs.retailers', { count: d.retailerCount })}
            </TabsTrigger>
          ) : null}
          {can.audit ? (
            <TabsTrigger value="activity">{t('distributors.tabs.activity')}</TabsTrigger>
          ) : null}
        </TabsList>
        <TabsContent value="overview">
          <Overview
            distributor={d}
            onEditRoutes={
              can.routes && d.status !== 'PENDING_APPROVAL' && d.status !== 'REJECTED'
                ? () => setAction('routes')
                : undefined
            }
          />
        </TabsContent>
        <TabsContent value="documents">
          <Documents distributorId={d.id} />
        </TabsContent>
        <TabsContent value="bank">
          <BankAccounts distributorId={d.id} />
        </TabsContent>
        {!pending ? (
          <TabsContent value="retailers">
            <RetailersTable distributorId={d.id} />
          </TabsContent>
        ) : null}
        {can.audit ? (
          <TabsContent value="activity">
            <AuditTrail entityType="distributor" entityId={String(d.id)} />
          </TabsContent>
        ) : null}
      </Tabs>

      {action === 'approve' || action === 'routes' ? (
        <RoutesDialog
          distributor={d}
          mode={action}
          onClose={() => setAction(null)}
          onDone={(updated) => {
            refresh(updated);
            setAction(null);
          }}
        />
      ) : null}
      <ReasonDialog
        open={action === 'reject'}
        onOpenChange={(o) => !o && setAction(null)}
        title={t('registrations.rejectTitle', { name: d.firmName })}
        description={t('registrations.rejectBody')}
        label={t('registrations.rejectReason')}
        confirmLabel={t('registrations.reject')}
        loading={reject.isPending}
        onConfirm={(reason) => reject.mutate(reason)}
      />
      <ReasonDialog
        open={action === 'suspend' || action === 'deactivate'}
        onOpenChange={(o) => !o && setAction(null)}
        title={t(
          action === 'suspend' ? 'distributors.suspendTitle' : 'distributors.deactivateTitle',
          { name: d.firmName },
        )}
        description={t('distributors.statusBody')}
        label={t('distributors.statusReason')}
        confirmLabel={
          action === 'suspend'
            ? t('distributors.actions.suspend')
            : t('distributors.actions.deactivate')
        }
        loading={statusChange.isPending}
        onConfirm={(reason) =>
          statusChange.mutate({ status: action === 'suspend' ? 'SUSPENDED' : 'INACTIVE', reason })
        }
      />
      <ReasonDialog
        open={action === 'reactivate'}
        onOpenChange={(o) => !o && setAction(null)}
        title={t('distributors.reactivateTitle', { name: d.firmName })}
        label={t('distributors.reactivateNote')}
        confirmLabel={t('distributors.actions.reactivate')}
        destructive={false}
        optional
        loading={statusChange.isPending}
        onConfirm={(reason) =>
          statusChange.mutate({ status: 'ACTIVE', reason: reason || undefined })
        }
      />
    </div>
  );
}

function Overview({
  distributor: d,
  onEditRoutes,
}: {
  distributor: Distributor;
  onEditRoutes?: () => void;
}) {
  const { t } = useTranslation(['parties', 'common']);
  const lang = useLanguage();
  const routes = useQuery({
    queryKey: ['masters', 'routes'],
    queryFn: ({ signal }) => masters.routes.list(signal),
  });
  const name = (id: number, fallback: string) => {
    const tr = routes.data?.find((x) => x.id === id);
    return tr ? localized(tr.nameEn, tr.nameHi, lang) : fallback;
  };
  const address = [
    d.addressLine1,
    d.addressLine2,
    d.locality,
    d.city,
    d.district,
    d.state,
    d.pincode,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader>
          <CardTitle>{t('distributors.sections.profile')}</CardTitle>
        </CardHeader>
        <CardContent>
          <DetailList
            items={[
              { label: t('distributors.fields.owner'), value: d.ownerName },
              { label: t('distributors.columns.mobile'), value: <Mobile value={d.mobile} /> },
              { label: t('distributors.fields.altMobile'), value: <Mobile value={d.altMobile} /> },
              { label: t('distributors.fields.email'), value: d.email },
              { label: t('distributors.fields.gstin'), value: d.gstin },
              { label: t('distributors.fields.pan'), value: d.panMasked },
              { label: t('distributors.fields.address'), value: address },
              {
                label: t('distributors.fields.location'),
                value:
                  d.latitude !== null && d.longitude !== null ? (
                    <a
                      className="text-primary-text hover:underline"
                      href={`https://www.google.com/maps?q=${d.latitude},${d.longitude}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {t('distributors.openMap')}
                    </a>
                  ) : (
                    t('distributors.noLocation')
                  ),
              },
              {
                label: t('distributors.fields.applied'),
                value: <TimeText value={d.createdAt} withDate />,
              },
              {
                label: t('distributors.fields.approved'),
                value: d.approvedAt ? <TimeText value={d.approvedAt} withDate /> : '—',
              },
            ]}
          />
        </CardContent>
      </Card>
      <Card className="h-fit">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MapPinned className="size-5 text-primary" aria-hidden />
            {t('routes.label')}
          </CardTitle>
          {onEditRoutes ? (
            <Button size="sm" variant="secondary" onClick={onEditRoutes}>
              {t('common:actions.edit')}
            </Button>
          ) : null}
        </CardHeader>
        <CardContent>
          {d.routes.length === 0 ? (
            <p className="text-sm text-text-muted">{t('routes.noneYet')}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {d.routes.map((tr) => (
                <li
                  key={tr.id}
                  className="flex items-center justify-between gap-2 rounded-md bg-surface-muted px-3 py-2"
                >
                  <span>
                    <span className="block text-sm font-semibold">{name(tr.id, tr.name)}</span>
                    <span className="block text-caption text-text-muted tabular">{tr.code}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function RoutesDialog({
  distributor: d,
  mode,
  onClose,
  onDone,
}: {
  distributor: Distributor;
  mode: 'approve' | 'routes';
  onClose: () => void;
  onDone: (d: Distributor) => void;
}) {
  const { t } = useTranslation(['parties', 'common']);
  const [ids, setIds] = useState(d.routes.map((x) => x.id));
  const [primary, setPrimary] = useState<number | null>(
    d.routes.find((x) => x.isPrimary)?.id ?? null,
  );
  const [error, setError] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: () =>
      mode === 'approve'
        ? distributors.approve(d.id, ids, primary!)
        : distributors.setRoutes(d.id, ids, primary!),
    onSuccess: (updated) => {
      toast.success(
        mode === 'approve'
          ? t('registrations.toast.approved', { name: updated.firmName, code: updated.code })
          : t('routes.saved'),
      );
      onDone(updated);
    },
    onError: (e) => {
      const field = isApiError(e) ? e.fieldErrors[0] : undefined;
      if (field) setError(field.code);
      else showApiError(e);
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {mode === 'approve'
              ? t('registrations.approveTitle', { name: d.firmName })
              : t('routes.editTitle', { name: d.firmName })}
          </DialogTitle>
          <DialogDescription>
            {mode === 'approve' ? t('registrations.approveBody') : t('routes.editBody')}
          </DialogDescription>
        </DialogHeader>
        <RoutePicker
          value={ids}
          primary={primary}
          error={error}
          onChange={(next, p) => {
            setIds(next);
            setPrimary(p);
            setError(undefined);
          }}
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            loading={save.isPending}
            onClick={() => {
              if (ids.length === 0 || primary === null) {
                setError('validation.route.required');
                return;
              }
              save.mutate();
            }}
          >
            {mode === 'approve' ? t('registrations.approve') : t('common:actions.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Documents({ distributorId }: { distributorId: number }) {
  const { t } = useTranslation(['parties', 'common']);
  const queryClient = useQueryClient();
  const canVerify = usePermission('distributors.documents.verify');
  const [rejecting, setRejecting] = useState<DistributorDocument | null>(null);
  const docs = useQuery({
    queryKey: ['distributors', 'documents', distributorId],
    queryFn: ({ signal }) => distributors.documents(distributorId, signal),
  });
  const verify = useMutation({
    mutationFn: ({
      doc,
      decision,
      remarks,
    }: {
      doc: DistributorDocument;
      decision: 'VERIFIED' | 'REJECTED';
      remarks?: string;
    }) => distributors.verifyDocument(distributorId, doc.id, decision, remarks),
    onSuccess: (doc) => {
      void queryClient.invalidateQueries({
        queryKey: ['distributors', 'documents', distributorId],
      });
      void queryClient.invalidateQueries({ queryKey: ['audit'] });
      toast.success(
        t(doc.status === 'VERIFIED' ? 'documents.toast.verified' : 'documents.toast.rejected', {
          name: doc.documentTypeName,
        }),
      );
      setRejecting(null);
    },
    onError: showApiError,
  });

  if (docs.isPending) return <Skeleton className="h-48" />;
  if (docs.isError) return <ErrorState onRetry={() => void docs.refetch()} />;
  const visible = docs.data.filter((x) => x.status !== 'SUPERSEDED');
  if (visible.length === 0)
    return (
      <Card>
        <EmptyState icon={FileText} title={t('documents.empty')} />
      </Card>
    );

  return (
    <>
      <ul className="grid gap-3 lg:grid-cols-2">
        {visible.map((doc) => (
          <li key={doc.id}>
            <Card className="flex h-full flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-text"
                    aria-hidden
                  >
                    <FileText className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="font-semibold">{doc.documentTypeName}</p>
                    <p className="truncate text-caption text-text-muted">
                      {doc.fileName} · {Math.round(doc.sizeBytes / 1024)} KB
                    </p>
                  </div>
                </div>
                <VerificationBadge status={doc.status} />
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                {doc.documentNumberMasked ? (
                  <span>
                    <span className="text-text-muted">{t('documents.number')} </span>
                    <span className="tabular">{doc.documentNumberMasked}</span>
                  </span>
                ) : null}
                {doc.expiryDate ? (
                  <span>
                    <span className="text-text-muted">{t('documents.validUntil')} </span>
                    <DateText value={doc.expiryDate} />
                  </span>
                ) : null}
                <span>
                  <span className="text-text-muted">{t('documents.uploaded')} </span>
                  <TimeText value={doc.uploadedAt} withDate />
                </span>
              </div>
              {doc.remarks ? (
                <p className="rounded-md bg-surface-muted px-3 py-2 text-sm">{doc.remarks}</p>
              ) : null}
              {canVerify && doc.status === 'PENDING' ? (
                <div className="mt-auto flex justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={() => setRejecting(doc)}>
                    {t('documents.reject')}
                  </Button>
                  <Button
                    size="sm"
                    loading={verify.isPending && verify.variables?.doc.id === doc.id}
                    onClick={() => verify.mutate({ doc, decision: 'VERIFIED' })}
                  >
                    <ShieldCheck aria-hidden />
                    {t('documents.verify')}
                  </Button>
                </div>
              ) : null}
            </Card>
          </li>
        ))}
      </ul>
      <ReasonDialog
        open={rejecting !== null}
        onOpenChange={(o) => !o && setRejecting(null)}
        title={t('documents.rejectTitle', { name: rejecting?.documentTypeName ?? '' })}
        description={t('documents.rejectBody')}
        label={t('documents.remarks')}
        confirmLabel={t('documents.reject')}
        loading={verify.isPending}
        onConfirm={(remarks) =>
          rejecting && verify.mutate({ doc: rejecting, decision: 'REJECTED', remarks })
        }
      />
    </>
  );
}

function BankAccounts({ distributorId }: { distributorId: number }) {
  const { t } = useTranslation(['parties', 'common']);
  const queryClient = useQueryClient();
  const canVerify = usePermission('distributors.bank.verify');
  const canReveal = usePermission('distributors.bank.reveal');
  const [revealed, setRevealed] = useState<Record<number, string>>({});
  const [rejecting, setRejecting] = useState<BankAccount | null>(null);
  const accounts = useQuery({
    queryKey: ['distributors', 'bank', distributorId],
    queryFn: ({ signal }) => distributors.bankAccounts(distributorId, signal),
  });
  const verify = useMutation({
    mutationFn: ({
      acc,
      decision,
      remarks,
    }: {
      acc: BankAccount;
      decision: 'VERIFIED' | 'REJECTED';
      remarks?: string;
    }) => distributors.verifyBankAccount(distributorId, acc.id, decision, remarks),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['distributors', 'bank', distributorId] });
      void queryClient.invalidateQueries({ queryKey: ['audit'] });
      toast.success(t('bank.toast.saved'));
      setRejecting(null);
    },
    onError: showApiError,
  });
  const reveal = useMutation({
    mutationFn: (acc: BankAccount) => distributors.revealBankAccount(distributorId, acc.id),
    onSuccess: (r, acc) => {
      setRevealed((x) => ({ ...x, [acc.id]: r.accountNumber }));
      void queryClient.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: showApiError,
  });

  if (accounts.isPending) return <Skeleton className="h-40" />;
  if (accounts.isError) return <ErrorState onRetry={() => void accounts.refetch()} />;
  if (accounts.data.length === 0)
    return (
      <Card>
        <EmptyState title={t('bank.empty')} />
      </Card>
    );

  return (
    <>
      <ul className="grid gap-3 lg:grid-cols-2">
        {accounts.data.map((acc) => (
          <li key={acc.id}>
            <Card className="flex flex-col gap-4 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{acc.bankName ?? acc.ifsc}</p>
                  <p className="text-caption text-text-muted">{acc.branchName}</p>
                </div>
                <VerificationBadge status={acc.verificationStatus} />
              </div>
              <DetailList
                items={[
                  { label: t('bank.holder'), value: acc.accountHolder },
                  {
                    label: t('bank.number'),
                    value: (
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <span className="tabular">
                          {revealed[acc.id] ?? acc.accountNumberMasked}
                        </span>
                        {canReveal && !revealed[acc.id] ? (
                          <Button
                            size="sm"
                            variant="link"
                            loading={reveal.isPending}
                            onClick={() => reveal.mutate(acc)}
                          >
                            <Eye aria-hidden />
                            {t('bank.reveal')}
                          </Button>
                        ) : null}
                      </span>
                    ),
                  },
                  { label: t('bank.ifsc'), value: <span className="tabular">{acc.ifsc}</span> },
                ]}
              />
              {revealed[acc.id] ? (
                <p className="text-caption text-text-muted">{t('bank.revealNote')}</p>
              ) : null}
              {acc.remarks ? (
                <p className="rounded-md bg-surface-muted px-3 py-2 text-sm">{acc.remarks}</p>
              ) : null}
              {canVerify && acc.verificationStatus === 'PENDING' ? (
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={() => setRejecting(acc)}>
                    {t('documents.reject')}
                  </Button>
                  <Button
                    size="sm"
                    loading={verify.isPending}
                    onClick={() => verify.mutate({ acc, decision: 'VERIFIED' })}
                  >
                    <ShieldCheck aria-hidden />
                    {t('bank.verify')}
                  </Button>
                </div>
              ) : null}
            </Card>
          </li>
        ))}
      </ul>
      <ReasonDialog
        open={rejecting !== null}
        onOpenChange={(o) => !o && setRejecting(null)}
        title={t('bank.rejectTitle')}
        description={t('bank.rejectBody')}
        label={t('documents.remarks')}
        confirmLabel={t('documents.reject')}
        loading={verify.isPending}
        onConfirm={(remarks) =>
          rejecting && verify.mutate({ acc: rejecting, decision: 'REJECTED', remarks })
        }
      />
    </>
  );
}

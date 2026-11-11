import { useQuery } from '@tanstack/react-query';
import {
  TbCircleCheck as CheckCircle2,
  TbClockHour3 as Clock3,
  TbLogout as LogOut,
  TbMail as Mail,
  TbPhone as Phone,
  TbCircleX as XCircle,
} from 'react-icons/tb';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { formatDateTime } from '@dms/i18n';
import { ErrorState } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/primitives';
import { auth, logout, reloadPrincipal } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { AuthHeading, FormAlert } from './shared';

/** Where an applicant lands until approved (FR-AUTH-12/13). */
export function ApplicationPage() {
  const { t } = useTranslation('auth');
  const lang = useLanguage();
  const navigate = useNavigate();
  const failedUploads =
    (useLocation().state as { failedUploads?: string[] } | null)?.failedUploads ?? [];

  const application = useQuery({ queryKey: ['registration', 'me'], queryFn: auth.myRegistration });
  const config = useQuery({
    queryKey: ['config', 'public'],
    queryFn: auth.publicConfig,
    staleTime: Infinity,
  });

  // If the application was approved meanwhile, refresh permissions and move on.
  useEffect(() => {
    if (application.data?.status === 'ACTIVE') void reloadPrincipal();
  }, [application.data?.status]);

  if (application.data?.status === 'ACTIVE') return <Navigate to="/app" replace />;

  const onLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const rejected = application.data?.status === 'REJECTED';

  return (
    <div>
      <AuthHeading title={t('application.title')} />
      {failedUploads.length > 0 ? (
        <div className="mb-4">
          <FormAlert>
            {t('application.uploadFailed', { files: failedUploads.join(', ') })}
          </FormAlert>
        </div>
      ) : null}

      {application.isPending ? (
        <Card className="flex flex-col gap-3 p-5">
          <Skeleton className="h-5 w-1/2" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-2/3" />
        </Card>
      ) : application.isError ? (
        <Card>
          <ErrorState onRetry={() => void application.refetch()} />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div
            className={cn(
              'flex items-start gap-3 p-5',
              rejected ? 'bg-danger-soft' : 'bg-warning-soft',
            )}
          >
            {rejected ? (
              <XCircle className="mt-0.5 size-6 shrink-0 text-danger-text" aria-hidden />
            ) : (
              <Clock3 className="mt-0.5 size-6 shrink-0 text-warning-text" aria-hidden />
            )}
            <div>
              <p
                className={cn(
                  'text-subheading',
                  rejected ? 'text-danger-text' : 'text-warning-text',
                )}
              >
                {rejected ? t('application.rejectedTitle') : t('application.pendingTitle')}
              </p>
              <p className="mt-1 text-sm text-text">
                {rejected ? t('application.rejectedBody') : t('application.pendingBody')}
              </p>
            </div>
          </div>

          {rejected && application.data.rejectionReason ? (
            <div className="border-t border-border px-5 py-4">
              <p className="text-label text-text-muted">{t('application.reason')}</p>
              <p className="mt-1 text-sm text-text">{application.data.rejectionReason}</p>
            </div>
          ) : null}

          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border px-5 py-4 text-sm">
            <dt className="text-text-muted">{t('application.firm')}</dt>
            <dd className="text-text">{application.data.firmName}</dd>
            <dt className="text-text-muted">{t('application.owner')}</dt>
            <dd className="text-text">{application.data.ownerName}</dd>
            <dt className="text-text-muted">{t('application.submitted')}</dt>
            <dd className="text-text">{formatDateTime(application.data.submittedAt, lang)}</dd>
            <dt className="text-text-muted">{t('application.documents')}</dt>
            <dd className="text-text">{application.data.documentsUploaded}</dd>
          </dl>

          {!rejected ? (
            <ol className="flex flex-col gap-3 border-t border-border px-5 py-4">
              {(['submitted', 'review', 'approved'] as const).map((s, i) => (
                <li key={s} className="flex items-center gap-3 text-sm">
                  {i === 0 ? (
                    <CheckCircle2 className="size-5 text-success-text" aria-hidden />
                  ) : (
                    <span
                      className={cn(
                        'size-5 rounded-full border-2',
                        i === 1 ? 'border-warning' : 'border-border-strong',
                      )}
                      aria-hidden
                    />
                  )}
                  <span className={i === 2 ? 'text-text-muted' : 'text-text'}>
                    {t(`application.steps.${s}`)}
                  </span>
                </li>
              ))}
            </ol>
          ) : null}

          {config.data ? (
            <div className="flex flex-wrap gap-x-6 gap-y-2 border-t border-border bg-surface-muted px-5 py-4 text-sm">
              <span className="w-full text-label text-text-muted">{t('application.help')}</span>
              {config.data.support.phone ? (
                <a
                  href={`tel:${config.data.support.phone}`}
                  className="inline-flex items-center gap-2 text-primary-text hover:underline"
                >
                  <Phone className="size-4" aria-hidden />
                  {config.data.support.phone}
                </a>
              ) : null}
              {config.data.support.email ? (
                <a
                  href={`mailto:${config.data.support.email}`}
                  className="inline-flex items-center gap-2 text-primary-text hover:underline"
                >
                  <Mail className="size-4" aria-hidden />
                  {config.data.support.email}
                </a>
              ) : null}
            </div>
          ) : null}
        </Card>
      )}

      <Button variant="outline" size="lg" className="mt-6 w-full" onClick={() => void onLogout()}>
        <LogOut aria-hidden />
        {t('application.logout')}
      </Button>
    </div>
  );
}

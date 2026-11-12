import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DistributorStatus, RetailerStatus } from '@dms/domain';
import { formatIndianMobile } from '@dms/domain';
import { localized, translateValidation } from '@dms/i18n';
import { FormField } from '@/components/common/forms';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/overlays';
import { Badge } from '@/components/ui/primitives';
import { masters } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const DISTRIBUTOR_TONE: Record<DistributorStatus, 'success' | 'warning' | 'danger' | 'neutral'> = {
  ACTIVE: 'success',
  PENDING_APPROVAL: 'warning',
  REJECTED: 'danger',
  INACTIVE: 'neutral',
  SUSPENDED: 'danger',
};

export function DistributorStatusBadge({ status }: { status: DistributorStatus }) {
  const { t } = useTranslation('parties');
  return <Badge tone={DISTRIBUTOR_TONE[status]}>{t(`distributorStatus.${status}`)}</Badge>;
}

export function RetailerStatusBadge({ status }: { status: RetailerStatus }) {
  const { t } = useTranslation('common');
  return (
    <Badge tone={status === 'ACTIVE' ? 'success' : 'neutral'}>
      {status === 'ACTIVE' ? t('status.active') : t('status.inactive')}
    </Badge>
  );
}

export function VerificationBadge({ status }: { status: string }) {
  const { t } = useTranslation('parties');
  const tone =
    status === 'VERIFIED'
      ? 'success'
      : status === 'REJECTED' || status === 'EXPIRED'
        ? 'danger'
        : status === 'PENDING'
          ? 'warning'
          : 'neutral';
  return <Badge tone={tone}>{t(`verification.${status}`)}</Badge>;
}

export function Mobile({ value }: { value: string | null }) {
  if (!value) return <>—</>;
  return (
    <a href={`tel:${value}`} className="tabular text-primary-text hover:underline">
      {formatIndianMobile(value)}
    </a>
  );
}

/** Label/value pairs in a responsive grid. */
export function DetailList({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
      {items.map((i) => (
        <div key={i.label} className="min-w-0">
          <dt className="text-caption font-semibold text-text-muted">{i.label}</dt>
          <dd className="mt-0.5 break-words text-sm text-text">{i.value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Asks for a reason before a status change. Required by FR-ADM-01 (deactivate
 * or suspend), FR-AUTH-13 (reject) and FR-RET-07.
 */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  label,
  confirmLabel,
  destructive = true,
  loading,
  onConfirm,
  optional,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  label: string;
  confirmLabel: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: (reason: string) => void;
  /** Remarks that may be left empty (e.g. when verifying a document). */
  optional?: boolean;
}) {
  const { t } = useTranslation(['parties', 'common']);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const close = (o: boolean) => {
    if (!o) {
      setReason('');
      setError(undefined);
    }
    onOpenChange(o);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const value = reason.trim();
            if (!optional && !value) {
              setError('validation.required');
              return;
            }
            onConfirm(value);
          }}
        >
          <FormField label={label} required={!optional} error={error}>
            <Textarea
              rows={3}
              maxLength={255}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setError(undefined);
              }}
            />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="submit"
              variant={destructive ? 'destructive' : 'primary'}
              loading={loading}
            >
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The distributor's route: exactly one (2026-11-25, there are no territories).
 * Keeps the list-and-primary shape the API takes, with the one route as both.
 */
export function RoutePicker({
  value,
  onChange,
  error,
}: {
  value: number[];
  primary?: number | null;
  onChange: (ids: number[], primary: number | null) => void;
  error?: string;
}) {
  const { t, i18n } = useTranslation('parties');
  const lang = useLanguage();
  const routes = useQuery({
    queryKey: ['masters', 'routes'],
    queryFn: ({ signal }) => masters.routes.list(signal),
  });
  const chosen = value[0] ?? null;
  const rows = (routes.data ?? []).filter((r) => r.isActive || r.id === chosen);

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-label text-text">
        {t('routes.label')}
        <span className="ml-0.5 text-danger-text" aria-hidden>
          *
        </span>
      </legend>
      <p className="text-caption text-text-muted">{t('routes.hint')}</p>
      <ul className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t('routes.label')}>
        {rows.map((r) => {
          const checked = chosen === r.id;
          return (
            <li key={r.id}>
              <button
                type="button"
                role="radio"
                aria-checked={checked}
                onClick={() => onChange([r.id], r.id)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors',
                  checked
                    ? 'border-primary bg-primary-soft ring-1 ring-primary'
                    : 'border-border bg-surface hover:border-primary/40 hover:bg-primary-soft/40',
                )}
              >
                <span
                  className={cn(
                    'flex size-5 shrink-0 items-center justify-center rounded-full border-2',
                    checked ? 'border-primary' : 'border-border-strong',
                  )}
                  aria-hidden
                >
                  {checked ? <span className="size-2.5 rounded-full bg-primary" /> : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-text">
                    {localized(r.nameEn, r.nameHi, lang)}
                  </span>
                  <span className="block text-caption text-text-muted tabular">{r.code}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {error ? (
        <p role="alert" className="text-caption text-danger-text">
          {translateValidation(i18n, error)}
        </p>
      ) : null}
    </fieldset>
  );
}

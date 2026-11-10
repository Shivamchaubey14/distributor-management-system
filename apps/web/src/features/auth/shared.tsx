import { TbAlertCircle as AlertCircle, TbInfoCircle as Info } from 'react-icons/tb';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '@dms/api-client';
import { translateError } from '@dms/i18n';
import { DEMO_ACCOUNTS, DEMO_OTP, DEMO_PASSWORD } from '@/mocks/data';
import { MOCKS_ENABLED } from '@/lib/env';

/** Translated message for any error thrown by the API client. */
export function useErrorText() {
  const { t, i18n } = useTranslation('auth');
  return (error: unknown): string => {
    if (!isApiError(error)) return translateError(i18n, 'INTERNAL_ERROR');
    if (error.code === 'OTP_INVALID' && typeof error.details.attemptsLeft === 'number') {
      return t('otp.invalidWithAttempts', { count: error.details.attemptsLeft });
    }
    return translateError(i18n, error.code);
  };
}

export function FormAlert({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-md bg-danger-soft px-3 py-2.5 text-sm text-danger-text"
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </div>
  );
}

export function AuthHeading({ title, subtitle }: { title: string; subtitle?: ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className="text-title text-text">{title}</h1>
      {subtitle ? <p className="mt-1.5 text-sm text-text-muted">{subtitle}</p> : null}
    </div>
  );
}

/** Sign-in hints shown only when running against the mock API (UI review builds). */
export function DemoHint({ kind }: { kind: 'distributor' | 'staff' | 'otp' }) {
  const { t } = useTranslation('auth');
  if (!MOCKS_ENABLED) return null;
  const body =
    kind === 'distributor'
      ? t('demo.distributor', {
          active: DEMO_ACCOUNTS.distributorMobile,
          pending: DEMO_ACCOUNTS.pendingMobile,
          rejected: DEMO_ACCOUNTS.rejectedMobile,
        })
      : kind === 'staff'
        ? t('demo.staff', { emails: DEMO_ACCOUNTS.staffEmails.join(', '), password: DEMO_PASSWORD })
        : t('demo.otp', { code: DEMO_OTP });
  return (
    <div className="mt-6 flex items-start gap-2 rounded-md border border-dashed border-border-strong bg-surface px-3 py-2.5 text-caption text-text-muted">
      <Info className="mt-0.5 size-4 shrink-0 text-primary-text" aria-hidden />
      <span>
        <span className="font-semibold text-text">{t('demo.label')}</span> {body}
      </span>
    </div>
  );
}

const REG_TOKEN_KEY = 'dms.registration';

export function saveRegistrationToken(token: string, mobile: string): void {
  sessionStorage.setItem(REG_TOKEN_KEY, JSON.stringify({ token, mobile }));
}

export function readRegistrationToken(): { token: string; mobile: string } | null {
  try {
    const raw = sessionStorage.getItem(REG_TOKEN_KEY);
    return raw ? (JSON.parse(raw) as { token: string; mobile: string }) : null;
  } catch {
    return null;
  }
}

export function clearRegistrationToken(): void {
  sessionStorage.removeItem(REG_TOKEN_KEY);
}

import { TbArrowLeft as ArrowLeft } from 'react-icons/tb';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { formatIndianMobile } from '@dms/domain';
import { OtpInput } from '@/components/common/otp-input';
import { Button } from '@/components/ui/button';
import { auth, startSession } from '@/lib/api';
import { deviceInfo } from '@/lib/device';
import { homePath } from '@/stores/auth';
import type { OtpRouteState } from './LoginPage';
import { AuthHeading, DemoHint, FormAlert, saveRegistrationToken, useErrorText } from './shared';

function useCountdown(seconds: number) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setLeft((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  return [left, setLeft] as const;
}

export function OtpPage() {
  const { t } = useTranslation('auth');
  const errorText = useErrorText();
  const navigate = useNavigate();
  const state = useLocation().state as OtpRouteState | null;
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [left, setLeft] = useCountdown(state?.resendAfterSeconds ?? 30);
  const inFlight = useRef(false);
  const errorId = useId();

  if (!state?.mobile) return <Navigate to="/login" replace />;
  const { mobile, purpose, from } = state;

  const verify = async (value: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setVerifying(true);
    setError(null);
    setNotice(null);
    try {
      const res = await auth.verifyOtp(mobile, value, deviceInfo(), purpose);
      if (res.kind === 'registration') {
        saveRegistrationToken(res.registrationToken, mobile);
        navigate('/register', { replace: true });
        return;
      }
      await startSession(res.tokens, res.principal);
      const home = homePath(res.principal);
      navigate(from && from.startsWith(home) ? from : home, { replace: true });
    } catch (err) {
      setError(errorText(err));
      setCode('');
    } finally {
      inFlight.current = false;
      setVerifying(false);
    }
  };

  const resend = async () => {
    setResending(true);
    setError(null);
    try {
      const res = await auth.requestOtp(mobile, purpose);
      setLeft(res.resendAfterSeconds);
      setCode('');
      setNotice(t('otp.resent'));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setResending(false);
    }
  };

  return (
    <div>
      <Link
        to={purpose === 'REGISTER' ? '/register/start' : '/login'}
        className="mb-6 inline-flex items-center gap-1.5 text-label text-primary-text hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t('otp.changeNumber')}
      </Link>
      <AuthHeading
        title={t('otp.title')}
        subtitle={t('otp.subtitle', { mobile: `+91 ${formatIndianMobile(mobile)}` })}
      />
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.length === 6) void verify(code);
        }}
      >
        {error ? (
          <div id={errorId}>
            <FormAlert>{error}</FormAlert>
          </div>
        ) : null}
        {notice ? (
          <p role="status" className="text-sm text-success-text">
            {notice}
          </p>
        ) : null}
        <OtpInput
          value={code}
          onChange={setCode}
          onComplete={(v) => void verify(v)}
          invalid={!!error}
          disabled={verifying}
          describedBy={error ? errorId : undefined}
          autoFocus
        />
        <Button type="submit" size="lg" loading={verifying} disabled={code.length !== 6}>
          {t('otp.verify')}
        </Button>
        <p className="text-center text-sm text-text-muted" aria-live="polite">
          {left > 0 ? (
            t('otp.resendIn', { seconds: left })
          ) : (
            <Button type="button" variant="link" onClick={() => void resend()} loading={resending}>
              {t('otp.resend')}
            </Button>
          )}
        </p>
      </form>
      <DemoHint kind="otp" />
    </div>
  );
}

interface TwoFactorState {
  challengeId: string;
  maskedMobile: string;
  from?: string;
}

export function TwoFactorPage() {
  const { t } = useTranslation('auth');
  const errorText = useErrorText();
  const navigate = useNavigate();
  const state = useLocation().state as TwoFactorState | null;
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const errorId = useId();

  if (!state?.challengeId) return <Navigate to="/login" replace />;

  const verify = async (value: string) => {
    setVerifying(true);
    setError(null);
    try {
      const res = await auth.staffSecondFactor(state.challengeId, value);
      if (res.kind !== 'session') throw new Error('Unexpected second factor');
      await startSession(res.tokens, res.principal);
      navigate(state.from?.startsWith('/admin') ? state.from : homePath(res.principal), {
        replace: true,
      });
    } catch (err) {
      setError(errorText(err));
      setCode('');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div>
      <Link
        to="/login"
        className="mb-6 inline-flex items-center gap-1.5 text-label text-primary-text hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t('twoFactor.back')}
      </Link>
      <AuthHeading
        title={t('twoFactor.title')}
        subtitle={t('twoFactor.subtitle', { mobile: state.maskedMobile })}
      />
      <div className="flex flex-col gap-5">
        {error ? (
          <div id={errorId}>
            <FormAlert>{error}</FormAlert>
          </div>
        ) : null}
        <OtpInput
          value={code}
          onChange={setCode}
          onComplete={(v) => void verify(v)}
          invalid={!!error}
          disabled={verifying}
          describedBy={error ? errorId : undefined}
          autoFocus
        />
        <Button
          size="lg"
          loading={verifying}
          disabled={code.length !== 6}
          onClick={() => void verify(code)}
        >
          {t('otp.verify')}
        </Button>
      </div>
      <DemoHint kind="otp" />
    </div>
  );
}

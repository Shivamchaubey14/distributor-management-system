import { zodResolver } from '@hookform/resolvers/zod';
import { TbEye as Eye, TbEyeOff as EyeOff } from 'react-icons/tb';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router';
import { z } from 'zod';
import { mobileInputSchema, msg } from '@dms/contracts';
import type { OtpPurpose } from '@dms/domain';
import { FormField } from '@/components/common/forms';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  SegmentedTabsList,
  SegmentedTabsTrigger,
  Tabs,
  TabsContent,
} from '@/components/ui/primitives';
import { auth, startSession } from '@/lib/api';
import { deviceInfo } from '@/lib/device';
import { homePath } from '@/stores/auth';
import { AuthHeading, DemoHint, FormAlert, useErrorText } from './shared';

export interface OtpRouteState {
  mobile: string;
  purpose: OtpPurpose;
  resendAfterSeconds: number;
  from?: string;
}

const mobileFormSchema = z.object({ mobile: mobileInputSchema });
type MobileForm = z.input<typeof mobileFormSchema>;

/** Mobile number step, shared by sign-in and registration. */
export function MobileStep({ purpose, submitLabel }: { purpose: OtpPurpose; submitLabel: string }) {
  const { t } = useTranslation('auth');
  const errorText = useErrorText();
  const navigate = useNavigate();
  const location = useLocation();
  const [serverError, setServerError] = useState<string | null>(null);
  const form = useForm<MobileForm, unknown, z.output<typeof mobileFormSchema>>({
    resolver: zodResolver(mobileFormSchema),
    defaultValues: { mobile: '' },
  });

  const onSubmit = form.handleSubmit(async ({ mobile }) => {
    setServerError(null);
    try {
      const res = await auth.requestOtp(mobile, purpose);
      const state: OtpRouteState = {
        mobile,
        purpose,
        resendAfterSeconds: res.resendAfterSeconds,
        from: (location.state as { from?: string } | null)?.from,
      };
      navigate('/login/otp', { state });
    } catch (error) {
      setServerError(errorText(error));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {serverError ? <FormAlert>{serverError}</FormAlert> : null}
      <FormField
        label={t('mobile.label')}
        helper={t('mobile.helper')}
        error={form.formState.errors.mobile?.message}
        required
      >
        <Input
          leading="+91"
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          maxLength={11}
          placeholder={t('mobile.placeholder')}
          {...form.register('mobile', {
            onChange: (e: { target: HTMLInputElement }) => {
              e.target.value = e.target.value.replace(/[^\d ]/g, '');
            },
          })}
        />
      </FormField>
      <Button type="submit" size="lg" loading={form.formState.isSubmitting}>
        {submitLabel}
      </Button>
    </form>
  );
}

const staffSchema = z.object({
  login: z.string().trim().min(1, { error: msg.required }),
  password: z.string().min(1, { error: msg.required }),
});
type StaffForm = z.infer<typeof staffSchema>;

function StaffLoginForm() {
  const { t } = useTranslation('auth');
  const errorText = useErrorText();
  const navigate = useNavigate();
  const location = useLocation();
  const [serverError, setServerError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const form = useForm<StaffForm>({
    resolver: zodResolver(staffSchema),
    defaultValues: { login: '', password: '' },
  });
  const from = (location.state as { from?: string } | null)?.from;

  const onSubmit = form.handleSubmit(async ({ login, password }) => {
    setServerError(null);
    try {
      const res = await auth.staffLogin(login, password, deviceInfo());
      if (res.kind === 'secondFactor') {
        navigate('/login/2fa', {
          state: { challengeId: res.challengeId, maskedMobile: res.maskedMobile, from },
        });
        return;
      }
      await startSession(res.tokens, res.principal);
      navigate(from?.startsWith('/admin') ? from : homePath(res.principal), { replace: true });
    } catch (error) {
      setServerError(errorText(error));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {serverError ? <FormAlert>{serverError}</FormAlert> : null}
      <FormField label={t('staff.login')} error={form.formState.errors.login?.message} required>
        <Input autoComplete="username" {...form.register('login')} />
      </FormField>
      <FormField
        label={t('staff.password')}
        error={form.formState.errors.password?.message}
        required
      >
        <Input
          type={showPassword ? 'text' : 'password'}
          autoComplete="current-password"
          trailing={
            <button
              type="button"
              className="flex size-9 items-center justify-center rounded-sm text-text-muted hover:text-text"
              aria-label={showPassword ? t('staff.hidePassword') : t('staff.showPassword')}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((v) => !v)}
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          }
          {...form.register('password')}
        />
      </FormField>
      <div className="-mt-2 flex justify-end">
        <Link to="/login/forgot" className="text-label text-primary-text hover:underline">
          {t('staff.forgot')}
        </Link>
      </div>
      <Button type="submit" size="lg" loading={form.formState.isSubmitting}>
        {t('staff.submit')}
      </Button>
    </form>
  );
}

export function LoginPage() {
  const { t } = useTranslation('auth');
  const [tab, setTab] = useState('distributor');

  return (
    <div>
      <AuthHeading title={t('login.title')} subtitle={t('login.subtitle')} />
      <Tabs value={tab} onValueChange={setTab}>
        <SegmentedTabsList className="mb-6 w-full">
          <SegmentedTabsTrigger
            value="distributor"
            group="login-tab"
            active={tab === 'distributor'}
          >
            {t('login.distributorTab')}
          </SegmentedTabsTrigger>
          <SegmentedTabsTrigger value="staff" group="login-tab" active={tab === 'staff'}>
            {t('login.staffTab')}
          </SegmentedTabsTrigger>
        </SegmentedTabsList>
        <TabsContent value="distributor">
          <MobileStep purpose="LOGIN" submitLabel={t('mobile.sendOtp')} />
          <p className="mt-6 text-center text-sm text-text-muted">
            {t('login.newDistributor')}{' '}
            <Link to="/register/start" className="font-semibold text-primary-text hover:underline">
              {t('login.registerHere')}
            </Link>
          </p>
          <DemoHint kind="distributor" />
        </TabsContent>
        <TabsContent value="staff">
          <StaffLoginForm />
          <DemoHint kind="staff" />
        </TabsContent>
      </Tabs>
    </div>
  );
}

export function RegisterStartPage() {
  const { t } = useTranslation('auth');
  return (
    <div>
      <AuthHeading title={t('register.startTitle')} subtitle={t('register.startSubtitle')} />
      <MobileStep purpose="REGISTER" submitLabel={t('mobile.sendOtp')} />
      <p className="mt-6 text-center text-sm text-text-muted">
        {t('register.haveAccount')}{' '}
        <Link to="/login" className="font-semibold text-primary-text hover:underline">
          {t('register.signIn')}
        </Link>
      </p>
    </div>
  );
}

export function ForgotPasswordPage() {
  const { t } = useTranslation('auth');
  return (
    <div>
      <AuthHeading title={t('forgot.title')} subtitle={t('forgot.body')} />
      <Button asChild variant="outline" size="lg" className="w-full">
        <Link to="/login">{t('forgot.back')}</Link>
      </Button>
    </div>
  );
}

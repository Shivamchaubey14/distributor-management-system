import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TbBox as Boxes,
  TbDatabaseX as DatabaseX,
  TbKey as KeyRound,
  TbLifebuoy as LifeBuoy,
  TbShoppingCart as ShoppingCart,
  TbDeviceMobile as Smartphone,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { useState, type ReactNode } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { z } from 'zod';
import { appSettingsSchema, mobileInputSchema, type AppSettings } from '@dms/contracts';
import { formatIndianMobile } from '@dms/domain';
import { NumberField, SwitchField, TextField } from '@/components/common/form-fields';
import { ConfirmDialog } from '@/components/common/forms';
import { ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/primitives';
import { administration } from '@/lib/api';
import { MOCKS_ENABLED } from '@/lib/env';
import { handleFormError } from '@/lib/form-errors';

/** Phone fields are typed as 10 digits and stored as E.164. */
const formSchema = appSettingsSchema.extend({
  support: appSettingsSchema.shape.support.extend({
    phone: mobileInputSchema.nullable(),
    whatsapp: mobileInputSchema.nullable(),
    email: z.email({ error: 'validation.email' }).nullable(),
  }),
  app: z.object({
    minAndroidVersion: z.string().regex(/^\d+\.\d+\.\d+$/, { error: 'validation.version' }),
    minIosVersion: z.string().regex(/^\d+\.\d+\.\d+$/, { error: 'validation.version' }),
  }),
});
type Values = z.input<typeof formSchema>;

/** System settings (FR-ADM-09). Super Admin only. */
export function SettingsPage() {
  const { t } = useTranslation('administration');
  const settings = useQuery({
    queryKey: ['settings'],
    queryFn: ({ signal }) => administration.settings(signal),
  });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('settings.title')} description={t('settings.description')} />
      {settings.isError ? (
        <ErrorState onRetry={() => void settings.refetch()} />
      ) : settings.isPending ? (
        <Skeleton className="h-96" />
      ) : (
        <SettingsForm settings={settings.data} />
      )}
      {MOCKS_ENABLED ? <DemoData /> : null}
    </div>
  );
}

/** Demo build only: clear every order so the flow can be walked from the first one. */
function DemoData() {
  const { t } = useTranslation(['administration', 'errors']);
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const clear = useMutation({
    mutationFn: () => administration.clearDemoOrders(),
    onSuccess: () => {
      setOpen(false);
      void queryClient.invalidateQueries();
      toast.success(t('settings.demo.cleared'));
    },
    onError: () => toast.error(t('errors:INTERNAL_ERROR')),
  });
  return (
    <Card className="flex flex-wrap items-center gap-4 border-danger/30 p-5">
      <span className="grid size-10 place-items-center rounded-lg bg-danger-soft text-danger-text">
        <DatabaseX aria-hidden className="size-5" />
      </span>
      <div className="min-w-60 flex-1">
        <h2 className="font-heading text-subheading">{t('settings.demo.title')}</h2>
        <p className="text-sm text-text-muted">{t('settings.demo.hint')}</p>
      </div>
      <Button variant="destructive" onClick={() => setOpen(true)}>
        {t('settings.demo.clear')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('settings.demo.confirmTitle')}
        description={t('settings.demo.confirmText')}
        confirmLabel={t('settings.demo.clear')}
        onConfirm={() => clear.mutate()}
        loading={clear.isPending}
      />
    </Card>
  );
}

function SettingsForm({ settings }: { settings: AppSettings }) {
  const { t } = useTranslation(['administration', 'common']);
  const queryClient = useQueryClient();
  const local = (v: string | null) => (v ? formatIndianMobile(v) : null);
  const defaults: Values = {
    ...settings,
    support: {
      ...settings.support,
      phone: local(settings.support.phone),
      whatsapp: local(settings.support.whatsapp),
    },
  };
  const form = useForm<Values>({ resolver: zodResolver(formSchema), defaultValues: defaults });
  const save = useMutation({
    mutationFn: (v: Values) => administration.saveSettings(formSchema.parse(v) as AppSettings),
    onSuccess: (s) => {
      queryClient.setQueryData(['settings'], s);
      toast.success(t('settings.saved'));
      form.reset({
        ...s,
        support: {
          ...s.support,
          phone: local(s.support.phone),
          whatsapp: local(s.support.whatsapp),
        },
      });
    },
    onError: (e) => handleFormError(form, e, []),
  });
  const n = (path: string) => path as never;

  return (
    <FormProvider {...form}>
      <form
        noValidate
        className="flex flex-col gap-6"
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <div className="grid gap-6 xl:grid-cols-2">
          <Section
            icon={KeyRound}
            tone="from-primary-soft border-primary/20"
            title={t('settings.otp.title')}
            hint={t('settings.otp.hint')}
          >
            <NumberField
              name={n('otp.ttlSeconds')}
              label={t('settings.otp.ttl')}
              helper={t('settings.seconds', { min: 60, max: 900 })}
              min={60}
              required
            />
            <NumberField
              name={n('otp.resendAfterSeconds')}
              label={t('settings.otp.resend')}
              helper={t('settings.seconds', { min: 15, max: 300 })}
              min={15}
              required
            />
            <NumberField
              name={n('otp.maxSendsPerHour')}
              label={t('settings.otp.maxSends')}
              helper={t('settings.range', { min: 1, max: 20 })}
              min={1}
              required
            />
            <NumberField
              name={n('otp.maxAttempts')}
              label={t('settings.otp.maxAttempts')}
              helper={t('settings.range', { min: 1, max: 10 })}
              min={1}
              required
            />
          </Section>
          <Section
            icon={ShoppingCart}
            tone="from-success-soft border-fresh/30"
            title={t('settings.ordering.title')}
            hint={t('settings.ordering.hint')}
          >
            <NumberField
              name={n('ordering.maxOpenDates')}
              label={t('settings.ordering.openDates')}
              helper={t('settings.ordering.openDatesHelper')}
              min={1}
              required
            />
            <NumberField
              name={n('ordering.horizonDays')}
              label={t('settings.ordering.horizon')}
              helper={t('settings.range', { min: 1, max: 30 })}
              min={1}
              required
            />
            <NumberField
              name={n('ordering.cutoffReminderMinutes')}
              label={t('settings.ordering.reminder')}
              helper={t('settings.ordering.reminderHelper')}
              min={0}
              required
            />
            <TextField
              name={n('ordering.windowOpensAt')}
              label={t('settings.ordering.windowOpens')}
              helper={t('settings.ordering.windowOpensHelper')}
              type="time"
              required
            />
          </Section>
          <Section
            icon={Boxes}
            tone="from-warning-soft border-warning/30"
            title={t('settings.crates.title')}
            hint={t('settings.crates.hint')}
          >
            <NumberField
              name={n('crates.backdateDays')}
              label={t('settings.crates.backdate')}
              helper={t('settings.range', { min: 0, max: 30 })}
              min={0}
              required
            />
            <SwitchField
              name={n('crates.verificationRequired')}
              label={t('settings.crates.verification')}
              helper={t('settings.crates.verificationHelper')}
              className="sm:col-span-2"
            />
          </Section>
          <Section
            icon={Smartphone}
            tone="from-primary-soft border-primary/20"
            title={t('settings.app.title')}
            hint={t('settings.app.hint')}
          >
            <TextField
              name={n('app.minAndroidVersion')}
              label={t('settings.app.android')}
              placeholder="1.0.0"
              required
            />
            <TextField
              name={n('app.minIosVersion')}
              label={t('settings.app.ios')}
              placeholder="1.0.0"
              required
            />
          </Section>
        </div>
        <Section
          icon={LifeBuoy}
          tone="from-success-soft border-fresh/30"
          title={t('settings.support.title')}
          hint={t('settings.support.hint')}
        >
          <TextField
            name={n('support.phone')}
            label={t('settings.support.phone')}
            inputMode="tel"
            leading="+91"
            optional
          />
          <TextField
            name={n('support.whatsapp')}
            label={t('settings.support.whatsapp')}
            inputMode="tel"
            leading="+91"
            optional
          />
          <TextField
            name={n('support.email')}
            type="email"
            label={t('settings.support.email')}
            optional
          />
          <TextField
            name={n('support.hoursEn')}
            label={t('settings.support.hoursEn')}
            placeholder={t('settings.support.hoursExample')}
            optional
          />
          <TextField
            name={n('support.hoursHi')}
            label={t('settings.support.hoursHi')}
            lang="hi"
            optional
          />
        </Section>
        <div className="sticky bottom-4 z-10 ml-auto flex w-fit justify-end gap-2 rounded-xl border border-primary/20 bg-surface/95 p-2 shadow-lg backdrop-blur">
          <Button
            type="button"
            variant="outline"
            className="bg-surface"
            disabled={!form.formState.isDirty}
            onClick={() => form.reset()}
          >
            {t('settings.discard')}
          </Button>
          <Button type="submit" loading={save.isPending} disabled={!form.formState.isDirty}>
            {t('settings.save')}
          </Button>
        </div>
      </form>
    </FormProvider>
  );
}

function Section({
  icon: Icon,
  tone,
  title,
  hint,
  children,
}: {
  icon: IconType;
  tone: string;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <Card className={`bg-gradient-to-br to-surface to-60% p-5 ${tone}`}>
      <div className="mb-4 flex items-start gap-3">
        <span
          className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary-accent to-primary text-text-on-primary shadow-sm"
          aria-hidden
        >
          <Icon className="size-5" />
        </span>
        <div>
          <h2 className="text-subheading text-text">{title}</h2>
          <p className="text-sm text-text-muted">{hint}</p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </Card>
  );
}

import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { TbCheck as Check, TbFileUpload as FileUp, TbX as X } from 'react-icons/tb';
import { useRef, useState, type FormEvent } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router';
import type { z } from 'zod';
import { ALLOWED_DOCUMENT_MIME, MAX_DOCUMENT_BYTES, registrationSchema } from '@dms/contracts';
import { businessDateOf, formatIndianMobile } from '@dms/domain';
import { localized, translateValidation } from '@dms/i18n';
import { DatePicker } from '@/components/common/date-picker';
import { FormField } from '@/components/common/forms';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox, Label } from '@/components/ui/primitives';
import { auth, startSession } from '@/lib/api';
import { deviceInfo } from '@/lib/device';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import {
  AuthHeading,
  FormAlert,
  clearRegistrationToken,
  readRegistrationToken,
  useErrorText,
} from './shared';

type RegistrationValues = z.input<typeof registrationSchema>;
type Field = FieldPath<RegistrationValues>;

const STEPS: { key: 'business' | 'address' | 'documents'; fields: Field[] }[] = [
  { key: 'business', fields: ['firmName', 'ownerName', 'email', 'altMobile', 'gstin', 'pan'] },
  {
    key: 'address',
    fields: [
      'addressLine1',
      'addressLine2',
      'locality',
      'city',
      'district',
      'state',
      'pincode',
      'preferredRouteText',
    ],
  },
  { key: 'documents', fields: ['acceptTerms'] },
];

/** Empty optional inputs are sent as undefined, not "", so optional validators pass. */
const optional = { setValueAs: (v: unknown) => (v === '' ? undefined : v) };

interface PickedDocument {
  file: File;
  expiryDate: string;
}

function documentProblem(file: File): 'FILE_TOO_LARGE' | 'FILE_TYPE_NOT_ALLOWED' | null {
  if (!(ALLOWED_DOCUMENT_MIME as readonly string[]).includes(file.type))
    return 'FILE_TYPE_NOT_ALLOWED';
  if (file.size > MAX_DOCUMENT_BYTES) return 'FILE_TOO_LARGE';
  return null;
}

export function RegisterPage() {
  const { t, i18n } = useTranslation(['auth', 'errors']);
  const lang = useLanguage();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const registration = readRegistrationToken();
  const idempotencyKey = useRef(crypto.randomUUID());
  const [step, setStep] = useState(0);
  const [serverError, setServerError] = useState<string | null>(null);
  const [documents, setDocuments] = useState<Record<number, PickedDocument>>({});
  const [documentErrors, setDocumentErrors] = useState<Record<number, string>>({});
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);

  const config = useQuery({
    queryKey: ['config', 'public'],
    queryFn: auth.publicConfig,
    staleTime: Infinity,
  });

  const form = useForm<RegistrationValues, unknown, z.output<typeof registrationSchema>>({
    resolver: zodResolver(registrationSchema),
    mode: 'onTouched',
    defaultValues: {
      registrationToken: registration?.token ?? '',
      firmName: '',
      ownerName: '',
      addressLine1: '',
      city: '',
      district: '',
      state: 'Uttar Pradesh',
      pincode: '',
      acceptTerms: false as unknown as true,
    },
  });
  const { errors } = form.formState;

  if (!registration) return <Navigate to="/register/start" replace />;

  const documentTypes = config.data?.documentTypes ?? [];

  const pickFile = (typeId: number, file: File | undefined) => {
    setDocumentErrors((e) => ({ ...e, [typeId]: '' }));
    if (!file) return;
    const problem = documentProblem(file);
    if (problem) {
      setDocumentErrors((e) => ({ ...e, [typeId]: t(`errors:${problem}`) }));
      return;
    }
    setDocuments((d) => ({ ...d, [typeId]: { file, expiryDate: d[typeId]?.expiryDate ?? '' } }));
  };

  const documentsValid = (): boolean => {
    const next: Record<number, string> = {};
    for (const type of documentTypes) {
      const picked = documents[type.id];
      if (type.isMandatory && !picked) next[type.id] = t('register.documentRequired');
      else if (picked && type.hasExpiry && !picked.expiryDate)
        next[type.id] = t('register.expiryRequired');
    }
    setDocumentErrors(next);
    return Object.keys(next).length === 0;
  };

  const next = async () => {
    const valid = await form.trigger(STEPS[step]!.fields);
    if (valid) setStep((s) => s + 1);
  };

  const submit = (event: FormEvent) => {
    // Show document problems and field problems in the same pass.
    const docsOk = documentsValid();
    return form.handleSubmit(async (values) => {
      if (!docsOk) return;
      await send(values);
    })(event);
  };

  const send = async (values: z.output<typeof registrationSchema>) => {
    setServerError(null);
    try {
      const res = await auth.submitRegistration(
        { ...values, device: deviceInfo() },
        idempotencyKey.current,
      );
      clearRegistrationToken();
      await startSession(res.tokens, res.principal);
      const picked = Object.entries(documents);
      const failed: string[] = [];
      for (const [index, [typeId, doc]] of picked.entries()) {
        setUploadProgress(t('register.uploading', { current: index + 1, total: picked.length }));
        try {
          await auth.uploadRegistrationDocument(doc.file, Number(typeId), doc.expiryDate || null);
        } catch {
          failed.push(doc.file.name);
        }
      }
      navigate('/application', { replace: true, state: { failedUploads: failed } });
    } catch (error) {
      setServerError(errorText(error));
      setUploadProgress(null);
    }
  };

  const current = STEPS[step]!;
  const isLast = step === STEPS.length - 1;

  return (
    <div>
      <AuthHeading
        title={t('register.title')}
        subtitle={t('register.verifiedAs', {
          mobile: `+91 ${formatIndianMobile(registration.mobile)}`,
        })}
      />

      <ol className="mb-6 flex items-center gap-2" aria-label={t('register.progress')}>
        {STEPS.map((s, i) => (
          <li
            key={s.key}
            className="flex flex-1 items-center gap-2"
            aria-current={i === step ? 'step' : undefined}
          >
            <span
              className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded-full text-caption font-semibold',
                i < step && 'bg-success-soft text-success-text',
                i === step && 'bg-primary text-text-on-primary',
                i > step && 'bg-surface-muted text-text-neutral',
              )}
            >
              {i < step ? <Check className="size-4" aria-hidden /> : i + 1}
            </span>
            <span
              className={cn('truncate text-label', i === step ? 'text-text' : 'text-text-muted')}
            >
              {t(`register.steps.${s.key}`)}
            </span>
          </li>
        ))}
      </ol>

      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          if (isLast) void submit(e);
          else {
            e.preventDefault();
            void next();
          }
        }}
      >
        {serverError ? <FormAlert>{serverError}</FormAlert> : null}

        {current.key === 'business' ? (
          <>
            <FormField label={t('register.firmName')} error={errors.firmName?.message} required>
              <Input autoComplete="organization" {...form.register('firmName')} />
            </FormField>
            <FormField label={t('register.ownerName')} error={errors.ownerName?.message} required>
              <Input autoComplete="name" {...form.register('ownerName')} />
            </FormField>
            <FormField label={t('register.email')} error={errors.email?.message}>
              <Input type="email" autoComplete="email" {...form.register('email', optional)} />
            </FormField>
            <FormField label={t('register.altMobile')} error={errors.altMobile?.message}>
              <Input
                leading="+91"
                type="tel"
                inputMode="numeric"
                {...form.register('altMobile', optional)}
              />
            </FormField>
            <div className="grid gap-5 sm:grid-cols-2">
              <FormField label={t('register.pan')} error={errors.pan?.message}>
                <Input className="uppercase" maxLength={10} {...form.register('pan', optional)} />
              </FormField>
              <FormField label={t('register.gstin')} error={errors.gstin?.message}>
                <Input className="uppercase" maxLength={15} {...form.register('gstin', optional)} />
              </FormField>
            </div>
          </>
        ) : null}

        {current.key === 'address' ? (
          <>
            <FormField
              label={t('register.addressLine1')}
              error={errors.addressLine1?.message}
              required
            >
              <Input autoComplete="address-line1" {...form.register('addressLine1')} />
            </FormField>
            <FormField label={t('register.addressLine2')} error={errors.addressLine2?.message}>
              <Input autoComplete="address-line2" {...form.register('addressLine2', optional)} />
            </FormField>
            <div className="grid gap-5 sm:grid-cols-2">
              <FormField label={t('register.locality')} error={errors.locality?.message}>
                <Input {...form.register('locality', optional)} />
              </FormField>
              <FormField label={t('register.city')} error={errors.city?.message} required>
                <Input autoComplete="address-level2" {...form.register('city')} />
              </FormField>
              <FormField label={t('register.district')} error={errors.district?.message} required>
                <Input {...form.register('district')} />
              </FormField>
              <FormField label={t('register.state')} error={errors.state?.message} required>
                <Input autoComplete="address-level1" {...form.register('state')} />
              </FormField>
              <FormField label={t('register.pincode')} error={errors.pincode?.message} required>
                <Input
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="postal-code"
                  {...form.register('pincode')}
                />
              </FormField>
            </div>
            <FormField
              label={t('register.preferredRoute')}
              helper={t('register.preferredRouteHelper')}
              error={errors.preferredRouteText?.message}
            >
              <Input {...form.register('preferredRouteText', optional)} />
            </FormField>
          </>
        ) : null}

        {current.key === 'documents' ? (
          <>
            <p className="text-sm text-text-muted">{t('register.documentsHint')}</p>
            <ul className="flex flex-col gap-3">
              {documentTypes.map((type) => {
                const picked = documents[type.id];
                const inputId = `doc-${type.id}`;
                return (
                  <li key={type.id} className="rounded-md border border-border bg-surface p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-label text-text">
                          {localized(type.nameEn, type.nameHi, lang)}
                          {type.isMandatory ? (
                            <span className="ml-0.5 text-danger-text" aria-hidden>
                              *
                            </span>
                          ) : null}
                        </p>
                        <p className="truncate text-caption text-text-muted">
                          {picked ? picked.file.name : t('register.noFile')}
                        </p>
                      </div>
                      {picked ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t('register.removeFile', { name: picked.file.name })}
                          onClick={() =>
                            setDocuments((d) => {
                              const copy = { ...d };
                              delete copy[type.id];
                              return copy;
                            })
                          }
                        >
                          <X />
                        </Button>
                      ) : null}
                      <Label
                        htmlFor={inputId}
                        className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border-input px-3 text-primary-text hover:bg-primary-soft"
                      >
                        <FileUp className="size-4" aria-hidden />
                        {picked ? t('register.replaceFile') : t('register.chooseFile')}
                      </Label>
                      <input
                        id={inputId}
                        type="file"
                        className="sr-only"
                        accept={ALLOWED_DOCUMENT_MIME.join(',')}
                        aria-label={localized(type.nameEn, type.nameHi, lang)}
                        onChange={(e) => {
                          pickFile(type.id, e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                    </div>
                    {type.hasExpiry && picked ? (
                      <div className="mt-3 max-w-72">
                        <FormField label={t('register.expiryDate')} required>
                          <DatePicker
                            value={picked.expiryDate}
                            min={businessDateOf(new Date())}
                            onChange={(v) =>
                              setDocuments((d) => ({
                                ...d,
                                [type.id]: { ...picked, expiryDate: v },
                              }))
                            }
                          />
                        </FormField>
                      </div>
                    ) : null}
                    {documentErrors[type.id] ? (
                      <p role="alert" className="mt-2 text-caption text-danger-text">
                        {documentErrors[type.id]}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <div className="flex items-start gap-3">
              <Checkbox
                id="acceptTerms"
                checked={form.watch('acceptTerms') === true}
                onCheckedChange={(v) =>
                  form.setValue('acceptTerms', (v === true) as true, { shouldValidate: true })
                }
                aria-invalid={errors.acceptTerms ? true : undefined}
              />
              <div>
                <Label htmlFor="acceptTerms">{t('register.acceptTerms')}</Label>
                {errors.acceptTerms?.message ? (
                  <p role="alert" className="mt-1 text-caption text-danger-text">
                    {translateValidation(i18n, errors.acceptTerms.message)}
                  </p>
                ) : null}
              </div>
            </div>
          </>
        ) : null}

        {uploadProgress ? (
          <p role="status" className="text-sm text-text-muted">
            {uploadProgress}
          </p>
        ) : null}

        <div className="flex gap-3">
          {step > 0 ? (
            <Button type="button" variant="outline" size="lg" onClick={() => setStep((s) => s - 1)}>
              {t('register.back')}
            </Button>
          ) : null}
          <Button type="submit" size="lg" className="flex-1" loading={form.formState.isSubmitting}>
            {isLast ? t('register.submit') : t('register.next')}
          </Button>
        </div>
      </form>
    </div>
  );
}

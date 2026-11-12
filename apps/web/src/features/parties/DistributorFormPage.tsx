import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TbArrowLeft as ArrowLeft } from 'react-icons/tb';
import { useMemo, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { isApiError } from '@dms/api-client';
import { distributorInputSchema, type Distributor, type DistributorInput } from '@dms/contracts';
import { formatIndianMobile } from '@dms/domain';
import { FormSection, TextField } from '@/components/common/form-fields';
import { ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, Separator, Skeleton } from '@/components/ui/primitives';
import { distributors } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';
import { RoutePicker } from './shared';

const EMPTY: DistributorInput = {
  firmName: '',
  ownerName: '',
  mobile: '',
  altMobile: null,
  email: null,
  gstin: null,
  pan: null,
  addressLine1: '',
  addressLine2: null,
  locality: null,
  city: '',
  district: '',
  state: 'Uttar Pradesh',
  pincode: '',
};

const local = (e164: string | null) => (e164 ? formatIndianMobile(e164) : null);

function toValues(d: Distributor): DistributorInput {
  return {
    firmName: d.firmName,
    ownerName: d.ownerName,
    mobile: local(d.mobile) ?? '',
    altMobile: local(d.altMobile),
    email: d.email,
    gstin: d.gstin,
    // PAN is only ever returned masked; leaving it empty keeps the stored one.
    pan: null,
    addressLine1: d.addressLine1,
    addressLine2: d.addressLine2,
    locality: d.locality,
    city: d.city,
    district: d.district,
    state: d.state,
    pincode: d.pincode,
  };
}

/** Admin creates a distributor (J5, starts ACTIVE) or edits one's details. */
export function DistributorFormPage() {
  const { id } = useParams();
  const editing = id !== undefined;
  const { t } = useTranslation(['parties', 'common']);
  const detail = useQuery({
    queryKey: ['distributors', 'detail', Number(id)],
    queryFn: ({ signal }) => distributors.get(Number(id), signal),
    enabled: editing,
  });
  if (editing && detail.isPending) return <Skeleton className="h-96" />;
  if (editing && (detail.isError || !detail.data))
    return <ErrorState onRetry={() => void detail.refetch()} />;
  const d = detail.data ?? null;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <Button asChild variant="link" size="sm">
          <Link to={d ? `/admin/distributors/${d.id}` : '/admin/distributors'}>
            <ArrowLeft aria-hidden />
            {d ? d.firmName : t('distributors.title')}
          </Link>
        </Button>
      </div>
      <PageHeader
        title={d ? t('distributors.editTitle', { name: d.firmName }) : t('distributors.add')}
        description={d ? t('distributors.editHint') : t('distributors.createHint')}
      />
      <DistributorForm key={d?.id ?? 'new'} distributor={d} />
    </div>
  );
}

function DistributorForm({ distributor }: { distributor: Distributor | null }) {
  const { t } = useTranslation(['parties', 'common', 'errors']);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const idempotencyKey = useMemo(() => crypto.randomUUID(), []);
  const [routeIds, setRouteIds] = useState<number[]>([]);
  const [primary, setPrimary] = useState<number | null>(null);
  const [routeError, setRouteError] = useState<string | undefined>();
  const form = useForm<DistributorInput>({
    resolver: zodResolver(distributorInputSchema),
    defaultValues: distributor ? toValues(distributor) : EMPTY,
  });
  const save = useMutation({
    mutationFn: (v: DistributorInput) =>
      distributor
        ? distributors.update(distributor.id, { ...v, version: distributor.version })
        : distributors.create({ ...v, routeIds, primaryRouteId: primary! }, idempotencyKey),
    onSuccess: (d) => {
      queryClient.setQueryData(['distributors', 'detail', d.id], d);
      void queryClient.invalidateQueries({ queryKey: ['distributors', 'list'] });
      void queryClient.invalidateQueries({ queryKey: ['distributors', 'stats'] });
      toast.success(
        distributor
          ? t('distributors.toast.saved', { name: d.firmName })
          : t('distributors.toast.created', { name: d.firmName, code: d.code }),
      );
      navigate(`/admin/distributors/${d.id}`, { replace: true });
    },
    onError: (e) => {
      if (isApiError(e, 'VERSION_CONFLICT')) {
        toast.error(t('errors:VERSION_CONFLICT'));
        return;
      }
      const routeField = isApiError(e)
        ? e.fieldErrors.find((f) => f.path === 'routeIds' || f.path === 'primaryRouteId')
        : undefined;
      if (routeField) {
        setRouteError(routeField.code);
        return;
      }
      handleFormError(form, e, Object.keys(EMPTY));
    },
  });

  return (
    <Card className="p-4 sm:p-6">
      <FormProvider {...form}>
        <form
          noValidate
          className="flex flex-col gap-8"
          onSubmit={form.handleSubmit((v) => {
            if (!distributor && (routeIds.length === 0 || primary === null)) {
              setRouteError('validation.route.required');
              return;
            }
            save.mutate(v);
          })}
        >
          <FormSection title={t('distributors.sections.business')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField<DistributorInput>
                name="firmName"
                label={t('distributors.fields.firm')}
                required
              />
              <TextField<DistributorInput>
                name="ownerName"
                label={t('distributors.fields.owner')}
                required
              />
              <TextField<DistributorInput>
                name="mobile"
                label={t('distributors.columns.mobile')}
                helper={t('distributors.fields.mobileHelper')}
                inputMode="tel"
                leading="+91"
                required
              />
              <TextField<DistributorInput>
                name="altMobile"
                label={t('distributors.fields.altMobile')}
                inputMode="tel"
                leading="+91"
                optional
              />
              <TextField<DistributorInput>
                name="email"
                type="email"
                label={t('distributors.fields.email')}
                optional
              />
              <TextField<DistributorInput>
                name="gstin"
                label={t('distributors.fields.gstin')}
                className="uppercase"
                autoCapitalize="characters"
                optional
              />
              <TextField<DistributorInput>
                name="pan"
                label={t('distributors.fields.pan')}
                helper={
                  distributor
                    ? t('distributors.fields.panKeep', { masked: distributor.panMasked ?? '—' })
                    : undefined
                }
                autoCapitalize="characters"
                maxLength={10}
                optional
              />
            </div>
          </FormSection>
          <Separator />
          <FormSection title={t('distributors.sections.address')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField<DistributorInput>
                name="addressLine1"
                label={t('distributors.fields.address1')}
                required
              />
              <TextField<DistributorInput>
                name="addressLine2"
                label={t('distributors.fields.address2')}
                optional
              />
              <TextField<DistributorInput>
                name="locality"
                label={t('distributors.fields.locality')}
                optional
              />
              <TextField<DistributorInput>
                name="city"
                label={t('distributors.fields.city')}
                required
              />
              <TextField<DistributorInput>
                name="district"
                label={t('distributors.fields.district')}
                required
              />
              <TextField<DistributorInput>
                name="state"
                label={t('distributors.fields.state')}
                required
              />
              <TextField<DistributorInput>
                name="pincode"
                label={t('distributors.fields.pincode')}
                inputMode="numeric"
                maxLength={6}
                required
              />
            </div>
          </FormSection>
          {!distributor ? (
            <>
              <Separator />
              <RoutePicker
                value={routeIds}
                primary={primary}
                error={routeError}
                onChange={(ids, p) => {
                  setRouteIds(ids);
                  setPrimary(p);
                  setRouteError(undefined);
                }}
              />
            </>
          ) : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button asChild variant="outline">
              <Link
                to={distributor ? `/admin/distributors/${distributor.id}` : '/admin/distributors'}
              >
                {t('common:actions.cancel')}
              </Link>
            </Button>
            <Button type="submit" loading={save.isPending}>
              {distributor ? t('common:actions.save') : t('distributors.createAndActivate')}
            </Button>
          </div>
        </form>
      </FormProvider>
    </Card>
  );
}

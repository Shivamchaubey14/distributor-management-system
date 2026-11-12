import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { TbPlus as Plus, TbTrash as Trash2 } from 'react-icons/tb';
import { useMemo, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  nonDeliveryDateInputSchema,
  type NonDeliveryDate,
  type NonDeliveryDateInput,
} from '@dms/contracts';
import { businessDateOf, weekdayOf } from '@dms/domain';
import { formatBusinessDate, localized } from '@dms/i18n';
import { DataTable } from '@/components/common/data-table';
import { DateText } from '@/components/common/format';
import { ConfirmDialog } from '@/components/common/forms';
import { DateField, SelectField, TextField } from '@/components/common/form-fields';
import { PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/overlays';
import { Badge, Switch, Label } from '@/components/ui/primitives';
import { masters } from '@/lib/api';
import { handleFormError, showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { usePermission } from '@/stores/auth';

const ALL = 'all';

/** Holidays and other non-delivery days, for all or one cycle and route (FR-ADM-06). */
export function HolidaysPage() {
  const { t } = useTranslation(['masters', 'common']);
  const lang = useLanguage();
  const canManage = usePermission('masters.manage');
  const queryClient = useQueryClient();
  const dates = useQuery({
    queryKey: ['masters', 'nonDeliveryDates'],
    queryFn: ({ signal }) => masters.nonDeliveryDates.list(signal),
  });
  const cycles = useQuery({
    queryKey: ['masters', 'deliveryCycles'],
    queryFn: ({ signal }) => masters.deliveryCycles.list(signal),
  });
  const routes = useQuery({
    queryKey: ['masters', 'routes'],
    queryFn: ({ signal }) => masters.routes.list(signal),
  });

  const [showPast, setShowPast] = useState(false);
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<NonDeliveryDate | null>(null);
  const today = businessDateOf(new Date());

  const rows = useMemo(
    () => (dates.data ?? []).filter((d) => showPast || d.date >= today),
    [dates.data, showPast, today],
  );

  const cycleName = (id: number | null) => {
    if (id === null) return t('holidays.allCycles');
    const c = cycles.data?.find((x) => x.id === id);
    return c ? localized(c.nameEn, c.nameHi, lang) : '—';
  };
  const routeName = (id: number | null) => {
    if (id === null) return t('holidays.allRoutes');
    const tr = routes.data?.find((x) => x.id === id);
    return tr ? localized(tr.nameEn, tr.nameHi, lang) : '—';
  };

  const remove = useMutation({
    mutationFn: (row: NonDeliveryDate) => masters.nonDeliveryDates.remove(row.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['masters', 'nonDeliveryDates'] });
      toast.success(t('holidays.removed'));
      setRemoving(null);
    },
    onError: showApiError,
  });

  const columns: ColumnDef<NonDeliveryDate, unknown>[] = [
    {
      id: 'date',
      header: t('holidays.date'),
      cell: ({ row }) => (
        <div className="flex flex-col">
          <DateText value={row.original.date} className="font-semibold" />
          <span className="text-caption text-text-muted">
            {t(`weekdays.long.${weekdayOf(row.original.date)}`)}
          </span>
        </div>
      ),
    },
    {
      id: 'reason',
      header: t('holidays.reason'),
      meta: { wrap: true },
      cell: ({ row }) => localized(row.original.reasonEn, row.original.reasonHi, lang),
    },
    {
      id: 'cycle',
      header: t('holidays.cycle'),
      cell: ({ row }) => cycleName(row.original.deliveryCycleId),
    },
    {
      id: 'route',
      header: t('holidays.route'),
      cell: ({ row }) => routeName(row.original.routeId),
    },
    {
      id: 'when',
      header: t('fields.status'),
      meta: { hideBelow: 'md' },
      cell: ({ row }) =>
        row.original.date < today ? (
          <Badge>{t('holidays.past')}</Badge>
        ) : (
          <Badge tone="warning">{t('holidays.upcoming')}</Badge>
        ),
    },
    ...(canManage
      ? [
          {
            id: 'actions',
            header: () => <span className="sr-only">{t('ui:table.rowActions')}</span>,
            meta: { align: 'right' as const },
            cell: ({ row }: { row: { original: NonDeliveryDate } }) =>
              row.original.date >= today ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('holidays.removeLabel', {
                    date: formatBusinessDate(row.original.date, lang),
                  })}
                  onClick={() => setRemoving(row.original)}
                >
                  <Trash2 />
                </Button>
              ) : null,
          } satisfies ColumnDef<NonDeliveryDate, unknown>,
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('holidays.title')}
        description={t('holidays.description')}
        actions={
          canManage ? (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden />
              {t('holidays.add')}
            </Button>
          ) : null
        }
      />
      <div className="flex items-center gap-3">
        <Switch
          id="show-past"
          checked={showPast}
          onCheckedChange={(v) => {
            setShowPast(v);
            setPage(1);
          }}
        />
        <Label htmlFor="show-past">{t('holidays.showPast')}</Label>
      </div>
      <DataTable
        columns={columns}
        data={rows.slice((page - 1) * 20, page * 20)}
        total={rows.length}
        page={page}
        pageSize={20}
        onPageChange={setPage}
        loading={dates.isPending}
        error={dates.isError}
        onRetry={() => void dates.refetch()}
        getRowId={(r) => String(r.id)}
        emptyTitle={t('holidays.empty')}
        caption={t('holidays.title')}
        renderCard={(r) => (
          <div className="flex flex-col gap-0.5">
            <span className="font-semibold">
              <DateText value={r.date} /> · {localized(r.reasonEn, r.reasonHi, lang)}
            </span>
            <span className="text-caption text-text-muted">
              {cycleName(r.deliveryCycleId)} · {routeName(r.routeId)}
            </span>
          </div>
        )}
      />

      {adding ? (
        <HolidayDialog
          onClose={() => setAdding(false)}
          cycleOptions={(cycles.data ?? [])
            .filter((c) => c.isActive)
            .map((c) => ({ value: String(c.id), label: localized(c.nameEn, c.nameHi, lang) }))}
          routeOptions={(routes.data ?? [])
            .filter((tr) => tr.isActive)
            .map((tr) => ({ value: String(tr.id), label: localized(tr.nameEn, tr.nameHi, lang) }))}
        />
      ) : null}

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={
          removing
            ? t('holidays.removeTitle', { date: formatBusinessDate(removing.date, lang, 'long') })
            : ''
        }
        description={t('holidays.removeBody')}
        confirmLabel={t('common:actions.remove')}
        loading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </div>
  );
}

function HolidayDialog({
  onClose,
  cycleOptions,
  routeOptions,
}: {
  onClose: () => void;
  cycleOptions: { value: string; label: string }[];
  routeOptions: { value: string; label: string }[];
}) {
  const { t } = useTranslation(['masters', 'common']);
  const queryClient = useQueryClient();
  const defaults: NonDeliveryDateInput = {
    date: '',
    deliveryCycleId: null,
    routeId: null,
    reasonEn: '',
    reasonHi: null,
  };
  const form = useForm<NonDeliveryDateInput>({
    resolver: zodResolver(nonDeliveryDateInputSchema),
    defaultValues: defaults,
  });
  const save = useMutation({
    mutationFn: (values: NonDeliveryDateInput) => masters.nonDeliveryDates.create(values),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['masters', 'nonDeliveryDates'] });
      toast.success(t('holidays.added'));
      onClose();
    },
    onError: (error) => handleFormError(form, error, Object.keys(defaults)),
  });
  const toNullableId = (v: string) => (v === ALL ? null : Number(v));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('holidays.add')}</DialogTitle>
          <DialogDescription>{t('holidays.addHint')}</DialogDescription>
        </DialogHeader>
        <FormProvider {...form}>
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={form.handleSubmit((v) => save.mutate(v))}
          >
            <DateField<NonDeliveryDateInput>
              name="date"
              label={t('holidays.date')}
              min={businessDateOf(new Date())}
              className="sm:max-w-72"
              required
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField<NonDeliveryDateInput>
                name="deliveryCycleId"
                label={t('holidays.cycle')}
                options={[{ value: ALL, label: t('holidays.allCycles') }, ...cycleOptions]}
                toValue={toNullableId}
                placeholder={t('holidays.allCycles')}
              />
              <SelectField<NonDeliveryDateInput>
                name="routeId"
                label={t('holidays.route')}
                options={[{ value: ALL, label: t('holidays.allRoutes') }, ...routeOptions]}
                toValue={toNullableId}
                placeholder={t('holidays.allRoutes')}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField<NonDeliveryDateInput>
                name="reasonEn"
                label={t('holidays.reasonEn')}
                required
              />
              <TextField<NonDeliveryDateInput>
                name="reasonHi"
                label={t('holidays.reasonHi')}
                lang="hi"
                optional
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t('common:actions.cancel')}
              </Button>
              <Button type="submit" loading={save.isPending}>
                {t('common:actions.save')}
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

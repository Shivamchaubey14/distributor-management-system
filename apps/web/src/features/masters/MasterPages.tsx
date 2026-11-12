import { Controller, useFormContext } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import {
  categoryInputSchema,
  crateTypeInputSchema,
  deliveryCycleInputSchema,
  documentTypeInputSchema,
  routeInputSchema,
  uomInputSchema,
  type Category,
  type CategoryInput,
  type CrateType,
  type CrateTypeInput,
  type DeliveryCycle,
  type DeliveryCycleInput,
  type DocumentType,
  type DocumentTypeInput,
  type Route,
  type RouteInput,
  type Uom,
  type UomInput,
} from '@dms/contracts';
import { Money, NumberText } from '@/components/common/format';
import { FormField } from '@/components/common/forms';
import {
  MoneyField,
  NumberField,
  SelectField,
  SwitchField,
  TextField,
} from '@/components/common/form-fields';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/primitives';
import { masters } from '@/lib/api';
import { cn } from '@/lib/utils';
import { MasterListPage, type MasterPageConfig } from './MasterListPage';

const common = { isActive: true };

// ---------------------------------------------------------------------------
// Routes (D-07)
// ---------------------------------------------------------------------------

function RouteFields() {
  const { t } = useTranslation('masters');
  return (
    <>
      <TextField<RouteInput> name="depotName" label={t('fields.depot')} optional />
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField<RouteInput> name="city" label={t('fields.city')} optional />
        <TextField<RouteInput> name="district" label={t('fields.district')} optional />
        <TextField<RouteInput> name="state" label={t('fields.state')} optional />
      </div>
      <NumberField<RouteInput>
        name="sortOrder"
        label={t('fields.sortOrder')}
        helper={t('fields.sortOrderHelper')}
        className="sm:max-w-40"
        min={0}
      />
    </>
  );
}

const routes: MasterPageConfig<Route, RouteInput> = {
  key: 'routes',
  resource: masters.routes,
  managePermission: 'masters.manage',
  schema: routeInputSchema,
  defaults: {
    code: '',
    nameEn: '',
    nameHi: null,
    depotName: null,
    city: null,
    district: null,
    state: null,
    sortOrder: 0,
    ...common,
  },
  toValues: (r) => ({
    code: r.code,
    nameEn: r.nameEn,
    nameHi: r.nameHi,
    depotName: r.depotName,
    city: r.city,
    district: r.district,
    state: r.state,
    sortOrder: r.sortOrder,
    isActive: r.isActive,
  }),
  Fields: RouteFields,
  searchText: (r) => [r.depotName, r.city, r.district],
  extraColumns: (t) => [
    { id: 'depot', header: t('fields.depot'), cell: ({ row }) => row.original.depotName ?? '—' },
    {
      id: 'place',
      header: t('fields.cityDistrict'),
      meta: { hideBelow: 'md' },
      cell: ({ row }) =>
        [row.original.city, row.original.district].filter(Boolean).join(', ') || '—',
    },
    {
      id: 'distributors',
      header: t('fields.distributorCount'),
      meta: { hideBelow: 'md', align: 'right' },
      cell: ({ row }) => <NumberText value={row.original.distributorCount ?? 0} />,
    },
  ],
  cardDetail: (r) => [r.depotName, r.city].filter(Boolean).join(' · '),
};

export function RoutesPage() {
  return <MasterListPage config={routes} />;
}

// ---------------------------------------------------------------------------
// Delivery cycles (AM / PM). Cutoffs are placeholders until Q-06 is answered.
// ---------------------------------------------------------------------------

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;

function WeekdayPicker() {
  const { t } = useTranslation('masters');
  const { control } = useFormContext<DeliveryCycleInput>();
  return (
    <Controller
      control={control}
      name="activeWeekdays"
      render={({ field }) => {
        const value = field.value ?? [];
        return (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-label text-text">{t('fields.activeDays')}</legend>
            <div className="flex flex-wrap gap-2">
              {WEEKDAYS.map((day) => {
                const on = value.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      field.onChange(
                        on ? value.filter((d) => d !== day) : [...value, day].sort((a, b) => a - b),
                      )
                    }
                    className={cn(
                      'h-10 min-w-12 rounded-md border px-3 text-label transition-colors',
                      on
                        ? 'border-primary bg-primary-soft text-primary-text'
                        : 'border-border-input bg-surface text-text-muted hover:bg-surface-muted',
                    )}
                  >
                    {t(`weekdays.short.${day}`)}
                  </button>
                );
              })}
            </div>
            <p className="text-caption text-text-muted">{t('fields.activeDaysHelper')}</p>
          </fieldset>
        );
      }}
    />
  );
}

function CutoffTimeField() {
  const { t } = useTranslation('masters');
  const { register, formState } = useFormContext<DeliveryCycleInput>();
  return (
    <FormField label={t('fields.cutoffTime')} error={formState.errors.cutoffTime?.message} required>
      <Input type="time" className="tabular" {...register('cutoffTime')} />
    </FormField>
  );
}

function DeliveryCycleFields() {
  const { t } = useTranslation('masters');
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <CutoffTimeField />
        <SelectField<DeliveryCycleInput>
          name="cutoffDayOffset"
          label={t('fields.cutoffDay')}
          required
          options={[0, -1, -2].map((n) => ({
            value: String(n),
            label: t(`cutoffDay.${-n}`),
          }))}
          toValue={Number}
        />
      </div>
      <WeekdayPicker />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField<DeliveryCycleInput>
          name="deliveryWindowLabel"
          label={t('fields.deliveryWindow')}
          helper={t('fields.deliveryWindowHelper')}
          optional
        />
        <NumberField<DeliveryCycleInput> name="sortOrder" label={t('fields.sortOrder')} min={0} />
      </div>
    </>
  );
}

const deliveryCycles: MasterPageConfig<DeliveryCycle, DeliveryCycleInput> = {
  key: 'deliveryCycles',
  resource: masters.deliveryCycles,
  managePermission: 'masters.manage',
  schema: deliveryCycleInputSchema,
  defaults: {
    code: '',
    nameEn: '',
    nameHi: null,
    cutoffTime: '',
    cutoffDayOffset: -1,
    activeWeekdays: [0, 1, 2, 3, 4, 5, 6],
    deliveryWindowLabel: null,
    sortOrder: 0,
    ...common,
  },
  toValues: (r) => ({
    code: r.code,
    nameEn: r.nameEn,
    nameHi: r.nameHi,
    cutoffTime: r.cutoffTime,
    cutoffDayOffset: r.cutoffDayOffset,
    activeWeekdays: r.activeWeekdays,
    deliveryWindowLabel: r.deliveryWindowLabel,
    sortOrder: r.sortOrder,
    isActive: r.isActive,
  }),
  Fields: DeliveryCycleFields,
  extraColumns: (t) => [
    {
      id: 'cutoff',
      header: t('fields.cutoff'),
      cell: ({ row }) =>
        t('cutoffSummary', {
          time: row.original.cutoffTime,
          day: t(`cutoffDay.${-row.original.cutoffDayOffset}`),
        }),
    },
    {
      id: 'days',
      header: t('fields.activeDays'),
      meta: { hideBelow: 'md', wrap: true },
      cell: ({ row }) => <WeekdaySummary days={row.original.activeWeekdays} />,
    },
    {
      id: 'window',
      header: t('fields.deliveryWindow'),
      meta: { hideBelow: 'lg' },
      cell: ({ row }) => <span className="tabular">{row.original.deliveryWindowLabel ?? '—'}</span>,
    },
  ],
};

function WeekdaySummary({ days }: { days: number[] }) {
  const { t } = useTranslation('masters');
  if (days.length === 7) return <>{t('weekdays.everyDay')}</>;
  if (days.length === 0) return <>{t('weekdays.none')}</>;
  return (
    <>
      {WEEKDAYS.filter((d) => days.includes(d))
        .map((d) => t(`weekdays.short.${d}`))
        .join(', ')}
    </>
  );
}

export function DeliveryCyclesPage() {
  return <MasterListPage config={deliveryCycles} />;
}

// ---------------------------------------------------------------------------
// Units of measure
// ---------------------------------------------------------------------------

const uom: MasterPageConfig<Uom, UomInput> = {
  key: 'uom',
  resource: masters.uom,
  managePermission: 'masters.manage',
  schema: uomInputSchema,
  defaults: { code: '', nameEn: '', nameHi: null, ...common },
  toValues: (r) => ({ code: r.code, nameEn: r.nameEn, nameHi: r.nameHi, isActive: r.isActive }),
};

export function UomPage() {
  return <MasterListPage config={uom} />;
}

// ---------------------------------------------------------------------------
// Crate types (D-08)
// ---------------------------------------------------------------------------

function ColourField() {
  const { t } = useTranslation('masters');
  const { control, formState } = useFormContext<CrateTypeInput>();
  return (
    <Controller
      control={control}
      name="colourHex"
      render={({ field }) => (
        <FormField
          label={t('fields.colour')}
          helper={t('fields.colourHelper')}
          error={formState.errors.colourHex?.message}
        >
          <Input
            value={field.value ?? ''}
            onChange={(e) =>
              field.onChange(e.target.value.trim() === '' ? null : e.target.value.trim())
            }
            onBlur={field.onBlur}
            placeholder="#2478C8"
            className="uppercase tabular"
            trailing={
              <input
                type="color"
                aria-label={t('fields.colourPicker')}
                value={/^#[0-9A-Fa-f]{6}$/.test(field.value ?? '') ? field.value! : '#2478C8'}
                onChange={(e) => field.onChange(e.target.value.toUpperCase())}
                className="size-9 cursor-pointer rounded-sm border-0 bg-transparent p-1"
              />
            }
          />
        </FormField>
      )}
    />
  );
}

function CrateTypeFields() {
  const { t } = useTranslation('masters');
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <ColourField />
      <NumberField<CrateTypeInput>
        name="capacityUnits"
        label={t('fields.capacity')}
        helper={t('fields.capacityHelper')}
        optional
        min={1}
      />
      <MoneyField<CrateTypeInput>
        name="depositValue"
        label={t('fields.deposit')}
        helper={t('fields.depositHelper')}
        optional
      />
    </div>
  );
}

const crateTypes: MasterPageConfig<CrateType, CrateTypeInput> = {
  key: 'crateTypes',
  resource: masters.crateTypes,
  managePermission: 'masters.manage',
  schema: crateTypeInputSchema,
  defaults: {
    code: '',
    nameEn: '',
    nameHi: null,
    colourHex: null,
    capacityUnits: null,
    depositValue: null,
    ...common,
  },
  toValues: (r) => ({
    code: r.code,
    nameEn: r.nameEn,
    nameHi: r.nameHi,
    colourHex: r.colourHex,
    capacityUnits: r.capacityUnits,
    depositValue: r.depositValue,
    isActive: r.isActive,
  }),
  Fields: CrateTypeFields,
  extraColumns: (t) => [
    {
      id: 'colour',
      header: t('fields.colour'),
      cell: ({ row }) =>
        row.original.colourHex ? (
          <span className="inline-flex items-center gap-2 tabular">
            <span
              className="size-4 rounded-full border border-border"
              style={{ backgroundColor: row.original.colourHex }}
              aria-hidden
            />
            {row.original.colourHex}
          </span>
        ) : (
          '—'
        ),
    },
    {
      id: 'capacity',
      header: t('fields.capacity'),
      meta: { align: 'right' },
      cell: ({ row }) =>
        row.original.capacityUnits ? <NumberText value={row.original.capacityUnits} /> : '—',
    },
    {
      id: 'deposit',
      header: t('fields.deposit'),
      meta: { align: 'right', hideBelow: 'md' },
      cell: ({ row }) =>
        row.original.depositValue ? <Money value={row.original.depositValue} /> : '—',
    },
  ],
};

export function CrateTypesPage() {
  return <MasterListPage config={crateTypes} />;
}

// ---------------------------------------------------------------------------
// Document types (Q-13)
// ---------------------------------------------------------------------------

function DocumentTypeFields() {
  const { t } = useTranslation('masters');
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <SwitchField<DocumentTypeInput>
        name="isMandatory"
        label={t('fields.mandatory')}
        helper={t('fields.mandatoryHelper')}
      />
      <SwitchField<DocumentTypeInput>
        name="hasExpiry"
        label={t('fields.hasExpiry')}
        helper={t('fields.hasExpiryHelper')}
      />
    </div>
  );
}

const documentTypes: MasterPageConfig<DocumentType, DocumentTypeInput> = {
  key: 'documentTypes',
  resource: masters.documentTypes,
  managePermission: 'masters.manage',
  schema: documentTypeInputSchema,
  defaults: {
    code: '',
    nameEn: '',
    nameHi: null,
    isMandatory: false,
    hasExpiry: false,
    ...common,
  },
  toValues: (r) => ({
    code: r.code,
    nameEn: r.nameEn,
    nameHi: r.nameHi,
    isMandatory: r.isMandatory,
    hasExpiry: r.hasExpiry,
    isActive: r.isActive,
  }),
  Fields: DocumentTypeFields,
  extraColumns: (t) => [
    {
      id: 'mandatory',
      header: t('fields.requirement'),
      cell: ({ row }) =>
        row.original.isMandatory ? (
          <Badge tone="info">{t('fields.mandatoryShort')}</Badge>
        ) : (
          <Badge>{t('fields.optionalShort')}</Badge>
        ),
    },
    {
      id: 'expiry',
      header: t('fields.hasExpiry'),
      cell: ({ row }) => (row.original.hasExpiry ? t('yes') : t('no')),
    },
  ],
};

export function DocumentTypesPage() {
  return <MasterListPage config={documentTypes} />;
}

// ---------------------------------------------------------------------------
// Product categories (FR-ADM-04)
// ---------------------------------------------------------------------------

function CategoryFields() {
  const { t } = useTranslation('masters');
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField<CategoryInput>
        name="iconKey"
        label={t('fields.iconKey')}
        helper={t('fields.iconKeyHelper')}
        optional
      />
      <NumberField<CategoryInput>
        name="sortOrder"
        label={t('fields.sortOrder')}
        helper={t('fields.categorySortHelper')}
        min={0}
      />
    </div>
  );
}

const categories: MasterPageConfig<Category, CategoryInput> = {
  key: 'categories',
  resource: masters.categories,
  managePermission: 'categories.manage',
  schema: categoryInputSchema,
  defaults: { code: '', nameEn: '', nameHi: null, iconKey: null, sortOrder: 0, ...common },
  toValues: (r) => ({
    code: r.code,
    nameEn: r.nameEn,
    nameHi: r.nameHi,
    iconKey: r.iconKey,
    sortOrder: r.sortOrder,
    isActive: r.isActive,
  }),
  Fields: CategoryFields,
  extraColumns: (t) => [
    {
      id: 'order',
      header: t('fields.sortOrder'),
      meta: { align: 'right', hideBelow: 'md' },
      cell: ({ row }) => <NumberText value={row.original.sortOrder} />,
    },
    {
      id: 'products',
      header: t('fields.products'),
      meta: { align: 'right' },
      cell: ({ row }) => <NumberText value={row.original.productCount ?? 0} />,
    },
  ],
};

export function CategoriesPage() {
  return <MasterListPage config={categories} />;
}

/**
 * Form controls bound to the surrounding react-hook-form context. Each one
 * wraps FormField, so labels, required marks and translated validation
 * messages behave the same on every admin form.
 */
import type { ReactNode } from 'react';
import { Controller, useFormContext, type FieldValues, type Path } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Input, Textarea, type InputProps } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';
import { Label, Switch } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import { DatePicker } from './date-picker';
import { SearchSelect } from './search-select';
import { FormField } from './forms';

/** Reads a (possibly nested) field error message: "validation.required" etc. */
function useFieldError(name: string): { error?: string; params?: Record<string, unknown> } {
  const {
    formState: { errors },
  } = useFormContext();
  let node: unknown = errors;
  for (const part of name.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  const err = node as { message?: string; params?: Record<string, unknown> } | undefined;
  return { error: err?.message || undefined, params: err?.params };
}

interface BaseProps<T extends FieldValues> {
  name: Path<T>;
  label: string;
  helper?: string;
  required?: boolean;
  className?: string;
}

/** Empty text becomes null so optional fields stay optional. */
const emptyToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);

export function TextField<T extends FieldValues>({
  name,
  label,
  helper,
  required,
  className,
  optional,
  ...input
}: BaseProps<T> & Omit<InputProps, 'name'> & { optional?: boolean }) {
  const { register } = useFormContext<T>();
  const { error, params } = useFieldError(name);
  return (
    <FormField
      label={label}
      helper={helper}
      error={error}
      errorParams={params}
      required={required}
      className={className}
    >
      <Input {...input} {...register(name, optional ? { setValueAs: emptyToNull } : {})} />
    </FormField>
  );
}

export function TextAreaField<T extends FieldValues>({
  name,
  label,
  helper,
  required,
  className,
  rows = 3,
}: BaseProps<T> & { rows?: number }) {
  const { register } = useFormContext<T>();
  const { error, params } = useFieldError(name);
  return (
    <FormField
      label={label}
      helper={helper}
      error={error}
      errorParams={params}
      required={required}
      className={className}
    >
      <Textarea rows={rows} {...register(name, { setValueAs: emptyToNull })} />
    </FormField>
  );
}

/** Whole-number input. Empty is null when `optional`, otherwise NaN (fails validation). */
export function NumberField<T extends FieldValues>({
  name,
  label,
  helper,
  required,
  className,
  optional,
  min,
  step = 1,
}: BaseProps<T> & { optional?: boolean; min?: number; step?: number }) {
  const { register } = useFormContext<T>();
  const { error, params } = useFieldError(name);
  return (
    <FormField
      label={label}
      helper={helper}
      error={error}
      errorParams={params}
      required={required}
      className={className}
    >
      <Input
        type="number"
        inputMode={step < 1 ? 'decimal' : 'numeric'}
        min={min}
        step={step}
        className="tabular"
        {...register(name, {
          setValueAs: (v: unknown) =>
            v === '' || v === null || v === undefined ? (optional ? null : Number.NaN) : Number(v),
        })}
      />
    </FormField>
  );
}

/** Rupee amount; stored as the API's two-decimal string ("1080.00"). */
export function MoneyField<T extends FieldValues>({
  name,
  label,
  helper,
  required,
  className,
  optional,
}: BaseProps<T> & { optional?: boolean }) {
  const { register } = useFormContext<T>();
  const { error, params } = useFieldError(name);
  return (
    <FormField
      label={label}
      helper={helper}
      error={error}
      errorParams={params}
      required={required}
      className={className}
    >
      <Input
        inputMode="decimal"
        leading="₹"
        className="tabular"
        {...register(name, {
          setValueAs: (v: unknown) => {
            const text = String(v ?? '').trim();
            if (text === '') return optional ? null : '';
            return /^\d+(\.\d{0,2})?$/.test(text) ? Number(text).toFixed(2) : text;
          },
        })}
      />
    </FormField>
  );
}

export function SwitchField<T extends FieldValues>({
  name,
  label,
  helper,
  className,
}: BaseProps<T>) {
  const { control } = useFormContext<T>();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <div
          className={cn(
            'flex items-start justify-between gap-4 rounded-md border border-border p-3',
            className,
          )}
        >
          <div className="flex flex-col gap-0.5">
            <Label htmlFor={`switch-${name}`}>{label}</Label>
            {helper ? <span className="text-caption text-text-muted">{helper}</span> : null}
          </div>
          <Switch
            id={`switch-${name}`}
            checked={!!field.value}
            onCheckedChange={field.onChange}
            onBlur={field.onBlur}
          />
        </div>
      )}
    />
  );
}

/** Lists longer than this get a search box. */
const SEARCH_FROM = 7;

export interface Option {
  value: string;
  label: string;
}

/**
 * Select bound to a numeric id or string field. `toValue` converts the
 * option string back to the form value (ids are numbers; "" means none).
 */
export function SelectField<T extends FieldValues>({
  name,
  label,
  helper,
  required,
  className,
  options,
  placeholder,
  toValue = (v) => v,
}: BaseProps<T> & {
  options: Option[];
  placeholder?: string;
  toValue?: (value: string) => unknown;
}) {
  const { control } = useFormContext<T>();
  const { error, params } = useFieldError(name);
  const { t } = useTranslation('masters');
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <FormField
          label={label}
          helper={helper}
          error={error}
          errorParams={params}
          required={required}
          className={className}
        >
          {options.length > SEARCH_FROM ? (
            <SearchSelect
              ref={field.ref}
              value={field.value === null || field.value === undefined ? '' : String(field.value)}
              onChange={(v) => field.onChange(toValue(v))}
              options={options}
              placeholder={placeholder ?? t('form.choose')}
            />
          ) : (
            <SelectBox
              value={field.value === null || field.value === undefined ? '' : String(field.value)}
              onChange={(v) => field.onChange(toValue(v))}
              options={options}
              placeholder={placeholder ?? t('form.choose')}
            />
          )}
        </FormField>
      )}
    />
  );
}

/** Radix Select that forwards FormField's id and aria props to its trigger. */
function SelectBox({
  value,
  onChange,
  options,
  placeholder,
  ...aria
}: {
  value: string;
  onChange: (value: string) => void;
  options: Option[];
  placeholder: string;
}) {
  return (
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger {...aria}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Business date ("YYYY-MM-DD") chosen from the calendar picker. */
export function DateField<T extends FieldValues>({
  name,
  label,
  helper,
  required,
  className,
  min,
  max,
}: BaseProps<T> & { min?: string; max?: string }) {
  const { control } = useFormContext<T>();
  const { error, params } = useFieldError(name);
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <FormField
          label={label}
          helper={helper}
          error={error}
          errorParams={params}
          required={required}
          className={className}
        >
          <DatePicker
            ref={field.ref}
            value={(field.value as string | null) ?? ''}
            onChange={(v) => {
              field.onChange(v);
              field.onBlur();
            }}
            min={min}
            max={max}
          />
        </FormField>
      )}
    />
  );
}

export const toId = (v: string): number | null => (v === '' || v === 'none' ? null : Number(v));

/** English (required) and Hindi (optional) name side by side. */
export function BilingualNameFields<T extends FieldValues>({
  en = 'nameEn' as Path<T>,
  hi = 'nameHi' as Path<T>,
  labelEn,
  labelHi,
}: {
  en?: Path<T>;
  hi?: Path<T>;
  labelEn?: string;
  labelHi?: string;
}) {
  const { t } = useTranslation('masters');
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField<T> name={en} label={labelEn ?? t('fields.nameEn')} required />
      <TextField<T>
        name={hi}
        label={labelHi ?? t('fields.nameHi')}
        helper={t('fields.nameHiHelper')}
        lang="hi"
        optional
      />
    </div>
  );
}

export function FormSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-subheading text-text">{title}</h2>
        {description ? <p className="text-sm text-text-muted">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

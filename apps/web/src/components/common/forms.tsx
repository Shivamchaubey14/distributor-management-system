import { TbSearch as Search, TbX as X } from 'react-icons/tb';
import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { translateValidation } from '@dms/i18n';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@/components/ui/overlays';
import { Label } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';

/**
 * Label + control + helper/error. `error` is a validation key from the shared
 * schemas ("validation.mobile") and is translated here, so forms never show
 * raw English.
 */
export function FormField({
  label,
  helper,
  error,
  errorParams,
  required,
  children,
  className,
}: {
  label: string;
  helper?: string;
  error?: string;
  errorParams?: Record<string, unknown>;
  required?: boolean;
  children: ReactElement<Record<string, unknown>>;
  className?: string;
}) {
  const { t, i18n } = useTranslation('ui');
  const id = useId();
  const messageId = `${id}-message`;
  const message = error ? translateValidation(i18n, error, errorParams) : helper;
  const control = isValidElement(children)
    ? cloneElement(children, {
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': message ? messageId : undefined,
        'aria-required': required || undefined,
      })
    : children;

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={id}>
        {label}
        {required ? (
          <span className="ml-0.5 text-danger-text" aria-hidden title={t('required')}>
            *
          </span>
        ) : null}
      </Label>
      {control}
      {message ? (
        <p
          id={messageId}
          className={cn('text-caption', error ? 'text-danger-text' : 'text-text-muted')}
          role={error ? 'alert' : undefined}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}

export interface FilterChip {
  key: string;
  label: string;
}

/** Search box with debounce, active-filter chips and "Clear all". */
export function FilterBar({
  search,
  onSearch,
  placeholder,
  chips = [],
  onRemoveChip,
  onClearAll,
  children,
  debounceMs = 300,
  singleRow,
}: {
  search: string;
  onSearch: (value: string) => void;
  placeholder?: string;
  chips?: FilterChip[];
  onRemoveChip?: (key: string) => void;
  onClearAll?: () => void;
  /** Extra filter controls (selects, date pickers). */
  children?: ReactNode;
  debounceMs?: number;
  /** On wide screens (1280 px+) keep search and every filter on one line; the search shrinks. */
  singleRow?: boolean;
}) {
  const { t } = useTranslation(['ui', 'common']);
  const [value, setValue] = useState(search);

  useEffect(() => setValue(search), [search]);
  useEffect(() => {
    if (value === search) return;
    const timer = setTimeout(() => onSearch(value), debounceMs);
    return () => clearTimeout(timer);
  }, [value, search, onSearch, debounceMs]);

  return (
    <div className="flex flex-col gap-3">
      <div className={cn('flex flex-wrap items-center gap-2', singleRow && 'xl:flex-nowrap')}>
        <div
          className={cn(
            'relative min-w-56 flex-1',
            singleRow && 'xl:min-w-[6.5rem] xl:max-w-64 xl:flex-[1_1_8rem]',
          )}
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted" />
          <Input
            type="search"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={placeholder ?? t('filter.searchPlaceholder')}
            aria-label={placeholder ?? t('common:actions.search')}
            className="pl-9"
          />
        </div>
        {children}
      </div>
      {chips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2" aria-label={t('filter.activeFilters')}>
          {chips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex items-center gap-1 rounded-full bg-primary-soft py-1 pl-3 pr-1 text-label text-primary-text"
            >
              {chip.label}
              <button
                type="button"
                className="rounded-full p-1 hover:bg-primary-soft-hover"
                aria-label={t('filter.removeFilter', { name: chip.label })}
                onClick={() => onRemoveChip?.(chip.key)}
              >
                <X className="size-3.5" />
              </button>
            </span>
          ))}
          {onClearAll ? (
            <Button variant="link" size="sm" onClick={onClearAll}>
              {t('common:actions.clearAll')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Confirmation for destructive actions. The title names the object
 * ("Cancel order AM250902-000123?").
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  destructive = true,
  loading,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  destructive?: boolean;
  loading?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <AlertDialogCancel asChild>
            <Button variant="outline">{cancelLabel ?? t('actions.cancel')}</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button
              variant={destructive ? 'destructive' : 'primary'}
              loading={loading}
              onClick={(e) => {
                e.preventDefault();
                onConfirm();
              }}
            >
              {confirmLabel}
            </Button>
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

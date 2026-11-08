/**
 * A dropdown with a search box, for lists that get long (distributors,
 * products, routes). Same look as the Select trigger in both variants;
 * keyboard: type to filter, arrows to move, Enter to pick, Escape to close.
 */
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { TbCheck as Check, TbChevronDown as ChevronDown, TbSearch as Search } from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { forwardRef, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

export interface SearchOption {
  value: string;
  label: string;
  /** Secondary text shown under the label and matched by the search (e.g. a code). */
  hint?: string;
}

export interface SearchSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SearchOption[];
  placeholder?: string;
  variant?: 'default' | 'tinted';
  icon?: IconType;
  disabled?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  'aria-required'?: boolean;
}

export const SearchSelect = forwardRef<HTMLButtonElement, SearchSelectProps>(function SearchSelect(
  {
    value,
    onChange,
    options,
    placeholder,
    variant = 'default',
    icon: Icon,
    disabled,
    className,
    ...aria
  },
  ref,
) {
  const { t } = useTranslation('ui');
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const selected = options.find((o) => o.value === value);
  const tinted = variant === 'tinted';

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(needle) || (o.hint ?? '').toLowerCase().includes(needle),
    );
  }, [options, q]);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active, shown]);

  const pick = (o: SearchOption) => {
    onChange(o.value);
    setOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(shown.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const o = shown[active];
      if (o) pick(o);
    }
  };

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild disabled={disabled}>
        <button
          ref={ref}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          {...aria}
          className={cn(
            'flex h-11 w-full items-center justify-between gap-2 text-left text-sm focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-danger-text',
            tinted
              ? 'rounded-lg border border-primary/25 bg-gradient-to-br from-primary-soft to-surface font-semibold text-primary-text shadow-sm transition-colors hover:border-primary/50'
              : 'rounded-sm border border-border-input bg-surface text-text',
            tinted && Icon ? 'pl-1.5 pr-3' : 'px-3',
            className,
          )}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {Icon ? (
              <span
                className={cn(
                  'flex shrink-0 items-center justify-center',
                  tinted
                    ? 'size-8 rounded-md bg-gradient-to-br from-primary-accent to-primary text-text-on-primary shadow-sm'
                    : 'text-text-muted',
                )}
                aria-hidden
              >
                <Icon className="size-4" />
              </span>
            ) : null}
            <span className={cn('truncate', !selected && 'font-normal text-text-muted')}>
              {selected?.label ?? placeholder ?? t('combobox.choose')}
            </span>
          </span>
          <ChevronDown
            className={cn('size-4 shrink-0', tinted ? 'text-primary' : 'text-text-muted')}
            aria-hidden
          />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-50 flex max-h-[min(24rem,var(--radix-popover-content-available-height))] w-[max(var(--radix-popover-trigger-width),16rem)] flex-col overflow-hidden rounded-xl border border-primary/20 bg-gradient-to-b from-primary-soft/70 to-surface to-30% shadow-lg"
        >
          <div className="relative border-b border-primary/15 p-2">
            <Search
              className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-primary"
              aria-hidden
            />
            <input
              autoFocus
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              placeholder={t('combobox.search')}
              aria-label={t('combobox.search')}
              aria-controls={listId}
              aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
              className="h-10 w-full rounded-lg border border-primary/20 bg-surface pl-9 pr-3 text-sm text-text placeholder:text-text-muted focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25"
            />
          </div>
          <ul
            ref={list}
            id={listId}
            role="listbox"
            aria-label={aria['aria-label']}
            className="flex-1 overflow-y-auto p-1.5"
          >
            {shown.length === 0 ? (
              <li className="px-3 py-6 text-center text-sm text-text-muted">
                {t('combobox.empty')}
              </li>
            ) : (
              shown.map((o, i) => {
                const isSelected = o.value === value;
                return (
                  <li
                    key={o.value}
                    id={`${listId}-${i}`}
                    data-index={i}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(o)}
                    className={cn(
                      'relative flex cursor-pointer items-center gap-2 rounded-lg py-2 pl-3 pr-8 text-sm',
                      i === active ? 'bg-primary-soft text-primary-text' : 'text-text',
                      isSelected && 'font-semibold text-primary-text',
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{o.label}</span>
                      {o.hint ? (
                        <span className="block truncate text-caption font-normal text-text-muted">
                          {o.hint}
                        </span>
                      ) : null}
                    </span>
                    {isSelected ? (
                      <Check className="absolute right-2.5 size-4 text-primary" aria-hidden />
                    ) : null}
                  </li>
                );
              })
            )}
          </ul>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
});

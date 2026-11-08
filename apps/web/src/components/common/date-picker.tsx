/**
 * Calendar date picker for business dates ("YYYY-MM-DD"), replacing the
 * browser's native date box so it looks the same everywhere and follows the
 * app language. Dates are handled as UTC calendar days, so the user's time
 * zone can never shift them.
 */
import * as PopoverPrimitive from '@radix-ui/react-popover';
import {
  TbCalendar as CalendarDays,
  TbChevronDown as ChevronDown,
  TbChevronLeft as ChevronLeft,
  TbChevronRight as ChevronRight,
} from 'react-icons/tb';
import { forwardRef, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { addDays, businessDateOf } from '@dms/domain';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type Variant = 'default' | 'tinted';

export interface DatePickerProps {
  value: string;
  onChange: (value: string) => void;
  /** Earliest selectable date, inclusive. */
  min?: string;
  /** Latest selectable date, inclusive. */
  max?: string;
  placeholder?: string;
  /** Small label shown inside the box (for filter rows without a field label). */
  label?: string;
  disabled?: boolean;
  /** "tinted" matches the coloured filter controls; "default" matches form inputs. */
  variant?: Variant;
  className?: string;
  id?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  'aria-required'?: boolean;
  'aria-label'?: string;
}

const toUtc = (date: string) => new Date(`${date}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const monthStart = (date: string) => `${date.slice(0, 7)}-01`;

function shiftMonth(first: string, delta: number): string {
  const d = toUtc(first);
  d.setUTCMonth(d.getUTCMonth() + delta);
  return iso(d);
}

function locale(lang: string) {
  return lang === 'hi' ? 'hi-IN' : 'en-IN';
}

/** "Fri, 20 Nov 2026": assembled from parts so no locale adds a comma before the year. */
function triggerText(format: Intl.DateTimeFormat, date: string): string {
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    format.formatToParts(toUtc(date)).find((p) => p.type === type)?.value ?? '';
  return `${part('weekday')}, ${part('day')} ${part('month')} ${part('year')}`;
}

/** Six weeks of days starting on the Sunday on or before the 1st. */
function monthGrid(first: string): string[] {
  const start = addDays(first, -toUtc(first).getUTCDay());
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export const DatePicker = forwardRef<HTMLButtonElement, DatePickerProps>(function DatePicker(
  {
    value,
    onChange,
    min,
    max,
    placeholder,
    label,
    disabled,
    variant = 'default',
    className,
    ...aria
  },
  ref,
) {
  const { t } = useTranslation('ui');
  const lang = useLanguage();
  const today = businessDateOf(new Date());
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(monthStart(value || today));
  const [focused, setFocused] = useState(value || today);
  const grid = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const start = value || (min && min > today ? min : today);
    setMonth(monthStart(start));
    setFocused(start);
  }, [open, value, min, today]);

  // Keep keyboard focus on the focused day while the calendar is open.
  useEffect(() => {
    if (!open) return;
    const button = grid.current?.querySelector<HTMLButtonElement>(`[data-date="${focused}"]`);
    button?.focus();
  }, [open, focused, month]);

  const fmt = useMemo(() => {
    const l = locale(lang);
    return {
      trigger: new Intl.DateTimeFormat(l, {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }),
      title: new Intl.DateTimeFormat(l, { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      weekday: new Intl.DateTimeFormat(l, { weekday: 'narrow', timeZone: 'UTC' }),
      weekdayLong: new Intl.DateTimeFormat(l, { weekday: 'long', timeZone: 'UTC' }),
      full: new Intl.DateTimeFormat(l, { dateStyle: 'full', timeZone: 'UTC' }),
      day: new Intl.NumberFormat(l),
    };
  }, [lang]);

  const allowed = (d: string) => (!min || d >= min) && (!max || d <= max);
  const days = monthGrid(month);
  const prevAllowed = !min || shiftMonth(month, -1) >= monthStart(min);
  const nextAllowed = !max || shiftMonth(month, 1) <= max;

  const pick = (d: string) => {
    if (!allowed(d)) return;
    onChange(d);
    setOpen(false);
  };

  const move = (d: string) => {
    setFocused(d);
    if (monthStart(d) !== month) setMonth(monthStart(d));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const step: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    if (e.key in step) {
      e.preventDefault();
      move(addDays(focused, step[e.key]!));
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault();
      const target = toUtc(focused);
      target.setUTCMonth(target.getUTCMonth() + (e.key === 'PageUp' ? -1 : 1));
      move(iso(target));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const dow = toUtc(focused).getUTCDay();
      move(addDays(focused, e.key === 'Home' ? -dow : 6 - dow));
    }
  };

  const quick = [
    { label: t('datePicker.today'), date: today },
    { label: t('datePicker.tomorrow'), date: addDays(today, 1) },
  ].filter((q) => allowed(q.date));

  const tinted = variant === 'tinted';

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild disabled={disabled}>
        <button
          ref={ref}
          type="button"
          {...aria}
          aria-haspopup="dialog"
          className={cn(
            'flex h-11 w-full items-center gap-2.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25 disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-danger-text',
            tinted
              ? 'rounded-lg border border-primary/25 bg-gradient-to-br from-primary-soft to-surface pl-1.5 pr-3 font-semibold text-primary-text shadow-sm hover:border-primary/50 focus-visible:border-primary'
              : 'rounded-sm border border-border-input bg-surface px-3 text-text focus-visible:border-primary',
            className,
          )}
        >
          <span
            className={cn(
              'flex shrink-0 items-center justify-center',
              tinted
                ? 'size-8 rounded-md bg-gradient-to-br from-primary-accent to-primary text-text-on-primary shadow-sm'
                : 'text-text-muted',
            )}
            aria-hidden
          >
            <CalendarDays className="size-4" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            {label ? (
              <span className="truncate text-[0.6875rem] font-semibold uppercase tracking-wide text-text-muted">
                {label}
              </span>
            ) : null}
            <span className={cn('truncate', !value && 'font-normal text-text-muted')}>
              {value ? triggerText(fmt.trigger, value) : (placeholder ?? t('datePicker.choose'))}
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
          className="z-50 w-[19.5rem] overflow-hidden rounded-xl border border-primary/20 bg-surface shadow-lg focus:outline-none"
          aria-label={t('datePicker.dialog')}
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <div className="flex items-center justify-between bg-gradient-to-r from-primary to-primary-accent px-2 py-2 text-text-on-primary">
            <button
              type="button"
              onClick={() => move(shiftMonth(month, -1))}
              disabled={!prevAllowed}
              className="flex size-9 items-center justify-center rounded-full hover:bg-white/15 disabled:opacity-40 focus-visible:outline-white"
              aria-label={t('datePicker.previousMonth')}
            >
              <ChevronLeft className="size-5" />
            </button>
            <p className="font-display text-base font-semibold" aria-live="polite">
              {fmt.title.format(toUtc(month))}
            </p>
            <button
              type="button"
              onClick={() => move(shiftMonth(month, 1))}
              disabled={!nextAllowed}
              className="flex size-9 items-center justify-center rounded-full hover:bg-white/15 disabled:opacity-40 focus-visible:outline-white"
              aria-label={t('datePicker.nextMonth')}
            >
              <ChevronRight className="size-5" />
            </button>
          </div>

          <div className="p-3">
            <div className="mb-1 grid grid-cols-7 text-center" aria-hidden>
              {days.slice(0, 7).map((d) => (
                <span key={d} className="py-1 text-caption font-semibold text-text-muted">
                  {fmt.weekday.format(toUtc(d))}
                </span>
              ))}
            </div>
            <div
              ref={grid}
              role="grid"
              aria-label={fmt.title.format(toUtc(month))}
              className="grid grid-cols-7 gap-1"
              onKeyDown={onKeyDown}
            >
              {days.map((d) => {
                const inMonth = d.slice(0, 7) === month.slice(0, 7);
                const selected = d === value;
                const isToday = d === today;
                const ok = allowed(d);
                return (
                  <button
                    key={d}
                    type="button"
                    role="gridcell"
                    data-date={d}
                    tabIndex={d === focused ? 0 : -1}
                    aria-selected={selected}
                    aria-disabled={!ok || undefined}
                    aria-current={isToday ? 'date' : undefined}
                    aria-label={fmt.full.format(toUtc(d))}
                    onClick={() => pick(d)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        pick(d);
                      }
                    }}
                    className={cn(
                      'flex h-9 items-center justify-center rounded-lg text-sm tabular transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                      !inMonth && 'text-text-disabled',
                      inMonth && ok && !selected && 'text-text hover:bg-primary-soft',
                      selected &&
                        'bg-gradient-to-br from-primary-accent to-primary font-semibold text-text-on-primary shadow-sm',
                      isToday &&
                        !selected &&
                        'font-semibold text-primary-text ring-1 ring-primary/40',
                      !ok &&
                        'cursor-not-allowed text-text-disabled line-through decoration-text-disabled/60',
                    )}
                  >
                    {fmt.day.format(Number(d.slice(8)))}
                  </button>
                );
              })}
            </div>
          </div>

          {quick.length > 0 ? (
            <div className="flex gap-2 border-t border-border bg-gradient-to-r from-primary-soft to-fresh-soft px-3 py-2.5">
              {quick.map((q) => (
                <button
                  key={q.date}
                  type="button"
                  onClick={() => pick(q.date)}
                  className={cn(
                    'rounded-full px-3 py-1.5 text-label font-semibold transition-colors',
                    q.date === value
                      ? 'bg-primary text-text-on-primary'
                      : 'bg-surface text-primary-text shadow-sm ring-1 ring-primary/20 hover:ring-primary/50',
                  )}
                >
                  {q.label}
                  <span className="sr-only">, {fmt.weekdayLong.format(toUtc(q.date))}</span>
                </button>
              ))}
            </div>
          ) : null}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
});

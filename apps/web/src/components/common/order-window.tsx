/**
 * The ordering window, live (DEC-057): one morning delivery, ordering open
 * from midnight until 15:30 the day before. While open, a ticking HH:MM:SS
 * countdown to the close with a bar of the window used up (urgent in the last
 * 30 minutes); when closed, when the next window opens and the countdown to
 * it. A window the dairy kept open for this distributor says so.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  TbAlarm as Alarm,
  TbClockHour3 as Clock,
  TbLock as Lock,
  TbLockOpen as LockOpen,
} from 'react-icons/tb';
import type { OrderWindowInfo } from '@dms/contracts';
import { formatBusinessDate, formatClock, formatTime } from '@dms/i18n';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const URGENT_MS = 30 * 60_000;

/** The current time, ticking every `ms` (every second for a live clock). */
export function useTicker(ms = 1000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

/** Where `now` is in the window: the state the server sent may be seconds old. */
export function liveState(w: OrderWindowInfo, now: Date): 'NOT_YET_OPEN' | 'OPEN' | 'CLOSED' {
  if (now.getTime() < Date.parse(w.opensAt)) return 'NOT_YET_OPEN';
  return now.getTime() < Date.parse(w.closesAt) ? 'OPEN' : 'CLOSED';
}

export function OrderWindowBanner({
  window: w,
  className,
  onClosed,
}: {
  window: OrderWindowInfo | null | undefined;
  className?: string;
  /** Called once when the window closes or opens while on screen, to refresh data. */
  onClosed?: () => void;
}) {
  const { t } = useTranslation('portal');
  const lang = useLanguage();
  const now = useTicker(1000);
  const state = w ? liveState(w, now) : null;
  const [seen, setSeen] = useState(state);
  useEffect(() => {
    if (state !== seen) {
      setSeen(state);
      if (seen !== null) onClosed?.();
    }
  }, [state, seen, onClosed]);
  if (!w || !state) return null;

  const open = state === 'OPEN';
  const left = Date.parse(w.closesAt) - now.getTime();
  const urgent = open && left <= URGENT_MS;
  const span = Date.parse(w.closesAt) - Date.parse(w.opensAt);
  const used = open && span > 0 ? Math.min(1, (now.getTime() - Date.parse(w.opensAt)) / span) : 1;
  const date = formatBusinessDate(w.deliveryDate, lang, 'long');
  const Icon = open ? (urgent ? Alarm : LockOpen) : Lock;

  return (
    <section
      aria-live="polite"
      className={cn(
        'flex flex-col gap-3 rounded-xl border bg-gradient-to-br to-surface to-70% p-4 shadow-sm sm:flex-row sm:items-center sm:gap-6 sm:px-5',
        open
          ? urgent
            ? 'border-danger/35 from-danger-soft'
            : 'border-orange/30 from-orange-soft'
          : 'border-border from-surface-hover',
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-xl bg-surface ring-1',
            open
              ? urgent
                ? 'text-danger ring-danger/30'
                : 'text-orange ring-orange/30'
              : 'text-text-muted ring-border',
          )}
          aria-hidden
        >
          <Icon className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="text-subheading text-text">
            {open ? t('window.openTitle', { date }) : t('window.closedTitle')}
          </p>
          <p className="text-caption text-text-muted">
            {open
              ? w.extended
                ? t('window.extendedUntil', { time: formatTime(w.closesAt, lang) })
                : t('window.closesAt', { time: formatTime(w.closesAt, lang) })
              : t('window.opensAt', {
                  time: formatTime(w.opensAt, lang),
                  date: formatBusinessDate(w.deliveryDate, lang, 'long'),
                })}
          </p>
          {open ? (
            <div
              className="mt-2 h-1.5 w-full max-w-72 overflow-hidden rounded-full bg-surface ring-1 ring-border"
              aria-hidden
            >
              <div
                className={cn('h-full rounded-full', urgent ? 'bg-danger' : 'bg-orange')}
                style={{ width: `${Math.round(used * 100)}%` }}
              />
            </div>
          ) : null}
        </div>
      </div>
      <div className="flex items-center gap-3 sm:flex-col sm:items-end sm:gap-0.5">
        <span className="flex items-center gap-1 text-caption font-semibold text-text-muted">
          <Clock className="size-4" aria-hidden />
          {open ? t('window.closesIn') : t('window.opensIn')}
        </span>
        <span
          className={cn(
            'font-display text-title tabular',
            open ? (urgent ? 'text-danger-text' : 'text-primary-text') : 'text-text',
          )}
          role="timer"
          aria-label={open ? t('window.closesIn') : t('window.opensIn')}
        >
          {formatClock(open ? w.closesAt : w.opensAt, now)}
        </span>
      </div>
    </section>
  );
}

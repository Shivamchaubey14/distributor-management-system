/**
 * Business dates and order cutoffs.
 *
 * All business dates are calendar dates in Asia/Kolkata (assumption A-10),
 * written as "YYYY-MM-DD". India has no daylight saving, so the offset is a
 * constant +05:30 and no time-zone database is needed.
 */

export const IST_OFFSET_MINUTES = 330;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export type BusinessDate = string;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isBusinessDate(value: string): value is BusinessDate {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return date.toISOString().slice(0, 10) === value;
}

function parseDate(value: BusinessDate): number {
  if (!isBusinessDate(value)) {
    throw new RangeError(`Invalid business date: "${value}"`);
  }
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

function formatUtcDate(epochMs: number): BusinessDate {
  return new Date(epochMs).toISOString().slice(0, 10);
}

/** The Asia/Kolkata calendar date of an instant. */
export function businessDateOf(instant: Date): BusinessDate {
  return formatUtcDate(instant.getTime() + IST_OFFSET_MINUTES * MINUTE_MS);
}

export function addDays(date: BusinessDate, days: number): BusinessDate {
  return formatUtcDate(parseDate(date) + days * DAY_MS);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(date: BusinessDate): number {
  return new Date(parseDate(date)).getUTCDay();
}

/** The UTC instant of a wall-clock time ("HH:mm") on a business date in IST. */
export function istInstant(date: BusinessDate, time: string): Date {
  const match = TIME_PATTERN.exec(time);
  if (!match) {
    throw new RangeError(`Invalid time: "${time}"`);
  }
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return new Date(parseDate(date) + (minutes - IST_OFFSET_MINUTES) * MINUTE_MS);
}

export interface CycleRule {
  /** Cycle code, e.g. "AM" or "PM". */
  code: string;
  /** Wall-clock cutoff time in IST, "HH:mm". */
  cutoffTime: string;
  /** Day of the cutoff relative to the delivery date: -1 = the day before. */
  cutoffDayOffset: number;
  /** Weekdays on which this cycle delivers (0 = Sunday). Empty means every day. */
  activeWeekdays: readonly number[];
  /**
   * Wall-clock time in IST, "HH:mm", on the cutoff day, when ordering opens
   * (DEC-057: one morning cycle, open from this time until the cutoff; the
   * window is closed from the cutoff until it opens for the next date).
   * Absent means midnight.
   */
  opensTime?: string;
}

/** The instant after which a distributor can no longer place or change an order. */
export function cutoffInstant(deliveryDate: BusinessDate, rule: CycleRule): Date {
  return istInstant(addDays(deliveryDate, rule.cutoffDayOffset), rule.cutoffTime);
}

/** True while ordering for the slot is still open. The cutoff instant itself is closed. */
export function isBeforeCutoff(now: Date, deliveryDate: BusinessDate, rule: CycleRule): boolean {
  return now.getTime() < cutoffInstant(deliveryDate, rule).getTime();
}

/** The instant ordering opens for a delivery date (the cutoff day at opensTime, default 00:00). */
export function windowOpensInstant(deliveryDate: BusinessDate, rule: CycleRule): Date {
  return istInstant(addDays(deliveryDate, rule.cutoffDayOffset), rule.opensTime ?? '00:00');
}

/**
 * The ordering window for one delivery date (DEC-057): it opens at
 * windowOpensInstant and closes at the cutoff, or later when the dairy opened
 * it longer for this distributor (an extension, never earlier than the cutoff).
 */
export interface OrderWindow {
  deliveryDate: BusinessDate;
  opensAt: Date;
  cutoffAt: Date;
  closesAt: Date;
  /** True when an extension keeps it open past the cutoff. */
  extended: boolean;
}

export function orderWindowOf(
  deliveryDate: BusinessDate,
  rule: CycleRule,
  extendedUntil?: Date | null,
): OrderWindow {
  const opensAt = windowOpensInstant(deliveryDate, rule);
  const cutoffAt = cutoffInstant(deliveryDate, rule);
  const extended = !!extendedUntil && extendedUntil.getTime() > cutoffAt.getTime();
  return {
    deliveryDate,
    opensAt,
    cutoffAt,
    closesAt: extended ? extendedUntil : cutoffAt,
    extended,
  };
}

export type WindowState = 'NOT_YET_OPEN' | 'OPEN' | 'CLOSED';

/** Where `now` falls in a window. The closing instant itself is closed. */
export function windowStateAt(now: Date, w: OrderWindow): WindowState {
  if (now.getTime() < w.opensAt.getTime()) return 'NOT_YET_OPEN';
  return now.getTime() < w.closesAt.getTime() ? 'OPEN' : 'CLOSED';
}

export interface NextWindowInput {
  now: Date;
  rule: CycleRule;
  horizonDays: number;
  nonDeliveryDates?: ReadonlySet<BusinessDate>;
  /** An extension for a delivery date (this distributor), if the dairy opened one. */
  extensionFor?: (deliveryDate: BusinessDate) => Date | null | undefined;
}

/**
 * The window that matters now: the nearest delivery date (cycle delivers,
 * not a non-delivery day) whose window has not closed. It is OPEN, or
 * NOT_YET_OPEN when the last one has closed and the next has not begun.
 * Null when nothing is due within the horizon.
 */
export function nextOrderWindow(
  input: NextWindowInput,
): { window: OrderWindow; state: Exclude<WindowState, 'CLOSED'> } | null {
  const { now, rule, horizonDays, nonDeliveryDates, extensionFor } = input;
  const today = businessDateOf(now);
  for (let offset = 0; offset <= horizonDays + 1; offset += 1) {
    const date = addDays(today, offset);
    if (rule.activeWeekdays.length > 0 && !rule.activeWeekdays.includes(weekdayOf(date))) continue;
    if (nonDeliveryDates?.has(date)) continue;
    const window = orderWindowOf(date, rule, extensionFor?.(date) ?? null);
    const state = windowStateAt(now, window);
    if (state !== 'CLOSED') return { window, state };
  }
  return null;
}

export interface OrderableDatesInput {
  now: Date;
  rule: CycleRule;
  /** Number of open delivery dates to offer. Decision D-05 sets this to 1. */
  maxOpenDates: number;
  /** Hard limit on how many calendar days ahead to look. */
  horizonDays: number;
  /** Dates on which this cycle does not deliver (holidays, closures). */
  nonDeliveryDates?: ReadonlySet<BusinessDate>;
  /** An extension past the cutoff for a delivery date (this distributor), if any. */
  extensionFor?: (deliveryDate: BusinessDate) => Date | null | undefined;
}

/**
 * Delivery dates a distributor may order for, nearest first: the cycle must
 * deliver that weekday, the date must not be a non-delivery date, and its
 * order window must be open now (opened, and not past the cutoff or the
 * extension the dairy gave).
 */
export function orderableDeliveryDates(input: OrderableDatesInput): BusinessDate[] {
  const { now, rule, maxOpenDates, horizonDays, nonDeliveryDates, extensionFor } = input;
  const today = businessDateOf(now);
  const result: BusinessDate[] = [];
  for (let offset = 0; offset <= horizonDays && result.length < maxOpenDates; offset += 1) {
    const date = addDays(today, offset);
    if (rule.activeWeekdays.length > 0 && !rule.activeWeekdays.includes(weekdayOf(date))) {
      continue;
    }
    if (nonDeliveryDates?.has(date)) {
      continue;
    }
    const window = orderWindowOf(date, rule, extensionFor?.(date) ?? null);
    if (windowStateAt(now, window) === 'OPEN') {
      result.push(date);
    }
  }
  return result;
}

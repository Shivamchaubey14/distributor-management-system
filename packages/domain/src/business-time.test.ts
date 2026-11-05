import { describe, expect, it } from 'vitest';
import {
  addDays,
  businessDateOf,
  cutoffInstant,
  isBeforeCutoff,
  isBusinessDate,
  istInstant,
  nextOrderWindow,
  orderableDeliveryDates,
  orderWindowOf,
  weekdayOf,
  windowOpensInstant,
  windowStateAt,
  type CycleRule,
} from './business-time';

// DEC-057: one morning cycle; orders close at 15:30 the day before delivery.
const AM: CycleRule = { code: 'AM', cutoffTime: '15:30', cutoffDayOffset: -1, activeWeekdays: [] };
const SAME_DAY: CycleRule = {
  code: 'X',
  cutoffTime: '08:00',
  cutoffDayOffset: 0,
  activeWeekdays: [],
};

/** Builds an instant from IST wall-clock time. */
const ist = (date: string, time: string, seconds = 0) =>
  new Date(istInstant(date, time).getTime() + seconds * 1000);

describe('business dates', () => {
  it('validates calendar dates', () => {
    expect(isBusinessDate('2025-09-02')).toBe(true);
    expect(isBusinessDate('2025-02-29')).toBe(false);
    expect(isBusinessDate('2024-02-29')).toBe(true);
    expect(isBusinessDate('2025-9-2')).toBe(false);
  });

  it('uses the IST calendar date, not UTC', () => {
    // 2025-09-01 20:00 UTC is 2025-09-02 01:30 IST
    expect(businessDateOf(new Date('2025-09-01T20:00:00Z'))).toBe('2025-09-02');
    // 2025-09-01 18:29:59 UTC is still 2025-09-01 23:59:59 IST
    expect(businessDateOf(new Date('2025-09-01T18:29:59Z'))).toBe('2025-09-01');
  });

  it('adds days across month and year ends', () => {
    expect(addDays('2025-08-31', 1)).toBe('2025-09-01');
    expect(addDays('2025-12-31', 1)).toBe('2026-01-01');
    expect(addDays('2025-03-01', -1)).toBe('2025-02-28');
  });

  it('computes weekdays', () => {
    expect(weekdayOf('2025-09-01')).toBe(1); // Monday
    expect(weekdayOf('2025-09-07')).toBe(0); // Sunday
  });
});

describe('cutoff', () => {
  it('places the morning cutoff at 15:30 on the day before delivery (DEC-057)', () => {
    expect(cutoffInstant('2025-09-02', AM).toISOString()).toBe('2025-09-01T10:00:00.000Z');
  });

  it('places a same-day cutoff on the delivery day', () => {
    expect(cutoffInstant('2025-09-02', SAME_DAY).toISOString()).toBe('2025-09-02T02:30:00.000Z');
  });

  it('is open up to one second before and closed at the cutoff instant (AC-ORD-11)', () => {
    expect(isBeforeCutoff(ist('2025-09-01', '15:29', 59), '2025-09-02', AM)).toBe(true);
    expect(isBeforeCutoff(ist('2025-09-01', '15:30'), '2025-09-02', AM)).toBe(false);
  });
});

describe('order window (DEC-057: open from midnight until 15:30 the day before)', () => {
  it('opens at midnight on the cutoff day by default, or at the set time', () => {
    expect(windowOpensInstant('2025-09-02', AM).toISOString()).toBe('2025-08-31T18:30:00.000Z');
    expect(windowOpensInstant('2025-09-02', { ...AM, opensTime: '06:00' }).toISOString()).toBe(
      '2025-09-01T00:30:00.000Z',
    );
  });

  it('is open between opening and cutoff, closed after', () => {
    const w = orderWindowOf('2025-09-02', AM);
    expect(windowStateAt(ist('2025-08-31', '23:59'), w)).toBe('NOT_YET_OPEN');
    expect(windowStateAt(ist('2025-09-01', '00:00'), w)).toBe('OPEN');
    expect(windowStateAt(ist('2025-09-01', '15:29', 59), w)).toBe('OPEN');
    expect(windowStateAt(ist('2025-09-01', '15:30'), w)).toBe('CLOSED');
  });

  it('stays open until an extension the dairy gave, never closing earlier than the cutoff', () => {
    const w = orderWindowOf('2025-09-02', AM, ist('2025-09-01', '17:00'));
    expect(w.extended).toBe(true);
    expect(windowStateAt(ist('2025-09-01', '16:30'), w)).toBe('OPEN');
    expect(windowStateAt(ist('2025-09-01', '17:00'), w)).toBe('CLOSED');
    const early = orderWindowOf('2025-09-02', AM, ist('2025-09-01', '12:00'));
    expect(early.extended).toBe(false);
    expect(early.closesAt.toISOString()).toBe(early.cutoffAt.toISOString());
  });

  it('after the cutoff, the next window is not yet open until midnight', () => {
    const next = nextOrderWindow({ now: ist('2025-09-01', '16:00'), rule: AM, horizonDays: 7 });
    expect(next?.state).toBe('NOT_YET_OPEN');
    expect(next?.window.deliveryDate).toBe('2025-09-03');
    const open = nextOrderWindow({ now: ist('2025-09-01', '10:00'), rule: AM, horizonDays: 7 });
    expect(open?.state).toBe('OPEN');
    expect(open?.window.deliveryDate).toBe('2025-09-02');
  });

  it('keeps the window open for a distributor with an extension', () => {
    const until = ist('2025-09-01', '18:00');
    const next = nextOrderWindow({
      now: ist('2025-09-01', '16:00'),
      rule: AM,
      horizonDays: 7,
      extensionFor: (d) => (d === '2025-09-02' ? until : null),
    });
    expect(next?.state).toBe('OPEN');
    expect(next?.window.deliveryDate).toBe('2025-09-02');
    expect(next?.window.extended).toBe(true);
  });
});

describe('orderable delivery dates (D-05: next delivery date only)', () => {
  const base = { maxOpenDates: 1, horizonDays: 7 };

  it('offers tomorrow while its window is open', () => {
    expect(orderableDeliveryDates({ ...base, now: ist('2025-09-01', '10:00'), rule: AM })).toEqual([
      '2025-09-02',
    ]);
  });

  it('offers nothing after the cutoff until the next window opens at midnight', () => {
    expect(orderableDeliveryDates({ ...base, now: ist('2025-09-01', '16:00'), rule: AM })).toEqual(
      [],
    );
    expect(orderableDeliveryDates({ ...base, now: ist('2025-09-02', '00:00'), rule: AM })).toEqual([
      '2025-09-03',
    ]);
  });

  it('offers the date an extension keeps open', () => {
    expect(
      orderableDeliveryDates({
        ...base,
        now: ist('2025-09-01', '16:00'),
        rule: AM,
        extensionFor: (d) => (d === '2025-09-02' ? ist('2025-09-01', '17:00') : null),
      }),
    ).toEqual(['2025-09-02']);
  });

  it('skips non-delivery dates and inactive weekdays', () => {
    // Tomorrow is a holiday: nothing today; the day after opens tomorrow at midnight.
    expect(
      orderableDeliveryDates({
        ...base,
        now: ist('2025-09-01', '10:00'),
        rule: AM,
        nonDeliveryDates: new Set(['2025-09-02']),
      }),
    ).toEqual([]);
    expect(
      orderableDeliveryDates({
        ...base,
        now: ist('2025-09-02', '10:00'),
        rule: AM,
        nonDeliveryDates: new Set(['2025-09-02']),
      }),
    ).toEqual(['2025-09-03']);

    const weekdaysOnly: CycleRule = { ...AM, activeWeekdays: [1, 2, 3, 4, 5, 6] };
    // Saturday 2025-09-06: no Sunday delivery, so nothing; Sunday 10:00 orders for Monday.
    expect(
      orderableDeliveryDates({ ...base, now: ist('2025-09-06', '10:00'), rule: weekdaysOnly }),
    ).toEqual([]);
    expect(
      orderableDeliveryDates({ ...base, now: ist('2025-09-07', '10:00'), rule: weekdaysOnly }),
    ).toEqual(['2025-09-08']);
  });

  it('returns nothing beyond the horizon', () => {
    expect(
      orderableDeliveryDates({
        now: ist('2025-09-01', '10:00'),
        rule: AM,
        maxOpenDates: 1,
        horizonDays: 7,
        nonDeliveryDates: new Set(Array.from({ length: 9 }, (_, i) => addDays('2025-09-01', i))),
      }),
    ).toEqual([]);
  });
});

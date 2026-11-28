/**
 * Ordering windows on the phone (DEC-057), shared by the distributor app and
 * the staff app, with the same rules as the web (@dms/domain): one morning
 * delivery; ordering opens at the Settings time (midnight by default) on the
 * day before and closes at the 15:30 cutoff. Staff may keep the window open
 * for one distributor until a later time, with a reason (orders.override);
 * that distributor's countdown, ordering and changes follow it at once, and
 * their orders confirm at the new time.
 *
 * With the API (LIVE), the distributor's window comes from the API
 * (GET /dashboard/distributor, refreshed every minute by live-orders.ts):
 * its opening and cutoff times, and how long the dairy kept it open, so the
 * countdown and "can I order now" follow the dairy's settings.
 */
import { create } from 'zustand';
import {
  addDays,
  businessDateOf,
  istInstant,
  nextOrderWindow,
  orderWindowOf,
  windowStateAt,
  type BusinessDate,
  type CycleRule,
  type OrderWindow,
} from '@dms/domain';
import type { OrderWindowInfo } from '@dms/contracts';
import { useQuery } from '@tanstack/react-query';
import { isApiError } from '@dms/api-client';
import { LIVE, orders as ordersApi } from './api';
import { useMasters } from './masters-live';
import { audit, usePlatform } from './staff/platform';

export interface WindowExtension {
  id: number;
  distributorId: number;
  deliveryDate: BusinessDate;
  cycleCode: string;
  /** ISO instant the window stays open until. */
  until: string;
  reason: string;
  by: string;
  at: string;
  /** Set when staff closed it again, or replaced it with a new time. */
  closedAt: string | null;
}

export const useOrderWindows = create<{
  extensions: WindowExtension[];
  /** With the API: this distributor's window now, as the API worked it out. */
  live: OrderWindowInfo | null;
}>(() => ({
  extensions: [],
  live: null,
}));

/** "HH:mm" in IST of an instant. */
const istClock = (iso: string) =>
  new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(11, 16);

/** With the API: the live window, when it is for this delivery and cycle. */
const liveFor = (deliveryDate: BusinessDate, cycleCode: string) => {
  const w = LIVE ? useOrderWindows.getState().live : null;
  return w && w.deliveryDate === deliveryDate && w.cycleCode === cycleCode ? w : null;
};

/** The morning cycle's rule now, with the opening time from Settings. */
export function ruleNow(code = 'AM'): CycleRule {
  const c =
    useMasters.getState().cycles.find((x) => x.code === code) ??
    useMasters.getState().cycles.find((x) => x.isActive)!;
  // With the API: its cutoff and opening times, read off the window it gave.
  const w = LIVE ? useOrderWindows.getState().live : null;
  if (w && w.cycleCode === c.code)
    return {
      code: c.code,
      cutoffTime: istClock(w.cutoffAt),
      cutoffDayOffset: Math.round(
        (Date.parse(`${businessDateOf(new Date(w.cutoffAt))}T00:00:00Z`) -
          Date.parse(`${w.deliveryDate}T00:00:00Z`)) /
          86_400_000,
      ),
      activeWeekdays: c.activeWeekdays,
      opensTime: istClock(w.opensAt),
    };
  return {
    code: c.code,
    cutoffTime: c.cutoffTime,
    cutoffDayOffset: c.cutoffDayOffset,
    activeWeekdays: c.activeWeekdays,
    opensTime: usePlatform.getState().settings.ordering.windowOpensAt ?? '00:00',
  };
}

/** How long staff kept this distributor's window open for a delivery, if at all. */
export function extensionUntil(
  distributorId: number,
  deliveryDate: BusinessDate,
  cycleCode = 'AM',
): Date | null {
  // A distributor with the API: their own window as the API gave it. Staff: the extensions list below.
  if (LIVE && useOrderWindows.getState().live) {
    const w = liveFor(deliveryDate, cycleCode);
    return w?.extended ? new Date(w.closesAt) : null;
  }
  const until = useOrderWindows
    .getState()
    .extensions.filter(
      (x) =>
        x.distributorId === distributorId &&
        x.deliveryDate === deliveryDate &&
        x.cycleCode === cycleCode &&
        !x.closedAt,
    )
    .map((x) => Date.parse(x.until));
  return until.length ? new Date(Math.max(...until)) : null;
}

/** One delivery's window for a distributor: the cutoff, or later when kept open. */
export const windowOf = (distributorId: number, deliveryDate: BusinessDate, cycleCode = 'AM') =>
  orderWindowOf(
    deliveryDate,
    ruleNow(cycleCode),
    extensionUntil(distributorId, deliveryDate, cycleCode),
  );

/** Can this distributor place or change an order for that delivery now? */
export const windowOpen = (
  distributorId: number,
  deliveryDate: BusinessDate,
  cycleCode = 'AM',
  now = new Date(),
) => windowStateAt(now, windowOf(distributorId, deliveryDate, cycleCode)) === 'OPEN';

/** Non-delivery days for a route and cycle (Holidays). */
function holidays(routeId: number, cycleCode: string): Set<BusinessDate> {
  return new Set(
    useMasters
      .getState()
      .holidays.filter(
        (h) =>
          (h.cycleCode === null || h.cycleCode === cycleCode) &&
          (h.routeId === null || h.routeId === routeId),
      )
      .map((h) => h.date),
  );
}

export interface WindowNow {
  window: OrderWindow;
  state: 'NOT_YET_OPEN' | 'OPEN';
}

/** The window that matters to a distributor now: open, or the next to open. */
export function windowNow(
  distributorId: number,
  routeId: number,
  now = new Date(),
  cycleCode = 'AM',
): WindowNow | null {
  const w = LIVE ? useOrderWindows.getState().live : null;
  if (w && w.cycleCode === cycleCode && now.getTime() < Date.parse(w.closesAt))
    return {
      window: {
        deliveryDate: w.deliveryDate as BusinessDate,
        opensAt: new Date(w.opensAt),
        cutoffAt: new Date(w.cutoffAt),
        closesAt: new Date(w.closesAt),
        extended: w.extended,
      },
      state: now.getTime() < Date.parse(w.opensAt) ? 'NOT_YET_OPEN' : 'OPEN',
    };
  return nextOrderWindow({
    now,
    rule: ruleNow(cycleCode),
    horizonDays: 8,
    nonDeliveryDates: holidays(routeId, cycleCode),
    extensionFor: (date) => extensionUntil(distributorId, date, cycleCode),
  });
}

/** Re-renders when anything that moves a window changes: cycles, holidays, settings, extensions. */
export function useWindowInputs() {
  useMasters((s) => s.cycles);
  useMasters((s) => s.holidays);
  usePlatform((s) => s.settings.ordering.windowOpensAt);
  useOrderWindows((s) => s.live);
  return useOrderWindows((s) => s.extensions);
}

/**
 * The delivery staff deal with now: the open window's date; after the cutoff
 * (next window not yet open), the date that has just closed.
 */
export function deskDate(now = new Date()): BusinessDate {
  const next = nextOrderWindow({ now, rule: ruleNow(), horizonDays: 8 });
  if (!next) return addDays(businessDateOf(now), 1);
  if (next.state === 'OPEN') return next.window.deliveryDate;
  const before = addDays(next.window.deliveryDate, -1);
  return now.getTime() >= orderWindowOf(before, ruleNow()).cutoffAt.getTime()
    ? before
    : next.window.deliveryDate;
}

export type ExtendError = 'REASON' | 'TOO_EARLY' | 'TOO_LATE';

/**
 * Keep a distributor's window open until a time (on the cutoff day, after the
 * cutoff and after now, before the delivery day begins). A new time replaces
 * the one given before for the same delivery.
 */
export function extendWindow(
  input: { distributorId: number; deliveryDate: BusinessDate; until: Date; reason: string },
  who: string,
  cycleCode = 'AM',
): WindowExtension | ExtendError {
  if (!input.reason.trim()) return 'REASON';
  const base = orderWindowOf(input.deliveryDate, ruleNow(cycleCode));
  const until = input.until.getTime();
  if (until <= base.cutoffAt.getTime() || until <= Date.now()) return 'TOO_EARLY';
  if (until > istInstant(input.deliveryDate, '00:00').getTime()) return 'TOO_LATE';
  const at = new Date().toISOString();
  const list = useOrderWindows.getState().extensions;
  const created: WindowExtension = {
    id: Math.max(0, ...list.map((x) => x.id)) + 1,
    distributorId: input.distributorId,
    deliveryDate: input.deliveryDate,
    cycleCode,
    until: new Date(until).toISOString(),
    reason: input.reason.trim(),
    by: who,
    at,
    closedAt: null,
  };
  useOrderWindows.setState({
    extensions: [
      created,
      ...list.map((x) =>
        x.distributorId === input.distributorId &&
        x.deliveryDate === input.deliveryDate &&
        x.cycleCode === cycleCode &&
        !x.closedAt
          ? { ...x, closedAt: at }
          : x,
      ),
    ],
  });
  audit({
    actor: who,
    action: 'order_window.extend',
    entityType: 'distributor',
    entityId: String(input.distributorId),
    before: null,
    after: { deliveryDate: input.deliveryDate, until: created.until, reason: created.reason },
  });
  return created;
}

/** Close a kept-open window again (back to the cutoff, or now if that has passed). */
export function closeExtension(id: number, who: string): boolean {
  const x = useOrderWindows.getState().extensions.find((y) => y.id === id);
  if (!x || x.closedAt) return false;
  const at = new Date().toISOString();
  useOrderWindows.setState((s) => ({
    extensions: s.extensions.map((y) => (y.id === id ? { ...y, closedAt: at } : y)),
  }));
  audit({
    actor: who,
    action: 'order_window.close',
    entityType: 'distributor',
    entityId: String(x.distributorId),
    before: { until: x.until },
    after: null,
  });
  return true;
}

// --- With the API (staff) ----------------------------------------------------------------------

/** Who was kept open for a delivery, from the API's window board. */
export async function loadExtensions(date: BusinessDate) {
  const board = await ordersApi.windowBoard(date);
  const fromApi: WindowExtension[] = board.distributors
    .filter((d) => d.extension)
    .map((d) => {
      const x = d.extension!;
      return {
        id: x.id,
        distributorId: x.distributorId,
        deliveryDate: x.deliveryDate as BusinessDate,
        cycleCode: x.cycleCode,
        until: x.until,
        reason: x.reason,
        by: x.createdBy,
        at: x.createdAt,
        closedAt: x.revokedAt,
      };
    });
  useOrderWindows.setState((s) => ({
    extensions: [...fromApi, ...s.extensions.filter((e) => e.deliveryDate !== date)],
  }));
  return fromApi.length;
}

/** With the API: the extensions for the delivery a screen shows, kept fresh (no-op on the demo). */
export function useLiveExtensions(date: BusinessDate) {
  useQuery({
    queryKey: ['live-extensions', date],
    enabled: LIVE,
    refetchInterval: 60_000,
    queryFn: () => loadExtensions(date),
  });
}

/** Keep a distributor's window open on the API (it tells the distributor); the extension or why not. */
export async function extendWindowLive(
  input: { distributorId: number; deliveryDate: BusinessDate; until: Date; reason: string },
  cycleCode = 'AM',
): Promise<WindowExtension | ExtendError | string> {
  if (!input.reason.trim()) return 'REASON';
  try {
    const x = await ordersApi.extendWindow({
      distributorId: input.distributorId,
      deliveryDate: input.deliveryDate,
      cycleCode,
      until: input.until.toISOString(),
      reason: input.reason.trim(),
    });
    await loadExtensions(input.deliveryDate);
    return {
      id: x.id,
      distributorId: x.distributorId,
      deliveryDate: x.deliveryDate as BusinessDate,
      cycleCode: x.cycleCode,
      until: x.until,
      reason: x.reason,
      by: x.createdBy,
      at: x.createdAt,
      closedAt: x.revokedAt,
    };
  } catch (err) {
    return isApiError(err) ? err.code : 'NETWORK';
  }
}

/** Close an extension again on the API; true when done. */
export async function closeExtensionLive(id: number): Promise<boolean> {
  const x = useOrderWindows.getState().extensions.find((y) => y.id === id);
  try {
    await ordersApi.closeExtension(id);
    if (x) await loadExtensions(x.deliveryDate);
    return true;
  } catch {
    return false;
  }
}

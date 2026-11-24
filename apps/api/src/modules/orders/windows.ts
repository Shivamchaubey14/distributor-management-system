/**
 * Ordering windows (DEC-057, FR-ORD-02): when each delivery can be ordered,
 * from the delivery cycle, the ordering settings, the holidays and the
 * windows the dairy kept open for one distributor. Loaded once per request;
 * the rules themselves are the domain's (orderWindowOf, nextOrderWindow,
 * orderableDeliveryDates), so the API, the web and the phone agree.
 */
import {
  addDays,
  businessDateOf,
  nextOrderWindow,
  orderableDeliveryDates,
  orderWindowOf,
  type CycleRule,
} from '@dms/domain';
import type { Db } from '../../core/db';
import type { Prisma } from '../../generated/prisma/client';

type Cycle = Prisma.DeliveryCycleGetPayload<object>;
const dateOf = (d: Date) => d.toISOString().slice(0, 10);

export interface OrderingSettings {
  maxOpenDates: number;
  horizonDays: number;
  windowOpensAt?: string;
}

export type Ordering = Awaited<ReturnType<typeof loadOrdering>>;

export async function loadOrdering(db: Db, now = new Date()) {
  const today = businessDateOf(now);
  const [cycles, setting, holidays, extensions] = await Promise.all([
    db.deliveryCycle.findMany({ where: { deletedAt: null }, orderBy: { sortOrder: 'asc' } }),
    db.appSetting.findUnique({ where: { key: 'ordering' } }),
    db.nonDeliveryDate.findMany({
      where: { date: { gte: new Date(`${addDays(today, -1)}T00:00:00Z`) } },
    }),
    db.orderWindowExtension.findMany({
      where: {
        revokedAt: null,
        deliveryDate: { gte: new Date(`${addDays(today, -2)}T00:00:00Z`) },
      },
    }),
  ]);
  const settings = {
    maxOpenDates: 1,
    horizonDays: 7,
    windowOpensAt: '00:00',
    ...((setting?.value ?? {}) as Partial<OrderingSettings>),
  };

  const cycleOf = (code: string) => cycles.find((c) => c.code === code) ?? null;
  const cycleById = (id: number) => cycles.find((c) => c.id === id) ?? null;
  const ruleOf = (c: Cycle): CycleRule => ({
    code: c.code,
    cutoffTime: c.cutoffTime,
    cutoffDayOffset: c.cutoffDayOffset,
    activeWeekdays: (c.activeWeekdays as number[]) ?? [],
    opensTime: settings.windowOpensAt ?? '00:00',
  });
  const holidaysFor = (c: Cycle, routeId: number | null) =>
    new Set(
      holidays
        .filter(
          (h) =>
            (h.deliveryCycleId === null || h.deliveryCycleId === c.id) &&
            (h.routeId === null || h.routeId === routeId),
        )
        .map((h) => dateOf(h.date)),
    );
  /** How long the dairy kept this distributor's window open for a delivery, if at all. */
  const extensionUntil = (
    distributorId: number,
    deliveryDate: string,
    cycleId: number,
  ): Date | null => {
    const until = extensions
      .filter(
        (x) =>
          x.distributorId === distributorId &&
          dateOf(x.deliveryDate) === deliveryDate &&
          x.deliveryCycleId === cycleId,
      )
      .map((x) => x.until.getTime());
    return until.length ? new Date(Math.max(...until)) : null;
  };
  const windowOf = (distributorId: number, deliveryDate: string, c: Cycle) =>
    orderWindowOf(deliveryDate, ruleOf(c), extensionUntil(distributorId, deliveryDate, c.id));
  /** When the distributor can no longer change the order: the cutoff, or later if kept open. */
  const cutoffOf = (o: {
    distributorId: number;
    deliveryDate: Date | string;
    deliveryCycleId: number;
  }) => {
    const c = cycleById(o.deliveryCycleId);
    if (!c) return new Date(0);
    const date = typeof o.deliveryDate === 'string' ? o.deliveryDate : dateOf(o.deliveryDate);
    return windowOf(o.distributorId, date, c).closesAt;
  };
  const beforeCutoff = (o: Parameters<typeof cutoffOf>[0]) => now.getTime() < cutoffOf(o).getTime();

  /** The window a distributor is in now (the live countdown). */
  const currentWindow = (distributorId: number, c: Cycle, routeId: number | null) => {
    const next = nextOrderWindow({
      now,
      rule: ruleOf(c),
      horizonDays: Math.max(2, settings.horizonDays + 1),
      nonDeliveryDates: holidaysFor(c, routeId),
      extensionFor: (date) => extensionUntil(distributorId, date, c.id),
    });
    if (!next) return null;
    const w = next.window;
    return {
      deliveryDate: w.deliveryDate,
      cycleCode: c.code,
      opensAt: w.opensAt.toISOString(),
      cutoffAt: w.cutoffAt.toISOString(),
      closesAt: w.closesAt.toISOString(),
      state: next.state,
      extended: w.extended,
    };
  };

  /** Delivery dates open for ordering now (including a window kept open for this distributor). */
  const openDates = (c: Cycle, routeId: number | null, distributorId: number | null) =>
    c.isActive
      ? orderableDeliveryDates({
          now,
          rule: ruleOf(c),
          maxOpenDates: settings.maxOpenDates,
          horizonDays: Math.max(1, settings.horizonDays),
          nonDeliveryDates: holidaysFor(c, routeId),
          extensionFor:
            distributorId === null
              ? undefined
              : (date) => extensionUntil(distributorId, date, c.id),
        })
      : [];

  const activeCycles = cycles.filter((c) => c.isActive);
  return {
    now,
    today,
    cycles,
    activeCycles,
    mainCycle: activeCycles[0] ?? null,
    settings,
    cycleOf,
    cycleById,
    ruleOf,
    extensionUntil,
    windowOf,
    cutoffOf,
    beforeCutoff,
    currentWindow,
    openDates,
  };
}

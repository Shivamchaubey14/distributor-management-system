/**
 * The masters in the staff app with the API: routes, delivery cycles, units,
 * crate types, document types and non-delivery days are read from it, and
 * changes go to it (masters.manage). The screens keep reading useMasters.
 *
 *   GET|POST|PATCH /masters/{routes,delivery-cycles,uom,crate-types,document-types}, PATCH …/:id/status
 *   GET|POST|DELETE /masters/non-delivery-dates
 */
import { isApiError } from '@dms/api-client';
import { LIVE, masters } from '../api';
import {
  useMasters,
  type CycleRule,
  type MasterError,
  type MasterKind,
  type MasterRow,
  type NonDeliveryDay,
} from '../masters-live';

/** A list the role may not read: skipped (the screen keeps what it had). */
const allowed = <T>(p: Promise<T>) => p.catch(() => null);

const str = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

/** Every master list, the delivery cycles' rules and the non-delivery days. */
export async function loadAllMasters() {
  const [routes, cycles, uom, crateTypes, documentTypes, holidays] = await Promise.all([
    allowed(masters.routes.list()),
    allowed(masters.deliveryCycles.list()),
    allowed(masters.uom.list()),
    allowed(masters.crateTypes.list()),
    allowed(masters.documentTypes.list()),
    allowed(masters.nonDeliveryDates.list()),
  ]);
  const base = (r: {
    id: number;
    code: string;
    nameEn: string;
    nameHi: string | null;
    isActive: boolean;
  }) => ({
    id: r.id,
    code: r.code,
    nameEn: r.nameEn,
    nameHi: r.nameHi,
    isActive: r.isActive,
  });
  useMasters.setState((s) => ({
    rows: {
      routes: routes
        ? routes.map((r) => ({
            ...base(r),
            extra: { depot: r.depotName, city: r.city, district: r.district, state: r.state },
          }))
        : s.rows.routes,
      deliveryCycles: cycles
        ? cycles.map((c) => ({ ...base(c), extra: {} }))
        : s.rows.deliveryCycles,
      uom: uom ? uom.map((u) => ({ ...base(u), extra: {} })) : s.rows.uom,
      crateTypes: crateTypes
        ? crateTypes.map((c) => ({
            ...base(c),
            extra: { capacity: c.capacityUnits, deposit: c.depositValue, colour: c.colourHex },
          }))
        : s.rows.crateTypes,
      documentTypes: documentTypes
        ? documentTypes.map((d) => ({
            ...base(d),
            extra: { mandatory: d.isMandatory, expiry: d.hasExpiry },
          }))
        : s.rows.documentTypes,
    },
    cycles: cycles
      ? cycles.map((c): CycleRule => ({
          code: c.code,
          nameEn: c.nameEn,
          nameHi: c.nameHi ?? c.nameEn,
          cutoffTime: c.cutoffTime.slice(0, 5),
          cutoffDayOffset: c.cutoffDayOffset,
          activeWeekdays: c.activeWeekdays,
          deliveryWindow: c.deliveryWindowLabel ?? '',
          isActive: c.isActive,
        }))
      : s.cycles,
    holidays:
      holidays && cycles
        ? holidays.map((h): NonDeliveryDay => ({
            id: h.id,
            date: h.date as NonDeliveryDay['date'],
            cycleCode: cycles.find((c) => c.id === h.deliveryCycleId)?.code ?? null,
            routeId: h.routeId,
            reasonEn: h.reasonEn,
            reasonHi: h.reasonHi,
          }))
        : s.holidays,
  }));
}

/** The API's body for a master row of a kind (the screen keeps kind-specific fields in `extra`). */
function bodyOf(kind: MasterKind, input: Omit<MasterRow, 'id' | 'isActive'>) {
  const name = {
    code: input.code.trim().toUpperCase(),
    nameEn: input.nameEn.trim(),
    nameHi: input.nameHi?.trim() || null,
  };
  const x = input.extra;
  if (kind === 'routes')
    return {
      ...name,
      depotName: str(x.depot),
      city: str(x.city),
      district: str(x.district),
      state: str(x.state),
    };
  if (kind === 'crateTypes')
    return {
      ...name,
      capacityUnits: num(x.capacity),
      depositValue: str(x.deposit),
      colourHex: str(x.colour),
    };
  if (kind === 'documentTypes')
    return { ...name, isMandatory: !!x.mandatory, hasExpiry: !!x.expiry };
  if (kind === 'deliveryCycles') {
    const c = useMasters.getState().cycles.find((y) => y.code === name.code);
    return {
      ...name,
      cutoffTime: c?.cutoffTime ?? '15:30',
      cutoffDayOffset: c?.cutoffDayOffset ?? -1,
      activeWeekdays: c?.activeWeekdays ?? [],
      deliveryWindowLabel: c?.deliveryWindow || null,
    };
  }
  return name;
}

const resource = (kind: MasterKind) =>
  masters[kind] as unknown as {
    create: (b: object) => Promise<{ id: number }>;
    update: (id: number, b: object) => Promise<{ id: number }>;
    setActive: (id: number, on: boolean) => Promise<unknown>;
  };

const refusal = (err: unknown): MasterError =>
  (isApiError(err)
    ? err.code === 'DUPLICATE'
      ? 'CODE_TAKEN'
      : err.code
    : 'NETWORK') as MasterError;

function liveActions() {
  return {
    save: async (kind: MasterKind, input: Omit<MasterRow, 'id' | 'isActive'> & { id?: number }) => {
      if (!input.nameEn.trim()) return 'NAME' as const;
      try {
        const body = bodyOf(kind, input);
        const r = input.id
          ? await resource(kind).update(input.id, body)
          : await resource(kind).create(body);
        await loadAllMasters();
        return useMasters.getState().rows[kind].find((x) => x.id === r.id)!;
      } catch (err) {
        return refusal(err);
      }
    },
    setActive: async (kind: MasterKind, id: number, isActive: boolean) => {
      await resource(kind).setActive(id, isActive);
      await loadAllMasters();
    },
    saveCycle: async (code: string, patch: Partial<Omit<CycleRule, 'code'>>) => {
      if (patch.cutoffTime !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(patch.cutoffTime))
        return 'TIME' as const;
      if (patch.activeWeekdays !== undefined && patch.activeWeekdays.length === 0)
        return 'DAYS' as const;
      const { rows, cycles } = useMasters.getState();
      const row = rows.deliveryCycles.find((r) => r.code === code);
      const c = cycles.find((y) => y.code === code);
      if (!row || !c) return 'NAME' as const;
      const next = { ...c, ...patch };
      try {
        await masters.deliveryCycles.update(row.id, {
          code,
          nameEn: next.nameEn,
          nameHi: next.nameHi || null,
          cutoffTime: next.cutoffTime,
          cutoffDayOffset: next.cutoffDayOffset,
          activeWeekdays: next.activeWeekdays,
          deliveryWindowLabel: next.deliveryWindow || null,
        });
        await loadAllMasters();
        return null;
      } catch (err) {
        return refusal(err);
      }
    },
    addHoliday: async (input: Omit<NonDeliveryDay, 'id'>) => {
      if (!input.reasonEn.trim()) return 'NAME' as const;
      const cycle = input.cycleCode
        ? useMasters.getState().rows.deliveryCycles.find((r) => r.code === input.cycleCode)
        : null;
      try {
        const h = await masters.nonDeliveryDates.create({
          date: input.date,
          deliveryCycleId: cycle?.id ?? null,
          routeId: input.routeId,
          reasonEn: input.reasonEn.trim(),
          reasonHi: input.reasonHi?.trim() || null,
        });
        await loadAllMasters();
        return useMasters.getState().holidays.find((x) => x.id === h.id) ?? { ...input, id: h.id };
      } catch (err) {
        return refusal(err);
      }
    },
    removeHoliday: async (id: number) => {
      await masters.nonDeliveryDates.remove(id);
      await loadAllMasters();
    },
  };
}

if (LIVE) useMasters.setState(liveActions() as unknown as object);

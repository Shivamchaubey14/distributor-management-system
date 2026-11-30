/**
 * Master data shared by the distributor app and the staff app (DEC-055 part
 * 3), as the web admin's Masters (apps/web/src/mocks/catalogue-data.ts):
 * routes, delivery cycles (cutoff and delivery days), non-delivery days,
 * units, crate types and document types.
 *
 * Delivery cycles and non-delivery days are live: a changed cutoff, a cycle
 * switched off on a weekday or a new holiday changes which delivery the
 * distributor app offers (demo-orders nextDelivery). Until the API exists.
 */
import { create } from 'zustand';
import { addDays, businessDateOf, type BusinessDate } from '@dms/domain';

export type MasterKind = 'routes' | 'deliveryCycles' | 'uom' | 'crateTypes' | 'documentTypes';

/** One record of a simple master: code, names, active, and its own fields. */
export interface MasterRow {
  id: number;
  code: string;
  nameEn: string;
  nameHi: string | null;
  isActive: boolean;
  /** Kind-specific fields (depot, city, capacity, mandatory…), shown and edited by the master's screen. */
  extra: Record<string, string | number | boolean | null>;
}

export interface CycleRule {
  code: string;
  nameEn: string;
  nameHi: string;
  cutoffTime: string;
  cutoffDayOffset: number;
  activeWeekdays: number[];
  deliveryWindow: string;
  isActive: boolean;
}

export interface NonDeliveryDay {
  id: number;
  date: BusinessDate;
  /** null: every cycle. */
  cycleCode: string | null;
  /** null: every route. */
  routeId: number | null;
  reasonEn: string;
  reasonHi: string | null;
}

const SEED: Record<MasterKind, MasterRow[]> = {
  routes: [
    {
      id: 1,
      code: 'AYD-01',
      nameEn: 'Ayodhya - 01',
      nameHi: 'अयोध्या - 01',
      isActive: true,
      extra: {
        depot: 'Ayodhya depot',
        city: 'Ayodhya',
        district: 'Ayodhya',
        state: 'Uttar Pradesh',
      },
    },
    {
      id: 2,
      code: 'LKO-01',
      nameEn: 'Lucknow - 01',
      nameHi: 'लखनऊ - 01',
      isActive: true,
      extra: {
        depot: 'Lucknow depot',
        city: 'Lucknow',
        district: 'Lucknow',
        state: 'Uttar Pradesh',
      },
    },
    {
      id: 3,
      code: 'LKO-02',
      nameEn: 'Lucknow - 02',
      nameHi: 'लखनऊ - 02',
      isActive: true,
      extra: {
        depot: 'Lucknow depot',
        city: 'Lucknow',
        district: 'Lucknow',
        state: 'Uttar Pradesh',
      },
    },
    {
      id: 4,
      code: 'BBK-01',
      nameEn: 'Barabanki - 01',
      nameHi: 'बाराबंकी - 01',
      isActive: false,
      extra: { depot: null, city: 'Barabanki', district: 'Barabanki', state: 'Uttar Pradesh' },
    },
  ],
  deliveryCycles: [
    { id: 1, code: 'AM', nameEn: 'Morning', nameHi: 'सुबह', isActive: true, extra: {} },
  ],
  uom: [
    { id: 1, code: 'ML', nameEn: 'Millilitre', nameHi: 'मिलीलीटर', isActive: true, extra: {} },
    { id: 2, code: 'L', nameEn: 'Litre', nameHi: 'लीटर', isActive: true, extra: {} },
    { id: 3, code: 'G', nameEn: 'Gram', nameHi: 'ग्राम', isActive: true, extra: {} },
    { id: 4, code: 'KG', nameEn: 'Kilogram', nameHi: 'किलोग्राम', isActive: true, extra: {} },
    { id: 5, code: 'PCS', nameEn: 'Piece', nameHi: 'नग', isActive: true, extra: {} },
  ],
  crateTypes: [
    {
      id: 1,
      code: 'MILK-14',
      nameEn: 'Milk crate (14 L)',
      nameHi: 'दूध क्रेट (14 ली)',
      isActive: true,
      extra: { capacity: 28, deposit: '150.00' },
    },
  ],
  documentTypes: [
    {
      id: 1,
      code: 'PAN',
      nameEn: 'PAN card',
      nameHi: 'पैन कार्ड',
      isActive: true,
      extra: { mandatory: true, expiry: false },
    },
    {
      id: 2,
      code: 'CHEQUE',
      nameEn: 'Cancelled cheque',
      nameHi: 'रद्द किया हुआ चेक',
      isActive: true,
      extra: { mandatory: true, expiry: false },
    },
    {
      id: 3,
      code: 'FSSAI',
      nameEn: 'FSSAI licence',
      nameHi: 'एफ़एसएसएआई लाइसेंस',
      isActive: true,
      extra: { mandatory: true, expiry: true },
    },
    {
      id: 4,
      code: 'GST',
      nameEn: 'GST certificate',
      nameHi: 'GST प्रमाणपत्र',
      isActive: true,
      extra: { mandatory: false, expiry: false },
    },
  ],
};

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/** One morning delivery (DEC-057): ordering closes at 15:30 the day before. */
const SEED_CYCLES: CycleRule[] = [
  {
    code: 'AM',
    nameEn: 'Morning',
    nameHi: 'सुबह',
    cutoffTime: '15:30',
    cutoffDayOffset: -1,
    activeWeekdays: EVERY_DAY,
    deliveryWindow: '04:00–07:00',
    isActive: true,
  },
];

const SEED_HOLIDAYS: NonDeliveryDay[] = [
  { id: 1, date: '2027-03-22', cycleCode: null, routeId: null, reasonEn: 'Holi', reasonHi: 'होली' },
  {
    id: 2,
    date: '2027-01-26',
    cycleCode: null,
    routeId: 1,
    reasonEn: 'Republic Day',
    reasonHi: 'गणतंत्र दिवस',
  },
];

export type MasterError =
  'CODE' | 'CODE_TAKEN' | 'NAME' | 'PAST_DATE' | 'DUPLICATE' | 'TIME' | 'DAYS';

interface MastersState {
  rows: Record<MasterKind, MasterRow[]>;
  cycles: CycleRule[];
  holidays: NonDeliveryDay[];
  save: (
    kind: MasterKind,
    input: Omit<MasterRow, 'id' | 'isActive'> & { id?: number },
  ) => Maybe<MasterRow | MasterError>;
  setActive: (kind: MasterKind, id: number, isActive: boolean) => Maybe<void>;
  saveCycle: (code: string, patch: Partial<Omit<CycleRule, 'code'>>) => Maybe<MasterError | null>;
  addHoliday: (input: Omit<NonDeliveryDay, 'id'>) => Maybe<NonDeliveryDay | MasterError>;
  removeHoliday: (id: number) => Maybe<void>;
}

/** The demo answers at once; with the API (staff/live-masters.ts) the answer comes later. */
type Maybe<T> = T | Promise<T>;

export const useMasters = create<MastersState>((set, get) => ({
  rows: SEED,
  cycles: SEED_CYCLES,
  holidays: SEED_HOLIDAYS,
  save: (kind, input) => {
    const code = input.code.trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code)) return 'CODE';
    if (!input.nameEn.trim()) return 'NAME';
    const rows = get().rows[kind];
    if (rows.some((r) => r.code === code && r.id !== input.id)) return 'CODE_TAKEN';
    const clean = {
      code,
      nameEn: input.nameEn.trim(),
      nameHi: input.nameHi?.trim() || null,
      extra: input.extra,
    };
    let saved: MasterRow;
    let next: MasterRow[];
    if (input.id) {
      next = rows.map((r) => (r.id === input.id ? { ...r, ...clean } : r));
      saved = next.find((r) => r.id === input.id)!;
    } else {
      saved = { id: Math.max(0, ...rows.map((r) => r.id)) + 1, isActive: true, ...clean };
      next = [...rows, saved];
    }
    set((s) => ({ rows: { ...s.rows, [kind]: next } }));
    return saved;
  },
  setActive: (kind, id, isActive) =>
    set((s) => ({
      rows: { ...s.rows, [kind]: s.rows[kind].map((r) => (r.id === id ? { ...r, isActive } : r)) },
      // A cycle switched off is no longer offered for ordering.
      cycles:
        kind === 'deliveryCycles'
          ? s.cycles.map((c) =>
              c.code === s.rows.deliveryCycles.find((r) => r.id === id)?.code
                ? { ...c, isActive }
                : c,
            )
          : s.cycles,
    })),
  saveCycle: (code, patch) => {
    if (patch.cutoffTime !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(patch.cutoffTime))
      return 'TIME';
    if (patch.activeWeekdays !== undefined && patch.activeWeekdays.length === 0) return 'DAYS';
    set((s) => ({ cycles: s.cycles.map((c) => (c.code === code ? { ...c, ...patch } : c)) }));
    return null;
  },
  addHoliday: (input) => {
    if (input.date < businessDateOf(new Date())) return 'PAST_DATE';
    if (!input.reasonEn.trim()) return 'NAME';
    const list = get().holidays;
    if (
      list.some(
        (h) =>
          h.date === input.date && h.cycleCode === input.cycleCode && h.routeId === input.routeId,
      )
    )
      return 'DUPLICATE';
    const created = { ...input, id: Math.max(0, ...list.map((h) => h.id)) + 1 };
    set({ holidays: [...list, created].sort((a, b) => a.date.localeCompare(b.date)) });
    return created;
  },
  removeHoliday: (id) => set((s) => ({ holidays: s.holidays.filter((h) => h.id !== id) })),
}));

/** Is there no delivery on this date for this cycle and route? */
export function isNonDelivery(
  date: BusinessDate,
  cycleCode: string,
  routeId: number,
): NonDeliveryDay | undefined {
  return useMasters
    .getState()
    .holidays.find(
      (h) =>
        h.date === date &&
        (h.cycleCode === null || h.cycleCode === cycleCode) &&
        (h.routeId === null || h.routeId === routeId),
    );
}

/** Does this cycle deliver on this date (active, weekday on, not a non-delivery day)? */
export function delivers(
  date: BusinessDate,
  cycle: Pick<CycleRule, 'code'> & { activeWeekdays: readonly number[] },
  routeId: number,
): boolean {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return cycle.activeWeekdays.includes(weekday) && !isNonDelivery(date, cycle.code, routeId);
}

/** Up to a year ahead; past that something is badly set up, so give the last date tried. */
export function nextDeliveringDate(
  from: BusinessDate,
  cycle: CycleRule,
  routeId: number,
): BusinessDate {
  let date = from;
  for (let i = 0; i < 366 && !delivers(date, cycle, routeId); i += 1) date = addDays(date, 1);
  return date;
}

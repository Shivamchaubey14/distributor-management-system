import type { Href } from 'expo-router';
/**
 * The distributor's retailers for the mobile demo, with the same rules as the
 * web portal and its API: codes are system-generated (Q-27), the route is one
 * of the distributor's routes (D-07), a mobile number is unique among the
 * distributor's active retailers (FR-RET-05), activating or deactivating
 * needs a reason (FR-RET-07, DEC-023), and the shop's GPS location is
 * captured on the phone with its accuracy and time (FR-RET-06).
 * Kept in memory until the API exists, like demo-orders.
 */
import { create } from 'zustand';
import { addDays, businessDateOf, type BusinessDate } from '@dms/domain';
import type { Retailer } from '@dms/contracts';
import { PROFILE, ROUTE } from './demo-orders';

export type CrateKind =
  'RETAILER_ISSUE' | 'RETAILER_RETURN' | 'DAIRY_ISSUE' | 'DAIRY_RETURN' | 'ADJUSTMENT';

/**
 * One movement of milk crates (FR-CRT-09): with a shop (retailerId set), or
 * between the dairy and the distributor (retailerId null). Only the milk
 * crate exists, so a quantity is a number of crates.
 */
export interface CrateMove {
  id: number;
  retailerId: number | null;
  kind: CrateKind;
  date: BusinessDate;
  /** Crates; an issue adds to what the shop holds, a return takes away. */
  quantity: number;
  status: 'SUBMITTED' | 'VERIFIED' | 'REJECTED' | 'CANCELLED';
  number: string;
  /** What the distributor recorded, when the dairy counted something else (FR-CRT-07). */
  recordedQuantity?: number;
  /** The dairy's remarks on a corrected count or a rejection. */
  remarks?: string | null;
  notes: string | null;
  createdAt: string;
  /** Recorded by this distributor (only those can be cancelled, FR-CRT-08). */
  mine: boolean;
  /** Dairy issues and returns made at dispatch belong to an order. */
  orderId?: number | null;
}

/** Back-dating allowed when recording (the dairy's setting, Q-16: 3 days). */
export const CRATE_BACKDATE_DAYS = 3;

export interface RetailerInput {
  shopName: string;
  ownerName: string | null;
  mobile: string;
  altMobile: string | null;
  address: string | null;
  locality: string | null;
  city: string | null;
  pincode: string | null;
}

export interface CapturedLocation {
  latitude: number;
  longitude: number;
  accuracyM: number;
}

export type RetailerError = 'DUPLICATE';

const SHOPS = [
  ['Sharma General Store', 'Ramesh Sharma', 'Civil Lines'],
  ['Shree Ram Kirana', 'Suresh Yadav', 'Naka Hindola'],
  ['Jai Mata Di Dairy Booth', 'Sunita Verma', 'Rikabganj'],
  ['Krishna Sweets', 'Anil Mishra', 'Chowk'],
  ['Annapurna Milk Centre', 'Pooja Singh', 'Station Road'],
  ['Balaji Provision Store', 'Rakesh Pandey', 'Faizabad Road'],
  ['Hanuman Kirana', 'Vinod Tiwari', 'Civil Lines'],
  ['Laxmi Dairy Booth', 'Kavita Srivastava', 'Naka Hindola'],
  ['Ganga Milk Centre', 'Arun Gupta', 'Rikabganj'],
  ['Saraswati General Store', 'Deepak Yadav', 'Chowk'],
  ['Om Sweets', 'Neeraj Verma', 'Station Road'],
  ['Ganesh Provision Store', 'Mahesh Singh', 'Faizabad Road'],
  ['Shiv Kirana', 'Ramesh Pandey', 'Civil Lines'],
  ['Gupta Dairy Booth', 'Suresh Gupta', 'Naka Hindola'],
] as const;

const STREETS = [
  'Main Road',
  'Bazaar Gali',
  'Near Hanuman Mandir',
  'Market Lane',
  'Opp. Post Office',
];
const AYODHYA = { city: 'Ayodhya', pincode: '224001', lat: 26.7922, lng: 82.1998 };
const SEEDED_AT = '2026-11-01T05:00:00.000Z';

const codeOf = (id: number) => `R${String(10000 + id)}`;

function seed(): { retailers: Retailer[]; moves: CrateMove[] } {
  const today = businessDateOf(new Date());
  const retailers: Retailer[] = SHOPS.map(([shop, owner, locality], i) => {
    const id = i + 1;
    // Two shops without a location yet, one closed (as the web's seed).
    const located = i % 7 !== 3;
    const jitter = (n: number) => Number((n + (((id * 37) % 17) - 8) / 600).toFixed(5));
    return {
      id,
      code: codeOf(id),
      distributorId: 1,
      distributorName: PROFILE.firmName,
      shopName: shop,
      ownerName: owner,
      mobile: `+9194150${String(10000 + id * 731).slice(-5)}`,
      altMobile: i === 2 ? '+919839012345' : null,
      address: `${10 + id * 7}, ${STREETS[id % STREETS.length]}`,
      locality,
      city: AYODHYA.city,
      pincode: AYODHYA.pincode,
      routeId: ROUTE.id,
      routeName: ROUTE.name,
      latitude: located ? jitter(AYODHYA.lat) : null,
      longitude: located ? jitter(AYODHYA.lng + 0.004) : null,
      locationAccuracyM: located ? 6 + ((id * 5) % 17) : null,
      locationCapturedAt: located ? SEEDED_AT : null,
      status: i === 13 ? 'INACTIVE' : 'ACTIVE',
      statusReason: i === 13 ? 'Shop closed for renovation' : null,
      version: 1,
      updatedAt: SEEDED_AT,
    };
  });
  const moves: CrateMove[] = [];
  let n = 0;
  const add = (m: Pick<CrateMove, 'retailerId' | 'kind' | 'date' | 'quantity' | 'status'>) => {
    n += 1;
    moves.push({
      ...m,
      id: n,
      number: numberFor(moves, m.kind, m.date),
      notes: m.kind === 'ADJUSTMENT' ? 'Opening balance at go-live' : null,
      createdAt: `${m.date}T06:00:00.000Z`,
      mine: m.kind === 'RETAILER_ISSUE' || m.kind === 'RETAILER_RETURN',
    });
  };
  // The distributor's own opening balance, and what the dairy sent and took back.
  add({
    retailerId: null,
    kind: 'ADJUSTMENT',
    date: '2026-11-01',
    quantity: 96,
    status: 'VERIFIED',
  });
  for (const back of [3, 2, 1]) {
    const date = addDays(today, -back);
    add({
      retailerId: null,
      kind: 'DAIRY_ISSUE',
      date,
      quantity: 30 + back * 2,
      status: 'VERIFIED',
    });
    add({ retailerId: null, kind: 'DAIRY_RETURN', date, quantity: 26 + back, status: 'VERIFIED' });
  }
  for (const r of retailers) {
    add({
      retailerId: r.id,
      kind: 'ADJUSTMENT',
      date: '2026-11-01',
      quantity: 2 + ((r.id * 7) % 10),
      status: 'VERIFIED',
    });
    if (r.status === 'INACTIVE') continue;
    for (const back of [3, 2, 1]) {
      const date = addDays(today, -back);
      add({
        retailerId: r.id,
        kind: 'RETAILER_ISSUE',
        date,
        quantity: 2 + ((r.id + back) % 4),
        status: back > 1 ? 'VERIFIED' : 'SUBMITTED',
      });
      add({
        retailerId: r.id,
        kind: 'RETAILER_RETURN',
        date,
        quantity: 1 + ((r.id * back) % 4),
        status: back > 1 ? 'VERIFIED' : 'SUBMITTED',
      });
    }
  }
  return { retailers, moves };
}

/** `CR{YYMMDD}-{seq}` for returns, `CI…` for issues (FR-CRT-05); dairy and adjustments alike. */
const PREFIX: Record<CrateKind, string> = {
  RETAILER_RETURN: 'CR',
  RETAILER_ISSUE: 'CI',
  DAIRY_ISSUE: 'DI',
  DAIRY_RETURN: 'DR',
  ADJUSTMENT: 'CA',
};
function numberFor(moves: CrateMove[], kind: CrateKind, date: BusinessDate) {
  const head = `${PREFIX[kind]}${date.replace(/-/g, '').slice(2)}`;
  const seq = moves.filter((m) => m.number.startsWith(head)).length + 1;
  return `${head}-${String(seq).padStart(4, '0')}`;
}

const counts = (m: CrateMove) => m.status !== 'CANCELLED' && m.status !== 'REJECTED';

/** Crates the shop holds: issues add, returns take away (FR-CRT-10). */
export function crateBalance(moves: CrateMove[], retailerId: number): number {
  return moves
    .filter((m) => m.retailerId === retailerId && counts(m))
    .reduce((sum, m) => sum + (m.kind === 'RETAILER_RETURN' ? -m.quantity : m.quantity), 0);
}

/** Crates with the distributor: from the dairy and shops, less what went back or out. */
export function heldBalance(moves: CrateMove[]): number {
  return moves.filter(counts).reduce((sum, m) => {
    if (m.retailerId === null) return sum + (m.kind === 'DAIRY_RETURN' ? -m.quantity : m.quantity);
    if (m.kind === 'RETAILER_ISSUE') return sum - m.quantity;
    if (m.kind === 'RETAILER_RETURN') return sum + m.quantity;
    return sum;
  }, 0);
}

/** FR-CRT-08: the distributor's own return, still recorded, on the same day. */
export const canCancelMove = (m: CrateMove, now = new Date()) =>
  // Not sent yet (offline, a negative id): discarded from the sync centre instead.
  m.id >= 0 &&
  m.mine &&
  m.kind === 'RETAILER_RETURN' &&
  m.status === 'SUBMITTED' &&
  businessDateOf(new Date(m.createdAt)) === businessDateOf(now);

export function retailerStats(retailers: Retailer[]) {
  return {
    total: retailers.length,
    active: retailers.filter((r) => r.status === 'ACTIVE').length,
    inactive: retailers.filter((r) => r.status === 'INACTIVE').length,
    missingLocation: retailers.filter((r) => r.latitude === null).length,
  };
}

/** Another active shop of this distributor already uses the number (FR-RET-05). */
const clash = (retailers: Retailer[], mobile: string, except?: number) =>
  retailers.some((r) => r.status === 'ACTIVE' && r.mobile === mobile && r.id !== except);

/** The demo answers at once; with the API (live-retailers.ts) the answer comes later. */
type Maybe<T> = T | Promise<T>;

interface RetailersState {
  retailers: Retailer[];
  moves: CrateMove[];
  add: (
    input: RetailerInput,
    location: CapturedLocation | null,
  ) => Maybe<{ retailer: Retailer } | { error: RetailerError }>;
  update: (
    id: number,
    input: RetailerInput,
  ) => Maybe<{ retailer: Retailer } | { error: RetailerError }>;
  setStatus: (
    id: number,
    reason: string,
  ) => Maybe<{ retailer: Retailer } | { error: RetailerError }>;
  setLocation: (id: number, location: CapturedLocation) => Maybe<void>;
  /** Record a return from, or an issue to, a shop (FR-CRT-01..05). */
  recordCrates: (input: {
    kind: 'RETAILER_RETURN' | 'RETAILER_ISSUE';
    retailerId: number;
    date: BusinessDate;
    quantity: number;
    notes: string | null;
  }) => Maybe<CrateMove>;
  cancelCrates: (id: number) => Maybe<boolean>;
  /**
   * The dairy's check of a recorded return (crates.verify, FR-CRT-07): verify
   * as counted, or reject; a corrected count or a rejection needs remarks.
   */
  verifyCrates: (
    id: number,
    decision: 'VERIFIED' | 'REJECTED',
    counted: number,
    remarks: string | null,
  ) => boolean;
  /** Staff (crates.dairy / crates.adjust): crates sent or brought back outside dispatch, or an adjustment. */
  recordDairyMove: (input: {
    kind: 'DAIRY_ISSUE' | 'DAIRY_RETURN' | 'ADJUSTMENT';
    date: BusinessDate;
    quantity: number;
    notes: string | null;
  }) => CrateMove;
  /** Staff at dispatch (crates.dairy): crates given with an order and taken back, replacing earlier figures. */
  setDairyCrates: (orderId: number, date: BusinessDate, given: number, takenBack: number) => void;
}

const initial = seed();

export const useRetailers = create<RetailersState>((set, get) => ({
  ...initial,
  add: (input, location) => {
    const { retailers } = get();
    if (clash(retailers, input.mobile)) return { error: 'DUPLICATE' };
    const id = Math.max(0, ...retailers.map((r) => r.id)) + 1;
    const now = new Date().toISOString();
    const retailer: Retailer = {
      id,
      code: codeOf(id),
      distributorId: 1,
      distributorName: PROFILE.firmName,
      ...input,
      routeId: ROUTE.id,
      routeName: ROUTE.name,
      latitude: location?.latitude ?? null,
      longitude: location?.longitude ?? null,
      locationAccuracyM: location ? Math.round(location.accuracyM) : null,
      locationCapturedAt: location ? now : null,
      status: 'ACTIVE',
      statusReason: null,
      version: 1,
      updatedAt: now,
    };
    set({ retailers: [retailer, ...retailers] });
    return { retailer };
  },
  update: (id, input) => {
    const { retailers } = get();
    const r = retailers.find((x) => x.id === id);
    if (!r) return { error: 'DUPLICATE' };
    if (r.status === 'ACTIVE' && clash(retailers, input.mobile, id)) return { error: 'DUPLICATE' };
    const next: Retailer = {
      ...r,
      ...input,
      version: r.version + 1,
      updatedAt: new Date().toISOString(),
    };
    set({ retailers: retailers.map((x) => (x.id === id ? next : x)) });
    return { retailer: next };
  },
  setStatus: (id, reason) => {
    const { retailers } = get();
    const r = retailers.find((x) => x.id === id)!;
    const status = r.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    if (status === 'ACTIVE' && clash(retailers, r.mobile, id)) return { error: 'DUPLICATE' };
    const next: Retailer = {
      ...r,
      status,
      statusReason: reason,
      version: r.version + 1,
      updatedAt: new Date().toISOString(),
    };
    set({ retailers: retailers.map((x) => (x.id === id ? next : x)) });
    return { retailer: next };
  },
  recordCrates: (input) => {
    const moves = get().moves;
    const move: CrateMove = {
      id: Math.max(0, ...moves.map((m) => m.id)) + 1,
      retailerId: input.retailerId,
      kind: input.kind,
      date: input.date,
      quantity: input.quantity,
      status: 'SUBMITTED',
      number: numberFor(moves, input.kind, input.date),
      notes: input.notes,
      createdAt: new Date().toISOString(),
      mine: true,
    };
    set({ moves: [...moves, move] });
    return move;
  },
  cancelCrates: (id) => {
    const m = get().moves.find((x) => x.id === id);
    if (!m || !canCancelMove(m)) return false;
    set((s) => ({
      moves: s.moves.map((x) => (x.id === id ? { ...x, status: 'CANCELLED' as const } : x)),
    }));
    return true;
  },
  verifyCrates: (id, decision, counted, remarks) => {
    const m = get().moves.find((x) => x.id === id);
    if (!m || m.kind !== 'RETAILER_RETURN' || m.status !== 'SUBMITTED') return false;
    const corrected = decision === 'VERIFIED' && counted !== m.quantity;
    if ((decision === 'REJECTED' || corrected) && !remarks?.trim()) return false;
    set((s) => ({
      moves: s.moves.map((x) =>
        x.id === id
          ? {
              ...x,
              status: decision,
              quantity: corrected ? counted : x.quantity,
              recordedQuantity: corrected ? x.quantity : undefined,
              remarks: remarks?.trim() || null,
            }
          : x,
      ),
    }));
    return true;
  },
  recordDairyMove: (input) => {
    const moves = get().moves;
    const move: CrateMove = {
      id: Math.max(0, ...moves.map((m) => m.id)) + 1,
      retailerId: null,
      kind: input.kind,
      date: input.date,
      quantity: input.quantity,
      status: 'VERIFIED',
      number: numberFor(moves, input.kind, input.date),
      notes: input.notes,
      createdAt: new Date().toISOString(),
      mine: false,
    };
    set({ moves: [...moves, move] });
    return move;
  },
  setDairyCrates: (orderId, date, given, takenBack) =>
    set((s) => {
      const kept = s.moves.filter((m) => m.orderId !== orderId);
      const next = [...kept];
      const add = (kind: 'DAIRY_ISSUE' | 'DAIRY_RETURN', quantity: number) => {
        if (quantity <= 0) return;
        next.push({
          id: Math.max(0, ...next.map((m) => m.id)) + 1,
          retailerId: null,
          kind,
          date,
          quantity,
          status: 'VERIFIED',
          number: numberFor(next, kind, date),
          notes: null,
          createdAt: new Date().toISOString(),
          mine: false,
          orderId,
        });
      };
      add('DAIRY_ISSUE', given);
      add('DAIRY_RETURN', takenBack);
      return { moves: next };
    }),
  setLocation: (id, location) =>
    set((s) => ({
      retailers: s.retailers.map((x) =>
        x.id === id
          ? {
              ...x,
              latitude: Number(location.latitude.toFixed(6)),
              longitude: Number(location.longitude.toFixed(6)),
              locationAccuracyM: Math.round(location.accuracyM),
              locationCapturedAt: new Date().toISOString(),
              version: x.version + 1,
              updatedAt: new Date().toISOString(),
            }
          : x,
      ),
    })),
}));

/** Links to the retailer screens. */
export const retailerHref = (id: number) => `/retailers/${id}` as Href;
export const editRetailerHref = (id: number) => `/retailers/${id}/edit` as Href;
export const NEW_RETAILER = '/retailers/new' as Href;

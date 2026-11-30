/**
 * Every distributor's retailers for staff on the phone (DEC-055 part 2), as
 * the web admin's Retailers: 14 shops per active distributor from the same
 * kind of seed (apps/web/src/mocks/parties-data.ts seedRetailers), status
 * changes with a reason (FR-RET-07) and moving a shop to another distributor
 * (retailers.reassign) on that distributor's route, kept in the history.
 *
 * Govind Kumar's (SD10001) shops are his app's own (useRetailers), so a
 * change here shows in his Retailers at once. Until the API exists.
 */
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { isApiError } from '@dms/api-client';
import type { Retailer } from '@dms/contracts';
import { LIVE, retailers as retailersApi } from '../api';
import { useRetailers } from '../demo-retailers';
import { DISTRIBUTORS, distributorOf, GOVIND, routeOf, useDairy } from './dairy';
import { audit } from './platform';

const PLACES: Record<number, { city: string; pincode: string; lat: number; lng: number }> = {
  1: { city: 'Ayodhya', pincode: '224001', lat: 26.7922, lng: 82.1998 },
  2: { city: 'Lucknow', pincode: '226001', lat: 26.8467, lng: 80.9462 },
  3: { city: 'Lucknow', pincode: '226010', lat: 26.8721, lng: 81.0019 },
};
const SHOP_WORDS = [
  'Sharma',
  'Gupta',
  'Shree Ram',
  'Jai Mata Di',
  'Krishna',
  'Annapurna',
  'Balaji',
  'Hanuman',
  'Laxmi',
  'Ganga',
  'Saraswati',
  'Om',
  'Ganesh',
  'Shiv',
];
const SHOP_KINDS = [
  'General Store',
  'Kirana',
  'Dairy Booth',
  'Sweets',
  'Milk Centre',
  'Provision Store',
];
const OWNERS = [
  'Ramesh',
  'Suresh',
  'Mahesh',
  'Anil',
  'Sunita',
  'Pooja',
  'Rakesh',
  'Vinod',
  'Kavita',
  'Arun',
  'Deepak',
  'Neeraj',
];
const SURNAMES = ['Gupta', 'Yadav', 'Verma', 'Mishra', 'Singh', 'Pandey', 'Srivastava', 'Tiwari'];
const LOCALITIES = [
  'Civil Lines',
  'Naka Hindola',
  'Gomti Nagar',
  'Aliganj',
  'Indira Nagar',
  'Rikabganj',
  'Chowk',
  'Station Road',
  'Kaiserbagh',
  'Faizabad Road',
];
const SEEDED_AT = '2026-11-01T04:30:00.000Z';

function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 14 shops per active distributor but Govind Kumar: one closed, two without a location. */
function seed(): Retailer[] {
  const out: Retailer[] = [];
  let id = 1000;
  for (const d of DISTRIBUTORS.filter((x) => x.status === 'ACTIVE' && x.id !== GOVIND)) {
    const r = rng(d.id * 7919);
    const routeId = d.routeId ?? 1;
    const place = PLACES[routeId] ?? PLACES[1]!;
    const route = routeOf(routeId);
    for (let i = 0; i < 14; i += 1) {
      id += 1;
      const located = i % 7 !== 3;
      const shop = `${SHOP_WORDS[Math.floor(r() * SHOP_WORDS.length)]} ${SHOP_KINDS[Math.floor(r() * SHOP_KINDS.length)]}`;
      const owner = `${OWNERS[Math.floor(r() * OWNERS.length)]} ${SURNAMES[Math.floor(r() * SURNAMES.length)]}`;
      const locality = LOCALITIES[(id + i) % LOCALITIES.length]!;
      out.push({
        id,
        code: `R${String(10000 + id)}`,
        distributorId: d.id,
        distributorName: d.firmName,
        shopName: shop,
        ownerName: owner,
        mobile: `+919${String(100000000 + id * 73_317).slice(-9)}`,
        altMobile: null,
        address: `${Math.floor(r() * 300) + 1}, ${locality}`,
        locality,
        city: place.city,
        pincode: place.pincode,
        routeId,
        routeName: route?.nameEn ?? '',
        latitude: located ? Number((place.lat + (r() - 0.5) / 30).toFixed(5)) : null,
        longitude: located ? Number((place.lng + (r() - 0.5) / 30).toFixed(5)) : null,
        locationAccuracyM: located ? Math.round(5 + r() * 20) : null,
        locationCapturedAt: located ? SEEDED_AT : null,
        status: i === 13 ? 'INACTIVE' : 'ACTIVE',
        statusReason: i === 13 ? 'Shop closed for renovation' : null,
        version: 1,
        updatedAt: SEEDED_AT,
      });
    }
  }
  return out;
}

export interface Reassignment {
  retailerId: number;
  fromDistributorId: number;
  toDistributorId: number;
  reason: string;
  by: string;
  at: string;
}

interface StaffRetailersState {
  others: Retailer[];
  moves: Reassignment[];
}

export const useStaffRetailers = create<StaffRetailersState>(() => ({ others: seed(), moves: [] }));

/** Every retailer: Govind Kumar's (his app's store) and the others. */
export function useAllRetailers(): Retailer[] {
  const mine = useRetailers((s) => s.retailers);
  const others = useStaffRetailers((s) => s.others);
  // With the API every shop comes from it (loaded for the crate desk and the shop screens).
  return LIVE ? mine : [...mine, ...others];
}

export type StaffRetailerError =
  'REASON_REQUIRED' | 'DUPLICATE' | 'SAME_DISTRIBUTOR' | 'NOT_ACTIVE';

/** Activate or deactivate with a reason (FR-RET-07). Returns the new status. */
export function toggleRetailerStatus(
  r: Retailer,
  reason: string,
  who = '',
): StaffRetailerError | null {
  if (!reason.trim()) return 'REASON_REQUIRED';
  const logIt = () =>
    audit({
      actor: who || null,
      action: `retailer.status.${r.status === 'ACTIVE' ? 'inactive' : 'active'}`,
      entityType: 'retailer',
      entityId: r.code,
      before: { status: r.status },
      after: { reason: reason.trim() },
    });
  if (r.distributorId === GOVIND) {
    const res = useRetailers.getState().setStatus(r.id, reason.trim());
    if ('error' in res) return res.error;
    logIt();
    return null;
  }
  const others = useStaffRetailers.getState().others;
  const next: Retailer['status'] = r.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
  // Activating: the mobile must stay unique among the distributor's active shops (FR-RET-05).
  if (
    next === 'ACTIVE' &&
    others.some(
      (x) =>
        x.id !== r.id &&
        x.distributorId === r.distributorId &&
        x.status === 'ACTIVE' &&
        x.mobile === r.mobile,
    )
  )
    return 'DUPLICATE';
  const at = new Date().toISOString();
  useStaffRetailers.setState({
    others: others.map((x) =>
      x.id === r.id
        ? {
            ...x,
            status: next,
            statusReason: next === 'INACTIVE' ? reason.trim() : null,
            version: x.version + 1,
            updatedAt: at,
          }
        : x,
    ),
  });
  logIt();
  return null;
}

/**
 * Move a shop to another active distributor, onto that distributor's route
 * (retailers.reassign). The mobile must not clash with the new distributor's
 * active shops; the move is kept in the history.
 */
export function reassignRetailer(
  r: Retailer,
  toDistributorId: number,
  reason: string,
  who: string,
): StaffRetailerError | null {
  if (!reason.trim()) return 'REASON_REQUIRED';
  if (toDistributorId === r.distributorId) return 'SAME_DISTRIBUTOR';
  const to = distributorOf(toDistributorId);
  if (!to || to.status !== 'ACTIVE' || to.routeId === null) return 'NOT_ACTIVE';
  const mine = useRetailers.getState().retailers;
  const others = useStaffRetailers.getState().others;
  if (
    r.status === 'ACTIVE' &&
    [...mine, ...others].some(
      (x) => x.distributorId === toDistributorId && x.status === 'ACTIVE' && x.mobile === r.mobile,
    )
  )
    return 'DUPLICATE';
  const at = new Date().toISOString();
  const route = routeOf(to.routeId);
  const moved: Retailer = {
    ...r,
    distributorId: to.id,
    distributorName: to.firmName,
    routeId: to.routeId,
    routeName: route?.nameEn ?? '',
    version: r.version + 1,
    updatedAt: at,
  };
  // Take it out of whichever store held it and into the new one.
  if (r.distributorId === GOVIND)
    useRetailers.setState({ retailers: mine.filter((x) => x.id !== r.id) });
  const rest = others.filter((x) => x.id !== r.id);
  if (to.id === GOVIND) {
    useRetailers.setState({ retailers: [moved, ...useRetailers.getState().retailers] });
    useStaffRetailers.setState({ others: rest });
  } else useStaffRetailers.setState({ others: [moved, ...rest] });
  useStaffRetailers.setState((s) => ({
    moves: [
      {
        retailerId: r.id,
        fromDistributorId: r.distributorId,
        toDistributorId: to.id,
        reason: reason.trim(),
        by: who,
        at,
      },
      ...s.moves,
    ],
  }));
  audit({
    actor: who,
    action: 'retailer.reassign',
    entityType: 'retailer',
    entityId: r.code,
    before: { distributorId: r.distributorId },
    after: { distributorId: to.id, reason: reason.trim() },
  });
  return null;
}

/**
 * A shop added by staff for a distributor (retailers.create; the retailer
 * import). Govind Kumar's goes into his app's list. The mobile must be unique
 * among that distributor's active shops (FR-RET-05).
 */
export function createRetailerFor(
  distributorId: number,
  input: {
    shopName: string;
    ownerName: string | null;
    mobile: string;
    address: string | null;
    locality: string | null;
    city: string | null;
    pincode: string | null;
  },
  who: string,
): Retailer | StaffRetailerError {
  const d = distributorOf(distributorId);
  if (!d || d.status !== 'ACTIVE' || d.routeId === null) return 'NOT_ACTIVE';
  const mine = useRetailers.getState().retailers;
  const others = useStaffRetailers.getState().others;
  if (
    [...mine, ...others].some(
      (x) =>
        x.distributorId === distributorId && x.status === 'ACTIVE' && x.mobile === input.mobile,
    )
  )
    return 'DUPLICATE';
  if (distributorId === GOVIND) {
    // The staff app is still on the demo data, where adding answers at once.
    const res = useRetailers.getState().add({ ...input, altMobile: null }, null) as Awaited<
      ReturnType<ReturnType<typeof useRetailers.getState>['add']>
    >;
    if ('error' in res) return 'DUPLICATE';
    audit({
      actor: who,
      action: 'retailer.create',
      entityType: 'retailer',
      entityId: res.retailer.code,
      before: null,
      after: { shopName: res.retailer.shopName },
    });
    return res.retailer;
  }
  const id = Math.max(1000, ...others.map((x) => x.id)) + 1;
  const at = new Date().toISOString();
  const route = routeOf(d.routeId);
  const r: Retailer = {
    id,
    code: `R${String(10000 + id)}`,
    distributorId,
    distributorName: d.firmName,
    ...input,
    altMobile: null,
    routeId: d.routeId,
    routeName: route?.nameEn ?? '',
    latitude: null,
    longitude: null,
    locationAccuracyM: null,
    locationCapturedAt: null,
    status: 'ACTIVE',
    statusReason: null,
    version: 1,
    updatedAt: at,
  };
  useStaffRetailers.setState({ others: [r, ...others] });
  audit({
    actor: who,
    action: 'retailer.create',
    entityType: 'retailer',
    entityId: r.code,
    before: null,
    after: { shopName: r.shopName },
  });
  return r;
}

// --- With the API ---------------------------------------------------------------------------------

const keepShop = (r: Retailer) =>
  useRetailers.setState((s) => ({ retailers: s.retailers.map((x) => (x.id === r.id ? r : x)) }));

const codeOf = (err: unknown) => (isApiError(err) ? err.code : 'NETWORK');

/** Activate or deactivate a shop on the API, with the reason; null when done, else why not. */
export async function toggleRetailerStatusLive(
  r: Retailer,
  reason: string,
): Promise<string | null> {
  if (!reason.trim()) return 'REASON_REQUIRED';
  try {
    keepShop(
      await retailersApi.setStatus(
        r.id,
        r.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
        reason.trim(),
      ),
    );
    return null;
  } catch (err) {
    return codeOf(err);
  }
}

/** Move a shop to another distributor (on their main route), with the reason. */
export async function reassignRetailerLive(
  r: Retailer,
  toDistributorId: number,
  reason: string,
): Promise<string | null> {
  if (!reason.trim()) return 'REASON_REQUIRED';
  if (toDistributorId === r.distributorId) return 'SAME_DISTRIBUTOR';
  const to = distributorOf(toDistributorId);
  if (!to || to.status !== 'ACTIVE' || to.routeId === null) return 'NOT_ACTIVE';
  try {
    keepShop(await retailersApi.reassign(r.id, toDistributorId, to.routeId, reason.trim()));
    return null;
  } catch (err) {
    return codeOf(err);
  }
}

/** With the API: a shop's moves between distributors, read while its page is open. */
export function useLiveShopHistory(retailerId: number) {
  useQuery({
    queryKey: ['live-shop-history', retailerId],
    enabled: LIVE,
    queryFn: async () => {
      const rows = await retailersApi.history(retailerId);
      const idOf = (name: string) =>
        DISTRIBUTORS.concat(useDairy.getState().added).find((d) => d.firmName === name)?.id ?? 0;
      useStaffRetailers.setState((s) => ({
        moves: [
          ...s.moves.filter((m) => m.retailerId !== retailerId),
          ...rows.map((r) => ({
            retailerId,
            fromDistributorId: idOf(r.fromDistributorName),
            toDistributorId: idOf(r.toDistributorName),
            reason: r.reason,
            by: r.byName,
            at: r.at,
          })),
        ],
      }));
      return rows.length;
    },
  });
}

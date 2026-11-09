/**
 * Mock API state. Persisted to localStorage so a page reload keeps the
 * session, the way the real httpOnly refresh cookie would.
 */
import {
  permissionsWithPages,
  SYSTEM_ROLE_PERMISSIONS,
  type SystemRole,
  type AppSettings,
  type AuditLog,
  type Category,
  type CrateType,
  type DeliveryCycle,
  type DocumentType,
  type Grn,
  type NonDeliveryDate,
  type Permission,
  type Principal,
  type Product,
  type Route,
  type Uom,
} from '@dms/contracts';
import {
  SEED_CATEGORIES,
  SEED_CRATE_TYPES,
  SEED_DELIVERY_CYCLES,
  SEED_DOCUMENT_TYPES,
  SEED_NON_DELIVERY_DATES,
  SEED_PRODUCTS,
  SEED_ROUTES,
  SEED_UOM,
  seedPrices,
  type StoredPrice,
} from './catalogue-data';
import { DISTRIBUTORS, USERS, type MockDistributor, type MockUser } from './data';
import { seedCrates, type StoredCrateTxn } from './crates-data';
import {
  seedNotifications,
  type StoredAnnouncement,
  type StoredNotification,
} from './notifications-data';
import type { StoredExportJob } from './reports';
import {
  seedPayments,
  type StoredCreditApplication,
  type StoredPayment,
  type StoredPaymentIntent,
} from './accounts-data';
import { seedOrders, type StoredOrder, type StoredWindowExtension } from './orders-data';
import {
  distributorDetails,
  seedAudit,
  seedBankAccounts,
  seedDocuments,
  seedRetailers,
  seedRoles,
  seedSettings,
  type DistributorDetails,
  type StoredBankAccount,
  type StoredDocument,
  type StoredReassignment,
  type StoredRetailer,
  type StoredRole,
} from './parties-data';

/** A distributor as the mock stores it: sign-in summary plus full details. */
export type StoredDistributor = MockDistributor & DistributorDetails;

const STORAGE_KEY = 'dms.mock.db';
export const ACCESS_TTL_MS = 15 * 60_000;

interface MockState {
  users: MockUser[];
  distributors: StoredDistributor[];
  accessTokens: Record<string, { userId: number; expiresAt: number }>;
  refreshTokens: Record<string, { userId: number; family: string; used: boolean }>;
  /** Stands in for the httpOnly refresh cookie of this browser. */
  cookie: string | null;
  registrationTokens: Record<string, string>;
  otp: Record<string, { sends: number[]; attempts: number }>;
  challenges: Record<string, number>;
  idempotency: Record<string, unknown>;
  routes: Route[];
  deliveryCycles: DeliveryCycle[];
  nonDeliveryDates: NonDeliveryDate[];
  /** Order windows the dairy kept open past the cutoff for one distributor (DEC-057). */
  windowExtensions: StoredWindowExtension[];
  uom: Uom[];
  crateTypes: CrateType[];
  documentTypes: DocumentType[];
  categories: Category[];
  products: Product[];
  prices: StoredPrice[];
  /** Validated price-import rows waiting for commit, by import id. */
  priceImports: Record<string, Omit<StoredPrice, 'id'>[]>;
  documents: StoredDocument[];
  bankAccounts: StoredBankAccount[];
  retailers: StoredRetailer[];
  reassignments: StoredReassignment[];
  roles: StoredRole[];
  settings: AppSettings;
  audit: AuditLog[];
  orders: StoredOrder[];
  /** Last order number used per "{CYCLE}{date}" prefix (FR-ORD-10). */
  orderCounters: Record<string, number>;
  /** Goods received notes (DEC-059), and their numbers per financial year. */
  grns: Grn[];
  grnCounters: Record<string, number>;
  /** DEC-071: dispatch slip numbers per financial year (missing in older saved demos). */
  slipCounters?: Record<string, number>;
  /** Stock corrections and opening balances, signed pieces (stock.adjust). */
  stockAdjustments: StoredStockAdjustment[];
  crateTxns: StoredCrateTxn[];
  /** Last crate transaction number per "{PREFIX}{date}" (FR-CRT-05). */
  crateCounters: Record<string, number>;
  notifications: StoredNotification[];
  announcements: StoredAnnouncement[];
  exportJobs: StoredExportJob[];
  payments: StoredPayment[];
  paymentIntents: StoredPaymentIntent[];
  /** DEC-061: credit the distributor chose to use on an order ("Use my credit"). */
  creditApplications: StoredCreditApplication[];
}

/** Bump when the seed shape changes so stale browser copies are replaced. */
const SEED_VERSION = 26;

function seed(): MockState {
  const users = structuredClone(USERS).map((u) => ({
    status: 'ACTIVE' as const,
    lastLoginAt: u.userType === 'STAFF' ? '2026-11-19T04:10:00.000Z' : null,
    createdAt: '2025-05-01T05:30:00.000Z',
    ...u,
  }));
  const distributors: StoredDistributor[] = structuredClone(DISTRIBUTORS).map((d) => ({
    ...d,
    ...distributorDetails(
      d.id,
      d.status,
      d.primaryRouteId,
      d.submittedAt,
      users.find((u) => u.distributorId === d.id)?.mobile ?? null,
    ),
  }));
  // Every approved distributor signs in with OTP on their mobile, so each gets a login.
  for (const d of distributors.filter(
    (x) => x.code && !users.some((u) => u.distributorId === x.id),
  )) {
    users.push({
      id: 200 + d.id,
      userType: 'DISTRIBUTOR',
      fullName: d.ownerName,
      mobile: d.mobile,
      email: d.email,
      password: null,
      twoFactor: false,
      roles: ['DISTRIBUTOR'],
      routeIds: [],
      language: 'hi',
      distributorId: d.id,
      status: 'ACTIVE',
      lastLoginAt: null,
      createdAt: d.createdAt,
    });
  }
  const retailers = seedRetailers(distributors);
  const { orders, orderCounters } = ordersSeed(distributors);
  return {
    users,
    distributors,
    accessTokens: {},
    refreshTokens: {},
    cookie: null,
    registrationTokens: {},
    otp: {},
    challenges: {},
    idempotency: {},
    routes: structuredClone(SEED_ROUTES),
    deliveryCycles: structuredClone(SEED_DELIVERY_CYCLES),
    nonDeliveryDates: structuredClone(SEED_NON_DELIVERY_DATES),
    windowExtensions: [],
    uom: structuredClone(SEED_UOM),
    crateTypes: structuredClone(SEED_CRATE_TYPES),
    documentTypes: structuredClone(SEED_DOCUMENT_TYPES),
    categories: structuredClone(SEED_CATEGORIES),
    products: structuredClone(SEED_PRODUCTS),
    prices: seedPrices(),
    priceImports: {},
    documents: seedDocuments(distributors),
    bankAccounts: seedBankAccounts(distributors),
    retailers,
    reassignments: [],
    roles: seedRoles(),
    settings: seedSettings(),
    audit: seedAudit(),
    orders,
    orderCounters,
    grns: [],
    grnCounters: {},
    stockAdjustments: [],
    ...seedCrates({ distributors, retailers, orders, products: SEED_PRODUCTS }),
    notifications: seedNotifications(users),
    announcements: [],
    exportJobs: [],
    payments: seedPayments(orders),
    paymentIntents: [],
    creditApplications: [],
  };
}

function ordersSeed(distributors: StoredDistributor[]) {
  const { orders, counters } = seedOrders({
    distributors,
    products: SEED_PRODUCTS,
    prices: seedPrices(),
    cycles: SEED_DELIVERY_CYCLES,
  });
  return { orders, orderCounters: counters };
}

/**
 * Clears every order and crate record, so the business can walk the whole
 * flow from a first order: orders and their numbers, payments, payment
 * requests, all crate movements including opening balances (every distributor
 * and shop starts at zero crates) and notifications about orders, payments
 * and crates. Distributors, products, prices, users and settings are kept.
 * Demo only.
 */
export interface StoredStockAdjustment {
  id: number;
  date: string;
  productId: number;
  pieces: number;
  reason: string;
  by: string;
  at: string;
}

export function clearOrderData(target: MockState = state): void {
  target.orders = [];
  target.orderCounters = {};
  // Stock follows orders and receipts, so a clean start clears GRNs and corrections too.
  target.grns = [];
  target.grnCounters = {};
  target.slipCounters = {};
  target.stockAdjustments = [];
  target.payments = [];
  target.paymentIntents = [];
  target.creditApplications = [];
  target.crateTxns = [];
  target.crateCounters = {};
  target.notifications = target.notifications.filter(
    (n) =>
      n.entityType !== 'order' &&
      n.entityType !== 'crate_txn' &&
      n.entityType !== 'account' &&
      !/^(order|payment|crate|account)/.test(n.type),
  );
  target.idempotency = {};
}

/**
 * The business uses one crate, the milk crate (2026-11-25). Data saved in a
 * browser before then may still hold the old curd and beverage crates: move
 * every product and crate record onto the milk crate and drop the others.
 * Idempotent.
 */
export function onlyMilkCrate(target: MockState): boolean {
  const milk = target.crateTypes.find((c) => c.code === 'MILK-14') ?? target.crateTypes[0];
  if (!milk || target.crateTypes.length === 1) return false;
  const others = new Set(target.crateTypes.filter((c) => c.id !== milk.id).map((c) => c.id));
  target.crateTypes = [milk];
  for (const p of target.products)
    if (p.crateTypeId !== null && others.has(p.crateTypeId)) p.crateTypeId = milk.id;
  for (const t of target.crateTxns) {
    const merged = new Map<number, (typeof t.items)[number]>();
    for (const i of t.items) {
      const id = others.has(i.crateTypeId) ? milk.id : i.crateTypeId;
      const had = merged.get(id);
      merged.set(
        id,
        had
          ? {
              ...had,
              quantity: had.quantity + i.quantity,
              verifiedQuantity:
                had.verifiedQuantity === null && i.verifiedQuantity === null
                  ? null
                  : (had.verifiedQuantity ?? had.quantity) + (i.verifiedQuantity ?? i.quantity),
            }
          : { ...i, crateTypeId: id },
      );
    }
    t.items = [...merged.values()];
  }
  return true;
}

/**
 * Marks that this browser's demo data was cleared once. A new key clears again
 * on the next load: v2 (2026-11-25) also clears crates; v3 goes with the move
 * from territories to routes (seed 24), which reseeds every browser.
 */
const ORDERS_CLEARED_KEY = 'dms.mock.ordersCleared.v4';

let state: MockState = load();

function load(): MockState {
  let loaded: MockState | null = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const stored = JSON.parse(raw) as MockState & { seedVersion?: number };
      if (stored.seedVersion === SEED_VERSION) loaded = stored;
    }
  } catch {
    // Fall through to a fresh seed.
  }
  // Freshly made demo data (first visit, or a new seed version) starts with no orders.
  const fresh = loaded === null;
  loaded ??= seed();
  // DEC-061 added credit use; saved demo data from before it has none yet.
  loaded.creditApplications ??= [];
  // Pack photos added since this browser saved the demo reach products that still have none.
  for (const p of loaded.products) {
    const seeded = SEED_PRODUCTS.find((s) => s.id === p.id && s.sku === p.sku);
    if (!p.images?.length && seeded?.images.length) p.images = structuredClone(seeded.images);
  }
  // New permissions reach the built-in roles in saved demo data (e.g. assistant.use, DEC-066).
  for (const role of loaded.roles.filter((r) => r.isSystem)) {
    const want = SYSTEM_ROLE_PERMISSIONS[role.code as SystemRole] ?? [];
    for (const p of want) if (!role.permissions.includes(p)) role.permissions.push(p);
  }
  if (onlyMilkCrate(loaded)) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...loaded, seedVersion: SEED_VERSION }));
    } catch {
      // Storage unavailable: converted for this page view only.
    }
  }
  // The business asked to start the demo with no orders, once; tests keep the seeded ones.
  if (import.meta.env.MODE !== 'test' && (fresh || !localStorage.getItem(ORDERS_CLEARED_KEY))) {
    clearOrderData(loaded);
    try {
      localStorage.setItem(ORDERS_CLEARED_KEY, new Date().toISOString());
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...loaded, seedVersion: SEED_VERSION }));
    } catch {
      // Storage unavailable: cleared for this page view only.
    }
  }
  return loaded;
}

export function db(): MockState {
  return state;
}

/**
 * Keeps this tab's mock in step with the others: when another tab (a
 * dispatcher, a distributor) saves, reload its copy so this tab neither shows
 * stale data nor overwrites their change on its next save. Returns a function
 * that stops listening.
 */
export function followOtherTabs(onChange: () => void): () => void {
  const listen = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY) return;
    state = load();
    onChange();
  };
  window.addEventListener('storage', listen);
  return () => window.removeEventListener('storage', listen);
}

export function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, seedVersion: SEED_VERSION }));
  } catch {
    // Storage unavailable: the mock still works for this page view.
  }
}

/** Resets the mock to its seed (used by tests and the "reset demo data" action). */
export function resetMockDb(): void {
  state = seed();
  persist();
}

export function randomToken(): string {
  return crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
}

export function issueSession(userId: number, family: string = crypto.randomUUID()) {
  const accessToken = randomToken();
  const refreshToken = randomToken();
  const expiresAt = Date.now() + ACCESS_TTL_MS;
  state.accessTokens[accessToken] = { userId, expiresAt };
  state.refreshTokens[refreshToken] = { userId, family, used: false };
  state.cookie = refreshToken;
  persist();
  return {
    accessToken,
    accessTokenExpiresAt: new Date(expiresAt).toISOString(),
  };
}

export function revokeFamily(family: string): void {
  for (const [token, entry] of Object.entries(state.refreshTokens)) {
    if (entry.family === family) delete state.refreshTokens[token];
  }
  state.cookie = null;
  persist();
}

export function userFromAuthHeader(header: string | null): MockUser | 'expired' | null {
  const token = header?.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const entry = state.accessTokens[token];
  if (!entry) return 'expired';
  if (entry.expiresAt < Date.now()) {
    delete state.accessTokens[token];
    return 'expired';
  }
  return state.users.find((u) => u.id === entry.userId) ?? null;
}

export function distributorOf(user: MockUser): MockDistributor | null {
  return state.distributors.find((d) => d.id === user.distributorId) ?? null;
}

export function principalFor(user: MockUser): Principal {
  const distributor = distributorOf(user);
  let permissions = permissionsOf(user);
  // Applicants can only see their own application until approved.
  if (distributor && distributor.status !== 'ACTIVE') permissions = ['profile.view'];
  const primary = state.routes.find((t) => t.id === distributor?.primaryRouteId) ?? null;
  return {
    userId: user.id,
    userType: user.userType,
    fullName: user.fullName,
    mobile: user.mobile,
    email: user.email,
    language: user.language,
    roles: user.roles,
    permissions,
    distributor: distributor
      ? {
          id: distributor.id,
          code: distributor.code,
          firmName: distributor.firmName,
          status: distributor.status,
          primaryRoute: primary
            ? { id: primary.id, code: primary.code, name: primary.nameEn }
            : null,
        }
      : null,
    routeIds: user.routeIds,
    pages: user.userType === 'STAFF' ? (user.pages ?? null) : null,
  };
}

/** Next id for a table (the real database uses auto-increment). */
export function nextId(rows: readonly { id: number }[]): number {
  return rows.reduce((max, row) => Math.max(max, row.id), 0) + 1;
}

/**
 * Union of the permissions of every role the user holds (system or custom),
 * adjusted by the sidebar pages an admin chose for a staff user (DEC-063).
 */
export function permissionsOf(user: MockUser): Permission[] {
  const granted = new Set<Permission>();
  for (const role of state.roles.filter((r) => user.roles.includes(r.code))) {
    for (const p of role.permissions) granted.add(p);
  }
  if (user.userType !== 'STAFF') return [...granted];
  return permissionsWithPages([...granted], user.pages ?? null);
}

/** Ends every session of a user (deactivation, suspension, "revoke all"; FR-AUTH-11). */
export function revokeUserSessions(userId: number): void {
  for (const [token, entry] of Object.entries(state.refreshTokens)) {
    if (entry.userId === userId) delete state.refreshTokens[token];
  }
  for (const [token, entry] of Object.entries(state.accessTokens)) {
    if (entry.userId === userId) delete state.accessTokens[token];
  }
}

/** Appends an audit entry (FR-ADM-10). Callers persist afterwards. */
export function audit(
  actor: MockUser | null,
  action: string,
  entityType: string,
  entityId: string | number,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): void {
  state.audit.push({
    id: nextId(state.audit),
    actorName: actor?.fullName ?? null,
    actorType: actor ? 'USER' : 'SYSTEM',
    action,
    entityType,
    entityId: String(entityId),
    before,
    after,
    ip: actor ? '127.0.0.1' : null,
    requestId: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  });
}

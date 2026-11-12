/**
 * Mock endpoints for distributors (with the approval queue, documents and
 * bank details), retailers, staff users, roles, settings and the audit log.
 * Rules follow FR-ADM-01/02/07..10, FR-RET-01..10, WORKFLOWS.md §3.1 and the
 * scope rules in USER_ROLES.md §2.
 */
import { http } from 'msw';
import type { z } from 'zod';
import {
  appSettingsSchema,
  approveDistributorSchema,
  distributorCreateSchema,
  distributorStatusChangeSchema,
  distributorUpdateSchema,
  rejectDistributorSchema,
  retailerAdminCreateSchema,
  retailerReassignSchema,
  retailerStatusChangeSchema,
  retailerUpdateSchema,
  roleInputSchema,
  staffUserInputSchema,
  staffUserStatusChangeSchema,
  userPagesInputSchema,
  ADMIN_PAGES,
  verifySchema,
  type Distributor,
  type Retailer,
  type StaffUser,
} from '@dms/contracts';
import type { DistributorStatus } from '@dms/domain';
import type { MockUser } from './data';
import type { StoredRetailer, StoredRole } from './parties-data';
import {
  API,
  fail,
  invalid,
  invalidFields,
  latency,
  ok,
  page,
  readJson,
  requirePermission,
} from './respond';
import { notifyDocument, notifyRegistration } from './notifications';
import {
  audit,
  clearOrderData,
  db,
  nextId,
  persist,
  revokeUserSessions,
  type StoredDistributor,
} from './store';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function pageParams(url: URL) {
  return {
    pageNo: Math.max(1, Number(url.searchParams.get('page')) || 1),
    pageSize: Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize')) || 20)),
  };
}

function matches(q: string | null, ...values: (string | null | undefined)[]): boolean {
  if (!q || q.trim().length < 2) return true;
  const needle = q.trim().toLowerCase();
  const digits = needle.replace(/\D/g, '');
  return values.some(
    (v) =>
      v?.toLowerCase().includes(needle) ||
      (digits.length >= 4 && v?.replace(/\D/g, '').includes(digits)),
  );
}

function sortBy<T>(
  rows: T[],
  sort: string | null,
  keys: Record<string, (r: T) => string | number>,
) {
  const [field, dir] = (sort ?? '').split(':');
  const key = field ? keys[field] : undefined;
  if (!key) return rows;
  const f = dir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    return (x < y ? -1 : x > y ? 1 : 0) * f;
  });
}

/**
 * Route scope for staff (USER_ROLES.md §2): a staff user with assigned
 * routes sees only records in those routes; none means all.
 */
function inScope(user: MockUser, routeIds: number[]): boolean {
  if (user.userType !== 'STAFF' || user.routeIds.length === 0) return true;
  return routeIds.some((t) => user.routeIds.includes(t));
}

const route = (id: number) => db().routes.find((t) => t.id === id);

function toDistributor(d: StoredDistributor): Distributor {
  return {
    id: d.id,
    code: d.code,
    firmName: d.firmName,
    ownerName: d.ownerName,
    mobile: d.mobile,
    altMobile: d.altMobile,
    email: d.email,
    gstin: d.gstin,
    panMasked: d.pan ? `${d.pan.slice(0, 2)}XXX${d.pan.slice(5, 9)}X` : null,
    addressLine1: d.addressLine1,
    addressLine2: d.addressLine2,
    locality: d.locality,
    city: d.city,
    district: d.district,
    state: d.state,
    pincode: d.pincode,
    latitude: d.latitude,
    longitude: d.longitude,
    status: d.status,
    statusReason: d.statusReason,
    routes: d.routeIds.map((id) => ({
      id,
      code: route(id)?.code ?? '',
      name: route(id)?.nameEn ?? '',
      isPrimary: id === d.primaryRouteId,
    })),
    retailerCount: db().retailers.filter((r) => r.distributorId === d.id).length,
    approvedAt: d.approvedAt,
    createdAt: d.createdAt,
    version: d.version,
  };
}

/** A distributor's primary route as a reference, or null. */
export function routeRefOf(d: { primaryRouteId: number | null } | undefined) {
  const t = d?.primaryRouteId ? db().routes.find((x) => x.id === d.primaryRouteId) : undefined;
  return t ? { id: t.id, code: t.code, name: t.nameEn } : null;
}

function snapshot(d: StoredDistributor) {
  return {
    status: d.status,
    code: d.code,
    firmName: d.firmName,
    routeIds: [...d.routeIds],
    primaryRouteId: d.primaryRouteId,
  };
}

export function nextDistributorCode(): string {
  const max = db().distributors.reduce(
    (m, d) => Math.max(m, Number(d.code?.replace(/\D/g, '') || 0)),
    10000,
  );
  return `SD${max + 1}`;
}

/**
 * Adds an active distributor and their OTP login (J5). Shared by the form and
 * the masters upload; the caller has validated the input and the mobile.
 */
export function createDistributorRecord(
  v: z.output<typeof distributorCreateSchema>,
  user: MockUser,
): StoredDistributor {
  const now = new Date().toISOString();
  const d: StoredDistributor = {
    id: nextId(db().distributors),
    code: nextDistributorCode(),
    firmName: v.firmName,
    ownerName: v.ownerName,
    status: 'ACTIVE',
    statusReason: null,
    routeIds: v.routeIds,
    primaryRouteId: v.primaryRouteId,
    submittedAt: now,
    documentsUploaded: 0,
    mobile: v.mobile,
    altMobile: v.altMobile ?? null,
    email: v.email ?? null,
    gstin: v.gstin ?? null,
    pan: v.pan ?? null,
    addressLine1: v.addressLine1,
    addressLine2: v.addressLine2 ?? null,
    locality: v.locality ?? null,
    city: v.city,
    district: v.district,
    state: v.state,
    pincode: v.pincode,
    latitude: v.location?.latitude ?? null,
    longitude: v.location?.longitude ?? null,
    approvedAt: now,
    createdAt: now,
    version: 1,
  };
  db().distributors.push(d);
  // The distributor signs in with OTP on this mobile (J5: they get an SMS with the app link).
  db().users.push({
    id: nextId(db().users),
    userType: 'DISTRIBUTOR',
    fullName: v.ownerName,
    mobile: v.mobile,
    email: v.email ?? null,
    password: null,
    twoFactor: false,
    roles: ['DISTRIBUTOR'],
    routeIds: [],
    language: 'hi',
    distributorId: d.id,
    status: 'ACTIVE',
    lastLoginAt: null,
    createdAt: now,
  });
  audit(user, 'distributor.create', 'distributor', d.id, null, snapshot(d));
  return d;
}

export function routeErrors(routeIds: number[], primaryRouteId: number) {
  const fields = [];
  if (routeIds.some((id) => !route(id)?.isActive))
    fields.push({ path: 'routeIds', code: 'validation.route.required' });
  if (!routeIds.includes(primaryRouteId))
    fields.push({ path: 'primaryRouteId', code: 'validation.route.primary' });
  return fields;
}

/** Ends the distributor login's sessions when they lose access (WORKFLOWS.md §3.1). */
function revokeDistributorLogins(distributorId: number) {
  for (const u of db().users.filter((x) => x.distributorId === distributorId)) {
    revokeUserSessions(u.id);
  }
}

const findDistributor = (user: MockUser, id: unknown) => {
  const d = db().distributors.find((x) => x.id === Number(id));
  // Out-of-scope records answer 404 so their existence is not revealed (NFR-SEC-03).
  if (!d || !inScope(user, d.routeIds.length ? d.routeIds : [-1])) return null;
  return d;
};

/** Allowed manual transitions (WORKFLOWS.md §3.1); approval and rejection have their own endpoints. */
const STATUS_MOVES: Partial<Record<DistributorStatus, DistributorStatus[]>> = {
  ACTIVE: ['INACTIVE', 'SUSPENDED'],
  INACTIVE: ['ACTIVE'],
  SUSPENDED: ['ACTIVE'],
};

// ---------------------------------------------------------------------------
// Distributors
// ---------------------------------------------------------------------------

const distributorHandlers = [
  http.get(`${API}/distributors/stats`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'distributors.view');
    if (user instanceof Response) return user;
    const rows = db().distributors.filter(
      (d) => d.status === 'PENDING_APPROVAL' || inScope(user, d.routeIds),
    );
    const count = (s: DistributorStatus) => rows.filter((d) => d.status === s).length;
    return ok({
      total: rows.length,
      active: count('ACTIVE'),
      pendingApproval: count('PENDING_APPROVAL'),
      rejected: count('REJECTED'),
      inactive: count('INACTIVE'),
      suspended: count('SUSPENDED'),
    });
  }),

  http.get(`${API}/distributors`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'distributors.view');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const q = url.searchParams.get('q');
    const status = url.searchParams.get('status');
    const routeId = Number(url.searchParams.get('routeId')) || null;
    let rows = db().distributors.filter(
      (d) =>
        (d.status === 'PENDING_APPROVAL' || inScope(user, d.routeIds)) &&
        (!status || d.status === status) &&
        (routeId === null || d.routeIds.includes(routeId)) &&
        matches(q, d.firmName, d.ownerName, d.code, d.mobile, d.city),
    );
    rows = sortBy(rows, url.searchParams.get('sort') ?? 'firmName:asc', {
      firmName: (d) => d.firmName.toLowerCase(),
      code: (d) => d.code ?? '',
      submittedAt: (d) => d.submittedAt,
      createdAt: (d) => d.createdAt,
    });
    const { pageNo, pageSize } = pageParams(url);
    return page(rows.map(toDistributor), pageNo, pageSize);
  }),

  http.get(`${API}/distributors/:id`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'distributors.view');
    if (user instanceof Response) return user;
    const d = findDistributor(user, params.id);
    return d ? ok(toDistributor(d)) : fail(404, 'NOT_FOUND', 'Not found');
  }),

  http.post(`${API}/distributors`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'distributors.create');
    if (user instanceof Response) return user;
    const key = request.headers.get('Idempotency-Key');
    if (key && db().idempotency[key]) return ok(db().idempotency[key], 201);
    const parsed = distributorCreateSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    const errors = routeErrors(v.routeIds, v.primaryRouteId);
    if (errors.length) return invalidFields(errors);
    if (
      db().users.some((u) => u.mobile === v.mobile) ||
      db().distributors.some((d) => d.mobile === v.mobile)
    )
      return fail(409, 'DUPLICATE', 'Mobile already registered', {
        fields: [{ path: 'mobile', code: 'validation.duplicate' }],
      });
    const d = createDistributorRecord(v, user);
    const body = toDistributor(d);
    if (key) db().idempotency[key] = body;
    persist();
    return ok(body, 201);
  }),

  http.patch(`${API}/distributors/:id`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'distributors.update');
    if (user instanceof Response) return user;
    const d = findDistributor(user, params.id);
    if (!d) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = distributorUpdateSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    if (v.version !== d.version) return fail(409, 'VERSION_CONFLICT', 'Changed elsewhere');
    if (db().distributors.some((x) => x.id !== d.id && x.mobile === v.mobile))
      return fail(409, 'DUPLICATE', 'Mobile in use', {
        fields: [{ path: 'mobile', code: 'validation.duplicate' }],
      });
    const before = {
      firmName: d.firmName,
      ownerName: d.ownerName,
      mobile: d.mobile,
      city: d.city,
    };
    Object.assign(d, {
      firmName: v.firmName,
      ownerName: v.ownerName,
      mobile: v.mobile,
      altMobile: v.altMobile ?? null,
      email: v.email ?? null,
      gstin: v.gstin ?? null,
      pan: v.pan ?? d.pan,
      addressLine1: v.addressLine1,
      addressLine2: v.addressLine2 ?? null,
      locality: v.locality ?? null,
      city: v.city,
      district: v.district,
      state: v.state,
      pincode: v.pincode,
      latitude: v.location?.latitude ?? d.latitude,
      longitude: v.location?.longitude ?? d.longitude,
      version: d.version + 1,
    });
    for (const u of db().users.filter((x) => x.distributorId === d.id)) {
      u.mobile = d.mobile;
      u.fullName = d.ownerName;
    }
    audit(user, 'distributor.update', 'distributor', d.id, before, {
      firmName: d.firmName,
      ownerName: d.ownerName,
      mobile: d.mobile,
      city: d.city,
    });
    persist();
    return ok(toDistributor(d));
  }),

  http.post(`${API}/distributors/:id/approve`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'distributors.approve');
    if (user instanceof Response) return user;
    const d = findDistributor(user, params.id);
    if (!d) return fail(404, 'NOT_FOUND', 'Not found');
    if (d.status !== 'PENDING_APPROVAL')
      return fail(409, 'INVALID_STATUS_TRANSITION', 'Not awaiting approval');
    const parsed = approveDistributorSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const errors = routeErrors(parsed.data.routeIds, parsed.data.primaryRouteId);
    if (errors.length) return invalidFields(errors);
    const before = snapshot(d);
    Object.assign(d, {
      status: 'ACTIVE',
      statusReason: null,
      code: d.code ?? nextDistributorCode(),
      routeIds: parsed.data.routeIds,
      primaryRouteId: parsed.data.primaryRouteId,
      approvedAt: new Date().toISOString(),
      version: d.version + 1,
    });
    audit(user, 'distributor.approve', 'distributor', d.id, before, snapshot(d));
    notifyRegistration(d.id, true, d.code ?? '');
    persist();
    return ok(toDistributor(d));
  }),

  http.post(`${API}/distributors/:id/reject`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'distributors.approve');
    if (user instanceof Response) return user;
    const d = findDistributor(user, params.id);
    if (!d) return fail(404, 'NOT_FOUND', 'Not found');
    if (d.status !== 'PENDING_APPROVAL')
      return fail(409, 'INVALID_STATUS_TRANSITION', 'Not awaiting approval');
    const parsed = rejectDistributorSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const before = snapshot(d);
    d.status = 'REJECTED';
    d.statusReason = parsed.data.reason;
    d.version += 1;
    notifyRegistration(d.id, false, parsed.data.reason);
    audit(user, 'distributor.reject', 'distributor', d.id, before, {
      ...snapshot(d),
      reason: d.statusReason,
    });
    persist();
    return ok(toDistributor(d));
  }),

  http.patch(`${API}/distributors/:id/status`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'distributors.status');
    if (user instanceof Response) return user;
    const d = findDistributor(user, params.id);
    if (!d) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = distributorStatusChangeSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const { status, reason } = parsed.data;
    if (!STATUS_MOVES[d.status]?.includes(status))
      return fail(409, 'INVALID_STATUS_TRANSITION', `${d.status} → ${status}`);
    // FR-ADM-01: deactivate or suspend "with a reason".
    if (status !== 'ACTIVE' && !reason)
      return invalidFields([{ path: 'reason', code: 'validation.required' }]);
    const before = snapshot(d);
    d.status = status;
    d.statusReason = status === 'ACTIVE' ? null : (reason ?? null);
    d.version += 1;
    if (status !== 'ACTIVE') revokeDistributorLogins(d.id);
    audit(user, `distributor.status.${status.toLowerCase()}`, 'distributor', d.id, before, {
      ...snapshot(d),
      reason: d.statusReason,
    });
    persist();
    return ok(toDistributor(d));
  }),

  http.put(`${API}/distributors/:id/routes`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'distributors.routes.assign');
    if (user instanceof Response) return user;
    const d = findDistributor(user, params.id);
    if (!d) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = approveDistributorSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const errors = routeErrors(parsed.data.routeIds, parsed.data.primaryRouteId);
    if (errors.length) return invalidFields(errors);
    // D-07: each retailer belongs to one of its distributor's routes.
    const orphaned = db().retailers.filter(
      (r) => r.distributorId === d.id && !parsed.data.routeIds.includes(r.routeId),
    ).length;
    if (orphaned > 0)
      return invalidFields([
        {
          path: 'routeIds',
          code: 'validation.route.hasRetailers',
          params: { count: orphaned },
        },
      ]);
    const before = snapshot(d);
    d.routeIds = parsed.data.routeIds;
    d.primaryRouteId = parsed.data.primaryRouteId;
    d.version += 1;
    audit(user, 'distributor.routes', 'distributor', d.id, before, snapshot(d));
    persist();
    return ok(toDistributor(d));
  }),

  http.get(`${API}/distributors/:id/documents`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'distributors.view');
    if (user instanceof Response) return user;
    const d = findDistributor(user, params.id);
    if (!d) return fail(404, 'NOT_FOUND', 'Not found');
    return ok(
      db()
        .documents.filter((x) => x.distributorId === d.id)
        .sort((a, b) => a.documentTypeId - b.documentTypeId || b.id - a.id)
        .map(({ distributorId: _, ...doc }) => doc),
    );
  }),

  http.post(`${API}/distributors/:id/documents/:docId/verify`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'distributors.documents.verify');
    if (user instanceof Response) return user;
    const d = findDistributor(user, params.id);
    const doc = db().documents.find(
      (x) => x.id === Number(params.docId) && x.distributorId === d?.id,
    );
    if (!d || !doc) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = verifySchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    // FR-ADM-02: verify "with remarks"; a rejection must say why.
    if (parsed.data.decision === 'REJECTED' && !parsed.data.remarks)
      return invalidFields([{ path: 'remarks', code: 'validation.required' }]);
    const before = { status: doc.status, remarks: doc.remarks };
    doc.status = parsed.data.decision;
    doc.remarks = parsed.data.remarks ?? null;
    audit(
      user,
      `document.${parsed.data.decision.toLowerCase()}`,
      'distributor_document',
      doc.id,
      before,
      {
        status: doc.status,
        remarks: doc.remarks,
        distributorId: d.id,
      },
    );
    persist();
    notifyDocument(d.id, doc.documentTypeName, doc.status === 'VERIFIED', doc.remarks);
    persist();
    const { distributorId: _, ...out } = doc;
    return ok(out);
  }),

  http.get(`${API}/distributors/:id/bank-accounts`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'distributors.view');
    if (user instanceof Response) return user;
    const d = findDistributor(user, params.id);
    if (!d) return fail(404, 'NOT_FOUND', 'Not found');
    return ok(
      db()
        .bankAccounts.filter((b) => b.distributorId === d.id)
        .map(({ distributorId: _, accountNumber: __, ...b }) => b),
    );
  }),

  http.post(
    `${API}/distributors/:id/bank-accounts/:accountId/verify`,
    async ({ request, params }) => {
      await latency();
      const user = requirePermission(request, 'distributors.bank.verify');
      if (user instanceof Response) return user;
      const d = findDistributor(user, params.id);
      const acc = db().bankAccounts.find(
        (b) => b.id === Number(params.accountId) && b.distributorId === d?.id,
      );
      if (!d || !acc) return fail(404, 'NOT_FOUND', 'Not found');
      const parsed = verifySchema.safeParse(await readJson(request));
      if (!parsed.success) return invalid(parsed.error);
      if (parsed.data.decision === 'REJECTED' && !parsed.data.remarks)
        return invalidFields([{ path: 'remarks', code: 'validation.required' }]);
      const before = { verificationStatus: acc.verificationStatus };
      acc.verificationStatus = parsed.data.decision;
      acc.remarks = parsed.data.remarks ?? null;
      acc.updatedAt = new Date().toISOString();
      audit(user, `bank.${parsed.data.decision.toLowerCase()}`, 'bank_account', acc.id, before, {
        verificationStatus: acc.verificationStatus,
        remarks: acc.remarks,
        distributorId: d.id,
      });
      persist();
      const { distributorId: _, accountNumber: __, ...out } = acc;
      return ok(out);
    },
  ),

  http.post(
    `${API}/distributors/:id/bank-accounts/:accountId/reveal`,
    async ({ request, params }) => {
      await latency();
      const user = requirePermission(request, 'distributors.bank.reveal');
      if (user instanceof Response) return user;
      const d = findDistributor(user, params.id);
      const acc = db().bankAccounts.find(
        (b) => b.id === Number(params.accountId) && b.distributorId === d?.id,
      );
      if (!d || !acc) return fail(404, 'NOT_FOUND', 'Not found');
      // USER_ROLES.md §2.4: every reveal is audited.
      audit(user, 'bank.reveal', 'bank_account', acc.id, null, {
        distributorId: d.id,
        accountNumberMasked: acc.accountNumberMasked,
      });
      persist();
      return ok({ accountNumber: acc.accountNumber });
    },
  ),
];

// ---------------------------------------------------------------------------
// Retailers (admin)
// ---------------------------------------------------------------------------

function toRetailer(r: StoredRetailer): Retailer {
  return {
    ...r,
    distributorName: db().distributors.find((d) => d.id === r.distributorId)?.firmName ?? '',
    routeName: route(r.routeId)?.nameEn ?? '',
  };
}

/** Distributors see only their own retailers; staff, their routes (USER_ROLES.md §2). */
function canSeeRetailer(user: MockUser, r: StoredRetailer) {
  if (user.userType === 'DISTRIBUTOR') return r.distributorId === user.distributorId;
  return inScope(user, [r.routeId]);
}

function retailerFilter(user: MockUser, url: URL, withStatus: boolean) {
  const q = url.searchParams.get('q');
  const status = url.searchParams.get('status');
  const routeId = Number(url.searchParams.get('routeId')) || null;
  const distributorId = Number(url.searchParams.get('distributorId')) || null;
  const missing = url.searchParams.get('missingLocation');
  return db().retailers.filter(
    (r) =>
      canSeeRetailer(user, r) &&
      (routeId === null || r.routeId === routeId) &&
      (distributorId === null || r.distributorId === distributorId) &&
      (!withStatus || !status || r.status === status) &&
      (!withStatus || missing === null || (r.latitude === null) === (missing === 'true')) &&
      matches(q, r.shopName, r.ownerName, r.code, r.mobile),
  );
}

/** FR-RET-05: a mobile is unique among the same distributor's active retailers. */
export function mobileClash(distributorId: number, mobile: string, exceptId?: number) {
  return db().retailers.some(
    (r) =>
      r.distributorId === distributorId &&
      r.status === 'ACTIVE' &&
      r.mobile === mobile &&
      r.id !== exceptId,
  );
}

/** Adds an active retailer for a distributor; the caller has validated it (FR-RET-05). */
export function createRetailerRecord(
  v: z.output<typeof retailerAdminCreateSchema>,
  user: MockUser,
): StoredRetailer {
  const now = new Date().toISOString();
  const id = nextId(db().retailers);
  const r: StoredRetailer = {
    id,
    code: `R${10000 + id}`,
    distributorId: v.distributorId,
    shopName: v.shopName,
    ownerName: v.ownerName ?? null,
    mobile: v.mobile,
    altMobile: v.altMobile ?? null,
    address: v.address ?? null,
    locality: v.locality ?? null,
    city: v.city ?? null,
    pincode: v.pincode ?? null,
    routeId: v.routeId,
    latitude: null,
    longitude: null,
    locationAccuracyM: null,
    locationCapturedAt: null,
    status: 'ACTIVE',
    statusReason: null,
    version: 1,
    updatedAt: now,
  };
  db().retailers.push(r);
  audit(user, 'retailer.create', 'retailer', id, null, {
    shopName: r.shopName,
    distributorId: r.distributorId,
  });
  return r;
}

export function retailerRouteOk(distributorId: number, routeId: number) {
  const d = db().distributors.find((x) => x.id === distributorId && x.status === 'ACTIVE');
  if (!d) return 'distributorId';
  return d.routeIds.includes(routeId) ? null : 'routeId';
}

const retailerHandlers = [
  http.get(`${API}/retailers/stats`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'retailers.view');
    if (user instanceof Response) return user;
    const rows = retailerFilter(user, new URL(request.url), false);
    return ok({
      total: rows.length,
      active: rows.filter((r) => r.status === 'ACTIVE').length,
      inactive: rows.filter((r) => r.status === 'INACTIVE').length,
      missingLocation: rows.filter((r) => r.latitude === null).length,
    });
  }),

  http.get(`${API}/retailers`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'retailers.view');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    let rows = retailerFilter(user, url, true);
    rows = sortBy(rows, url.searchParams.get('sort') ?? 'shopName:asc', {
      shopName: (r) => r.shopName.toLowerCase(),
      code: (r) => r.code,
      updatedAt: (r) => r.updatedAt,
    });
    const { pageNo, pageSize } = pageParams(url);
    return page(rows.map(toRetailer), pageNo, pageSize);
  }),

  http.get(`${API}/retailers/:id`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'retailers.view');
    if (user instanceof Response) return user;
    const r = db().retailers.find((x) => x.id === Number(params.id));
    if (!r || !canSeeRetailer(user, r)) return fail(404, 'NOT_FOUND', 'Not found');
    return ok(toRetailer(r));
  }),

  http.get(`${API}/retailers/:id/history`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'retailers.view');
    if (user instanceof Response) return user;
    const name = (id: number) => db().distributors.find((d) => d.id === id)?.firmName ?? '';
    return ok(
      db()
        .reassignments.filter((h) => h.retailerId === Number(params.id))
        .sort((a, b) => b.at.localeCompare(a.at))
        .map((h) => ({
          id: h.id,
          fromDistributorName: name(h.fromDistributorId),
          toDistributorName: name(h.toDistributorId),
          reason: h.reason,
          byName: h.byName,
          at: h.at,
        })),
    );
  }),

  http.post(`${API}/retailers`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'retailers.create');
    if (user instanceof Response) return user;
    const key = request.headers.get('Idempotency-Key');
    if (key && db().idempotency[key]) return ok(db().idempotency[key], 201);
    const raw = (await readJson(request)) as Record<string, unknown>;
    // A distributor always adds to their own list; the id is never taken from the body (USER_ROLES.md §2).
    const parsed = retailerAdminCreateSchema.safeParse(
      user.userType === 'DISTRIBUTOR' ? { ...raw, distributorId: user.distributorId } : raw,
    );
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    const bad = retailerRouteOk(v.distributorId, v.routeId);
    if (bad) return invalidFields([{ path: bad, code: 'validation.required' }]);
    if (!inScope(user, [v.routeId])) return fail(404, 'NOT_FOUND', 'Not found');
    if (mobileClash(v.distributorId, v.mobile))
      return fail(409, 'DUPLICATE', 'Mobile in use', {
        fields: [{ path: 'mobile', code: 'validation.duplicate' }],
      });
    const r = createRetailerRecord(v, user);
    const body = toRetailer(r);
    if (key) db().idempotency[key] = body;
    persist();
    return ok(body, 201);
  }),

  http.patch(`${API}/retailers/:id`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'retailers.update');
    if (user instanceof Response) return user;
    const r = db().retailers.find((x) => x.id === Number(params.id));
    if (!r || !canSeeRetailer(user, r)) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = retailerUpdateSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    if (v.version !== r.version) return fail(409, 'VERSION_CONFLICT', 'Changed elsewhere');
    const bad = retailerRouteOk(r.distributorId, v.routeId);
    if (bad) return invalidFields([{ path: bad, code: 'validation.required' }]);
    if (mobileClash(r.distributorId, v.mobile, r.id))
      return fail(409, 'DUPLICATE', 'Mobile in use', {
        fields: [{ path: 'mobile', code: 'validation.duplicate' }],
      });
    const before = { shopName: r.shopName, mobile: r.mobile, routeId: r.routeId };
    Object.assign(r, {
      shopName: v.shopName,
      ownerName: v.ownerName ?? null,
      mobile: v.mobile,
      altMobile: v.altMobile ?? null,
      address: v.address ?? null,
      locality: v.locality ?? null,
      city: v.city ?? null,
      pincode: v.pincode ?? null,
      routeId: v.routeId,
      version: r.version + 1,
      updatedAt: new Date().toISOString(),
    });
    audit(user, 'retailer.update', 'retailer', r.id, before, {
      shopName: r.shopName,
      mobile: r.mobile,
      routeId: r.routeId,
    });
    persist();
    return ok(toRetailer(r));
  }),

  http.patch(`${API}/retailers/:id/status`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'retailers.status');
    if (user instanceof Response) return user;
    const r = db().retailers.find((x) => x.id === Number(params.id));
    if (!r || !canSeeRetailer(user, r)) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = retailerStatusChangeSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    // FR-RET-07: activate or deactivate "with a reason".
    if (!parsed.data.reason)
      return invalidFields([{ path: 'reason', code: 'validation.required' }]);
    if (parsed.data.status === 'ACTIVE' && mobileClash(r.distributorId, r.mobile, r.id))
      return fail(409, 'DUPLICATE', 'Another active retailer uses this mobile');
    const before = { status: r.status };
    r.status = parsed.data.status;
    r.statusReason = parsed.data.reason;
    r.version += 1;
    r.updatedAt = new Date().toISOString();
    audit(user, `retailer.status.${r.status.toLowerCase()}`, 'retailer', r.id, before, {
      status: r.status,
      reason: r.statusReason,
    });
    persist();
    return ok(toRetailer(r));
  }),

  http.post(`${API}/retailers/:id/reassign`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'retailers.reassign');
    if (user instanceof Response) return user;
    const r = db().retailers.find((x) => x.id === Number(params.id));
    if (!r || !canSeeRetailer(user, r)) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = retailerReassignSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    if (v.distributorId === r.distributorId)
      return invalidFields([{ path: 'distributorId', code: 'validation.sameDistributor' }]);
    const bad = retailerRouteOk(v.distributorId, v.routeId);
    if (bad) return invalidFields([{ path: bad, code: 'validation.required' }]);
    if (r.status === 'ACTIVE' && mobileClash(v.distributorId, r.mobile))
      return fail(
        409,
        'DUPLICATE',
        'The new distributor already has an active retailer with this mobile',
      );
    const now = new Date().toISOString();
    db().reassignments.push({
      id: nextId(db().reassignments),
      retailerId: r.id,
      fromDistributorId: r.distributorId,
      toDistributorId: v.distributorId,
      reason: v.reason,
      byName: user.fullName,
      at: now,
    });
    const before = { distributorId: r.distributorId, routeId: r.routeId };
    r.distributorId = v.distributorId;
    r.routeId = v.routeId;
    r.version += 1;
    r.updatedAt = now;
    audit(user, 'retailer.reassign', 'retailer', r.id, before, {
      distributorId: r.distributorId,
      routeId: r.routeId,
      reason: v.reason,
    });
    persist();
    return ok(toRetailer(r));
  }),
];

// ---------------------------------------------------------------------------
// Staff users
// ---------------------------------------------------------------------------

const SUPER = 'SUPER_ADMIN';

function toStaffUser(u: MockUser): StaffUser {
  return {
    id: u.id,
    fullName: u.fullName,
    mobile: u.mobile,
    email: u.email,
    status: u.status ?? 'ACTIVE',
    roles: db()
      .roles.filter((r) => u.roles.includes(r.code))
      .map((r) => ({ id: r.id, code: r.code, name: r.nameEn })),
    routeIds: u.routeIds,
    twoFactorEnabled: u.twoFactor,
    lastLoginAt: u.lastLoginAt ?? null,
    createdAt: u.createdAt ?? new Date(0).toISOString(),
    pages: u.pages ?? null,
  };
}

/** USER_ROLES.md §4: Admins manage staff users, but not Super Admins. */
function mayManage(actor: MockUser, target: MockUser | null, roleCodes: string[]): boolean {
  if (actor.roles.includes(SUPER)) return true;
  if (target?.roles.includes(SUPER)) return false;
  return !roleCodes.includes(SUPER);
}

const userHandlers = [
  http.get(`${API}/users`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'users.view');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const q = url.searchParams.get('q');
    const status = url.searchParams.get('status');
    const roleId = Number(url.searchParams.get('roleId')) || null;
    const roleCode = roleId ? db().roles.find((r) => r.id === roleId)?.code : null;
    let rows = db().users.filter(
      (u) =>
        u.userType === 'STAFF' &&
        (!status || (u.status ?? 'ACTIVE') === status) &&
        (!roleCode || u.roles.includes(roleCode)) &&
        matches(q, u.fullName, u.email, u.mobile),
    );
    rows = sortBy(rows, url.searchParams.get('sort') ?? 'fullName:asc', {
      fullName: (u) => u.fullName.toLowerCase(),
      lastLoginAt: (u) => u.lastLoginAt ?? '',
    });
    const { pageNo, pageSize } = pageParams(url);
    return page(rows.map(toStaffUser), pageNo, pageSize);
  }),

  http.post(`${API}/users`, async ({ request }) => {
    await latency();
    const actor = requirePermission(request, 'users.manage');
    if (actor instanceof Response) return actor;
    const parsed = staffUserInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    const roles = db().roles.filter((r) => v.roleIds.includes(r.id));
    if (roles.length !== v.roleIds.length || roles.some((r) => r.code === 'DISTRIBUTOR'))
      return invalidFields([{ path: 'roleIds', code: 'validation.role.required' }]);
    const codes = roles.map((r) => r.code);
    if (!mayManage(actor, null, codes))
      return fail(403, 'FORBIDDEN', 'Only a Super Admin can do this');
    const email = v.email.toLowerCase();
    const clash = db().users.find((u) => u.email === email || u.mobile === v.mobile);
    if (clash)
      return fail(409, 'DUPLICATE', 'In use', {
        fields: [
          { path: clash.email === email ? 'email' : 'mobile', code: 'validation.duplicate' },
        ],
      });
    const u: MockUser = {
      id: nextId(db().users),
      userType: 'STAFF',
      fullName: v.fullName,
      mobile: v.mobile,
      email,
      // A real server emails a set-password link; the demo uses the shared demo password.
      password: 'Demo@12345',
      twoFactor: v.twoFactorEnabled ?? false,
      roles: codes,
      routeIds: v.routeIds ?? [],
      language: 'en',
      distributorId: null,
      status: 'ACTIVE',
      lastLoginAt: null,
      createdAt: new Date().toISOString(),
    };
    db().users.push(u);
    audit(actor, 'user.create', 'user', u.id, null, { fullName: u.fullName, roles: codes });
    persist();
    return ok(toStaffUser(u), 201);
  }),

  http.patch(`${API}/users/:id`, async ({ request, params }) => {
    await latency();
    const actor = requirePermission(request, 'users.manage');
    if (actor instanceof Response) return actor;
    const u = db().users.find((x) => x.id === Number(params.id) && x.userType === 'STAFF');
    if (!u) return fail(404, 'NOT_FOUND', 'Not found');
    const parsed = staffUserInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const v = parsed.data;
    const roles = db().roles.filter((r) => v.roleIds.includes(r.id));
    if (roles.length !== v.roleIds.length || roles.some((r) => r.code === 'DISTRIBUTOR'))
      return invalidFields([{ path: 'roleIds', code: 'validation.role.required' }]);
    const codes = roles.map((r) => r.code);
    if (!mayManage(actor, u, codes))
      return fail(403, 'FORBIDDEN', 'Only a Super Admin can do this');
    // Nobody can remove their own ability to manage users (avoids lock-out).
    if (u.id === actor.id && !roles.some((r) => r.permissions.includes('users.manage')))
      return invalidFields([{ path: 'roleIds', code: 'validation.role.selfLockout' }]);
    const email = v.email.toLowerCase();
    const clash = db().users.find(
      (x) => x.id !== u.id && (x.email === email || x.mobile === v.mobile),
    );
    if (clash)
      return fail(409, 'DUPLICATE', 'In use', {
        fields: [
          { path: clash.email === email ? 'email' : 'mobile', code: 'validation.duplicate' },
        ],
      });
    const before = { fullName: u.fullName, roles: u.roles, routeIds: u.routeIds };
    Object.assign(u, {
      fullName: v.fullName,
      mobile: v.mobile,
      email,
      roles: codes,
      routeIds: v.routeIds ?? [],
      twoFactor: v.twoFactorEnabled ?? false,
    });
    audit(actor, 'user.update', 'user', u.id, before, {
      fullName: u.fullName,
      roles: u.roles,
      routeIds: u.routeIds,
    });
    persist();
    return ok(toStaffUser(u));
  }),

  http.patch(`${API}/users/:id/status`, async ({ request, params }) => {
    await latency();
    const actor = requirePermission(request, 'users.manage');
    if (actor instanceof Response) return actor;
    const u = db().users.find((x) => x.id === Number(params.id) && x.userType === 'STAFF');
    if (!u) return fail(404, 'NOT_FOUND', 'Not found');
    if (!mayManage(actor, u, u.roles))
      return fail(403, 'FORBIDDEN', 'Only a Super Admin can do this');
    const parsed = staffUserStatusChangeSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    if (u.id === actor.id)
      return fail(409, 'INVALID_STATUS_TRANSITION', 'You cannot deactivate yourself');
    const before = { status: u.status ?? 'ACTIVE' };
    u.status = parsed.data.status;
    if (u.status !== 'ACTIVE') revokeUserSessions(u.id);
    audit(actor, `user.status.${u.status.toLowerCase()}`, 'user', u.id, before, {
      status: u.status,
    });
    persist();
    return ok(toStaffUser(u));
  }),

  http.post(`${API}/users/:id/reset-password`, async ({ request, params }) => {
    await latency();
    const actor = requirePermission(request, 'users.manage');
    if (actor instanceof Response) return actor;
    const u = db().users.find((x) => x.id === Number(params.id) && x.userType === 'STAFF');
    if (!u) return fail(404, 'NOT_FOUND', 'Not found');
    if (!mayManage(actor, u, u.roles))
      return fail(403, 'FORBIDDEN', 'Only a Super Admin can do this');
    // FR-AUTH-07: the user gets a reset link; their sessions end now.
    revokeUserSessions(u.id);
    audit(actor, 'user.password_reset', 'user', u.id, null, { linkSentTo: u.email });
    persist();
    return ok(undefined);
  }),

  // DEC-063: choose the sidebar pages a staff user may open (null: follow their roles).
  http.put(`${API}/users/:id/pages`, async ({ request, params }) => {
    await latency();
    const actor = requirePermission(request, 'users.manage');
    if (actor instanceof Response) return actor;
    const u = db().users.find((x) => x.id === Number(params.id) && x.userType === 'STAFF');
    if (!u) return fail(404, 'NOT_FOUND', 'Not found');
    if (!mayManage(actor, u, u.roles))
      return fail(403, 'FORBIDDEN', 'Only a Super Admin can do this');
    const parsed = userPagesInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const pages = parsed.data.pages;
    // Nobody changes their own pages, so an admin cannot lock themselves out.
    if (u.id === actor.id) return invalidFields([{ path: 'pages', code: 'validation.pages.self' }]);
    if (pages && pages.length === 0)
      return invalidFields([{ path: 'pages', code: 'validation.pages.none' }]);
    const before = { pages: u.pages ?? null };
    // Kept in sidebar order, without repeats.
    u.pages = pages ? ADMIN_PAGES.filter((p) => pages.includes(p.key)).map((p) => p.key) : null;
    audit(actor, 'user.pages', 'user', u.id, before, { pages: u.pages });
    persist();
    return ok(toStaffUser(u));
  }),

  http.delete(`${API}/users/:id/sessions`, async ({ request, params }) => {
    await latency();
    const actor = requirePermission(request, 'users.manage');
    if (actor instanceof Response) return actor;
    const u = db().users.find((x) => x.id === Number(params.id) && x.userType === 'STAFF');
    if (!u) return fail(404, 'NOT_FOUND', 'Not found');
    if (!mayManage(actor, u, u.roles))
      return fail(403, 'FORBIDDEN', 'Only a Super Admin can do this');
    revokeUserSessions(u.id);
    audit(actor, 'user.sessions_revoked', 'user', u.id, null, null);
    persist();
    return ok(undefined);
  }),
];

// ---------------------------------------------------------------------------
// Roles, settings, audit log
// ---------------------------------------------------------------------------

function toRole(r: StoredRole) {
  return { ...r, userCount: db().users.filter((u) => u.roles.includes(r.code)).length };
}

const adminHandlers = [
  http.get(`${API}/roles`, async ({ request }) => {
    await latency();
    // Read by the users screen (role picker) as well as the roles screen.
    const user = requirePermission(request, 'users.view');
    if (user instanceof Response) return user;
    return ok(db().roles.map(toRole));
  }),

  http.post(`${API}/roles`, async ({ request }) => {
    await latency();
    const actor = requirePermission(request, 'roles.manage');
    if (actor instanceof Response) return actor;
    const parsed = roleInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    if (db().roles.some((r) => r.code === parsed.data.code))
      return fail(409, 'DUPLICATE', 'Code in use', {
        fields: [{ path: 'code', code: 'validation.duplicate' }],
      });
    const role: StoredRole = {
      id: nextId(db().roles),
      ...parsed.data,
      description: parsed.data.description ?? null,
      isSystem: false,
    };
    db().roles.push(role);
    audit(actor, 'role.create', 'role', role.id, null, {
      code: role.code,
      permissions: role.permissions,
    });
    persist();
    return ok(toRole(role), 201);
  }),

  http.patch(`${API}/roles/:id`, async ({ request, params }) => {
    await latency();
    const actor = requirePermission(request, 'roles.manage');
    if (actor instanceof Response) return actor;
    const role = db().roles.find((r) => r.id === Number(params.id));
    if (!role) return fail(404, 'NOT_FOUND', 'Not found');
    // System roles are seeded and versioned with the code (DEC-022).
    if (role.isSystem) return fail(409, 'INVALID_STATUS_TRANSITION', 'System roles are read-only');
    const parsed = roleInputSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    if (db().roles.some((r) => r.code === parsed.data.code && r.id !== role.id))
      return fail(409, 'DUPLICATE', 'Code in use', {
        fields: [{ path: 'code', code: 'validation.duplicate' }],
      });
    const oldCode = role.code;
    const before = { code: role.code, permissions: role.permissions };
    Object.assign(role, { ...parsed.data, description: parsed.data.description ?? null });
    if (oldCode !== role.code) {
      for (const u of db().users) u.roles = u.roles.map((c) => (c === oldCode ? role.code : c));
    }
    audit(actor, 'role.update', 'role', role.id, before, {
      code: role.code,
      permissions: role.permissions,
    });
    persist();
    return ok(toRole(role));
  }),

  http.delete(`${API}/roles/:id`, async ({ request, params }) => {
    await latency();
    const actor = requirePermission(request, 'roles.manage');
    if (actor instanceof Response) return actor;
    const role = db().roles.find((r) => r.id === Number(params.id));
    if (!role) return fail(404, 'NOT_FOUND', 'Not found');
    // FR-ADM-08: system roles cannot be deleted.
    if (role.isSystem)
      return fail(409, 'INVALID_STATUS_TRANSITION', 'System roles cannot be deleted');
    if (db().users.some((u) => u.roles.includes(role.code)))
      return fail(409, 'INVALID_STATUS_TRANSITION', 'Role still assigned', {
        reason: 'ROLE_IN_USE',
      });
    db().roles = db().roles.filter((r) => r !== role);
    audit(actor, 'role.delete', 'role', role.id, { code: role.code }, null);
    persist();
    return ok(undefined);
  }),

  http.get(`${API}/settings`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'settings.manage');
    if (user instanceof Response) return user;
    return ok(db().settings);
  }),

  http.put(`${API}/settings`, async ({ request }) => {
    await latency();
    const actor = requirePermission(request, 'settings.manage');
    if (actor instanceof Response) return actor;
    const parsed = appSettingsSchema.safeParse(await readJson(request));
    if (!parsed.success) return invalid(parsed.error);
    const before = db().settings;
    db().settings = parsed.data;
    audit(actor, 'settings.update', 'settings', 'app', before as never, parsed.data as never);
    persist();
    return ok(db().settings);
  }),

  // Demo only: start the ordering flow again with no orders.
  http.post(`${API}/demo/clear-orders`, async ({ request }) => {
    await latency();
    const actor = requirePermission(request, 'settings.manage');
    if (actor instanceof Response) return actor;
    const count = db().orders.length;
    clearOrderData();
    audit(actor, 'demo.clear_orders', 'settings', 'demo', { orders: count } as never, null);
    persist();
    return ok(undefined);
  }),

  http.get(`${API}/audit-logs`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'audit.view');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const q = url.searchParams.get('q');
    const entityType = url.searchParams.get('entityType');
    const entityId = url.searchParams.get('entityId');
    const action = url.searchParams.get('action');
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const rows = db()
      .audit.filter(
        (a) =>
          (!entityType || a.entityType === entityType) &&
          (!entityId || a.entityId === entityId) &&
          (!action || a.action.startsWith(action)) &&
          (!from || a.createdAt >= from) &&
          (!to || a.createdAt < to) &&
          matches(q, a.actorName, a.action, a.entityId),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
    const { pageNo, pageSize } = pageParams(url);
    return page(rows, pageNo, pageSize);
  }),
];

export const partiesHandlers = [
  ...distributorHandlers,
  ...retailerHandlers,
  ...userHandlers,
  ...adminHandlers,
];

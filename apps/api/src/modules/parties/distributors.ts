/**
 * Distributors (FR-ADM-01, 02, 07..10; WORKFLOWS.md §3.1; USER_ROLES.md §2),
 * as the demo behaves:
 * - registration: a verified mobile (the sign-in's registration token) applies
 *   with firm, owner, address and optional GSTIN/PAN, uploads documents and
 *   can follow the application; staff are told of each new application;
 * - staff: list (with the approval queue visible to everyone who can view
 *   distributors) and counts, details, add an active distributor with its
 *   sign-in, change (version), approve (a code and a route) or reject (a
 *   reason), deactivate / suspend (a reason; sessions end) and reactivate,
 *   change routes (not while retailers sit on a route being removed);
 * - documents: list and verify or reject (a reason), the distributor told;
 * - bank details: masked always; verify; reveal the full number only with
 *   distributors.bank.reveal, and every reveal is audited;
 * - the distributor's own profile.
 * Staff with routes see only distributors on those routes (404 otherwise).
 */
import { randomUUID } from 'node:crypto';
import type { Request, RequestHandler, Router } from 'express';
import multer from 'multer';
import {
  ALLOWED_DOCUMENT_MIME,
  approveDistributorSchema,
  deviceInfoSchema,
  distributorCreateSchema,
  distributorListQuerySchema,
  distributorStatusChangeSchema,
  distributorUpdateSchema,
  documentUploadSchema,
  MAX_DOCUMENT_BYTES,
  registrationSchema,
  rejectDistributorSchema,
  verifySchema,
  type DeviceInfo,
} from '@dms/contracts';
import type { DistributorStatus } from '@dms/domain';
import { formatIndianMobile } from '@dms/domain';
import { audit, requestOrigin } from '../../core/audit';
import { decryptField, type FieldKey } from '../../core/crypto';
import type { Db } from '../../core/db';
import {
  AppError,
  conflict,
  invalidFields,
  notFound,
  unauthenticated,
} from '../../core/http/errors';
import { created, ok, page } from '../../core/http/respond';
import { defineRoutes, type RouteDeclaration } from '../../core/http/routes';
import { idempotent } from '../../core/idempotency';
import { loginsOf, notify, staffWith } from '../../core/notify';
import { nextNumber } from '../../core/numbers';
import type { FileStore } from '../../core/storage';
import type { Prisma } from '../../generated/prisma/client';
import { principalOf } from '../auth/middleware';
import type { PrincipalCache } from '../auth/principal-cache';
import { loadPrincipal, publicPrincipal } from '../auth/principal';
import { revokeUserSessions, startSession } from '../auth/sessions';
import { REFRESH_TTL_MS, verifyPurpose, type TokenKeys } from '../auth/tokens';

export interface PartiesDeps {
  db: Db;
  keys: TokenKeys;
  principals: PrincipalCache;
  /** Private files (documents): never served directly. */
  privateFiles: FileStore;
  /** Bank account numbers' key (ADR-11); null when not configured. */
  fieldKey: FieldKey | null;
  cookieSecure: boolean;
  authenticate: RequestHandler;
}

const include = {
  routes: { include: { route: true } },
  _count: { select: { retailers: true, documents: true } },
} as const;
type Row = Prisma.DistributorGetPayload<{ include: typeof include }>;

const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
const num = (d: Prisma.Decimal | null) => (d == null ? null : Number(d));
const panMasked = (pan: string | null) => (pan ? `${pan.slice(0, 2)}XXX${pan.slice(5, 9)}X` : null);
const duplicateMobile = () =>
  conflict('DUPLICATE', 'Mobile already registered', {
    fields: [{ path: 'mobile', code: 'validation.duplicate' }],
  });

export function toDistributor(d: Row) {
  return {
    id: d.id,
    code: d.code,
    firmName: d.firmName,
    ownerName: d.ownerName,
    mobile: d.mobile,
    altMobile: d.altMobile,
    email: d.email,
    gstin: d.gstin,
    panMasked: panMasked(d.pan),
    addressLine1: d.addressLine1,
    addressLine2: d.addressLine2,
    locality: d.locality,
    city: d.city,
    district: d.district,
    state: d.state,
    pincode: d.pincode,
    latitude: num(d.latitude),
    longitude: num(d.longitude),
    status: d.status,
    statusReason: d.statusReason,
    routes: d.routes
      .map((r) => ({
        id: r.routeId,
        code: r.route.code,
        name: r.route.nameEn,
        isPrimary: r.routeId === d.primaryRouteId,
      }))
      .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.id - b.id),
    retailerCount: d._count.retailers,
    approvedAt: iso(d.approvedAt),
    createdAt: d.createdAt.toISOString(),
    version: d.version,
  };
}

type DocRow = Prisma.DistributorDocumentGetPayload<{ include: { documentType: true } }>;
const toDocument = (x: DocRow) => ({
  id: x.id,
  documentTypeId: x.documentTypeId,
  documentTypeName: x.documentType.nameEn,
  documentNumberMasked: x.documentNumberMasked,
  fileName: x.originalName,
  mimeType: x.mimeType,
  sizeBytes: x.sizeBytes,
  expiryDate: x.expiryDate ? x.expiryDate.toISOString().slice(0, 10) : null,
  status: x.status,
  remarks: x.remarks,
  uploadedAt: x.createdAt.toISOString(),
});

type BankRow = Prisma.DistributorBankAccountGetPayload<object>;
const toBank = (b: BankRow) => ({
  id: b.id,
  accountHolder: b.accountHolder,
  accountNumberMasked: `XXXXXXX${b.accountLast4}`,
  ifsc: b.ifsc,
  bankName: b.bankName,
  branchName: b.branchName,
  isPrimary: b.isPrimary,
  verificationStatus: b.verificationStatus,
  remarks: b.remarks,
  updatedAt: b.updatedAt.toISOString(),
});

/** Allowed manual moves (WORKFLOWS.md §3.1); approval and rejection have their own endpoints. */
const STATUS_MOVES: Partial<Record<DistributorStatus, DistributorStatus[]>> = {
  ACTIVE: ['INACTIVE', 'SUSPENDED'],
  INACTIVE: ['ACTIVE'],
  SUSPENDED: ['ACTIVE'],
};

const snapshot = (d: Row) => ({
  status: d.status,
  code: d.code,
  firmName: d.firmName,
  routeIds: d.routes.map((r) => r.routeId),
  primaryRouteId: d.primaryRouteId,
});

/** The next distributor code, SD10001 onwards (above any code already in use). */
/** The next distributor code, SD100nn (also used by the masters upload). */
export async function nextCode(tx: Prisma.TransactionClient): Promise<string> {
  const rows = await tx.distributor.findMany({
    where: { code: { startsWith: 'SD' } },
    select: { code: true },
  });
  const floor = rows.reduce((m, r) => Math.max(m, Number(r.code?.replace(/\D/g, '') || 0)), 10000);
  return `SD${await nextNumber(tx, 'DIST', 'ALL', floor)}`;
}

export function distributorRoutes(deps: PartiesDeps) {
  const { db, privateFiles } = deps;
  const r = defineRoutes('/distributors', deps.authenticate);
  const reg = defineRoutes('/registrations', deps.authenticate);
  const me = defineRoutes('/me', deps.authenticate);
  const docUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_DOCUMENT_BYTES + 1, files: 1 },
  });
  const withUpload = (): RequestHandler => (req, res, next) =>
    docUpload.single('file')(req, res, (err: unknown) =>
      next(
        err && (err as { code?: string }).code === 'LIMIT_FILE_SIZE'
          ? new AppError(413, 'FILE_TOO_LARGE', 'Files can be up to 5 MB')
          : err,
      ),
    );

  /** Staff with routes see distributors on those routes, plus the approval queue in lists. */
  function scopeWhere(req: Request, withQueue: boolean): Prisma.DistributorWhereInput {
    const routes = principalOf(req).routeIds;
    if (!routes.length) return {};
    const onRoutes: Prisma.DistributorWhereInput = {
      routes: { some: { routeId: { in: routes } } },
    };
    return withQueue ? { OR: [onRoutes, { status: 'PENDING_APPROVAL' }] } : onRoutes;
  }

  async function load(req: Request, raw: unknown) {
    const id = Number(raw);
    const d = Number.isInteger(id)
      ? await db.distributor.findFirst({
          where: { id, deletedAt: null, ...scopeWhere(req, false) },
          include,
        })
      : null;
    // Out of scope answers 404 so its existence is not revealed (NFR-SEC-03).
    if (!d) throw notFound();
    return d;
  }

  async function checkRoutes(routeIds: number[], primaryRouteId: number) {
    const fields: { path: string; code: string }[] = [];
    const active = await db.route.count({
      where: { id: { in: routeIds }, isActive: true, deletedAt: null },
    });
    if (active !== new Set(routeIds).size)
      fields.push({ path: 'routeIds', code: 'validation.route.required' });
    if (!routeIds.includes(primaryRouteId))
      fields.push({ path: 'primaryRouteId', code: 'validation.route.primary' });
    if (fields.length) throw invalidFields(fields);
  }

  async function mobileTaken(mobile: string, exceptDistributorId?: number) {
    const [u, d] = await Promise.all([
      db.user.findFirst({
        where: {
          mobile,
          ...(exceptDistributorId ? { NOT: { distributorId: exceptDistributorId } } : {}),
        },
      }),
      db.distributor.findFirst({
        where: { mobile, ...(exceptDistributorId ? { NOT: { id: exceptDistributorId } } : {}) },
      }),
    ]);
    return !!(u || d);
  }

  const reload = (id: number) => db.distributor.findUniqueOrThrow({ where: { id }, include });

  /** Ends the distributor's sign-in sessions (WORKFLOWS.md §3.1). */
  async function endSessions(distributorId: number) {
    for (const id of await loginsOf(db, distributorId)) {
      await revokeUserSessions(db, id, 'DISTRIBUTOR_STATUS');
      await deps.principals.drop(id);
    }
  }

  const actorOf = (req: Request) => {
    const p = principalOf(req);
    return { actorUserId: p.userId, actorName: p.fullName };
  };

  // Staff ----------------------------------------------------------------------
  r.get('/stats', ['distributors.view'], async (req, res) => {
    const groups = await db.distributor.groupBy({
      by: ['status'],
      where: { deletedAt: null, ...scopeWhere(req, true) },
      _count: true,
    });
    const count = (s: DistributorStatus) => groups.find((g) => g.status === s)?._count ?? 0;
    ok(res, {
      total: groups.reduce((n, g) => n + g._count, 0),
      active: count('ACTIVE'),
      pendingApproval: count('PENDING_APPROVAL'),
      rejected: count('REJECTED'),
      inactive: count('INACTIVE'),
      suspended: count('SUSPENDED'),
    });
  });

  r.get('/', ['distributors.view'], async (req, res) => {
    const q = distributorListQuerySchema.parse(req.query);
    const digits = q.q?.replace(/\D/g, '') ?? '';
    const where: Prisma.DistributorWhereInput = {
      deletedAt: null,
      AND: [
        scopeWhere(req, true),
        ...(q.status ? [{ status: q.status }] : []),
        ...(q.routeId ? [{ routes: { some: { routeId: q.routeId } } }] : []),
        ...(q.q
          ? [
              {
                OR: [
                  { firmName: { contains: q.q } },
                  { ownerName: { contains: q.q } },
                  { code: { contains: q.q } },
                  { city: { contains: q.q } },
                  ...(digits.length >= 4 ? [{ mobile: { contains: digits } }] : []),
                ],
              },
            ]
          : []),
      ],
    };
    const [field, dir] = (q.sort ?? 'firmName:asc').split(':');
    const d = dir === 'desc' ? 'desc' : 'asc';
    const orderBy: Prisma.DistributorOrderByWithRelationInput =
      field === 'code'
        ? { code: d }
        : field === 'submittedAt' || field === 'createdAt'
          ? { createdAt: d }
          : { firmName: d };
    const [rows, total] = await Promise.all([
      db.distributor.findMany({
        where,
        include,
        orderBy: [orderBy, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      db.distributor.count({ where }),
    ]);
    page(res, rows.map(toDistributor), { page: q.page, pageSize: q.pageSize, total });
  });

  r.get('/:id', ['distributors.view'], async (req, res) => {
    ok(res, toDistributor(await load(req, req.params.id)));
  });

  r.post('/', ['distributors.create'], async (req, res) => {
    await idempotent(db, req, res, principalOf(req).userId, { required: false }, async () => {
      const v = distributorCreateSchema.parse(req.body);
      await checkRoutes(v.routeIds, v.primaryRouteId);
      if (await mobileTaken(v.mobile)) throw duplicateMobile();
      const role = await db.role.findUniqueOrThrow({ where: { code: 'DISTRIBUTOR' } });
      const made = await db.$transaction(async (tx) => {
        const d = await tx.distributor.create({
          data: {
            code: await nextCode(tx),
            firmName: v.firmName,
            ownerName: v.ownerName,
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
            status: 'ACTIVE',
            primaryRouteId: v.primaryRouteId,
            approvedById: principalOf(req).userId,
            approvedAt: new Date(),
            routes: {
              create: v.routeIds.map((routeId) => ({
                routeId,
                assignedById: principalOf(req).userId,
              })),
            },
          },
          include,
        });
        // The distributor signs in with an OTP on this mobile (J5).
        await tx.user.create({
          data: {
            userType: 'DISTRIBUTOR',
            distributorId: d.id,
            fullName: v.ownerName,
            mobile: v.mobile,
            email: v.email ?? null,
            preferredLanguage: 'hi',
            roles: { create: { roleId: role.id } },
          },
        });
        return d;
      });
      await audit(
        db,
        {
          ...actorOf(req),
          action: 'distributor.create',
          entityType: 'distributor',
          entityId: made.id,
          after: snapshot(made),
        },
        requestOrigin(req),
      );
      return { status: 201, data: toDistributor(made) };
    });
  });

  r.patch('/:id', ['distributors.update'], async (req, res) => {
    const d = await load(req, req.params.id);
    const v = distributorUpdateSchema.parse(req.body);
    if (v.version !== d.version) throw conflict('VERSION_CONFLICT', 'Changed elsewhere');
    if (await mobileTaken(v.mobile, d.id)) throw duplicateMobile();
    const done = await db.distributor.updateMany({
      where: { id: d.id, version: d.version },
      data: {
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
        version: { increment: 1 },
      },
    });
    if (done.count !== 1) throw conflict('VERSION_CONFLICT', 'Changed elsewhere');
    // The sign-in follows the distributor's mobile and owner name.
    await db.user.updateMany({
      where: { distributorId: d.id },
      data: { mobile: v.mobile, fullName: v.ownerName },
    });
    for (const id of await loginsOf(db, d.id)) await deps.principals.drop(id);
    const after = await reload(d.id);
    const pick = (x: Row) => ({
      firmName: x.firmName,
      ownerName: x.ownerName,
      mobile: x.mobile,
      city: x.city,
    });
    await audit(
      db,
      {
        ...actorOf(req),
        action: 'distributor.update',
        entityType: 'distributor',
        entityId: d.id,
        before: pick(d),
        after: pick(after),
      },
      requestOrigin(req),
    );
    ok(res, toDistributor(after));
  });

  r.post('/:id/approve', ['distributors.approve'], async (req, res) => {
    const d = await load(req, req.params.id);
    if (d.status !== 'PENDING_APPROVAL')
      throw conflict('INVALID_STATUS_TRANSITION', 'Not awaiting approval');
    const v = approveDistributorSchema.parse(req.body);
    await checkRoutes(v.routeIds, v.primaryRouteId);
    const actor = principalOf(req);
    await db.$transaction(async (tx) => {
      await tx.distributorRoute.deleteMany({ where: { distributorId: d.id } });
      await tx.distributor.update({
        where: { id: d.id },
        data: {
          status: 'ACTIVE',
          statusReason: null,
          code: d.code ?? (await nextCode(tx)),
          primaryRouteId: v.primaryRouteId,
          approvedById: actor.userId,
          approvedAt: new Date(),
          version: { increment: 1 },
          routes: {
            create: v.routeIds.map((routeId) => ({ routeId, assignedById: actor.userId })),
          },
        },
      });
    });
    const after = await reload(d.id);
    for (const id of await loginsOf(db, d.id)) await deps.principals.drop(id);
    await audit(
      db,
      {
        ...actorOf(req),
        action: 'distributor.approve',
        entityType: 'distributor',
        entityId: d.id,
        before: snapshot(d),
        after: snapshot(after),
      },
      requestOrigin(req),
    );
    await notify(
      db,
      await loginsOf(db, d.id),
      'registration.approved',
      {
        titleEn: 'Welcome aboard',
        titleHi: 'स्वागत है',
        bodyEn: `Your registration is approved. Your distributor code is ${after.code}. You can start ordering now.`,
        bodyHi: `आपका पंजीकरण मंज़ूर हुआ। आपका वितरक कोड ${after.code} है। अब आप ऑर्डर दे सकते हैं।`,
      },
      'distributor',
      d.id,
    );
    ok(res, toDistributor(after));
  });

  r.post('/:id/reject', ['distributors.approve'], async (req, res) => {
    const d = await load(req, req.params.id);
    if (d.status !== 'PENDING_APPROVAL')
      throw conflict('INVALID_STATUS_TRANSITION', 'Not awaiting approval');
    const { reason } = rejectDistributorSchema.parse(req.body);
    await db.distributor.update({
      where: { id: d.id },
      data: { status: 'REJECTED', statusReason: reason, version: { increment: 1 } },
    });
    const after = await reload(d.id);
    await audit(
      db,
      {
        ...actorOf(req),
        action: 'distributor.reject',
        entityType: 'distributor',
        entityId: d.id,
        before: snapshot(d),
        after: { ...snapshot(after), reason },
      },
      requestOrigin(req),
    );
    await notify(
      db,
      await loginsOf(db, d.id),
      'registration.rejected',
      {
        titleEn: 'Registration not approved',
        titleHi: 'पंजीकरण मंज़ूर नहीं हुआ',
        bodyEn: `Reason: ${reason}. Please correct and resubmit.`,
        bodyHi: `कारण: ${reason}। कृपया सुधार कर फिर जमा करें।`,
      },
      'distributor',
      d.id,
    );
    ok(res, toDistributor(after));
  });

  r.patch('/:id/status', ['distributors.status'], async (req, res) => {
    const d = await load(req, req.params.id);
    const { status, reason } = distributorStatusChangeSchema.parse(req.body);
    if (!STATUS_MOVES[d.status]?.includes(status))
      throw conflict('INVALID_STATUS_TRANSITION', `${d.status} → ${status}`);
    // FR-ADM-01: deactivate or suspend "with a reason".
    if (status !== 'ACTIVE' && !reason)
      throw invalidFields([{ path: 'reason', code: 'validation.required' }]);
    await db.distributor.update({
      where: { id: d.id },
      data: {
        status,
        statusReason: status === 'ACTIVE' ? null : (reason ?? null),
        version: { increment: 1 },
      },
    });
    if (status !== 'ACTIVE') await endSessions(d.id);
    const after = await reload(d.id);
    await audit(
      db,
      {
        ...actorOf(req),
        action: `distributor.status.${status.toLowerCase()}`,
        entityType: 'distributor',
        entityId: d.id,
        before: snapshot(d),
        after: { ...snapshot(after), reason: after.statusReason },
      },
      requestOrigin(req),
    );
    ok(res, toDistributor(after));
  });

  r.put('/:id/routes', ['distributors.routes.assign'], async (req, res) => {
    const d = await load(req, req.params.id);
    const v = approveDistributorSchema.parse(req.body);
    await checkRoutes(v.routeIds, v.primaryRouteId);
    // D-07: each retailer stays on one of its distributor's routes.
    const orphaned = await db.retailer.count({
      where: { distributorId: d.id, deletedAt: null, routeId: { notIn: v.routeIds } },
    });
    if (orphaned > 0)
      throw invalidFields([
        { path: 'routeIds', code: 'validation.route.hasRetailers', params: { count: orphaned } },
      ]);
    const actor = principalOf(req);
    await db.$transaction(async (tx) => {
      await tx.distributorRoute.deleteMany({ where: { distributorId: d.id } });
      await tx.distributor.update({
        where: { id: d.id },
        data: {
          primaryRouteId: v.primaryRouteId,
          version: { increment: 1 },
          routes: {
            create: v.routeIds.map((routeId) => ({ routeId, assignedById: actor.userId })),
          },
        },
      });
    });
    for (const id of await loginsOf(db, d.id)) await deps.principals.drop(id);
    const after = await reload(d.id);
    await audit(
      db,
      {
        ...actorOf(req),
        action: 'distributor.routes',
        entityType: 'distributor',
        entityId: d.id,
        before: snapshot(d),
        after: snapshot(after),
      },
      requestOrigin(req),
    );
    ok(res, toDistributor(after));
  });

  // Documents ----------------------------------------------------------------------
  r.get('/:id/documents', ['distributors.view'], async (req, res) => {
    const d = await load(req, req.params.id);
    const docs = await db.distributorDocument.findMany({
      where: { distributorId: d.id },
      include: { documentType: true },
      orderBy: [{ documentTypeId: 'asc' }, { id: 'desc' }],
    });
    ok(res, docs.map(toDocument));
  });

  r.post('/:id/documents/:docId/verify', ['distributors.documents.verify'], async (req, res) => {
    const d = await load(req, req.params.id);
    const docId = Number(req.params.docId);
    const doc = Number.isInteger(docId)
      ? await db.distributorDocument.findFirst({
          where: { id: docId, distributorId: d.id },
          include: { documentType: true },
        })
      : null;
    if (!doc) throw notFound();
    const v = verifySchema.parse(req.body);
    // FR-ADM-02: a rejection must say why.
    if (v.decision === 'REJECTED' && !v.remarks)
      throw invalidFields([{ path: 'remarks', code: 'validation.required' }]);
    const updated = await db.distributorDocument.update({
      where: { id: doc.id },
      data: {
        status: v.decision,
        remarks: v.remarks ?? null,
        verifiedById: principalOf(req).userId,
        verifiedAt: new Date(),
      },
      include: { documentType: true },
    });
    await audit(
      db,
      {
        ...actorOf(req),
        action: `document.${v.decision.toLowerCase()}`,
        entityType: 'distributor_document',
        entityId: doc.id,
        before: { status: doc.status, remarks: doc.remarks },
        after: { status: updated.status, remarks: updated.remarks, distributorId: d.id },
      },
      requestOrigin(req),
    );
    const name = doc.documentType.nameEn;
    await notify(
      db,
      await loginsOf(db, d.id),
      v.decision === 'VERIFIED' ? 'document.verified' : 'document.rejected',
      v.decision === 'VERIFIED'
        ? {
            titleEn: 'Document verified',
            titleHi: 'दस्तावेज़ सत्यापित',
            bodyEn: `${name} has been verified.`,
            bodyHi: `${name} सत्यापित हो गया है।`,
          }
        : {
            titleEn: 'Document rejected',
            titleHi: 'दस्तावेज़ अस्वीकृत',
            bodyEn: `${name} was rejected: ${v.remarks ?? ''}. Please upload it again.`,
            bodyHi: `${name} अस्वीकृत हुआ: ${v.remarks ?? ''}। कृपया फिर अपलोड करें।`,
          },
      'document',
      d.id,
    );
    ok(res, toDocument(updated));
  });

  // Bank details ---------------------------------------------------------------------
  r.get('/:id/bank-accounts', ['distributors.view'], async (req, res) => {
    const d = await load(req, req.params.id);
    const rows = await db.distributorBankAccount.findMany({
      where: { distributorId: d.id },
      orderBy: { id: 'asc' },
    });
    ok(res, rows.map(toBank));
  });

  const loadAccount = async (req: Request) => {
    const d = await load(req, req.params.id);
    const id = Number(req.params.accountId);
    const acc = Number.isInteger(id)
      ? await db.distributorBankAccount.findFirst({ where: { id, distributorId: d.id } })
      : null;
    if (!acc) throw notFound();
    return { d, acc };
  };

  r.post('/:id/bank-accounts/:accountId/verify', ['distributors.bank.verify'], async (req, res) => {
    const { d, acc } = await loadAccount(req);
    const v = verifySchema.parse(req.body);
    if (v.decision === 'REJECTED' && !v.remarks)
      throw invalidFields([{ path: 'remarks', code: 'validation.required' }]);
    const updated = await db.distributorBankAccount.update({
      where: { id: acc.id },
      data: {
        verificationStatus: v.decision,
        remarks: v.remarks ?? null,
        verifiedById: principalOf(req).userId,
        verifiedAt: new Date(),
      },
    });
    await audit(
      db,
      {
        ...actorOf(req),
        action: `bank.${v.decision.toLowerCase()}`,
        entityType: 'bank_account',
        entityId: acc.id,
        before: { verificationStatus: acc.verificationStatus },
        after: {
          verificationStatus: updated.verificationStatus,
          remarks: updated.remarks,
          distributorId: d.id,
        },
      },
      requestOrigin(req),
    );
    ok(res, toBank(updated));
  });

  r.post('/:id/bank-accounts/:accountId/reveal', ['distributors.bank.reveal'], async (req, res) => {
    const { d, acc } = await loadAccount(req);
    if (!deps.fieldKey || deps.fieldKey.id !== acc.accountKeyId)
      throw new Error('The key for this bank account is not configured (DATA_ENCRYPTION_KEY)');
    const accountNumber = decryptField(acc.accountNumberEnc, deps.fieldKey);
    // USER_ROLES.md §2.4: every reveal is audited (never with the number itself).
    await audit(
      db,
      {
        ...actorOf(req),
        action: 'bank.reveal',
        entityType: 'bank_account',
        entityId: acc.id,
        after: { distributorId: d.id, accountNumberMasked: `XXXXXXX${acc.accountLast4}` },
      },
      requestOrigin(req),
    );
    ok(res, { accountNumber });
  });

  // Registration (public with a registration token, then the applicant's session) -----
  const applicationOf = async (distributorId: number) => {
    const d = await db.distributor.findUniqueOrThrow({
      where: { id: distributorId },
      include: { _count: { select: { documents: true } } },
    });
    return {
      id: d.id,
      status:
        d.status === 'ACTIVE'
          ? 'ACTIVE'
          : d.status === 'REJECTED'
            ? 'REJECTED'
            : 'PENDING_APPROVAL',
      firmName: d.firmName,
      ownerName: d.ownerName,
      submittedAt: d.createdAt.toISOString(),
      rejectionReason: d.statusReason,
      documentsUploaded: d._count.documents,
    };
  };

  reg.post('/', 'public', async (req, res) => {
    const v = registrationSchema.parse(req.body);
    const token = await verifyPurpose(v.registrationToken, 'register', deps.keys);
    const mobile = typeof token?.mobile === 'string' ? token.mobile : null;
    if (!mobile) throw unauthenticated('Registration session expired');
    if (await mobileTaken(mobile))
      throw conflict('DUPLICATE', 'This mobile number is already registered');
    // The phone sends its device; the web may not (its session then uses the cookie).
    const parsedDevice = deviceInfoSchema.safeParse((req.body as { device?: unknown })?.device);
    const device: DeviceInfo = parsedDevice.success
      ? parsedDevice.data
      : { deviceUid: `web-${randomUUID()}`, platform: 'WEB' };
    const role = await db.role.findUniqueOrThrow({ where: { code: 'DISTRIBUTOR' } });
    const { d, user } = await db.$transaction(async (tx) => {
      const d = await tx.distributor.create({
        data: {
          firmName: v.firmName,
          ownerName: v.ownerName,
          mobile,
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
          status: 'PENDING_APPROVAL',
          statusReason: null,
        },
      });
      const user = await tx.user.create({
        data: {
          userType: 'DISTRIBUTOR',
          distributorId: d.id,
          fullName: v.ownerName,
          mobile,
          email: v.email ?? null,
          preferredLanguage: 'en',
          roles: { create: { roleId: role.id } },
        },
      });
      return { d, user };
    });
    await audit(
      db,
      {
        actorUserId: user.id,
        actorName: user.fullName,
        action: 'distributor.register',
        entityType: 'distributor',
        entityId: d.id,
        after: { firmName: d.firmName, preferredRoute: v.preferredRouteText ?? null },
      },
      requestOrigin(req),
    );
    await notify(
      db,
      await staffWith(db, 'distributors.approve'),
      'registration.submitted',
      {
        titleEn: 'New registration to review',
        titleHi: 'जाँच के लिए नया पंजीकरण',
        bodyEn: `${d.firmName} (${formatIndianMobile(mobile)}) has applied to become a distributor.`,
        bodyHi: `${d.firmName} (${formatIndianMobile(mobile)}) ने वितरक बनने के लिए आवेदन किया है।`,
      },
      'distributor',
      d.id,
    );
    const s = await startSession(db, deps.keys, user, device, requestOrigin(req), 'registration');
    if (s.platform === 'WEB')
      res.cookie('dms_rt', s.refreshToken, {
        httpOnly: true,
        secure: deps.cookieSecure,
        sameSite: 'strict',
        path: '/api/v1/auth',
        maxAge: REFRESH_TTL_MS,
      });
    const principal = await loadPrincipal(db, user.id);
    created(res, {
      tokens: {
        accessToken: s.accessToken,
        accessTokenExpiresAt: s.accessTokenExpiresAt,
        ...(s.platform === 'WEB' ? {} : { refreshToken: s.refreshToken }),
      },
      principal: principal ? publicPrincipal(principal) : null,
      application: await applicationOf(d.id),
    });
  });

  const ownDistributorId = (req: Request) => {
    const id = principalOf(req).distributor?.id;
    if (!id) throw notFound('No application');
    return id;
  };

  reg.get('/me', 'signed-in', async (req, res) => {
    ok(res, await applicationOf(ownDistributorId(req)));
  });

  reg.post('/me/documents', 'signed-in', withUpload(), async (req, res) => {
    const distributorId = ownDistributorId(req);
    const file = req.file;
    const meta = documentUploadSchema.parse({
      documentTypeId: Number((req.body as Record<string, unknown>)?.documentTypeId),
      documentNumber: (req.body as Record<string, unknown>)?.documentNumber || undefined,
      expiryDate: (req.body as Record<string, unknown>)?.expiryDate || undefined,
    });
    const type = await db.documentType.findFirst({
      where: { id: meta.documentTypeId, isActive: true },
    });
    if (!file || !type)
      throw invalidFields([
        { path: file ? 'documentTypeId' : 'file', code: 'validation.required' },
      ]);
    if (
      !(ALLOWED_DOCUMENT_MIME as readonly string[]).includes(file.mimetype) ||
      !looksLike(file.buffer, file.mimetype)
    )
      throw new AppError(415, 'FILE_TYPE_NOT_ALLOWED', 'Upload a PDF, JPEG or PNG');
    const ext =
      file.mimetype === 'application/pdf' ? 'pdf' : file.mimetype === 'image/png' ? 'png' : 'jpg';
    const key = `documents/${distributorId}/${randomUUID()}.${ext}`;
    await privateFiles.put(key, file.buffer, file.mimetype);
    const doc = await db.$transaction(async (tx) => {
      // A newer upload of the same type replaces the earlier one for review; history is kept.
      await tx.distributorDocument.updateMany({
        where: {
          distributorId,
          documentTypeId: type.id,
          status: { in: ['PENDING', 'VERIFIED', 'REJECTED', 'EXPIRED'] },
        },
        data: { status: 'SUPERSEDED' },
      });
      return tx.distributorDocument.create({
        data: {
          distributorId,
          documentTypeId: type.id,
          documentNumberMasked: meta.documentNumber
            ? `XXXXX${meta.documentNumber.slice(-4)}`
            : null,
          storageKey: key,
          originalName: file.originalname.slice(0, 255),
          mimeType: file.mimetype,
          sizeBytes: file.size,
          expiryDate: meta.expiryDate ? new Date(`${meta.expiryDate}T00:00:00.000Z`) : null,
          uploadedById: principalOf(req).userId,
        },
        include: { documentType: true },
      });
    });
    await audit(
      db,
      {
        ...actorOf(req),
        action: 'document.upload',
        entityType: 'distributor_document',
        entityId: doc.id,
        after: { distributorId, documentType: type.code },
      },
      requestOrigin(req),
    );
    created(res, toDocument(doc));
  });

  // The distributor's own profile ---------------------------------------------------
  me.get('/profile', ['profile.view'], async (req, res) => {
    const id = ownDistributorId(req);
    const [d, docs, accounts, support] = await Promise.all([
      reload(id),
      db.distributorDocument.findMany({
        where: { distributorId: id, status: { not: 'SUPERSEDED' } },
        include: { documentType: true },
        orderBy: [{ documentTypeId: 'asc' }, { id: 'desc' }],
      }),
      db.distributorBankAccount.findMany({ where: { distributorId: id }, orderBy: { id: 'asc' } }),
      db.appSetting.findUnique({ where: { key: 'support' } }),
    ]);
    const s = (support?.value ?? {}) as Record<string, string | null>;
    ok(res, {
      distributor: toDistributor(d),
      documents: docs.map(toDocument),
      bankAccounts: accounts.map(toBank),
      support: {
        phone: s.phone ?? null,
        whatsapp: s.whatsapp ?? null,
        email: s.email ?? null,
        hoursEn: s.hoursEn ?? null,
        hoursHi: s.hoursHi ?? null,
      },
    });
  });

  return {
    routers: [
      { base: '/distributors', router: r.router },
      { base: '/registrations', router: reg.router },
      { base: '/me', router: me.router },
    ] as { base: string; router: Router }[],
    routes: [...r.routes, ...reg.routes, ...me.routes] as RouteDeclaration[],
  };
}

/** The file's first bytes match its type (a renamed file of another kind is refused). */
function looksLike(buf: Buffer, mime: string): boolean {
  if (mime === 'application/pdf') return buf.subarray(0, 5).toString('latin1') === '%PDF-';
  if (mime === 'image/png')
    return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return false;
}

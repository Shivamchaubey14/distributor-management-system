/**
 * Database seed (DATABASE_DESIGN.md §7): `pnpm --filter @dms/api db:seed`.
 *
 * System part (every environment, idempotent upserts): permissions, the six
 * built-in roles and their permissions, settings defaults, document types,
 * and a Super Admin from SEED_ADMIN_* when given.
 *
 * Demo part (refused in production): the demo the business reviewed in
 * Phase 2, from the same records the web demo uses (apps/web/src/mocks):
 * routes, the delivery cycle, holidays, units, the milk crate, categories,
 * products with photos and price history, users, distributors with their
 * documents and bank accounts (account numbers encrypted), retailers and the
 * audit trail. Like the demo, it starts with no orders (the business asked for
 * a clean start); `--with-history` adds 30 days of orders, payments and crate
 * movements for trying reports. It only fills an empty database: to start
 * again, `pnpm --filter @dms/api db:reset`.
 *
 * Flags: --system-only, --with-history.
 */
/* eslint-disable no-console -- a command-line script: it reports progress on the console. */
import { hash } from '@node-rs/argon2';
import {
  PERMISSION_GROUPS,
  PERMISSIONS,
  SYSTEM_ROLE_PERMISSIONS,
  type Permission,
} from '@dms/contracts';
import { addDays, businessDateOf } from '@dms/domain';
import { encryptField, fieldKey } from '../src/core/crypto';
import { createDb } from '../src/core/db';
import { Prisma } from '../src/generated/prisma/client';
// The demo records (dev and staging only; never bundled into the API).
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
} from '../../web/src/mocks/catalogue-data';
import { seedCrates } from '../../web/src/mocks/crates-data';
import { DEMO_PASSWORD, DISTRIBUTORS, USERS, type MockUser } from '../../web/src/mocks/data';
import { seedNotifications } from '../../web/src/mocks/notifications-data';
import { orderTotals, seedOrders } from '../../web/src/mocks/orders-data';
import {
  distributorDetails,
  seedAudit,
  seedBankAccounts,
  seedDocuments,
  seedRetailers,
  seedRoles,
  seedSettings,
} from '../../web/src/mocks/parties-data';
import { seedPayments } from '../../web/src/mocks/accounts-data';
import { priceListVersion } from '../../web/src/mocks/pricing';

const args = new Set(process.argv.slice(2));
const production = process.env.NODE_ENV === 'production';
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set (apps/api/.env)');
const db = createDb(url, 4);

const dec = (v: string | number | null | undefined) =>
  v === null || v === undefined || v === '' ? null : new Prisma.Decimal(v);
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const at = (iso: string | null | undefined) => (iso ? new Date(iso) : null);
const log = (msg: string) => console.log(`  ${msg}`);

// ---------------------------------------------------------------------------
// System
// ---------------------------------------------------------------------------

const ROLE_NAMES = new Map(seedRoles().map((r) => [r.code, r]));

async function seedSystem() {
  const moduleOf = (p: Permission) =>
    PERMISSION_GROUPS.find((g) => g.permissions.includes(p))?.module ?? p.split('.')[0]!;
  for (const code of PERMISSIONS)
    await db.permission.upsert({
      where: { code },
      create: { code, module: moduleOf(code) },
      update: { module: moduleOf(code) },
    });
  const permissionId = new Map(
    (await db.permission.findMany({ select: { id: true, code: true } })).map((p) => [p.code, p.id]),
  );
  log(`${PERMISSIONS.length} permissions`);

  for (const [i, code] of (
    Object.keys(SYSTEM_ROLE_PERMISSIONS) as (keyof typeof SYSTEM_ROLE_PERMISSIONS)[]
  ).entries()) {
    const names = ROLE_NAMES.get(code);
    const role = await db.role.upsert({
      where: { code },
      create: {
        id: i + 1,
        code,
        nameEn: names?.nameEn ?? code,
        nameHi: names?.nameHi ?? null,
        description: names?.description ?? null,
        isSystem: true,
      },
      update: { isSystem: true },
    });
    // A built-in role always has at least its built-in permissions (new ones reach it).
    await db.rolePermission.createMany({
      data: SYSTEM_ROLE_PERMISSIONS[code].map((p) => ({
        roleId: role.id,
        permissionId: permissionId.get(p)!,
      })),
      skipDuplicates: true,
    });
  }
  log(`${Object.keys(SYSTEM_ROLE_PERMISSIONS).length} built-in roles`);

  const settings = seedSettings();
  for (const [key, value] of Object.entries(settings))
    await db.appSetting.upsert({
      where: { key },
      create: { key, value: value as Prisma.InputJsonValue },
      update: {},
    });
  log(`settings: ${Object.keys(settings).join(', ')}`);

  for (const t of SEED_DOCUMENT_TYPES)
    await db.documentType.upsert({
      where: { code: t.code },
      create: {
        id: t.id,
        code: t.code,
        nameEn: t.nameEn,
        nameHi: t.nameHi,
        isMandatory: t.isMandatory,
        hasExpiry: t.hasExpiry,
        isActive: t.isActive,
      },
      update: {},
    });
  log(`${SEED_DOCUMENT_TYPES.length} document types`);

  const admin = {
    email: process.env.SEED_ADMIN_EMAIL,
    mobile: process.env.SEED_ADMIN_MOBILE,
    name: process.env.SEED_ADMIN_NAME ?? 'Super Admin',
    password: process.env.SEED_ADMIN_PASSWORD,
  };
  if (admin.email && admin.mobile && admin.password) {
    const superAdmin = await db.role.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    const user = await db.user.upsert({
      where: { email: admin.email },
      create: {
        userType: 'STAFF',
        fullName: admin.name,
        email: admin.email,
        mobile: admin.mobile,
        passwordHash: await hash(admin.password),
        twoFactorEnabled: true,
      },
      update: {},
    });
    await db.userRole.createMany({
      data: [{ userId: user.id, roleId: superAdmin.id }],
      skipDuplicates: true,
    });
    log(`Super Admin ${admin.email}`);
  } else if (production) {
    log('No SEED_ADMIN_EMAIL / SEED_ADMIN_MOBILE / SEED_ADMIN_PASSWORD: no Super Admin created');
  }
}

// ---------------------------------------------------------------------------
// Demo
// ---------------------------------------------------------------------------

/**
 * Product photos supplied by the business (web public/brand/products), added
 * only to products that have none, so photos uploaded since are kept.
 */
async function seedPhotos() {
  const withPhotos = new Set(
    (await db.productImage.findMany({ select: { productId: true } })).map((i) => i.productId),
  );
  const existing = new Set((await db.product.findMany({ select: { id: true } })).map((p) => p.id));
  const data = SEED_PRODUCTS.filter((p) => existing.has(p.id) && !withPhotos.has(p.id)).flatMap(
    (p) =>
      p.images.map((img, i) => ({
        productId: p.id,
        storageKey: img.largeUrl,
        variants: { 128: img.thumbUrl, 384: img.mediumUrl, 768: img.largeUrl },
        isPrimary: img.isPrimary,
        sortOrder: i,
      })),
  );
  if (data.length) await db.productImage.createMany({ data });
  log(`${data.length} product photos added`);
}

/** The demo's distributors and people, built from the web demo's data (no database). */
function demoPeople() {
  const distributors = DISTRIBUTORS.map((d) => ({
    ...d,
    ...distributorDetails(
      d.id,
      d.status,
      d.primaryRouteId,
      d.submittedAt,
      USERS.find((u) => u.distributorId === d.id)?.mobile ?? null,
    ),
  }));
  const users: MockUser[] = [...USERS];
  // Every approved distributor signs in with an OTP on their mobile, so each has a login.
  for (const d of distributors.filter(
    (x) => x.code && !users.some((u) => u.distributorId === x.id),
  ))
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
  const userByName = new Map(users.map((u) => [u.fullName, u.id]));
  const byName = (name: string | null | undefined) =>
    name ? (userByName.get(name) ?? null) : null;
  return { distributors, users, byName };
}

async function seedDemo() {
  if (await db.distributor.count()) {
    // New demo photos still reach products that have none.
    await seedPhotos();
    // History can still be added to demo data that has no orders yet.
    if (args.has('--with-history') && !(await db.order.count())) {
      const { distributors, byName } = demoPeople();
      await seedHistory(distributors, seedRetailers(distributors), byName);
      return;
    }
    log('Demo data is already there; to start again: pnpm --filter @dms/api db:reset');
    return;
  }

  // Masters --------------------------------------------------------------
  await db.route.createMany({
    data: SEED_ROUTES.map((r) => ({
      id: r.id,
      code: r.code,
      nameEn: r.nameEn,
      nameHi: r.nameHi,
      depotName: r.depotName,
      city: r.city,
      district: r.district,
      state: r.state,
      sortOrder: r.sortOrder,
      isActive: r.isActive,
    })),
  });
  await db.deliveryCycle.createMany({
    data: SEED_DELIVERY_CYCLES.map((c) => ({
      id: c.id,
      code: c.code,
      nameEn: c.nameEn,
      nameHi: c.nameHi,
      cutoffTime: c.cutoffTime,
      cutoffDayOffset: c.cutoffDayOffset,
      deliveryWindowLabel: c.deliveryWindowLabel,
      activeWeekdays: c.activeWeekdays,
      sortOrder: c.sortOrder,
      isActive: c.isActive,
    })),
  });
  await db.nonDeliveryDate.createMany({
    data: SEED_NON_DELIVERY_DATES.map((n) => ({
      id: n.id,
      date: day(n.date),
      deliveryCycleId: n.deliveryCycleId,
      routeId: n.routeId,
      reasonEn: n.reasonEn,
      reasonHi: n.reasonHi,
    })),
  });
  await db.unitOfMeasure.createMany({
    data: SEED_UOM.map((u) => ({
      id: u.id,
      code: u.code,
      nameEn: u.nameEn,
      nameHi: u.nameHi,
      isActive: u.isActive,
    })),
  });
  await db.crateType.createMany({
    data: SEED_CRATE_TYPES.map((c) => ({
      id: c.id,
      code: c.code,
      nameEn: c.nameEn,
      nameHi: c.nameHi,
      colourHex: c.colourHex,
      imageKey: c.imageUrl,
      capacityUnits: c.capacityUnits,
      depositValue: dec(c.depositValue),
      isActive: c.isActive,
    })),
  });
  await db.productCategory.createMany({
    data: SEED_CATEGORIES.map((c) => ({
      id: c.id,
      code: c.code,
      nameEn: c.nameEn,
      nameHi: c.nameHi,
      iconKey: c.iconKey,
      sortOrder: c.sortOrder,
      isActive: c.isActive,
    })),
  });
  log(
    `masters: ${SEED_ROUTES.length} routes, ${SEED_DELIVERY_CYCLES.length} cycle, ${SEED_NON_DELIVERY_DATES.length} holidays, ${SEED_UOM.length} units, ${SEED_CRATE_TYPES.length} crate type, ${SEED_CATEGORIES.length} categories`,
  );

  // Catalogue ------------------------------------------------------------
  await db.product.createMany({
    data: SEED_PRODUCTS.map((p) => ({
      id: p.id,
      sku: p.sku,
      categoryId: p.categoryId,
      nameEn: p.nameEn,
      nameHi: p.nameHi,
      descriptionEn: p.descriptionEn,
      descriptionHi: p.descriptionHi,
      packSize: new Prisma.Decimal(p.packSize),
      uomId: p.uomId,
      packType: p.packType,
      hsnCode: p.hsnCode,
      crateTypeId: p.crateTypeId,
      unitsPerCrate: p.unitsPerCrate,
      litresPerCrate: dec(p.litresPerCrate),
      minOrderQty: p.minOrderQty,
      orderMultiple: p.orderMultiple,
      isActive: p.isActive,
      isAvailable: p.isAvailable,
      unavailableReasonEn: p.unavailableReasonEn,
      unavailableReasonHi: p.unavailableReasonHi,
      sortOrder: p.sortOrder,
      version: p.version,
    })),
  });
  await seedPhotos();

  // Users (staff first: prices, documents and the audit trail name them) --
  const { distributors, users, byName } = demoPeople();
  const demoHash = await hash(DEMO_PASSWORD);
  const staff = users.filter((u) => u.userType === 'STAFF');
  await db.user.createMany({
    data: staff.map((u) => ({
      id: u.id,
      userType: 'STAFF' as const,
      fullName: u.fullName,
      mobile: u.mobile,
      email: u.email,
      passwordHash: u.password ? demoHash : null,
      twoFactorEnabled: u.twoFactor,
      status: u.status ?? 'ACTIVE',
      preferredLanguage: u.language,
      lastLoginAt: at(u.lastLoginAt),
      pageAccess: u.pages ?? Prisma.DbNull,
      createdAt: at(u.createdAt) ?? new Date('2025-05-01T05:30:00.000Z'),
    })),
  });

  await db.productPrice.createMany({
    data: seedPrices().map((r) => ({
      id: r.id,
      productId: r.productId,
      scope: r.scope,
      scopeRefId: r.scopeRefId,
      price: new Prisma.Decimal(r.price),
      mrp: dec(r.mrp),
      retailPrice: dec(r.retailPrice),
      purchasePrice: dec(r.purchasePrice),
      taxRate: new Prisma.Decimal(r.taxRate),
      effectiveFrom: new Date(r.effectiveFrom),
      effectiveTo: at(r.effectiveTo),
      createdById: byName(r.createdBy),
      createdAt: new Date(r.createdAt),
    })),
  });
  await db.priceListVersion.create({
    data: { version: Math.max(1, priceListVersion(seedPrices())), reason: 'Demo price list' },
  });
  log(`catalogue: ${SEED_PRODUCTS.length} products, ${seedPrices().length} price rows`);

  // Distributors and their logins -----------------------------------------
  await db.distributor.createMany({
    data: distributors.map((d) => ({
      id: d.id,
      code: d.code,
      firmName: d.firmName,
      ownerName: d.ownerName,
      mobile: d.mobile,
      altMobile: d.altMobile,
      email: d.email,
      gstin: d.gstin,
      pan: d.pan,
      addressLine1: d.addressLine1,
      addressLine2: d.addressLine2,
      locality: d.locality,
      city: d.city,
      district: d.district,
      state: d.state,
      pincode: d.pincode,
      latitude: dec(d.latitude),
      longitude: dec(d.longitude),
      status: d.status,
      statusReason: d.statusReason,
      primaryRouteId: d.primaryRouteId,
      approvedById: d.approvedAt ? byName('Rahul Mishra') : null,
      approvedAt: at(d.approvedAt),
      version: d.version,
      createdAt: new Date(d.createdAt),
    })),
  });
  await db.distributorRoute.createMany({
    data: distributors.flatMap((d) =>
      d.routeIds.map((routeId) => ({ distributorId: d.id, routeId })),
    ),
  });
  await db.user.createMany({
    data: users
      .filter((u) => u.userType === 'DISTRIBUTOR')
      .map((u) => ({
        id: u.id,
        userType: 'DISTRIBUTOR' as const,
        distributorId: u.distributorId,
        fullName: u.fullName,
        mobile: u.mobile,
        email: u.email,
        status: u.status ?? 'ACTIVE',
        preferredLanguage: u.language,
        lastLoginAt: at(u.lastLoginAt),
        createdAt: at(u.createdAt) ?? new Date('2025-05-01T05:30:00.000Z'),
      })),
  });
  const roleId = new Map((await db.role.findMany()).map((r) => [r.code, r.id]));
  await db.userRole.createMany({
    data: users.flatMap((u) =>
      u.roles.filter((r) => roleId.has(r)).map((r) => ({ userId: u.id, roleId: roleId.get(r)! })),
    ),
  });
  await db.userRouteScope.createMany({
    data: staff.flatMap((u) => u.routeIds.map((routeId) => ({ userId: u.id, routeId }))),
  });
  log(
    `${staff.length} staff, ${distributors.length} distributors with ${users.length - staff.length} logins`,
  );

  // Documents and bank accounts --------------------------------------------
  const documents = seedDocuments(distributors);
  await db.distributorDocument.createMany({
    data: documents.map((d) => ({
      id: d.id,
      distributorId: d.distributorId,
      documentTypeId: d.documentTypeId,
      documentNumberMasked: d.documentNumberMasked,
      // Demo records only: the files themselves are not in object storage.
      storageKey: `demo/distributors/${d.distributorId}/${d.id}-${d.fileName}`,
      originalName: d.fileName,
      mimeType: d.mimeType,
      sizeBytes: d.sizeBytes,
      expiryDate: d.expiryDate ? day(d.expiryDate) : null,
      status: d.status,
      remarks: d.remarks,
      verifiedById:
        d.status === 'VERIFIED' || d.status === 'REJECTED' ? byName('Rahul Mishra') : null,
      uploadedById: users.find((u) => u.distributorId === d.distributorId)?.id ?? null,
      createdAt: new Date(d.uploadedAt),
    })),
  });
  const keyB64 = process.env.DATA_ENCRYPTION_KEY;
  if (!keyB64) throw new Error('DATA_ENCRYPTION_KEY is not set (apps/api/.env)');
  const key = fieldKey(keyB64);
  const accounts = seedBankAccounts(distributors);
  await db.distributorBankAccount.createMany({
    data: accounts.map((b) => ({
      id: b.id,
      distributorId: b.distributorId,
      accountHolder: b.accountHolder,
      accountNumberEnc: new Uint8Array(encryptField(b.accountNumber, key)),
      accountKeyId: key.id,
      accountLast4: b.accountNumber.slice(-4),
      ifsc: b.ifsc,
      bankName: b.bankName,
      branchName: b.branchName,
      isPrimary: b.isPrimary,
      verificationStatus: b.verificationStatus,
      verifiedById: b.verificationStatus === 'PENDING' ? null : byName('Rahul Mishra'),
      remarks: b.remarks,
      updatedAt: new Date(b.updatedAt),
    })),
  });
  log(`${documents.length} documents, ${accounts.length} bank accounts (encrypted)`);

  // Retailers --------------------------------------------------------------
  const retailers = seedRetailers(distributors);
  await db.retailer.createMany({
    data: retailers.map((r) => ({
      id: r.id,
      distributorId: r.distributorId,
      code: r.code,
      shopName: r.shopName,
      ownerName: r.ownerName,
      mobile: r.mobile,
      altMobile: r.altMobile,
      address: r.address,
      locality: r.locality,
      city: r.city,
      pincode: r.pincode,
      routeId: r.routeId,
      latitude: dec(r.latitude),
      longitude: dec(r.longitude),
      locationAccuracyM: dec(r.locationAccuracyM),
      locationCapturedAt: at(r.locationCapturedAt),
      status: r.status,
      statusReason: r.statusReason,
      version: r.version,
    })),
  });
  log(`${retailers.length} retailers`);

  // Audit trail and notifications (not about orders: the clean start) ------
  await db.auditLog.createMany({
    data: seedAudit().map((a) => ({
      id: a.id,
      actorUserId: byName(a.actorName),
      actorType: a.actorType,
      actorName: a.actorName,
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      before: (a.before ?? Prisma.DbNull) as Prisma.InputJsonValue,
      after: (a.after ?? Prisma.DbNull) as Prisma.InputJsonValue,
      ip: a.ip,
      requestId: a.requestId,
      createdAt: new Date(a.createdAt),
    })),
  });
  const notes = seedNotifications(users).filter(
    (n) =>
      args.has('--with-history') ||
      (n.entityType !== 'order' &&
        n.entityType !== 'crate_txn' &&
        n.entityType !== 'account' &&
        !/^(order|payment|crate|account)/.test(n.type)),
  );
  await db.notification.createMany({
    data: notes.map((n) => ({
      userId: n.userId,
      type: n.type,
      titleEn: n.titleEn,
      titleHi: n.titleHi,
      bodyEn: n.bodyEn,
      bodyHi: n.bodyHi,
      entityType: n.entityType,
      entityId: n.entityId,
      readAt: at(n.readAt),
      createdAt: new Date(n.createdAt),
    })),
  });
  log(`${seedAudit().length} audit entries, ${notes.length} notifications`);

  if (args.has('--with-history')) await seedHistory(distributors, retailers, byName);
}

/** 30 days of orders, payments and crate movements (--with-history). */
async function seedHistory(
  distributors: Parameters<typeof seedOrders>[0]['distributors'],
  retailers: ReturnType<typeof seedRetailers>,
  byName: (name: string | null | undefined) => number | null,
) {
  const { orders, counters } = seedOrders({
    distributors,
    products: SEED_PRODUCTS,
    prices: seedPrices(),
    cycles: SEED_DELIVERY_CYCLES,
  });
  const cycleId = new Map(SEED_DELIVERY_CYCLES.map((c) => [c.code, c.id]));
  const uomCode = new Map(SEED_UOM.map((u) => [u.id, u.code]));
  const product = new Map(SEED_PRODUCTS.map((p) => [p.id, p]));
  const loginOf = (distributorId: number) =>
    USERS.find((u) => u.distributorId === distributorId)?.id ?? 200 + distributorId;
  const stamp = (o: (typeof orders)[number], s: string) =>
    at(o.history.find((h) => h.toStatus === s && !h.event)?.createdAt);

  for (const o of orders) {
    const t = orderTotals(o.lines);
    await db.order.create({
      data: {
        id: o.id,
        orderNumber: o.orderNumber,
        distributorId: o.distributorId,
        routeId: o.routeId,
        deliveryCycleId: cycleId.get(o.cycleCode)!,
        deliveryDate: day(o.deliveryDate),
        status: o.status,
        totalQuantity: o.lines.reduce((n, l) => n + l.quantity, 0),
        subtotal: new Prisma.Decimal(t.subtotal),
        taxTotal: new Prisma.Decimal(t.taxTotal),
        grandTotal: new Prisma.Decimal(t.grandTotal),
        priceListVersion: o.priceListVersion,
        source: o.source,
        revision: o.revision,
        version: o.version,
        submittedAt: at(o.submittedAt),
        confirmedAt: stamp(o, 'CONFIRMED'),
        dispatchedAt: stamp(o, 'DISPATCHED'),
        deliveredAt: stamp(o, 'DELIVERED'),
        cancelledAt: stamp(o, 'CANCELLED'),
        cancelReason: o.cancelReason,
        rejectReason: o.rejectReason,
        overrideReason: o.overrideReason,
        acceptedAt: at(o.acceptance?.acceptedAt),
        acceptedById: o.acceptance
          ? (byName(o.acceptance.acceptedBy) ?? loginOf(o.distributorId))
          : null,
        acceptedByStaff: o.acceptance?.byStaff ?? false,
        acceptanceReason: o.acceptance?.reason ?? null,
        createdById: o.source === 'ADMIN' ? null : loginOf(o.distributorId),
        createdAt: new Date(o.createdAt),
        items: {
          create: o.lines.map((l) => {
            const p = product.get(l.productId)!;
            return {
              productId: l.productId,
              skuSnapshot: p.sku,
              nameEnSnapshot: p.nameEn,
              nameHiSnapshot: p.nameHi,
              packLabelSnapshot: `${p.packSize} ${uomCode.get(p.uomId) ?? ''}`.trim(),
              quantity: l.quantity,
              unitPrice: new Prisma.Decimal(l.unitPrice),
              taxRate: new Prisma.Decimal(l.taxRate),
              lineTotal: new Prisma.Decimal((l.quantity * Number(l.unitPrice)).toFixed(2)),
              dispatchedQuantity: l.dispatchedQuantity ?? null,
              deliveredQuantity: l.deliveredQuantity,
            };
          }),
        },
        history: {
          create: o.history.map((h) => ({
            fromStatus: h.fromStatus,
            toStatus: h.toStatus,
            event: h.event ?? null,
            revision: h.revision,
            changedById: byName(h.actorName),
            actorName: h.actorName,
            actorType: h.actorType,
            reason: h.reason,
            diff: h.diff ?? Prisma.DbNull,
            createdAt: new Date(h.createdAt),
          })),
        },
      },
    });
  }
  // The demo keys counters "AM2026-11-01"; stored as scope ORD-AM, period 261101
  // (the date part of order numbers such as AM261101-000123).
  await db.documentCounter.createMany({
    data: Object.entries(counters).map(([k, v]) => {
      const [, cycle, date] = /^([A-Z]+)(\d{4}-\d{2}-\d{2})$/.exec(k)!;
      return { scope: `ORD-${cycle}`, period: date!.replace(/-/g, '').slice(2), lastValue: v };
    }),
  });

  const payments = seedPayments(orders);
  await db.payment.createMany({
    data: payments.map((p) => ({
      id: p.id,
      distributorId: p.distributorId,
      orderId: p.orderId ?? null,
      paymentDate: day(p.date),
      amount: new Prisma.Decimal(p.amount),
      mode: p.mode,
      reference: p.reference,
      note: p.note,
      recordedById: byName(p.recordedBy),
      recordedByName: p.recordedBy,
      createdAt: new Date(p.createdAt),
    })),
  });

  const { crateTxns } = seedCrates({ distributors, retailers, orders, products: SEED_PRODUCTS });
  for (const t of crateTxns)
    await db.crateTransaction.create({
      data: {
        id: t.id,
        txnNumber: t.txnNumber,
        distributorId: t.distributorId,
        retailerId: t.retailerId,
        orderId: t.orderId,
        txnType: t.txnType,
        adjustmentParty: t.adjustmentParty,
        txnDate: day(t.txnDate),
        status: t.status,
        notes: t.notes,
        verificationRemarks: t.verificationRemarks,
        createdById: t.createdByUserId,
        createdByName: t.createdByName,
        createdAt: new Date(t.createdAt),
        items: { create: t.items },
      },
    });
  // The balance summary, as the crate service keeps it (DATABASE_DESIGN.md §3.6).
  const balances = new Map<string, number>();
  const add = (party: 'RETAILER' | 'DISTRIBUTOR', id: number, crateTypeId: number, n: number) => {
    const k = `${party}|${id}|${crateTypeId}`;
    balances.set(k, (balances.get(k) ?? 0) + n);
  };
  for (const t of crateTxns.filter((x) => x.status !== 'CANCELLED' && x.status !== 'REJECTED'))
    for (const i of t.items) {
      const q = i.verifiedQuantity ?? i.quantity;
      if (t.txnType === 'RETAILER_ISSUE') add('RETAILER', t.retailerId!, i.crateTypeId, q);
      else if (t.txnType === 'RETAILER_RETURN') add('RETAILER', t.retailerId!, i.crateTypeId, -q);
      else if (t.txnType === 'DAIRY_ISSUE') add('DISTRIBUTOR', t.distributorId, i.crateTypeId, q);
      else if (t.txnType === 'DAIRY_RETURN') add('DISTRIBUTOR', t.distributorId, i.crateTypeId, -q);
      else if (t.adjustmentParty === 'RETAILER') add('RETAILER', t.retailerId!, i.crateTypeId, q);
      else add('DISTRIBUTOR', t.distributorId, i.crateTypeId, q);
    }
  await db.crateBalance.createMany({
    data: [...balances].map(([k, balance]) => {
      const [partyType, partyId, crateTypeId] = k.split('|');
      return {
        partyType: partyType as 'RETAILER' | 'DISTRIBUTOR',
        partyId: Number(partyId),
        crateTypeId: Number(crateTypeId),
        balance,
      };
    }),
  });
  const from = addDays(businessDateOf(new Date()), -30);
  log(
    `history since ${from}: ${orders.length} orders, ${payments.length} payments, ${crateTxns.length} crate movements`,
  );
}

// ---------------------------------------------------------------------------

async function main() {
  console.log('Seeding the database');
  await seedSystem();
  if (args.has('--system-only')) return;
  if (production) {
    log('Production: demo data refused (system seed only)');
    return;
  }
  await seedDemo();
}

main()
  .then(() => console.log('Done'))
  .catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => void db.$disconnect());

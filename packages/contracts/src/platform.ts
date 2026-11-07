import { z } from 'zod';
import { USER_STATUSES } from '@dms/domain';
import {
  businessDateSchema,
  idSchema,
  mobileInputSchema,
  mobileSchema,
  moneySchema,
  msg,
  pageQuerySchema,
  requiredText,
  timestampSchema,
} from './common';
import { orderStatusSchema, orderSummarySchema, orderWindowSchema } from './orders';
import { PERMISSIONS } from './permissions';

// ---------------------------------------------------------------------------
// Dashboards
// ---------------------------------------------------------------------------

export const cycleCardSchema = z.object({
  cycleCode: z.string(),
  cycleNameEn: z.string(),
  cycleNameHi: z.string().nullable(),
  deliveryDate: businessDateSchema.nullable(),
  cutoffAt: timestampSchema.nullable(),
  /** Per route the distributor serves; "submitted / expected" (D-03). */
  expected: z.number().int(),
  submitted: z.number().int(),
  state: z.enum([
    'NOT_PLACED',
    'DRAFT',
    'SUBMITTED',
    'CONFIRMED',
    'PROCESSING',
    'DISPATCHED',
    'DELIVERED',
  ]),
  orderId: idSchema.nullable(),
  orderValue: moneySchema.nullable(),
  itemCount: z.number().int().nullable(),
  /** DEC-061: submitted but not paid in full, so not placed yet. */
  awaitingPayment: z.boolean().default(false),
  /** The ordering window for this cycle now, for the live countdown (DEC-057). */
  window: orderWindowSchema.nullable().optional(),
});
export type CycleCard = z.infer<typeof cycleCardSchema>;

export const distributorDashboardSchema = z.object({
  today: businessDateSchema,
  cycles: z.array(cycleCardSchema),
  statusCounts: z.array(
    z.object({
      cycleCode: z.string(),
      pending: z.number().int(),
      submitted: z.number().int(),
      confirmed: z.number().int(),
    }),
  ),
  alerts: z.array(
    z.object({
      kind: z.enum([
        'RETAILER_LOCATION_MISSING',
        'DOCUMENT_EXPIRING',
        'DOCUMENT_REJECTED',
        'BANK_PENDING',
        'DELIVERY_TO_ACCEPT',
      ]),
      count: z.number().int(),
    }),
  ),
  recentOrders: z.array(orderSummarySchema),
  unreadNotifications: z.number().int(),
  /**
   * DEC-061: orders with something left to pay, oldest delivery first, shown
   * on Home as alerts with Pay now. Submitted ones are not placed until paid.
   */
  paymentsDue: z
    .array(
      z.object({
        orderId: idSchema,
        orderNumber: z.string().nullable(),
        status: orderStatusSchema,
        deliveryDate: businessDateSchema,
        cycleCode: z.string(),
        due: moneySchema,
        paid: moneySchema,
        balance: moneySchema,
      }),
    )
    .default([]),
  /** DEC-061: account credit not used by any order, which can be used when paying. */
  creditAvailable: moneySchema.default('0.00'),
});
export type DistributorDashboard = z.infer<typeof distributorDashboardSchema>;

export const adminDashboardSchema = z.object({
  date: businessDateSchema,
  cycleCode: z.string().nullable(),
  distributors: z.object({
    total: z.number().int(),
    active: z.number().int(),
    pendingApproval: z.number().int(),
  }),
  retailers: z.object({ total: z.number().int(), active: z.number().int() }),
  ordersByStatus: z.array(z.object({ status: orderStatusSchema, count: z.number().int() })),
  orderValue: moneySchema,
  notYetOrdered: z.number().int(),
  pendingCrateVerifications: z.number().int(),
  demandByProduct: z.array(
    z.object({ productId: idSchema, name: z.string(), quantity: z.number().int() }),
  ),
  trend: z.array(
    z.object({ date: businessDateSchema, orders: z.number().int(), value: moneySchema }),
  ),
  topDistributors: z.array(z.object({ id: idSchema, name: z.string(), value: moneySchema })),
  /** Lowest-value active distributors for the period (FR-DASH-08). */
  bottomDistributors: z.array(z.object({ id: idSchema, name: z.string(), value: moneySchema })),
});
export type AdminDashboard = z.infer<typeof adminDashboardSchema>;

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export const notificationSchema = z.object({
  id: idSchema,
  type: z.string(),
  titleEn: z.string(),
  titleHi: z.string().nullable(),
  bodyEn: z.string(),
  bodyHi: z.string().nullable(),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  readAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
});
export type Notification = z.infer<typeof notificationSchema>;

export const announcementInputSchema = z.object({
  titleEn: requiredText(120),
  titleHi: requiredText(120),
  bodyEn: requiredText(1000),
  bodyHi: requiredText(1000),
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('ALL') }),
    z.object({ kind: z.literal('ROUTES'), routeIds: z.array(idSchema).min(1) }),
    z.object({ kind: z.literal('DISTRIBUTORS'), distributorIds: z.array(idSchema).min(1) }),
  ]),
});

// ---------------------------------------------------------------------------
// Staff users, roles
// ---------------------------------------------------------------------------

export const permissionSchema = z.enum(PERMISSIONS);

export const roleSchema = z.object({
  id: idSchema,
  code: z.string(),
  nameEn: z.string(),
  nameHi: z.string().nullable(),
  description: z.string().nullable(),
  isSystem: z.boolean(),
  permissions: z.array(permissionSchema),
  userCount: z.number().int(),
});
export type Role = z.infer<typeof roleSchema>;

export const roleInputSchema = z.object({
  code: z.string().regex(/^[A-Z][A-Z0-9_]{1,39}$/, { error: 'validation.code' }),
  nameEn: requiredText(80),
  nameHi: requiredText(80),
  description: z.string().max(255).nullish(),
  permissions: z.array(permissionSchema).min(1),
});

export const staffUserSchema = z.object({
  id: idSchema,
  fullName: z.string(),
  mobile: mobileSchema,
  email: z.string().nullable(),
  status: z.enum(USER_STATUSES),
  roles: z.array(z.object({ id: idSchema, code: z.string(), name: z.string() })),
  /** Routes the user works on; empty means all. */
  routeIds: z.array(idSchema),
  twoFactorEnabled: z.boolean(),
  lastLoginAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  /**
   * DEC-063: the sidebar pages an admin chose for this user (page keys from
   * ADMIN_PAGES); null when the user's roles decide what they see.
   */
  pages: z.array(z.string()).nullable().default(null),
});
export type StaffUser = z.infer<typeof staffUserSchema>;

export const staffUserInputSchema = z.object({
  fullName: requiredText(120),
  mobile: mobileInputSchema,
  email: z.email({ error: msg.email }),
  roleIds: z.array(idSchema).min(1, { error: 'validation.role.required' }),
  routeIds: z.array(idSchema).default([]),
  twoFactorEnabled: z.boolean().default(false),
});
export type StaffUserInput = z.input<typeof staffUserInputSchema>;

// ---------------------------------------------------------------------------
// Audit, settings, reports
// ---------------------------------------------------------------------------

export const auditLogSchema = z.object({
  id: idSchema,
  actorName: z.string().nullable(),
  actorType: z.enum(['USER', 'SYSTEM']),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  before: z.record(z.string(), z.unknown()).nullable(),
  after: z.record(z.string(), z.unknown()).nullable(),
  ip: z.string().nullable(),
  requestId: z.string().nullable(),
  createdAt: timestampSchema,
});
export type AuditLog = z.infer<typeof auditLogSchema>;

export const auditListQuerySchema = pageQuerySchema.extend({
  actorUserId: idSchema.optional(),
  entityType: z.string().max(40).optional(),
  entityId: z.string().max(40).optional(),
  action: z.string().max(60).optional(),
  from: timestampSchema.optional(),
  to: timestampSchema.optional(),
});

export const appSettingsSchema = z.object({
  otp: z.object({
    ttlSeconds: z.number().int().min(60).max(900),
    resendAfterSeconds: z.number().int().min(15).max(300),
    maxSendsPerHour: z.number().int().min(1).max(20),
    maxAttempts: z.number().int().min(1).max(10),
  }),
  ordering: z.object({
    /** D-05: only the next delivery date is offered. */
    maxOpenDates: z.number().int().min(1).max(7),
    horizonDays: z.number().int().min(1).max(30),
    cutoffReminderMinutes: z.number().int().min(0).max(720),
    /** When ordering opens on the cutoff day, "HH:mm" IST (DEC-057, assumption A-13). */
    windowOpensAt: z
      .string()
      .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, { error: 'validation.time' })
      .default('00:00'),
  }),
  crates: z.object({
    backdateDays: z.number().int().min(0).max(30),
    verificationRequired: z.boolean(),
  }),
  support: z.object({
    phone: mobileSchema.nullable(),
    whatsapp: mobileSchema.nullable(),
    email: z.string().nullable(),
    hoursEn: z.string().nullable(),
    hoursHi: z.string().nullable(),
  }),
  app: z.object({
    minAndroidVersion: z.string(),
    minIosVersion: z.string(),
  }),
});
export type AppSettings = z.infer<typeof appSettingsSchema>;

export const REPORT_CODES = [
  'daily-orders',
  'cycle-summary',
  'monthly-orders',
  'product-wise',
  'distributor-wise',
  'route-wise',
  'delivery',
  'cancelled-orders',
  'crate-movements',
  'crate-balances',
  'distributor-performance',
] as const;
export const reportCodeSchema = z.enum(REPORT_CODES);
export type ReportCode = z.infer<typeof reportCodeSchema>;

export const reportFilterSchema = z.object({
  dateFrom: businessDateSchema,
  dateTo: businessDateSchema,
  deliveryCycle: z.string().max(20).optional(),
  productId: idSchema.optional(),
  categoryId: idSchema.optional(),
  distributorId: idSchema.optional(),
  retailerId: idSchema.optional(),
  routeId: idSchema.optional(),
  status: orderStatusSchema.optional(),
});
export type ReportFilter = z.infer<typeof reportFilterSchema>;

export const exportRequestSchema = z.object({
  format: z.enum(['XLSX', 'PDF']),
  filters: reportFilterSchema,
});

export const exportJobSchema = z.object({
  id: idSchema,
  reportCode: reportCodeSchema,
  format: z.enum(['XLSX', 'PDF']),
  status: z.enum(['QUEUED', 'RUNNING', 'DONE', 'FAILED']),
  rowCount: z.number().int().nullable(),
  downloadUrl: z.string().nullable(),
  expiresAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
});
export type ExportJob = z.infer<typeof exportJobSchema>;

export const staffUserStatusChangeSchema = z.object({
  status: z.enum(['ACTIVE', 'INACTIVE']),
});
export type RoleInput = z.input<typeof roleInputSchema>;

export type AnnouncementInput = z.input<typeof announcementInputSchema>;

/** A sent announcement, for the history list (FR-NTF-05). */
export const announcementSchema = z.object({
  id: idSchema,
  titleEn: z.string(),
  titleHi: z.string(),
  bodyEn: z.string(),
  bodyHi: z.string(),
  targetKind: z.enum(['ALL', 'ROUTES', 'DISTRIBUTORS']),
  /** Route or distributor names the announcement went to (empty for ALL). */
  targetNames: z.array(z.string()),
  recipientCount: z.number().int(),
  sentByName: z.string(),
  createdAt: timestampSchema,
});
export type Announcement = z.infer<typeof announcementSchema>;

/** How a report value is shown; labels come from the client's translations. */
export const reportValueKindSchema = z.enum([
  'text',
  'number',
  'money',
  'percent',
  'date',
  'status',
]);

/**
 * One report run (FR-RPT-01..10): summary figures, an optional chart and a
 * table. Column and summary keys are translation keys on the client.
 */
export const reportResultSchema = z.object({
  code: reportCodeSchema,
  generatedAt: timestampSchema,
  filters: reportFilterSchema,
  summary: z.array(
    z.object({
      key: z.string(),
      kind: reportValueKindSchema,
      value: z.union([z.number(), z.string()]),
    }),
  ),
  chart: z
    .object({
      kind: z.enum(['bar', 'line']),
      /** Row field used for the x axis (or the category axis of a bar chart). */
      xKey: z.string(),
      /** How x values are shown (a date, a translated code); plain text when absent. */
      xKind: reportValueKindSchema.optional(),
      /** Single measure; a second one becomes a toggle on the client, never a second axis. */
      yKeys: z.array(z.string()).min(1).max(2),
      rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))),
    })
    .nullable(),
  columns: z.array(z.object({ key: z.string(), kind: reportValueKindSchema })),
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))),
});
export type ReportResult = z.infer<typeof reportResultSchema>;
export type ReportValueKind = z.infer<typeof reportValueKindSchema>;

/**
 * Monitoring (DEC-070): the health of every part of the system, incidents
 * (a part down or degraded, until it recovers) and errors grouped like issues.
 */
import { z } from 'zod';
import { idSchema, timestampSchema } from './common';

/** The parts watched. */
export const MONITORED_COMPONENTS = [
  'api',
  'database',
  'redis',
  'worker',
  'outbox',
  'ai',
  'payments',
  'push',
  'sms',
  'storage',
  'pdf',
] as const;
export const componentKeySchema = z.enum(MONITORED_COMPONENTS);
export type ComponentKey = z.infer<typeof componentKeySchema>;

/** UP: working. DEGRADED: working with a problem. DOWN: not working. NOT_CONFIGURED: not set up yet. */
export const COMPONENT_STATUSES = ['UP', 'DEGRADED', 'DOWN', 'NOT_CONFIGURED'] as const;
export const componentStatusSchema = z.enum(COMPONENT_STATUSES);
export type ComponentStatus = z.infer<typeof componentStatusSchema>;

export const componentHealthSchema = z.object({
  key: componentKeySchema,
  status: componentStatusSchema,
  /** How long the check took (ms), when it calls something. */
  latencyMs: z.number().nullable(),
  /** What was found, in English for the technical team (e.g. "connect ECONNREFUSED"). */
  detail: z.string().nullable(),
  /** Figures some checks report (e.g. waiting: 3, oldestSeconds: 40). */
  figures: z.record(z.string(), z.number()).default({}),
  checkedAt: timestampSchema,
});
export type ComponentHealth = z.infer<typeof componentHealthSchema>;

export const incidentSchema = z.object({
  id: idSchema,
  component: componentKeySchema,
  status: componentStatusSchema,
  detail: z.string(),
  startedAt: timestampSchema,
  resolvedAt: timestampSchema.nullable(),
});
export type Incident = z.infer<typeof incidentSchema>;

export const ERROR_SOURCES = ['API', 'WORKER', 'WEB', 'MOBILE', 'AI'] as const;
export const errorSourceSchema = z.enum(ERROR_SOURCES);

export const errorIssueSchema = z.object({
  id: idSchema,
  source: errorSourceSchema,
  message: z.string(),
  stack: z.string().nullable(),
  /** The route (API) or page (web, phone) it happened on. */
  location: z.string().nullable(),
  count: z.number().int(),
  firstSeenAt: timestampSchema,
  lastSeenAt: timestampSchema,
  lastRequestId: z.string().nullable(),
  resolvedAt: timestampSchema.nullable(),
});
export type ErrorIssue = z.infer<typeof errorIssueSchema>;

export const monitoringOverviewSchema = z.object({
  /** UP when every part is up; DEGRADED or DOWN as the worst part. */
  overall: componentStatusSchema,
  components: z.array(componentHealthSchema),
  openIncidents: z.array(incidentSchema),
  recentIncidents: z.array(incidentSchema),
  errors: z.array(errorIssueSchema),
  /** Errors seen in the last hour (all sources). */
  errorsLastHour: z.number().int(),
  checkedAt: timestampSchema,
});
export type MonitoringOverview = z.infer<typeof monitoringOverviewSchema>;

/** An error a client (web, phone) reports. */
export const clientErrorSchema = z.object({
  source: z.enum(['WEB', 'MOBILE']),
  message: z.string().trim().min(1).max(500),
  stack: z.string().max(8000).optional(),
  location: z.string().max(255).optional(),
});
export type ClientErrorInput = z.infer<typeof clientErrorSchema>;

/** What the live stream (GET /monitoring/stream, Server-Sent Events) sends. */
export const monitoringEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('overview'), overview: monitoringOverviewSchema }),
  z.object({ type: z.literal('incident'), incident: incidentSchema }),
  z.object({ type: z.literal('error'), issue: errorIssueSchema }),
]);
export type MonitoringEvent = z.infer<typeof monitoringEventSchema>;

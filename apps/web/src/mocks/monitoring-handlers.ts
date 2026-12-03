/**
 * Demo of the System health page (DEC-070). The demo has no real services,
 * so it shows the picture of a development set-up: everything up, SMS not set
 * up yet (Q-18), payments on the development stand-in, with one past incident
 * and two errors to show how they look. Errors the demo pages report are added.
 */
import { http } from 'msw';
import type {
  ComponentHealth,
  ErrorIssue,
  Incident,
  MonitoringEvent,
  MonitoringOverview,
} from '@dms/contracts';
import { clientErrorSchema } from '@dms/contracts';
import { API, fail, latency, ok, readJson, requirePermission } from './respond';

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const started = Date.now();

const incidents: Incident[] = [
  {
    id: 1,
    component: 'ai',
    status: 'DEGRADED',
    detail: 'model qwen3:1.7b not ready: built-in rules still answer',
    startedAt: ago(26 * 60),
    resolvedAt: ago(26 * 60 - 4),
  },
];

const errors: ErrorIssue[] = [
  {
    id: 1,
    source: 'API',
    message: 'INTERNAL_ERROR: Connection lost: The server closed the connection.',
    stack:
      'Error: Connection lost: The server closed the connection.\n    at PrismaClient.query (src/core/db.ts:41:11)\n    at listOrders (src/modules/orders/routes.ts:212:5)',
    location: 'GET /api/v1/orders',
    count: 3,
    firstSeenAt: ago(5 * 60),
    lastSeenAt: ago(4 * 60 + 52),
    lastRequestId: 'b1f6c9d2-7d1e-4b8e-9a51-2f0c1d3e4a5b',
    resolvedAt: ago(4 * 60),
  },
  {
    id: 2,
    source: 'WEB',
    message: "Cannot read properties of undefined (reading 'lines')",
    stack:
      "TypeError: Cannot read properties of undefined (reading 'lines')\n    at OrderSummary (OrderSummary.tsx:48:22)",
    location: '/admin/orders/1042',
    count: 1,
    firstSeenAt: ago(40),
    lastSeenAt: ago(40),
    lastRequestId: null,
    resolvedAt: null,
  },
];

function components(): ComponentHealth[] {
  const at = new Date().toISOString();
  const c = (
    key: ComponentHealth['key'],
    status: ComponentHealth['status'],
    detail: string | null,
    latencyMs: number | null,
    figures: Record<string, number> = {},
  ): ComponentHealth => ({ key, status, detail, latencyMs, figures, checkedAt: at });
  return [
    c('api', 'UP', null, null, {
      uptimeSeconds: Math.round((Date.now() - started) / 1000) + 3 * 3600,
    }),
    c('database', 'UP', null, 3),
    c('redis', 'UP', null, 1),
    c('worker', 'UP', null, null, { secondsSinceHeartbeat: 4 }),
    c('outbox', 'UP', null, null, { waiting: 0, oldestSeconds: 0, failedLastHour: 0 }),
    c('ai', 'UP', 'model qwen3:1.7b', 12),
    c('payments', 'UP', 'development stand-in (ICICI Bank API not connected yet)', null, {
      errorsLastHour: 0,
    }),
    c('push', 'UP', 'console only (development): nothing reaches phones', null, {
      failedLastHour: 0,
    }),
    c(
      'sms',
      'NOT_CONFIGURED',
      'no SMS provider yet (Q-18): codes are printed in the API log',
      null,
    ),
    c('storage', 'UP', null, 2),
    c('pdf', 'UP', 'Chromium', null),
  ];
}

function overview(): MonitoringOverview {
  const hour = Date.now() - 3_600_000;
  return {
    overall: 'UP',
    components: components(),
    openIncidents: incidents.filter((i) => !i.resolvedAt),
    recentIncidents: incidents.filter((i) => i.resolvedAt),
    errors: [...errors].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt)),
    errorsLastHour: errors.filter((e) => Date.parse(e.lastSeenAt) >= hour).length,
    checkedAt: new Date().toISOString(),
  };
}

/** The live stream: the picture now, then every 15 s until the page leaves. */
function stream(signal: AbortSignal) {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (e: MonitoringEvent) =>
        controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
      send({ type: 'overview', overview: overview() });
      // Under tests: one picture, then the stream stays open quietly until the page leaves.
      const timer =
        import.meta.env.MODE === 'test'
          ? undefined
          : setInterval(() => send({ type: 'overview', overview: overview() }), 15_000);
      signal.addEventListener('abort', () => {
        clearInterval(timer);
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
}

export const monitoringHandlers = [
  http.get(`${API}/monitoring`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'monitoring.view');
    if (user instanceof Response) return user;
    return ok(overview());
  }),
  http.post(`${API}/monitoring/check`, async ({ request }) => {
    await latency();
    const user = requirePermission(request, 'monitoring.view');
    if (user instanceof Response) return user;
    return ok(overview());
  }),
  http.post(`${API}/monitoring/stream`, ({ request }) => {
    const user = requirePermission(request, 'monitoring.view');
    if (user instanceof Response) return user;
    return stream(request.signal);
  }),
  http.post(`${API}/monitoring/errors/:id/resolve`, async ({ request, params }) => {
    await latency();
    const user = requirePermission(request, 'monitoring.view');
    if (user instanceof Response) return user;
    const issue = errors.find((e) => e.id === Number(params.id));
    if (!issue) return fail(404, 'NOT_FOUND', 'Not found');
    issue.resolvedAt = new Date().toISOString();
    return ok(issue);
  }),
  http.post(`${API}/monitoring/client-errors`, async ({ request }) => {
    const parsed = clientErrorSchema.safeParse(await readJson(request));
    if (!parsed.success) return fail(400, 'VALIDATION_FAILED', 'Invalid');
    const v = parsed.data;
    const same = errors.find((e) => e.source === v.source && e.message === v.message);
    const now = new Date().toISOString();
    if (same) Object.assign(same, { count: same.count + 1, lastSeenAt: now, resolvedAt: null });
    else
      errors.push({
        id: Math.max(0, ...errors.map((e) => e.id)) + 1,
        source: v.source,
        message: v.message,
        stack: v.stack ?? null,
        location: v.location ?? null,
        count: 1,
        firstSeenAt: now,
        lastSeenAt: now,
        lastRequestId: null,
        resolvedAt: null,
      });
    return new Response(null, { status: 204 });
  }),
];

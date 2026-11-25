/**
 * Reports and exports (FR-RPT-01..11; milestone 3.9), as the demo has them.
 *
 *   GET  /reports/:code?dateFrom=&dateTo=&…   a report (reports.view)
 *   POST /reports/:code/exports               Excel or PDF (reports.export); up to
 *                                             5,000 rows made at once, more by the worker
 *                                             (the person is told when it is ready)
 *   GET  /reports/exports                     one's last 20 exports
 *   GET  /reports/exports/:id                 one export
 *   GET  /reports/exports/:id/file            the file, for 24 hours (then 410 EXPORT_EXPIRED)
 *
 * A distributor runs the reports marked for distributors, on their own data;
 * route staff see their routes. Files are kept privately for 24 hours.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Request, RequestHandler } from 'express';
import {
  reportCodeSchema,
  reportFilterSchema,
  type ReportCode,
  type ReportFilter,
} from '@dms/contracts';
import type { Db } from '../../core/db';
import { AppError, invalidFields, notFound } from '../../core/http/errors';
import { created, ok } from '../../core/http/respond';
import { defineRoutes } from '../../core/http/routes';
import { notify } from '../../core/notify';
import type { Prisma } from '../../generated/prisma/client';
import { principalOf } from '../auth/middleware';
import type { LoadedPrincipal } from '../auth/principal';
import { loadSnapshot } from './data';
import { DISTRIBUTOR_REPORTS, runReport, toPdf, toXlsx, type Scope } from './engine';
import { reportPdf } from './pdf';

/** FR-RPT-11: larger exports run in the background. */
export const BACKGROUND_EXPORT_ROWS = 5000;
const EXPORT_TTL_MS = 24 * 3_600_000;
const NUMERIC = ['productId', 'categoryId', 'distributorId', 'retailerId', 'routeId'] as const;

function parseFilters(raw: Record<string, unknown>): ReportFilter {
  const input: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === '' || v === null || v === undefined) continue;
    input[k] = (NUMERIC as readonly string[]).includes(k) ? Number(v) : v;
  }
  const f = reportFilterSchema.parse(input);
  if (f.dateFrom > f.dateTo)
    throw invalidFields([{ path: 'dateTo', code: 'validation.dateRange' }]);
  return f;
}

const scopeOf = (p: LoadedPrincipal): Scope => ({
  distributorId: p.userType === 'DISTRIBUTOR' ? (p.distributor?.id ?? -1) : null,
  routeIds: p.userType === 'STAFF' ? p.routeIds : [],
});

/** Run a report for someone (what they may see only). */
export async function reportFor(db: Db, scope: Scope, code: ReportCode, f: ReportFilter) {
  return runReport(await loadSnapshot(db, scope, f), scope, code, f);
}

interface JobParams {
  filters: ReportFilter;
  lang: 'en' | 'hi';
  scope: Scope;
}

type JobRow = Prisma.ExportJobGetPayload<object>;
const fileOf = (dir: string, j: JobRow) =>
  path.join(dir, 'private', 'exports', `${j.id}.${j.format === 'XLSX' ? 'xlsx' : 'pdf'}`);

function toJob(j: JobRow) {
  const expired = j.expiresAt !== null && j.expiresAt.getTime() < Date.now();
  return {
    id: j.id,
    reportCode: j.reportCode as ReportCode,
    format: j.format,
    status: j.status,
    rowCount: j.rowCount,
    downloadUrl: j.status === 'DONE' && !expired ? `/reports/exports/${j.id}/file` : null,
    expiresAt: j.expiresAt?.toISOString() ?? null,
    createdAt: j.createdAt.toISOString(),
  };
}

/** Make an export's file and mark it done (the API for small ones, the worker for large ones). */
export async function buildExport(db: Db, filesDir: string, jobId: number, tell: boolean) {
  const j = await db.exportJob.findUniqueOrThrow({ where: { id: jobId } });
  const params = j.params as unknown as JobParams;
  await db.exportJob.update({ where: { id: j.id }, data: { status: 'RUNNING' } });
  try {
    const report = await reportFor(db, params.scope, j.reportCode as ReportCode, params.filters);
    // PDFs in the reader's language with the app's fonts (Chromium); the plain English table
    // only when Chromium cannot be started on this server, so an export never fails.
    const body =
      j.format === 'XLSX'
        ? await toXlsx(report, params.lang)
        : ((await reportPdf(report, params.lang)) ?? Buffer.from(toPdf(report)));
    const file = fileOf(filesDir, j);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body);
    const done = await db.exportJob.update({
      where: { id: j.id },
      data: {
        status: 'DONE',
        rowCount: report.rows.length,
        storageKey: path.basename(file),
        expiresAt: new Date(Date.now() + EXPORT_TTL_MS),
        error: null,
      },
    });
    if (tell)
      await notify(
        db,
        [j.requestedById],
        'report.export_ready',
        {
          titleEn: 'Your report is ready',
          titleHi: 'आपकी रिपोर्ट तैयार है',
          bodyEn: `The ${j.reportCode} export is ready. The download link works for 24 hours.`,
          bodyHi: `${j.reportCode} एक्सपोर्ट तैयार है। डाउनलोड लिंक 24 घंटे चलेगा।`,
        },
        'export',
        j.id,
      );
    return done;
  } catch (err) {
    await db.exportJob.update({
      where: { id: j.id },
      data: { status: 'FAILED', error: String((err as Error)?.message ?? err).slice(0, 500) },
    });
    throw err;
  }
}

export function reportRoutes(db: Db, authenticate: RequestHandler, filesDir: string) {
  const r = defineRoutes('/reports', authenticate);

  const codeOf = (req: Request, p: LoadedPrincipal) => {
    const code = reportCodeSchema.safeParse(req.params.code);
    // A distributor runs only the reports marked for distributors.
    if (!code.success || (p.userType !== 'STAFF' && !DISTRIBUTOR_REPORTS.includes(code.data)))
      throw notFound();
    return code.data;
  };
  const ownJob = async (req: Request) => {
    const j = await db.exportJob.findFirst({
      where: { id: Number(req.params.id) || 0, requestedById: principalOf(req).userId },
    });
    if (!j) throw notFound();
    return j;
  };

  // Exports first, so "/reports/exports" is not read as a report code.
  r.get('/exports', ['reports.export'], async (req, res) => {
    const rows = await db.exportJob.findMany({
      where: { requestedById: principalOf(req).userId },
      orderBy: { id: 'desc' },
      take: 20,
    });
    ok(res, rows.map(toJob));
  });

  r.get('/exports/:id/file', ['reports.export'], async (req, res) => {
    const j = await ownJob(req);
    if (j.expiresAt && j.expiresAt.getTime() < Date.now())
      throw new AppError(410, 'EXPORT_EXPIRED', 'This download link has expired');
    if (j.status !== 'DONE') throw notFound();
    const body = await readFile(fileOf(filesDir, j)).catch(() => null);
    if (!body) throw notFound();
    const name = `${j.reportCode}-${j.createdAt.toISOString().slice(0, 10)}.${j.format === 'XLSX' ? 'xlsx' : 'pdf'}`;
    res
      .status(200)
      .set({
        'Content-Type':
          j.format === 'XLSX'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf',
        'Content-Disposition': `attachment; filename="${name}"`,
        'Cache-Control': 'private, no-store',
      })
      .send(body);
  });

  r.get('/exports/:id', ['reports.export'], async (req, res) => {
    ok(res, toJob(await ownJob(req)));
  });

  r.post('/:code/exports', ['reports.export'], async (req, res) => {
    const p = principalOf(req);
    const code = codeOf(req, p);
    const body = (req.body ?? {}) as { format?: string; filters?: Record<string, unknown> };
    if (body.format !== 'XLSX' && body.format !== 'PDF')
      throw invalidFields([{ path: 'format', code: 'validation.required' }]);
    const filters = parseFilters(body.filters ?? {});
    const scope = scopeOf(p);
    const rowCount = (await reportFor(db, scope, code, filters)).rows.length;
    const lang = req.headers['accept-language']?.startsWith('hi')
      ? 'hi'
      : p.language === 'hi'
        ? 'hi'
        : 'en';
    const job = await db.exportJob.create({
      data: {
        requestedById: p.userId,
        reportCode: code,
        format: body.format,
        params: { filters, lang, scope } as never,
        rowCount,
      },
    });
    if (rowCount > BACKGROUND_EXPORT_ROWS) {
      // The worker makes it and tells the person when it is ready.
      await db.outboxEvent.create({
        data: {
          eventType: 'report.export',
          aggregateType: 'export',
          aggregateId: String(job.id),
          payload: { jobId: job.id },
        },
      });
      return created(res, toJob(job));
    }
    created(res, toJob(await buildExport(db, filesDir, job.id, false)));
  });

  r.get('/:code', ['reports.view'], async (req, res) => {
    const p = principalOf(req);
    const code = codeOf(req, p);
    ok(
      res,
      await reportFor(db, scopeOf(p), code, parseFilters(req.query as Record<string, unknown>)),
    );
  });

  return { router: r.router, routes: r.routes };
}

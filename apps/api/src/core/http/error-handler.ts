/**
 * Turns anything thrown in a request into the error envelope. Known errors
 * keep their status and code; Zod failures become VALIDATION_FAILED with field
 * errors (as the clients' forms expect); bad JSON is a 400; everything else is
 * a 500 whose details are logged, never sent.
 */
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { toFieldErrors, type ErrorCode } from '@dms/contracts';
import { AppError } from './errors';

function send(
  res: Parameters<ErrorRequestHandler>[2],
  status: number,
  code: ErrorCode,
  message: string,
  requestId: string,
  details?: Record<string, unknown>,
) {
  res.status(status).json({ error: { code, message, ...(details ? { details } : {}), requestId } });
}

/** Unknown routes under the API: 404 in the envelope. */
export const notFoundHandler: RequestHandler = (req, res) => {
  send(res, 404, 'NOT_FOUND', `No route for ${req.method} ${req.path}`, String(req.id));
};

/**
 * DEC-070: a server error is also recorded for the monitoring dashboard (grouped like an
 * issue), by the route's pattern so ids in the path do not split it.
 */
function report(req: Parameters<ErrorRequestHandler>[1], err: unknown, code: string | null) {
  const monitor = req.app.locals.monitor as
    { captureError: (e: Record<string, unknown>) => Promise<void> } | undefined;
  if (!monitor) return;
  const e = err as Error;
  const where = req.route?.path
    ? `${req.baseUrl}${String(req.route.path)}`
    : req.originalUrl.split('?')[0];
  void monitor.captureError({
    source: 'API',
    message: code ? `${code}: ${e.message}` : String(e?.message ?? err),
    stack: e?.stack ?? null,
    location: `${req.method} ${where}`,
    requestId: String(req.id),
  });
}

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) return next(err);
  const requestId = String(req.id);
  if (err instanceof AppError) {
    if (err.status >= 500) report(req, err, err.code);
    // Rate limits say when to try again (RFC 9110 Retry-After).
    const retry = err.details?.retryAfterSeconds;
    if (typeof retry === 'number') res.setHeader('Retry-After', String(retry));
    return send(res, err.status, err.code, err.message, requestId, err.details);
  }
  if (err instanceof ZodError) {
    return send(res, 400, 'VALIDATION_FAILED', 'Validation failed', requestId, {
      fields: toFieldErrors(err),
    });
  }
  // express.json() rejects malformed bodies and oversized payloads.
  const e = err as { type?: string; status?: number };
  if (e?.type === 'entity.parse.failed')
    return send(res, 400, 'VALIDATION_FAILED', 'The request body is not valid JSON', requestId);
  if (e?.type === 'entity.too.large')
    return send(res, 413, 'VALIDATION_FAILED', 'The request body is too large', requestId);
  req.log.error({ err }, 'Unhandled error');
  report(req, err, null);
  return send(res, 500, 'INTERNAL_ERROR', 'Something went wrong', requestId);
};

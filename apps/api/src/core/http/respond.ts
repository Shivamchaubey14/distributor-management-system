/**
 * The response envelope (API_SPECIFICATION §1), the same shapes the web app's
 * mock API returns so the clients work unchanged:
 *   success      { data }
 *   page         { data: [...], meta: { page, pageSize, total } }
 *   error        { error: { code, message, details?, requestId } }  (see error-handler.ts)
 */
import type { Response } from 'express';

export function ok(res: Response, data: unknown, status = 200): void {
  res.status(status).json(data === undefined ? {} : { data });
}

export function created(res: Response, data: unknown): void {
  ok(res, data, 201);
}

export function noContent(res: Response): void {
  res.status(204).end();
}

export function page(
  res: Response,
  rows: unknown[],
  meta: { page: number; pageSize: number; total: number },
): void {
  res.status(200).json({ data: rows, meta });
}

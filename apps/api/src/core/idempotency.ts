/**
 * Idempotent writes (API_SPECIFICATION §1): a request repeated with the same
 * Idempotency-Key (a network retry, a double tap) gets the first response
 * back instead of being done twice. The same key with a different request is
 * refused (422 IDEMPOTENCY_KEY_REUSED). Keys are kept 72 hours, per user.
 */
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Prisma } from '../generated/prisma/client';
import type { Db } from './db';
import { AppError } from './http/errors';

const KEEP_MS = 72 * 3_600_000;
const KEY = /^[A-Za-z0-9-]{8,64}$/;

export function idempotencyKeyOf(req: Request, required: boolean): string | null {
  const key = req.get('idempotency-key') ?? null;
  if (!key) {
    if (required)
      throw new AppError(400, 'VALIDATION_FAILED', 'Idempotency-Key header is required', {
        fields: [{ path: 'Idempotency-Key', code: 'validation.required' }],
      });
    return null;
  }
  if (!KEY.test(key))
    throw new AppError(400, 'VALIDATION_FAILED', 'Idempotency-Key is not valid', {
      fields: [{ path: 'Idempotency-Key', code: 'validation.invalid' }],
    });
  return key;
}

/**
 * Run `work` once per key: a repeat replays the stored status and body.
 * `work` returns the status and the data to send in the envelope.
 */
export async function idempotent(
  db: Db,
  req: Request,
  res: Response,
  userId: number,
  opts: { required: boolean },
  work: () => Promise<{ status: number; data: unknown }>,
): Promise<void> {
  const key = idempotencyKeyOf(req, opts.required);
  if (!key) {
    const r = await work();
    res.status(r.status).json(r.data === undefined ? {} : { data: r.data });
    return;
  }
  const requestHash = createHash('sha256')
    .update(`${req.method} ${req.baseUrl}${req.path}\n${JSON.stringify(req.body ?? null)}`)
    .digest('hex');
  const seen = await db.idempotencyKey.findUnique({
    where: { userId_idemKey: { userId, idemKey: key } },
  });
  if (seen && seen.expiresAt.getTime() > Date.now()) {
    if (seen.requestHash !== requestHash)
      throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This key was used for another request');
    res.status(seen.responseStatus).json(seen.responseBody ?? {});
    return;
  }
  const r = await work();
  const body = r.data === undefined ? {} : { data: r.data };
  await db.idempotencyKey.upsert({
    where: { userId_idemKey: { userId, idemKey: key } },
    create: {
      userId,
      idemKey: key,
      method: req.method,
      path: `${req.baseUrl}${req.path}`.slice(0, 255),
      requestHash,
      responseStatus: r.status,
      responseBody: body as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + KEEP_MS),
    },
    update: {
      requestHash,
      responseStatus: r.status,
      responseBody: body as Prisma.InputJsonValue,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + KEEP_MS),
    },
  });
  res.status(r.status).json(body);
}

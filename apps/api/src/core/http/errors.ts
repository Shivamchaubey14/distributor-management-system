/**
 * Errors the API returns, with the codes the clients already handle
 * (packages/contracts ERROR_CODES). Services throw these; the error handler
 * turns them into the error envelope.
 */
import type { ErrorCode, FieldError } from '@dms/contracts';

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (message = 'Not found') => new AppError(404, 'NOT_FOUND', message);

export const forbidden = (message = 'Not allowed') => new AppError(403, 'FORBIDDEN', message);

export const unauthenticated = (message = 'Authentication required') =>
  new AppError(401, 'UNAUTHENTICATED', message);

/** 400 with field errors, shaped like a failed Zod parse so forms show them in place. */
export const invalidFields = (fields: FieldError[]) =>
  new AppError(400, 'VALIDATION_FAILED', 'Validation failed', { fields });

export const conflict = (code: ErrorCode, message: string, details?: Record<string, unknown>) =>
  new AppError(409, code, message, details);

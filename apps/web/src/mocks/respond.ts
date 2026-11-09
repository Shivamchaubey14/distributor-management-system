/** Response helpers shared by the mock handlers. */
import { delay, HttpResponse } from 'msw';
import { toFieldErrors, type ErrorCode, type FieldError, type Permission } from '@dms/contracts';
import { permissionsOf, userFromAuthHeader } from './store';
import type { MockUser } from './data';

export const API = '/api/v1';

export const latency = () => delay(import.meta.env.MODE === 'test' ? 0 : 350);

export function fail(
  status: number,
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
) {
  return HttpResponse.json(
    { error: { code, message, details, requestId: crypto.randomUUID() } },
    { status },
  );
}

export function ok(data: unknown, status = 200) {
  return HttpResponse.json(data === undefined ? {} : { data }, { status });
}

export function page(rows: unknown[], pageNo: number, pageSize: number) {
  const start = (pageNo - 1) * pageSize;
  return HttpResponse.json({
    data: rows.slice(start, start + pageSize),
    meta: { page: pageNo, pageSize, total: rows.length },
  });
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

export function invalid(error: Parameters<typeof toFieldErrors>[0]) {
  return fail(400, 'VALIDATION_FAILED', 'Validation failed', { fields: toFieldErrors(error) });
}

export function invalidFields(fields: FieldError[]) {
  return fail(400, 'VALIDATION_FAILED', 'Validation failed', { fields });
}

export function requireUser(request: Request): MockUser | Response {
  const user = userFromAuthHeader(request.headers.get('Authorization'));
  if (user === 'expired') return fail(401, 'TOKEN_EXPIRED', 'Access token expired');
  if (!user) return fail(401, 'UNAUTHENTICATED', 'Authentication required');
  return user;
}

/** Signed-in user holding a permission, or the 401/403 response to return. */
export function requirePermission(request: Request, permission: Permission): MockUser | Response {
  const user = requireUser(request);
  if (user instanceof Response) return user;
  if (!permissionsOf(user).includes(permission)) {
    return fail(403, 'FORBIDDEN', 'Not allowed');
  }
  return user;
}

/**
 * DEC-070: errors this web app hits are reported to the System health page,
 * grouped there like issues. Server answers are not reported here (the API
 * records its own failures); the same error is sent at most once a minute.
 */
import { isApiError } from '@dms/api-client';
import { monitoring } from './api';

const sentAt = new Map<string, number>();
/** Browser noise that is not a fault in the app. */
const IGNORE = [/ResizeObserver loop/i, /^Script error\.?$/i, /AbortError/i];

export function reportError(error: unknown, where = window.location.pathname) {
  if (import.meta.env.MODE === 'test') return;
  if (isApiError(error)) return;
  const e = error as { message?: unknown; stack?: unknown } | null;
  const message = String(e?.message ?? error ?? '').trim() || 'Unknown error';
  if (IGNORE.some((r) => r.test(message))) return;
  const now = Date.now();
  if ((sentAt.get(message) ?? 0) > now - 60_000) return;
  if (sentAt.size > 100) sentAt.clear();
  sentAt.set(message, now);
  void monitoring
    .reportClientError({
      source: 'WEB',
      message: message.slice(0, 500),
      ...(typeof e?.stack === 'string' ? { stack: e.stack.slice(0, 8000) } : {}),
      location: where.slice(0, 255),
    })
    .catch(() => {});
}

/** Catch what nothing else caught. */
export function watchErrors() {
  window.addEventListener('error', (ev) => reportError(ev.error ?? ev.message));
  window.addEventListener('unhandledrejection', (ev) => reportError(ev.reason));
}

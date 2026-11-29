/**
 * DEC-070: crashes in the phone app are reported to the System health page
 * (web), grouped there like issues. Only against the real API; server answers
 * are not reported (the API records its own failures); the same error at most
 * once a minute.
 */
import { isApiError } from '@dms/api-client';
import { LIVE, monitoring } from './api';

const sentAt = new Map<string, number>();
let screen = '';

/** The screen the user is on, kept by the root layout. */
export function setErrorScreen(path: string) {
  screen = path;
}

export function reportError(error: unknown) {
  if (!LIVE || isApiError(error)) return;
  const e = error as { message?: unknown; stack?: unknown } | null;
  const message = String(e?.message ?? error ?? '').trim() || 'Unknown error';
  const now = Date.now();
  if ((sentAt.get(message) ?? 0) > now - 60_000) return;
  if (sentAt.size > 100) sentAt.clear();
  sentAt.set(message, now);
  void monitoring
    .reportClientError({
      source: 'MOBILE',
      message: message.slice(0, 500),
      ...(typeof e?.stack === 'string' ? { stack: e.stack.slice(0, 8000) } : {}),
      ...(screen ? { location: screen.slice(0, 255) } : {}),
    })
    .catch(() => {});
}

interface ErrorUtilsShape {
  getGlobalHandler?: () => ((error: unknown, isFatal?: boolean) => void) | undefined;
  setGlobalHandler?: (handler: (error: unknown, isFatal?: boolean) => void) => void;
}

/** Catch what nothing else caught (React Native's global handler), then let it carry on. */
export function watchErrors() {
  const utils = (globalThis as { ErrorUtils?: ErrorUtilsShape }).ErrorUtils;
  const previous = utils?.getGlobalHandler?.();
  utils?.setGlobalHandler?.((error, isFatal) => {
    reportError(error);
    previous?.(error, isFatal);
  });
}

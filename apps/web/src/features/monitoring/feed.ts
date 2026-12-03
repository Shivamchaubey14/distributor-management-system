/**
 * The live monitoring feed (DEC-070). One connection, kept open by the admin
 * frame for people with monitoring.view, so an alert shows at once on any
 * admin page: a toast when a part goes down, has a problem or recovers, or a
 * new error appears, and the picture for the banner and the System health page.
 * If the connection cannot even be opened, the API itself is unreachable.
 */
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { create } from 'zustand';
import { isApiError } from '@dms/api-client';
import type { ErrorIssue, Incident, MonitoringEvent, MonitoringOverview } from '@dms/contracts';
import { monitoring } from '@/lib/api';
import { i18n } from '@/lib/i18n';

interface FeedState {
  overview: MonitoringOverview | null;
  /** The stream is open and the last message came through it. */
  connected: boolean;
  /** False when the stream could not be opened because the API did not answer. */
  apiReachable: boolean;
  set: (patch: Partial<Omit<FeedState, 'set'>>) => void;
}

export const useMonitoringFeed = create<FeedState>((set) => ({
  overview: null,
  connected: false,
  apiReachable: true,
  set: (patch) => set(patch),
}));

const t = (key: string, opts?: Record<string, unknown>) =>
  i18n.t(`monitoring:${key}`, opts ?? {}) as string;
const nameOf = (key: string) => t(`components.${key}`);

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });

/** An incident change, as a toast that stays until dismissed when something is down. */
export function toastIncident(i: Incident, open: () => void) {
  const action = { label: t('alerts.view'), onClick: open };
  if (i.resolvedAt) {
    toast.success(t('alerts.recovered', { name: nameOf(i.component) }), { action });
    return;
  }
  const title = t(i.status === 'DOWN' ? 'alerts.down' : 'alerts.degraded', {
    name: nameOf(i.component),
  });
  const opts = { description: i.detail, action, duration: i.status === 'DOWN' ? Infinity : 15_000 };
  if (i.status === 'DOWN') toast.error(title, opts);
  else toast.warning(title, opts);
}

/** Keep `issue` in the list (newest first). */
function withIssue(list: ErrorIssue[], issue: ErrorIssue) {
  return [issue, ...list.filter((x) => x.id !== issue.id)];
}

/** Open and keep open the live feed while `enabled`; reconnects with a growing pause. */
export function useMonitoringConnection(enabled: boolean, openPage: () => void) {
  const open = useRef(openPage);
  open.current = openPage;
  useEffect(() => {
    if (!enabled) return;
    const stop = new AbortController();
    const { set } = useMonitoringFeed.getState();
    const onEvent = (e: MonitoringEvent) => {
      const current = useMonitoringFeed.getState().overview;
      if (e.type === 'overview') {
        set({ overview: e.overview, connected: true, apiReachable: true });
        return;
      }
      if (e.type === 'incident') {
        toastIncident(e.incident, () => open.current());
        return;
      }
      // A new error, or one that came back after being resolved.
      const known = current?.errors.find((x) => x.id === e.issue.id);
      if (!known || known.resolvedAt)
        toast.warning(t('alerts.newError', { source: t(`errors.sources.${e.issue.source}`) }), {
          description: e.issue.message,
          action: { label: t('alerts.view'), onClick: () => open.current() },
        });
      if (current) set({ overview: { ...current, errors: withIssue(current.errors, e.issue) } });
    };
    void (async () => {
      let pause = 2_000;
      while (!stop.signal.aborted) {
        try {
          await monitoring.stream(onEvent, stop.signal);
          pause = 2_000;
        } catch (err) {
          if (stop.signal.aborted) break;
          // No answer at all (or the proxy says the API is not there): the API is unreachable.
          const unreachable = !isApiError(err) || err.status === 0 || err.status >= 502;
          set({ apiReachable: !unreachable });
          // No permission any more: stop trying.
          if (isApiError(err) && (err.status === 401 || err.status === 403)) break;
        }
        set({ connected: false });
        await sleep(pause, stop.signal);
        pause = Math.min(pause * 2, 30_000);
      }
    })();
    return () => {
      stop.abort();
      set({ connected: false });
    };
  }, [enabled]);
}

/** The parts with a problem now (what the banner counts). */
export const troubled = (o: MonitoringOverview | null) =>
  o?.components.filter((c) => c.status === 'DOWN' || c.status === 'DEGRADED') ?? [];

import {
  monitoringEventSchema,
  monitoringOverviewSchema,
  errorIssueSchema,
  type ClientErrorInput,
  type MonitoringEvent,
} from '@dms/contracts';
import type { ApiClient } from './http';

/** System health, incidents and errors (DEC-070). */
export function monitoringApi(client: ApiClient) {
  return {
    overview: (signal?: AbortSignal) =>
      client.request('GET', '/monitoring', { schema: monitoringOverviewSchema, signal }),
    checkNow: () =>
      client.request('POST', '/monitoring/check', { schema: monitoringOverviewSchema }),
    resolveError: (id: number) =>
      client.request('POST', `/monitoring/errors/${id}/resolve`, { schema: errorIssueSchema }),
    /** Live: the picture after every check, each incident and each new error. Ends when aborted. */
    stream: (onEvent: (e: MonitoringEvent) => void, signal?: AbortSignal) =>
      client.stream('/monitoring/stream', {
        body: {},
        signal,
        onEvent: (data) => {
          const e = monitoringEventSchema.safeParse(data);
          if (e.success) onEvent(e.data);
        },
      }),
    /** Report an error a page or the phone app hit (anyone may; the server limits how often). */
    reportClientError: (input: ClientErrorInput) =>
      client.request('POST', '/monitoring/client-errors', { body: input }),
  };
}
export type MonitoringApi = ReturnType<typeof monitoringApi>;

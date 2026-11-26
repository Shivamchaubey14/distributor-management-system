import { z } from 'zod';
import {
  exportJobSchema,
  reportResultSchema,
  type ReportCode,
  type ReportFilter,
} from '@dms/contracts';
import type { ApiClient } from './http';

/** Reports and exports (API_SPECIFICATION.md §2, "Reports"; FR-RPT-01..11). */
export function reportsApi(client: ApiClient) {
  const query = (f: ReportFilter) => ({ ...f }) as Record<string, string | number | undefined>;
  return {
    run: (code: ReportCode, filters: ReportFilter, signal?: AbortSignal) =>
      client.request('GET', `/reports/${code}`, {
        query: query(filters),
        schema: reportResultSchema,
        signal,
      }),
    requestExport: (code: ReportCode, format: 'XLSX' | 'PDF', filters: ReportFilter) =>
      client.request('POST', `/reports/${code}/exports`, {
        body: { format, filters },
        schema: exportJobSchema,
      }),
    exports: (signal?: AbortSignal) =>
      client.request('GET', '/reports/exports', { schema: z.array(exportJobSchema), signal }),
  };
}
export type ReportsApi = ReturnType<typeof reportsApi>;

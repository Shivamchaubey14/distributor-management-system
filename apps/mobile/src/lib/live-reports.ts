/**
 * Report downloads with the API (Phase 4.8). The Reports tab's figures are
 * worked out from the order and crate stores, which live-orders.ts and
 * live-retailers.ts fill from the API; the downloads are made by the API:
 *
 *   POST /reports/:code/exports   ask for a file (large ones are made in the background)
 *   GET  /reports/exports         how the requests stand
 *   GET  /reports/exports/:id/file  the file, for 24 hours
 *
 * The tab keeps using useExports (demo-reports.ts); with the API its request
 * goes to the API, and "Open" saves the file and offers to share or open it.
 */
import * as Sharing from 'expo-sharing';
import type { ExportJob } from '@dms/contracts';
import { downloadExport, LIVE, reports } from './api';
import { useExports, type DownloadCode, type ExportRequest } from './demo-reports';

const statusOf = (j: ExportJob): ExportRequest['status'] =>
  j.status === 'DONE' ? 'READY' : j.status === 'FAILED' ? 'FAILED' : 'RUNNING';

/** Look again every few seconds while any request is being prepared. */
let polling: ReturnType<typeof setInterval> | null = null;
function watch() {
  if (polling) return;
  polling = setInterval(async () => {
    const waiting = useExports.getState().requests.filter((r) => r.status === 'RUNNING');
    if (!waiting.length) {
      clearInterval(polling!);
      polling = null;
      return;
    }
    const jobs = await reports.exports().catch(() => null);
    if (!jobs) return;
    const byId = new Map(jobs.map((j) => [j.id, j]));
    useExports.setState((s) => ({
      requests: s.requests.map((r) => {
        const j = byId.get(r.id);
        return j ? { ...r, status: statusOf(j) } : r;
      }),
    }));
  }, 4000);
}

const MIME = {
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  PDF: 'application/pdf',
} as const;

/** Save a ready file to the phone and offer to open or share it. */
export async function openExport(r: ExportRequest) {
  const ext = r.format === 'PDF' ? 'pdf' : 'xlsx';
  const file = await downloadExport(r.id, `${r.code}_${r.from}_${r.to}.${ext}`);
  if (await Sharing.isAvailableAsync())
    await Sharing.shareAsync(file.uri, { mimeType: MIME[r.format], dialogTitle: r.code });
}

if (LIVE)
  useExports.setState({
    requests: [],
    request: (code: DownloadCode, format: ExportRequest['format'], from, to) => {
      void reports
        .requestExport(code, format, { dateFrom: from, dateTo: to })
        .then((job) => {
          useExports.setState((s) => ({
            requests: [
              { id: job.id, code, format, from, to, status: statusOf(job), at: job.createdAt },
              ...s.requests.filter((x) => x.id !== job.id),
            ].slice(0, 8),
          }));
          watch();
        })
        .catch(() =>
          useExports.setState((s) => ({
            requests: [
              {
                id: -Date.now(),
                code,
                format,
                from,
                to,
                status: 'FAILED' as const,
                at: new Date().toISOString(),
              },
              ...s.requests,
            ].slice(0, 8),
          })),
        );
    },
  });

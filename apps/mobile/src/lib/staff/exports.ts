/**
 * Report downloads for staff on the phone (reports.export, FR-RPT-11): the
 * figures behind the dairy's reports as CSV files, which open in Excel or
 * Google Sheets, shared through the phone's share sheet (save to Files,
 * WhatsApp, email). In the web preview the file downloads instead. The web
 * admin's Excel and PDF files come from the server once the API exists.
 */
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

export type Cell = string | number | null | undefined;

const quote = (v: Cell) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV text, with a byte-order mark so Excel reads Hindi names correctly. */
export const toCsv = (header: string[], rows: Cell[][]) =>
  String.fromCharCode(0xfeff) + [header, ...rows].map((r) => r.map(quote).join(',')).join('\r\n');

/** Save the CSV and open the share sheet (or download it in a browser). */
export async function shareCsv(fileName: string, csv: string): Promise<'SHARED' | 'UNAVAILABLE'> {
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return 'SHARED';
  }
  const file = new File(Paths.cache, fileName);
  file.create({ overwrite: true });
  await file.write(csv);
  if (!(await Sharing.isAvailableAsync())) return 'UNAVAILABLE';
  await Sharing.shareAsync(file.uri, {
    mimeType: 'text/csv',
    dialogTitle: fileName,
    UTI: 'public.comma-separated-values-text',
  });
  return 'SHARED';
}

/** Save an Excel file (from lib/xlsx) and open the share sheet, or download it in a browser. */
export async function shareXlsx(
  fileName: string,
  bytes: Uint8Array,
): Promise<'SHARED' | 'UNAVAILABLE'> {
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return 'SHARED';
  }
  const file = new File(Paths.cache, fileName);
  file.create({ overwrite: true });
  file.write(bytes);
  if (!(await Sharing.isAvailableAsync())) return 'UNAVAILABLE';
  await Sharing.shareAsync(file.uri, {
    mimeType: mime,
    dialogTitle: fileName,
    UTI: 'org.openxmlformats.spreadsheetml.sheet',
  });
  return 'SHARED';
}

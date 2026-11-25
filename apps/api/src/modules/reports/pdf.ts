/**
 * Report PDFs in the reader's language (SRS §15, risk R-07). Devanagari needs
 * a renderer that shapes the script (matras, conjuncts), which plain PDF
 * writers do not do; so the report is laid out as an HTML page with the app's
 * own fonts (Nunito, Tiro Devanagari Hindi, embedded) and printed to PDF by
 * headless Chromium (playwright-core). Landscape A4, the title, the dates, the
 * summary figures, then the table, with the header repeated on every page.
 *
 * Chromium: the one Playwright installs (`npx playwright install chromium` on
 * the server), or PDF_CHROMIUM_PATH. When none can be started, the caller
 * falls back to the plain English table so an export never fails.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Browser } from 'playwright-core';
import type { ReportResult } from '@dms/contracts';
import { formatBusinessDate, formatMoney, formatNumber, resources } from '@dms/i18n';
import { cellText, type ReportStrings } from './engine';

const require = createRequire(import.meta.url);

/** A font file as a data URL, so the page needs nothing from the network. */
function font(spec: string): string {
  return `data:font/woff2;base64,${readFileSync(require.resolve(spec)).toString('base64')}`;
}

let fontCss: string | null = null;
function fonts(): string {
  fontCss ??= `
    @font-face { font-family: 'Nunito'; font-weight: 200 1000; src: url(${font('@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2')}) format('woff2'); }
    @font-face { font-family: 'Tiro Devanagari Hindi'; font-weight: 400; src: url(${font('@fontsource/tiro-devanagari-hindi/files/tiro-devanagari-hindi-devanagari-400-normal.woff2')}) format('woff2'); }
  `;
  return fontCss;
}

const esc = (v: unknown) =>
  String(v ?? '').replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!,
  );

type Strings = ReportStrings & { summary: Record<string, string> };

/** One value as the reports screen shows it. */
function shown(kind: string, value: unknown, lang: 'en' | 'hi'): string {
  if (value === null || value === undefined || value === '') return '—';
  if (kind === 'money') return formatMoney(String(value), lang);
  if (kind === 'percent') return `${formatNumber(Number(value), lang)}%`;
  if (kind === 'number') return formatNumber(Number(value), lang);
  if (kind === 'date' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value))
    return formatBusinessDate(value.slice(0, 10) as never, lang);
  return String(value);
}

/** The report as a printable page. */
export function reportHtml(report: ReportResult, lang: 'en' | 'hi'): string {
  const s = (resources[lang] as unknown as { reports: Strings }).reports;
  const title = s.titles[report.code] ?? report.code;
  const span = `${formatBusinessDate(report.filters.dateFrom as never, lang)} – ${formatBusinessDate(report.filters.dateTo as never, lang)}`;
  const right = (kind: string) => kind === 'money' || kind === 'number' || kind === 'percent';
  const summary = report.summary
    .map(
      (x) =>
        `<div class="fig"><div class="k">${esc(s.summary?.[x.key] ?? x.key)}</div><div class="v">${esc(shown(x.kind, x.value, lang))}</div></div>`,
    )
    .join('');
  const head = report.columns
    .map((c) => `<th class="${right(c.kind) ? 'r' : ''}">${esc(s.columns[c.key] ?? c.key)}</th>`)
    .join('');
  const rows = report.rows
    .map(
      (r) =>
        `<tr>${report.columns
          .map((c) => {
            const raw = lang === 'hi' && r[`${c.key}_hi`] ? r[`${c.key}_hi`] : (r[c.key] ?? null);
            const v =
              c.kind === 'status'
                ? cellText(c.key, raw ?? null, c.kind, s)
                : shown(c.kind, raw, lang);
            return `<td class="${right(c.kind) ? 'r' : ''}">${esc(v ?? '—')}</td>`;
          })
          .join('')}</tr>`,
    )
    .join('');
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>
    ${fonts()}
    @page { size: A4 landscape; margin: 12mm 10mm; }
    body { font-family: 'Nunito', 'Tiro Devanagari Hindi', sans-serif; color: #1f2937; font-size: 9.5pt; margin: 0; }
    :lang(hi) body, :lang(hi) td, :lang(hi) th { line-height: 1.55; }
    h1 { font-size: 15pt; margin: 0 0 2pt; }
    .span { color: #4b5563; margin-bottom: 8pt; }
    .figs { display: flex; flex-wrap: wrap; gap: 6pt; margin-bottom: 10pt; }
    .fig { border: 1px solid #e5e7eb; border-radius: 5pt; padding: 4pt 8pt; }
    .fig .k { color: #6b7280; font-size: 8pt; }
    .fig .v { font-weight: 700; font-size: 11pt; }
    table { width: 100%; border-collapse: collapse; }
    thead { display: table-header-group; }
    th { text-align: left; background: #f3f4f6; font-weight: 700; padding: 4pt 5pt; border-bottom: 1px solid #d1d5db; }
    td { padding: 3pt 5pt; border-bottom: 1px solid #eef0f3; vertical-align: top; }
    tr { page-break-inside: avoid; }
    .r { text-align: right; font-variant-numeric: tabular-nums; }
  </style></head><body>
    <h1>${esc(title)}</h1><div class="span">${esc(span)}</div>
    <div class="figs">${summary}</div>
    <table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>
  </body></html>`;
}

let browser: Promise<Browser | null> | null = null;

/** For monitoring: whether report PDFs are printed by Chromium, fell back, or none was made yet. */
let rendered: 'unknown' | 'chromium' | 'fallback' = 'unknown';
export const pdfRendererState = () => rendered;

/**
 * One Chromium per process, started on the first PDF; null when none can be started. Tried in
 * order: PDF_CHROMIUM_PATH, Playwright's own Chromium (`npx playwright install chromium` on the
 * server), then an installed Edge or Chrome (Chromium-based; enough on a development machine).
 */
function chromium(): Promise<Browser | null> {
  browser ??= (async () => {
    const { chromium: c } = await import('playwright-core');
    const tries: Parameters<typeof c.launch>[0][] = [
      ...(process.env.PDF_CHROMIUM_PATH ? [{ executablePath: process.env.PDF_CHROMIUM_PATH }] : []),
      {},
      { channel: 'msedge' },
      { channel: 'chrome' },
    ];
    for (const t of tries) {
      try {
        return await c.launch({ headless: true, ...t });
      } catch {
        // the next one
      }
    }
    return null;
  })();
  return browser;
}

/** The report as a PDF in the reader's language, or null when Chromium is not available. */
export async function reportPdf(report: ReportResult, lang: 'en' | 'hi'): Promise<Buffer | null> {
  const b = await chromium();
  rendered = b ? 'chromium' : 'fallback';
  if (!b) return null;
  const page = await b.newPage();
  try {
    await page.setContent(reportHtml(report, lang), { waitUntil: 'load' });
    // The embedded fonts are ready before printing (runs in the page; Node has no `document`).
    await page.evaluate('document.fonts.ready');
    return Buffer.from(
      await page.pdf({
        format: 'A4',
        landscape: true,
        printBackground: true,
        preferCSSPageSize: true,
      }),
    );
  } finally {
    await page.close();
  }
}

/** Close Chromium (shutdown, tests). */
export async function closePdfRenderer() {
  const b = await browser;
  browser = null;
  await b?.close();
}

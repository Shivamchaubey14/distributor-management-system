/** Report PDFs in the reader's language (SRS §15, R-07): the page Chromium prints. */
import { describe, expect, it } from 'vitest';
import type { ReportResult } from '@dms/contracts';
import { reportHtml } from './pdf';

const report = {
  code: 'route-wise',
  generatedAt: '2026-12-03T05:00:00.000Z',
  filters: { dateFrom: '2026-11-25', dateTo: '2026-12-02' },
  summary: [
    { key: 'routes', kind: 'number', value: 3 },
    { key: 'value', kind: 'money', value: '833762.28' },
  ],
  chart: null,
  columns: [
    { key: 'route', kind: 'text' },
    { key: 'orders', kind: 'number' },
    { key: 'value', kind: 'money' },
  ],
  rows: [{ route: 'Ayodhya - 01', route_hi: 'अयोध्या - 01', orders: 35, value: 356430.35 }],
} as unknown as ReportResult;

describe('report PDFs', () => {
  it('lays the report out in Hindi with the app fonts and Indian amounts', () => {
    const html = reportHtml(report, 'hi');
    expect(html).toContain('<html lang="hi">');
    expect(html).toContain('रूट के अनुसार'); // the title, from the reports screen's words
    expect(html).toContain('अयोध्या - 01'); // the Hindi name of the route
    expect(html).toContain('₹3,56,430.35'); // Indian digit grouping
    expect(html).toContain("font-family: 'Tiro Devanagari Hindi'"); // embedded, no network needed
    expect(html).toMatch(/src: url\(data:font\/woff2;base64,/);
  });

  it('and in English, with values escaped', () => {
    const html = reportHtml(
      { ...report, rows: [{ route: '<b>Lucknow</b>', orders: 1, value: 10 }] } as never,
      'en',
    );
    expect(html).toContain('By route');
    expect(html).toContain('&lt;b&gt;Lucknow&lt;/b&gt;');
    expect(html).not.toContain('<b>Lucknow</b>');
  });
});

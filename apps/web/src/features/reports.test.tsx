import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { addDays, businessDateOf, lineTotal, toPaise, fromPaise } from '@dms/domain';
import { api, reports } from '@/lib/api';
import { db, issueSession } from '@/mocks/store';
import { renderApp } from '@/test/app';
import { useAuth } from '@/stores/auth';
import { setLanguage } from '@/lib/i18n';
import { trackMissingKeys } from '@/test/render';

const ADMIN = 2;
const OPS = 3; // route 1 only
const GOVIND = 101; // distributor 1
const SLOW = 30_000;
const today = () => businessDateOf(new Date());
const PLACED = ['SUBMITTED', 'CONFIRMED', 'PROCESSING', 'DISPATCHED', 'DELIVERED'];

async function as(userId: number, path = '/') {
  issueSession(userId);
  return renderApp(path);
}

const value = (o: { lines: { quantity: number; unitPrice: string }[] }) =>
  o.lines.reduce((n, l) => n + lineTotal(l.quantity, toPaise(l.unitPrice)), 0);

describe('reports', () => {
  it(
    'daily orders agree with the orders themselves',
    async () => {
      await as(ADMIN, '/admin');
      const from = addDays(today(), -6);
      const r = await reports.run('daily-orders', { dateFrom: from, dateTo: today() });
      const expected = db().orders.filter(
        (o) => o.status !== 'DRAFT' && o.deliveryDate >= from && o.deliveryDate <= today(),
      );
      expect(r.rows).toHaveLength(expected.length);
      const placed = expected.filter((o) => PLACED.includes(o.status));
      expect(r.summary.find((s) => s.key === 'placedValue')?.value).toBe(
        fromPaise(placed.reduce((n, o) => n + value(o), 0)),
      );
    },
    SLOW,
  );

  it(
    'product, distributor and route views add up to the same total',
    async () => {
      await as(ADMIN, '/admin');
      const f = { dateFrom: addDays(today(), -29), dateTo: today() };
      const total = async (code: 'product-wise' | 'distributor-wise' | 'route-wise') =>
        (await reports.run(code, f)).summary.find((s) => s.key === 'value')?.value;
      const product = await total('product-wise');
      expect(Number(product)).toBeGreaterThan(0);
      expect(await total('distributor-wise')).toBe(product);
      expect(await total('route-wise')).toBe(product);
    },
    SLOW,
  );

  it(
    'keeps a distributor to their own data and their own reports',
    async () => {
      await as(GOVIND, '/app');
      const f = { dateFrom: addDays(today(), -29), dateTo: today() };
      // Asking for another distributor does not widen the scope.
      const r = await reports.run('daily-orders', { ...f, distributorId: 2 });
      const own = new Set(
        db()
          .orders.filter((o) => o.distributorId === 1)
          .map((o) => o.orderNumber),
      );
      expect(r.rows.length).toBeGreaterThan(0);
      expect(r.rows.every((row) => own.has(String(row.orderNumber)))).toBe(true);
      await expect(reports.run('route-wise', f)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(reports.run('distributor-performance', f)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      // "By distributor" for a distributor is their shop list (FR-RPT-05).
      const shops = await reports.run('distributor-wise', f);
      expect(shops.columns.map((c) => c.key)).toContain('cratesHeld');
      expect(shops.rows).toHaveLength(db().retailers.filter((x) => x.distributorId === 1).length);
    },
    SLOW,
  );

  it(
    'limits route staff to their routes',
    async () => {
      await as(OPS, '/admin');
      const r = await reports.run('route-wise', {
        dateFrom: addDays(today(), -29),
        dateTo: today(),
      });
      const t1 = db().routes.find((t) => t.id === 1)!.nameEn;
      expect(r.rows.map((x) => x.route)).toEqual([t1]);
    },
    SLOW,
  );

  it(
    'ages crate balances from the oldest crate still out',
    async () => {
      await as(ADMIN, '/admin');
      const shop = db().retailers.find((x) => x.distributorId === 1)!;
      // A clean ledger for one shop: 10 out ten days ago, 5 out three days ago, 12 back yesterday.
      db().crateTxns = db().crateTxns.filter((t) => t.retailerId !== shop.id);
      const base = {
        status: 'SUBMITTED' as const,
        distributorId: 1,
        retailerId: shop.id,
        orderId: null,
        adjustmentParty: null,
        notes: null,
        verificationRemarks: null,
        createdByName: 'Test',
        createdByUserId: null,
        createdAt: new Date().toISOString(),
      };
      const add = (
        id: number,
        txnType: 'RETAILER_ISSUE' | 'RETAILER_RETURN',
        days: number,
        qty: number,
      ) =>
        db().crateTxns.push({
          ...base,
          id,
          txnNumber: `T${id}`,
          txnType,
          txnDate: addDays(today(), -days),
          items: [{ crateTypeId: 1, quantity: qty, verifiedQuantity: null }],
        });
      add(90001, 'RETAILER_ISSUE', 10, 10);
      add(90002, 'RETAILER_ISSUE', 3, 5);
      add(90003, 'RETAILER_RETURN', 1, 12);
      const r = await reports.run('crate-balances', {
        dateFrom: today(),
        dateTo: today(),
        retailerId: shop.id,
      });
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0]).toMatchObject({
        party: 'RETAILER',
        balance: 3,
        oldestSince: addDays(today(), -3),
        daysOutstanding: 3,
      });
    },
    SLOW,
  );

  it(
    'rejects an end date before the start date',
    async () => {
      await as(ADMIN, '/admin');
      await expect(
        reports.run('daily-orders', { dateFrom: today(), dateTo: addDays(today(), -1) }),
      ).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { fields: [{ path: 'dateTo', code: 'validation.dateRange' }] },
      });
    },
    SLOW,
  );

  it(
    'exports to Excel and PDF with a link that works for 24 hours',
    async () => {
      await as(ADMIN, '/admin');
      const f = { dateFrom: addDays(today(), -6), dateTo: today() };
      for (const format of ['XLSX', 'PDF'] as const) {
        const job = await reports.requestExport('product-wise', format, f);
        expect(job.status).toBe('DONE');
        const hours = (Date.parse(job.expiresAt!) - Date.now()) / 3_600_000;
        expect(hours).toBeGreaterThan(23.9);
        const res = await fetch(`${window.location.origin}/api/v1${job.downloadUrl}`, {
          headers: { Authorization: `Bearer ${useAuth.getState().accessToken}` },
        });
        expect(res.headers.get('Content-Type')).toContain(
          format === 'XLSX' ? 'spreadsheet' : 'pdf',
        );
        const bytes = new Uint8Array(await res.arrayBuffer());
        // XLSX is a zip ("PK"); PDF starts "%PDF".
        expect(String.fromCharCode(bytes[0]!, bytes[1]!)).toBe(format === 'XLSX' ? 'PK' : '%P');
      }
      expect(await reports.exports()).toHaveLength(2);
      // Once the link has expired the file is gone.
      db().exportJobs.forEach((j) => (j.expiresAt = new Date(Date.now() - 1000).toISOString()));
      const gone = await api
        .request('GET', `/reports/exports/${db().exportJobs[0]!.id}/file`)
        .catch((e: unknown) => e);
      expect(gone).toMatchObject({ code: 'EXPORT_EXPIRED' });
    },
    SLOW,
  );

  it(
    'shows the staff report list, figures and table',
    async () => {
      await as(ADMIN, '/admin/reports?report=product-wise');
      expect(
        await screen.findByRole('heading', { name: 'By product', level: 2 }),
      ).toBeInTheDocument();
      const nav = screen.getByRole('navigation', { name: 'Report' });
      expect(within(nav).getByRole('button', { name: 'By route' })).toBeInTheDocument();
      expect(await screen.findByRole('columnheader', { name: 'SKU' })).toBeInTheDocument();
      expect(screen.getByText('Products ordered')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Excel' })).toBeInTheDocument();
    },
    SLOW,
  );

  it(
    'shows a distributor only their reports, in Hindi with no missing translations',
    async () => {
      const missing = trackMissingKeys();
      await setLanguage('hi');
      await as(GOVIND, '/app/reports?report=distributor-wise');
      expect(
        await screen.findByRole('heading', { name: 'मेरी दुकानें', level: 2 }),
      ).toBeInTheDocument();
      const nav = screen.getByRole('navigation', { name: 'रिपोर्ट' });
      expect(within(nav).queryByRole('button', { name: 'रूट के अनुसार' })).toBeNull();
      expect(await screen.findByRole('columnheader', { name: 'क्रेट बकाया' })).toBeInTheDocument();
      missing.stop();
      expect(missing.keys).toEqual([]);
    },
    SLOW,
  );
});

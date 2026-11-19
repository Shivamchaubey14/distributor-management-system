import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import type { MasterImportKind } from '@dms/contracts';
import { imports } from '@/lib/api';
import { setLanguage } from '@/lib/i18n';
import { balancesFor } from '@/mocks/crates-handlers';
import { previewMasterImport } from '@/mocks/imports';
import { db, issueSession } from '@/mocks/store';
import { renderApp } from '@/test/app';
import { trackMissingKeys } from '@/test/render';

const ADMIN = 2;
const SLOW = 30_000;

async function workbook(header: string[], rows: (string | number | null)[][]) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Upload');
  sheet.addRow(header);
  for (const r of rows) sheet.addRow(r);
  return (await book.xlsx.writeBuffer()) as ArrayBuffer;
}

/** Checks a file as the admin and applies it over the API, as the dialog does. */
async function upload(kind: MasterImportKind, buffer: ArrayBuffer) {
  const preview = (await previewMasterImport(kind, buffer, `${kind}.xlsx`, ADMIN))!;
  const result = await imports.commit(kind, preview.importId, crypto.randomUUID());
  return { preview, result };
}

const PRODUCT_HEADER = [
  'SKU *',
  'Name (English) *',
  'Name (Hindi)',
  'Category code *',
  'Pack size *',
  'Unit *',
  'Pack type *',
  'HSN code',
  'Crate type code',
  'Pieces per crate',
  'Litres per crate',
];

describe('masters upload (DEC-047)', () => {
  it(
    'adds new products, updates existing SKUs and leaves out rows with problems',
    async () => {
      issueSession(ADMIN);
      const buffer = await workbook(PRODUCT_HEADER, [
        ['KHOA-500', 'Khoa', 'खोया', 'PANEER', 500, 'G', 'Pack', '0406', 'MILK-14', 20, 10],
        // An existing SKU with a new name: an update; the rest of the product is kept.
        [
          'TM-500',
          'Toned Milk Special',
          null,
          'MILK',
          500,
          'ML',
          'Pouch',
          '0401',
          'MILK-14',
          28,
          14,
        ],
        [
          'FCM-1L',
          'Full Cream Milk',
          'फुल क्रीम दूध',
          'MILK',
          1,
          'L',
          'Pouch',
          '0401',
          'MILK-14',
          14,
          14,
        ],
        ['BAD-1', 'Mystery', null, 'NOPE', 1, 'L', 'Pouch', null, null, null, null],
        ['BAD-2', 'Half crate', null, 'MILK', 1, 'L', 'Pouch', null, 'MILK-14', null, null],
        ['KHOA-500', 'Khoa again', null, 'PANEER', 500, 'G', 'Pack', null, null, null, null],
      ]);
      const { preview, result } = await upload('products', buffer);
      expect(preview.counts).toEqual({ create: 1, update: 1, skip: 1, error: 3 });
      const bad = preview.rows.find((r) => r.key === 'BAD-1')!;
      expect(bad.errors).toContainEqual({
        column: 'Category code',
        code: 'upload.errors.unknownCategory',
      });
      expect(preview.rows.find((r) => r.key === 'BAD-2')!.errors[0]!.code).toBe(
        'validation.crateTypeWithUnits',
      );
      expect(preview.rows.at(-1)!.errors[0]!.code).toBe('upload.errors.duplicateRow');

      expect(result).toEqual({ created: 1, updated: 1, skipped: 1, failed: 3 });
      const khoa = db().products.find((p) => p.sku === 'KHOA-500')!;
      expect(khoa).toMatchObject({ nameHi: 'खोया', unitsPerCrate: 20, litresPerCrate: 10 });
      expect(db().products.find((p) => p.sku === 'TM-500')).toMatchObject({
        nameEn: 'Toned Milk Special',
        isAvailable: true,
        images: expect.arrayContaining([expect.objectContaining({ isPrimary: true })]),
      });
    },
    SLOW,
  );

  it(
    'loads distributors, then their retailers, then opening crate balances',
    async () => {
      issueSession(ADMIN);
      const distributors = await workbook(
        [
          'Firm name *',
          'Owner name *',
          'Mobile *',
          'Address line 1 *',
          'Locality',
          'City *',
          'District *',
          'State *',
          'Pincode *',
          'Route code *',
        ],
        [
          [
            'Vimal Sharma Dairy',
            'Vimal Sharma',
            '9811100001',
            'Main road',
            'Rudauli',
            'Rudauli',
            'Ayodhya',
            'Uttar Pradesh',
            '224120',
            'AYD-01',
          ],
          // Govind is already a distributor: skipped, not duplicated.
          [
            'Govind Dairy',
            'Govind Kumar',
            '9876543210',
            'X',
            null,
            'Ayodhya',
            'Ayodhya',
            'Uttar Pradesh',
            '224001',
            'AYD-01',
          ],
          [
            'No route',
            'A B',
            '9811100002',
            'X',
            null,
            'Ayodhya',
            'Ayodhya',
            'Uttar Pradesh',
            '224001',
            'ZZZ',
          ],
        ],
      );
      const d = await upload('distributors', distributors);
      expect(d.result).toEqual({ created: 1, updated: 0, skipped: 1, failed: 1 });
      const vimal = db().distributors.find((x) => x.mobile === '+919811100001')!;
      expect(vimal).toMatchObject({ status: 'ACTIVE', locality: 'Rudauli', primaryRouteId: 1 });
      expect(
        db().users.some((u) => u.distributorId === vimal.id && u.mobile === vimal.mobile),
      ).toBe(true);

      const retailers = await workbook(
        ['Distributor code or mobile *', 'Shop name *', 'Mobile *', 'Route code'],
        [
          ['9811100001', 'Rudauli Test Kirana', '9822200001', null],
          [vimal.code!, 'Gupta General Store', '9822200002', 'AYD-01'],
          [vimal.code!, 'Wrong place', '9822200003', 'LKO-01'],
        ],
      );
      const r = await upload('retailers', retailers);
      expect(r.preview.rows[2]!.errors[0]!.code).toBe('upload.errors.routeNotDistributors');
      expect(r.result).toMatchObject({ created: 2, failed: 1 });
      const shop = db().retailers.find((x) => x.shopName === 'Rudauli Test Kirana')!;
      expect(shop).toMatchObject({ distributorId: vimal.id, routeId: 1 });

      const balances = await workbook(
        ['Distributor code or mobile *', 'Retailer code', 'Crate type code *', 'Balance *'],
        [
          [vimal.code!, null, 'MILK-14', 40],
          [vimal.code!, shop.code, 'MILK-14', 6],
          [vimal.code!, shop.code, 'MILK-14', 7],
        ],
      );
      const b = await upload('crateBalances', balances);
      expect(b.result).toMatchObject({ updated: 2, failed: 1 });
      expect(balancesFor('DISTRIBUTOR', vimal.id).get(1)).toBe(40);
      expect(balancesFor('RETAILER', shop.id).get(1)).toBe(6);
      // Uploading the same figure again changes nothing.
      const again = await upload(
        'crateBalances',
        await workbook(
          ['Distributor code or mobile *', 'Retailer code', 'Crate type code *', 'Balance *'],
          [[vimal.code!, null, 'MILK-14', 40]],
        ),
      );
      expect(again.result).toMatchObject({ skipped: 1, updated: 0 });
    },
    SLOW,
  );

  it('refuses a file that is not the template for that master', async () => {
    issueSession(ADMIN);
    const buffer = await workbook(['Something', 'Else'], [['a', 'b']]);
    expect(await previewMasterImport('routes', buffer, 'x.xlsx', ADMIN)).toBeNull();
  });

  it(
    'walks the administrator through checking and applying a file',
    async () => {
      const user = userEvent.setup();
      issueSession(ADMIN);
      await renderApp('/admin/masters/upload');
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Upload masters' }),
      ).toBeInTheDocument();
      // Masters in upload order, then the link to the price upload.
      const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
      expect(titles).toEqual([
        'Routes',
        'Product categories',
        'Products',
        'Distributors',
        'Retailers',
        'Opening crate balances',
        'Prices',
      ]);

      vi.spyOn(imports, 'preview').mockImplementation(
        async (kind, f) => (await previewMasterImport(kind, await f.arrayBuffer(), f.name, ADMIN))!,
      );
      const buffer = await workbook(
        ['Code *', 'Name (English) *', 'Name (Hindi)', 'Depot'],
        [
          ['FZB-01', 'Faizabad - 01', 'फ़ैज़ाबाद - 01', 'Faizabad depot'],
          ['', 'No code', null, null],
        ],
      );
      await user.click(screen.getByRole('button', { name: 'Upload Routes' }));
      await user.upload(
        screen.getByTestId('masters-upload-input'),
        new File([buffer], 'routes.xlsx', {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
      );
      const dialog = await screen.findByRole('dialog', { name: 'Upload Routes' });
      expect(await within(dialog).findByText('1 new')).toBeInTheDocument();
      expect(within(dialog).getByText('1 with problems')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Apply 1 row' }));
      await waitFor(() =>
        expect(db().routes.find((t) => t.code === 'FZB-01')).toMatchObject({
          nameHi: 'फ़ैज़ाबाद - 01',
          depotName: 'Faizabad depot',
          isActive: true,
        }),
      );
      expect(await screen.findByText(/Routes: 1 added/)).toBeInTheDocument();
    },
    SLOW,
  );

  it(
    'renders in Hindi with no missing translations',
    async () => {
      const missing = trackMissingKeys();
      setLanguage('hi');
      issueSession(ADMIN);
      await renderApp('/admin/masters/upload');
      expect(
        await screen.findByRole('heading', { level: 1, name: 'मास्टर अपलोड' }),
      ).toBeInTheDocument();
      missing.stop();
      expect(missing.keys).toEqual([]);
      setLanguage('en');
    },
    SLOW,
  );
});

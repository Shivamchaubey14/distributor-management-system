import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import { addDays, businessDateOf } from '@dms/domain';
import { formatBusinessDate } from '@dms/i18n';
import { catalogueAdmin } from '@/lib/api';
import { setLanguage } from '@/lib/i18n';
import { buildPriceImportPreview } from '@/mocks/admin-handlers';
import { db, issueSession } from '@/mocks/store';
import { renderApp } from '@/test/app';
import { trackMissingKeys } from '@/test/render';

const ADMIN = 2;
const OPS = 3;
const SLOW = 30_000;

/** Signs a staff user in the way a reload with a refresh cookie would. */
async function openAs(userId: number, path: string) {
  issueSession(userId);
  return renderApp(path);
}

async function choose(user: UserEvent, trigger: HTMLElement, option: string) {
  await user.click(trigger);
  await user.click(await screen.findByRole('option', { name: option }));
}

const tomorrow = () => addDays(businessDateOf(new Date()), 1);

describe('masters', () => {
  it(
    'adds a route, reports a duplicate code next to the field, and lists the new row',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/masters/routes');
      await screen.findByRole('cell', { name: 'AYD-01' });

      await user.click(screen.getByRole('button', { name: 'Add route' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(/^Code/), 'ayd-01');
      await user.type(within(dialog).getByLabelText(/Name \(English\)/), 'Ayodhya - 02');
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(await within(dialog).findByText('This is already in use')).toBeInTheDocument();

      await user.clear(within(dialog).getByLabelText(/^Code/));
      await user.type(within(dialog).getByLabelText(/^Code/), 'ayd-02');
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(await screen.findByRole('cell', { name: 'AYD-02' })).toBeInTheDocument();
      expect(db().routes.find((t) => t.code === 'AYD-02')?.nameEn).toBe('Ayodhya - 02');
    },
    SLOW,
  );

  it(
    'changes a delivery cycle cutoff and its delivery days',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/masters/delivery-cycles');
      await user.click(await screen.findByRole('cell', { name: 'AM' }));
      const dialog = await screen.findByRole('dialog');
      const time = within(dialog).getByLabelText(/Cutoff time/);
      await user.clear(time);
      await user.type(time, '13:30');
      await user.click(within(dialog).getByRole('button', { name: 'Sun' }));
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      const am = db().deliveryCycles.find((c) => c.code === 'AM')!;
      expect(am.cutoffTime).toBe('13:30');
      expect(am.activeWeekdays).toEqual([1, 2, 3, 4, 5, 6]);
      expect(await screen.findByText('13:30, day before')).toBeInTheDocument();
    },
    SLOW,
  );

  it(
    'deactivates a unit of measure after confirmation',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/masters/uom');
      await screen.findByRole('cell', { name: 'PCS' });
      await user.click(screen.getByRole('button', { name: 'Actions for PCS' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Deactivate' }));
      const confirm = await screen.findByRole('alertdialog');
      expect(confirm).toHaveTextContent('Deactivate Piece?');
      await user.click(within(confirm).getByRole('button', { name: 'Deactivate' }));
      await waitFor(() => expect(db().uom.find((u) => u.code === 'PCS')?.isActive).toBe(false));
    },
    SLOW,
  );

  it(
    'shows masters read-only to operations staff',
    async () => {
      await openAs(OPS, '/admin/masters/routes');
      await screen.findByRole('cell', { name: 'AYD-01' });
      expect(screen.queryByRole('button', { name: 'Add route' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Actions for AYD-01' })).not.toBeInTheDocument();
    },
    SLOW,
  );

  it(
    'adds and removes a non-delivery day',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/masters/holidays');
      await screen.findByText('Holi');
      await user.click(screen.getByRole('button', { name: 'Add non-delivery day' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: /^Date/ }));
      await user.click(await screen.findByRole('button', { name: /^Tomorrow/ }));
      await user.type(within(dialog).getByLabelText(/Reason \(English\)/), 'Plant maintenance');
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Plant maintenance')).toBeInTheDocument();
      const added = db().nonDeliveryDates.find((d) => d.reasonEn === 'Plant maintenance')!;
      expect(added).toMatchObject({ date: tomorrow(), deliveryCycleId: null, routeId: null });

      await user.click(
        screen.getByRole('button', { name: `Remove ${formatBusinessDate(tomorrow(), 'en')}` }),
      );
      const confirm = await screen.findByRole('alertdialog');
      await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
      await waitFor(() => expect(db().nonDeliveryDates.some((d) => d.id === added.id)).toBe(false));
    },
    SLOW,
  );

  it(
    'renders the masters screens in Hindi with no missing translations',
    async () => {
      const missing = trackMissingKeys();
      await setLanguage('hi');
      await openAs(ADMIN, '/admin/masters/delivery-cycles');
      expect(
        await screen.findByRole('heading', { level: 1, name: 'डिलीवरी चक्र' }),
      ).toBeInTheDocument();
      expect(await screen.findByText('15:30, एक दिन पहले')).toBeInTheDocument();
      missing.stop();
      expect(missing.keys).toEqual([]);
    },
    SLOW,
  );
});

describe('products', () => {
  it(
    'filters the list by category and search',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/products');
      await screen.findByText('FCM-500');
      await choose(user, screen.getByRole('combobox', { name: 'Category' }), 'Paneer');
      await waitFor(() => expect(screen.queryByText('FCM-500')).not.toBeInTheDocument());
      expect(screen.getByText('PNR-200')).toBeInTheDocument();
      expect(screen.getByText('PNR-400')).toBeInTheDocument();

      await user.type(screen.getByRole('searchbox'), '400');
      await waitFor(() => expect(screen.queryByText('PNR-200')).not.toBeInTheDocument());
      expect(screen.getByText('PNR-400')).toBeInTheDocument();
    },
    SLOW,
  );

  it(
    'creates a product, enforcing crate type and units together, then opens it for editing',
    async () => {
      const user = userEvent.setup();
      const { router } = await openAs(ADMIN, '/admin/products/new');
      await screen.findByRole('heading', { level: 1, name: 'Add product' });
      await user.type(screen.getByLabelText(/^SKU/), 'lsi-mango-200');
      await choose(user, screen.getByRole('combobox', { name: /Category/ }), 'Lassi');
      await user.type(screen.getByLabelText(/Name \(English\)/), 'Mango Lassi');
      await user.type(screen.getByLabelText(/Pack size/), '200');
      await choose(user, screen.getByRole('combobox', { name: /^Unit/ }), 'ML');
      await user.type(screen.getByLabelText(/Pack type/), 'Cup');
      await user.type(screen.getByLabelText(/Units per crate/), '20');
      await user.click(screen.getByRole('button', { name: 'Create product' }));
      expect(
        await screen.findByText('Set both the crate type and units per crate, or neither'),
      ).toBeInTheDocument();

      await choose(user, screen.getByRole('combobox', { name: /Crate type/ }), 'Milk crate (14 L)');
      await user.click(screen.getByRole('button', { name: 'Create product' }));
      const created = await waitFor(() => {
        const p = db().products.find((x) => x.sku === 'LSI-MANGO-200');
        expect(p).toBeDefined();
        return p!;
      });
      expect(created).toMatchObject({ categoryId: 5, uomId: 1, crateTypeId: 1, unitsPerCrate: 20 });
      await waitFor(() =>
        expect(router.state.location.pathname).toBe(`/admin/products/${created.id}`),
      );
      expect(await screen.findByRole('button', { name: 'Add images' })).toBeInTheDocument();
    },
    SLOW,
  );

  it(
    'rejects a save over someone else’s newer edit',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/products/8');
      const name = await screen.findByLabelText(/Name \(English\)/);
      db().products.find((p) => p.id === 8)!.version += 1; // edited elsewhere meanwhile
      await user.clear(name);
      await user.type(name, 'Malai Paneer');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(
        await screen.findByText(
          'This was changed somewhere else. Reload to see the latest version.',
        ),
      ).toBeInTheDocument();
      expect(db().products.find((p) => p.id === 8)!.nameEn).toBe('Toned Milk');
    },
    SLOW,
  );

  it(
    'marks a product unavailable with a reason distributors will see',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/products');
      await user.type(await screen.findByRole('searchbox'), 'PNR-400');
      await screen.findByText('PNR-400');
      await user.click(screen.getByRole('button', { name: 'Actions for PNR-400' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Mark unavailable' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Mark unavailable' }));
      expect(await within(dialog).findByText('This field is required')).toBeInTheDocument();
      await user.type(within(dialog).getByLabelText(/English/), 'Festive stock exhausted');
      await user.click(within(dialog).getByRole('button', { name: 'Mark unavailable' }));
      await waitFor(() =>
        expect(db().products.find((p) => p.sku === 'PNR-400')).toMatchObject({
          isAvailable: false,
          unavailableReasonEn: 'Festive stock exhausted',
        }),
      );
    },
    SLOW,
  );
});

describe('prices', () => {
  it(
    'adds a base price from tomorrow and shows it as scheduled in the history',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/prices');
      await user.type(await screen.findByRole('searchbox'), 'SUPERT-150');
      expect(await screen.findAllByText('SUPERT-150')).not.toHaveLength(0);
      await user.click(screen.getByRole('button', { name: 'Add price' }));
      const dialog = await screen.findByRole('dialog');
      await choose(
        user,
        within(dialog).getByRole('combobox', { name: /Product/ }),
        'Super T 150 ML (SUPERT-150)',
      );
      await user.type(within(dialog).getByLabelText(/^Distributor price/), '9');
      await user.type(within(dialog).getByLabelText(/^Retail price/), '9.20');
      await user.clear(within(dialog).getByLabelText(/GST %/));
      await user.type(within(dialog).getByLabelText(/GST %/), '12');
      await user.click(within(dialog).getByRole('button', { name: 'Save price' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      const series = db()
        .prices.filter((p) => p.productId === 10 && p.scope === 'BASE')
        .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
      const latest = series.at(-1)!;
      expect(latest).toMatchObject({
        price: '9.00',
        retailPrice: '9.20',
        taxRate: '12',
        effectiveTo: null,
      });
      // The price in force until now ends where the new one starts.
      expect(series.at(-2)!.effectiveTo).toBe(latest.effectiveFrom);

      await user.click(screen.getByRole('tab', { name: 'History and scheduled' }));
      expect(await screen.findByText('Scheduled')).toBeInTheDocument();
    },
    SLOW,
  );

  it(
    'offers no past dates for a new price, and the API refuses one sent anyway',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/prices');
      await user.click(await screen.findByRole('button', { name: 'Add price' }));
      const dialog = await screen.findByRole('dialog');
      const picker = within(dialog).getByRole('button', { name: /Effective from/ });
      await user.click(picker);
      const today = businessDateOf(new Date());
      const yesterday = addDays(today, -1);
      const grid = await screen.findByRole('grid');
      const cell = (d: string) => grid.querySelector<HTMLElement>(`[data-date="${d}"]`);
      // Yesterday may sit in the previous month's page; step back if needed.
      if (!cell(yesterday))
        await user.click(screen.getByRole('button', { name: 'Previous month' }));
      expect(cell(yesterday)).toHaveAttribute('aria-disabled', 'true');
      await user.click(cell(yesterday)!);
      expect(screen.getByRole('grid')).toBeInTheDocument(); // still open: nothing picked
      await user.keyboard('{Escape}');

      const sent = await catalogueAdmin
        .createPrice({
          productId: 12,
          scope: 'BASE',
          scopeRefId: null,
          price: '19.00',
          taxRate: '5',
          effectiveFrom: `${yesterday}T00:00:00+05:30`,
        })
        .catch((e: unknown) => e);
      expect(sent).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { fields: [{ path: 'effectiveFrom', code: 'validation.pastDate' }] },
      });
    },
    SLOW,
  );

  it(
    'previews an Excel import with row errors and applies only the valid rows',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin/prices');
      await user.click(await screen.findByRole('button', { name: 'Import from Excel' }));
      const dialog = await screen.findByRole('dialog');

      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Prices');
      sheet.addRow(['SKU', 'Product', 'Scope', 'Scope code', 'Price', 'MRP', 'GST %']);
      sheet.addRow(['FCM-500', '', 'BASE', '', 37.3, 38, 0]);
      sheet.addRow(['FCM-500', '', 'ROUTE', 'LKO-02', 38, null, 0]);
      sheet.addRow(['NOPE-1', '', 'BASE', '', 10, null, 0]);
      sheet.addRow(['PNR-200', '', 'ROUTE', 'XYZ-99', 90, null, 5]);
      const buffer = await workbook.xlsx.writeBuffer();
      const file = new File([buffer as ArrayBuffer], 'prices.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      await user.upload(within(dialog).getByTestId('price-import-input'), file);
      // jsdom cannot parse multipart bodies (see auth-flow.test.tsx), so the
      // upload goes straight to the mock's sheet parser instead of over HTTP.
      const preview = vi
        .spyOn(catalogueAdmin, 'previewPriceImport')
        .mockImplementation(async (f, effectiveFrom) => {
          const result = await buildPriceImportPreview(
            await f.arrayBuffer(),
            new Date(effectiveFrom),
            'Rahul Mishra',
          );
          return result!;
        });
      await user.click(within(dialog).getByRole('button', { name: 'Check file' }));
      expect(preview).toHaveBeenCalledWith(file, `${tomorrow()}T00:00:00+05:30`);
      expect(await within(dialog).findByText('2 prices ready')).toBeInTheDocument();
      expect(within(dialog).getByText('2 rows have errors')).toBeInTheDocument();
      expect(within(dialog).getByText('No product has this SKU')).toBeInTheDocument();
      expect(within(dialog).getByText('No route has this code')).toBeInTheDocument();

      await user.click(within(dialog).getByRole('switch', { name: 'Show rows with errors only' }));
      expect(within(dialog).getByText('+3%')).toBeInTheDocument(); // 36.20 → 37.30

      const before = db().prices.length;
      await user.click(within(dialog).getByRole('button', { name: 'Apply 2 prices' }));
      await waitFor(() => expect(db().prices.length).toBe(before + 2));
      const routeRow = db().prices.find((p) => p.scope === 'ROUTE' && p.scopeRefId === 3);
      expect(routeRow).toMatchObject({ productId: 1, price: '38.00', scopeLabel: 'LKO-02' });
    },
    SLOW,
  );
});

describe('admin dashboard', () => {
  it(
    'shows KPIs for the chosen date and cycle',
    async () => {
      const user = userEvent.setup();
      await openAs(ADMIN, '/admin');
      // The dashboard is the heaviest page (charts); its first load can take more
      // than the usual 5 s when every package's tests run at once.
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Dashboard' }, { timeout: 15_000 }),
      ).toBeInTheDocument();
      expect(await screen.findByText('Active distributors')).toBeInTheDocument();
      expect(screen.getByText('Registrations to review')).toBeInTheDocument();
      expect(screen.getByText('Top 10 distributors, last 30 days')).toBeInTheDocument();
      await choose(user, screen.getByRole('combobox', { name: 'Cycle' }), 'Morning');
      expect(await screen.findByRole('heading', { name: 'Orders · AM' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Delivery date/ }));
      await user.click(await screen.findByRole('button', { name: /^Tomorrow/ }));
      const long = formatBusinessDate(tomorrow(), 'en', 'long');
      expect(
        await screen.findByText(`Orders and activity for delivery on ${long}`),
      ).toBeInTheDocument();
    },
    SLOW,
  );
});

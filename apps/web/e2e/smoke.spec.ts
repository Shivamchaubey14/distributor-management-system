/**
 * End-to-end smoke tests of the main flows on the demo build (roadmap 2.5
 * acceptance). Each test gets a fresh browser context, so the mock API
 * starts from its seed every time.
 */
import { expect, test, type Page } from '@playwright/test';

async function signInDistributor(page: Page, mobile = '9876543210') {
  await page.goto('/login');
  await page.getByLabel(/Mobile number/).fill(mobile);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('Digit 1 of 6').fill('');
  await page.getByLabel('Digit 1 of 6').click();
  await page.keyboard.type('123456');
  await page.waitForURL('**/app');
}

async function signInStaff(page: Page, email = 'admin@shwetdhara.test') {
  await page.goto('/login');
  await page.getByRole('tab', { name: 'Dairy staff' }).click();
  await page.getByLabel(/Email or mobile/).fill(email);
  await page.getByLabel(/^Password/).fill('Demo@12345');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/admin');
}

/** English unless a test says otherwise; Govind's saved preference is Hindi. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('dms.language')) localStorage.setItem('dms.language', 'en');
    // Keep the seeded orders these checks use (the demo clears them once on first load).
    if (!localStorage.getItem('dms.mock.ordersCleared.v3'))
      localStorage.setItem('dms.mock.ordersCleared.v3', 'kept-for-e2e');
  });
});

test('a distributor places an evening order and sees the confirmation', async ({ page }) => {
  await signInDistributor(page);
  await expect(page.getByRole('heading', { name: 'Namaste, Govind Kumar' })).toBeVisible();

  await page.goto('/app/orders/new?cycle=PM');
  // D-14: deliveries that arrived must be accepted before a new order.
  await page
    .getByRole('heading', { name: /Accept your .*deliver/ })
    .or(page.getByRole('button', { name: /Evening/ }))
    .first()
    .waitFor();
  while (await page.getByRole('heading', { name: /Accept your .*deliver/ }).isVisible()) {
    await page.getByRole('button', { name: 'Accept delivery' }).first().click();
    await page.waitForTimeout(800);
  }
  const evening = page.getByRole('button', { name: /Evening/ });
  // If the seed already placed tonight's order, open it instead of placing another.
  if (await evening.getByText('Already placed').isVisible()) {
    await evening.click();
    await expect(page).toHaveURL(/\/app\/orders\/\d+$/);
    return;
  }
  await page.getByRole('button', { name: 'Add Toned Milk 500 ML to cart' }).click();
  await expect(page.getByLabel('Crates of Toned Milk 500 ML', { exact: true })).toHaveValue('1');
  await page.getByRole('button', { name: /View cart \(1 item\)/ }).click();
  await expect(page.getByRole('heading', { name: 'Your cart' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue to review' }).click();
  await expect(page.getByRole('heading', { name: 'Review your order' })).toBeVisible();
  await page.getByRole('button', { name: 'Place order' }).click();
  // The payment window opens as soon as the order is placed.
  const pay = page.getByRole('dialog', { name: 'Make the payment' });
  await expect(pay).toBeVisible();
  await expect(pay.getByRole('img', { name: /UPI QR code/ })).toBeVisible();
  await expect(pay.getByText('Waiting for your payment…')).toBeVisible();
  await pay.getByRole('button', { name: 'Simulate payment received (demo)' }).click();
  const receipt = page.getByRole('dialog', { name: 'Payment received' });
  await expect(receipt.getByText(/is now marked Paid/)).toBeVisible();
  await receipt.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('heading', { name: 'Order placed' })).toBeVisible();
  await expect(page.getByText(/^PM\d{6}-\d{6}$/)).toBeVisible();

  await page.getByRole('link', { name: 'View order' }).click();
  await expect(page.getByRole('button', { name: 'Change order' })).toBeVisible();
  await expect(page.getByText('Submitted').first()).toBeVisible();
});

test('a distributor opens their account statement', async ({ page }) => {
  await signInDistributor(page);
  await page.getByRole('link', { name: /View account/ }).click();
  await expect(page.getByRole('heading', { name: 'My account' })).toBeVisible();
  await expect(page.getByText('Outstanding').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Statement' })).toBeVisible();
});

test('a distributor records a crate return from a shop', async ({ page }) => {
  await signInDistributor(page);
  await page.goto('/app/crates');
  await page.getByRole('combobox', { name: /Retailer/ }).click();
  await page.getByRole('option').first().click();
  await page.getByRole('button', { name: /One more Milk crate \(14/ }).click();
  await page.getByRole('button', { name: 'Save return' }).click();
  // A first return can exceed the shop's recorded balance; confirm the warning if shown.
  const anyway = page.getByRole('button', { name: 'Save anyway' });
  if (await anyway.isVisible().catch(() => false)) await anyway.click();
  await expect(page.getByText(/Return CR\d{6}-\d{6} saved/)).toBeVisible();
});

test('an administrator approves a registration with a route', async ({ page }) => {
  await signInStaff(page);
  await page.getByRole('link', { name: 'Registrations' }).click();
  await page
    .getByRole('link', { name: /Review/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Approve' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: /Lucknow - 01/ }).click();
  await dialog.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText(/approved as SD\d{5}/)).toBeVisible();
  await expect(page.getByText('Active').first()).toBeVisible();
});

test('staff move an order on and the demand sheet totals orders', async ({ page }) => {
  await signInStaff(page);
  await page.goto('/admin/orders');
  await page.getByRole('combobox', { name: 'Status' }).click();
  await page.getByRole('option', { name: 'Submitted' }).click();
  const first = page.locator('tbody tr').first();
  await expect(first).toBeVisible();
  // The list refreshes after the filter changes; retry until the click opens the order.
  await expect(async () => {
    await first.click();
    await expect(page).toHaveURL(/\/admin\/orders\/\d+$/, { timeout: 2000 });
  }).toPass({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText(/is now Confirmed/)).toBeVisible();

  await page.goto('/admin/demand-sheet');
  await expect(page.getByRole('heading', { name: 'Demand sheet' })).toBeVisible();
  // The dispatch sheet (crates per distributor) opens first; the route totals are a tab away.
  await expect(page.getByRole('table', { name: 'Dispatch sheet' })).toBeVisible();
  await page.getByRole('tab', { name: 'By route' }).click();
  await expect(page.getByText('Total units').first()).toBeVisible();
});

test('the sign-in page switches to Hindi and stays in Hindi after signing in', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('radio', { name: 'हिन्दी' }).click();
  await expect(page.getByRole('button', { name: 'कोड भेजें' })).toBeVisible();
  await page.getByLabel(/मोबाइल नंबर/).fill('9876543210');
  await page.getByRole('button', { name: 'कोड भेजें' }).click();
  await page.getByLabel(/अंक 1/).click();
  await page.keyboard.type('123456');
  await page.waitForURL('**/app');
  await expect(page.getByText('अगली डिलीवरी')).toBeVisible();
});

test('@phone the distributor home fits a phone screen', async ({ page }) => {
  await signInDistributor(page);
  await expect(page.getByRole('heading', { name: 'Namaste, Govind Kumar' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  // Bottom tabs are the navigation on phones.
  await expect(
    page.getByRole('navigation').last().getByRole('link', { name: 'Orders' }),
  ).toBeVisible();
});

test('staff open a report and download it as Excel', async ({ page }) => {
  await signInStaff(page);
  await page.goto('/admin/reports');
  await page
    .getByRole('navigation', { name: 'Report' })
    .getByRole('button', { name: 'By product' })
    .click();
  await expect(page.getByRole('heading', { name: 'By product', level: 2 })).toBeVisible();
  await page.getByRole('button', { name: 'Last 7 days' }).click();
  await expect(page.getByRole('columnheader', { name: 'SKU' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Excel' }).click();
  expect((await download).suggestedFilename()).toMatch(/^product-wise-\d{4}-\d{2}-\d{2}\.xlsx$/);
  await expect(page.getByRole('heading', { name: 'Recent downloads' })).toBeVisible();
});

test('staff download the orders list as an Excel workbook', async ({ page }) => {
  await signInStaff(page);
  await page.goto('/admin/orders');
  await expect(page.getByRole('button', { name: 'Export to Excel' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export to Excel' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^orders-(\d{4}-\d{2}-\d{2}|all)\.xlsx$/);
  // Open the workbook: title, then the header row, then orders and a total.
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile((await file.path())!);
  const sheet = book.worksheets[0]!;
  expect(sheet.getCell('A1').value).toBe('Shwetdhara orders');
  expect(sheet.getRow(3).getCell(1).value).toBe('Order no.');
  expect(sheet.getRow(3).getCell(10).value).toBe('Value (₹)');
  expect(sheet.rowCount).toBeGreaterThan(4);
  expect(String(sheet.getRow(sheet.rowCount).getCell(1).value)).toMatch(/^Total \(\d+ orders?\)$/);
});

test('staff download the demand sheet by distributor', async ({ page }) => {
  await signInStaff(page);
  await page.goto('/admin/demand-sheet');
  await page.getByRole('button', { name: 'Download Excel' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'By distributor' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(
    /^demand-by-distributor-(AM|PM)-\d{4}-\d{2}-\d{2}\.xlsx$/,
  );
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile((await file.path())!);
  const sheet = book.worksheets[0]!;
  const head = sheet.getRow(3);
  expect(head.getCell(1).value).toBe('Code');
  expect(head.getCell(2).value).toBe('Distributor');
  expect(head.getCell(head.cellCount).value).toBe('Total');
  // The bottom-right cell is the grand total of every distributor's row total.
  const last = sheet.rowCount;
  let sum = 0;
  for (let r = 4; r < last; r += 1) sum += Number(sheet.getRow(r).getCell(head.cellCount).value);
  expect(Number(sheet.getRow(last).getCell(head.cellCount).value)).toBe(sum);
  expect(sum).toBeGreaterThan(0);
});

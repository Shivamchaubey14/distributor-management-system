/**
 * The web app on the real API, read-only (see playwright.live.config.ts).
 * Development codes: the second step and the distributor's sign-in code are
 * 123456 while no SMS provider is connected (Q-18).
 */
import { expect, test, type Page } from '@playwright/test';

const CODE = '123456';

async function typeCode(page: Page) {
  await page.getByLabel('Digit 1 of 6').click();
  await page.keyboard.type(CODE);
}

/** No error message on the screen (an API failure shows one). */
async function noError(page: Page) {
  await expect(
    page.getByRole('alert').filter({ hasText: /went wrong|not available|No connection/i }),
  ).toHaveCount(0);
}

test.describe.serial('staff, on the real API', () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await page.addInitScript(() => localStorage.setItem('dms.language', 'en'));
  });
  test.afterAll(async () => page.close());

  test('an administrator signs in', async () => {
    await page.goto('/login');
    await page.getByRole('tab', { name: 'Dairy staff' }).click();
    await page.getByLabel(/Email or mobile/).fill('admin@shwetdhara.test');
    await page.getByLabel(/^Password/).fill('Demo@12345');
    await page.getByRole('button', { name: 'Sign in' }).click();
    // The second step only for users who have it switched on (in the demo data, the Super Admin).
    const second = page.getByRole('heading', { name: "Confirm it's you" });
    await expect(second.or(page.getByRole('link', { name: 'Dashboard' }))).toBeVisible();
    if (await second.isVisible()) await typeCode(page);
    await page.waitForURL('**/admin');
    await noError(page);
  });

  test('orders list the dairy’s real orders', async () => {
    await page.getByRole('link', { name: 'Orders', exact: true }).first().click();
    // The list opens on the next delivery, which may have no orders yet; the page is filled from
    // the API all the same: its distributor filter lists the dairy's real distributors.
    await expect(page.getByRole('table', { name: 'Orders' })).toBeVisible();
    await page.getByRole('combobox', { name: 'Distributor' }).click();
    await expect(page.getByRole('option', { name: /Govind Kumar Traders/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await noError(page);
  });

  test('distributors include Govind Kumar Traders', async () => {
    await page.getByRole('link', { name: 'Distributors', exact: true }).first().click();
    await page.getByRole('searchbox', { name: /Search by firm/ }).fill('Govind');
    await expect(page.getByRole('cell', { name: /Govind Kumar Traders/ })).toBeVisible();
    await noError(page);
  });

  test('products show the catalogue', async () => {
    await page.goto('/admin/products');
    await expect(page.getByRole('cell', { name: /Full Cream Milk/ }).first()).toBeVisible();
    await noError(page);
  });

  test('non-delivery days show the holidays on record', async () => {
    await page.goto('/admin/masters/holidays');
    await expect(page.getByRole('cell', { name: /Republic Day/ }).first()).toBeVisible();
    await noError(page);
  });

  test('the route-wise report runs on real orders', async () => {
    await page.goto('/admin/reports');
    await page.getByText('By route', { exact: true }).first().click();
    await expect(page.getByText('Ayodhya - 01').first()).toBeVisible();
    await noError(page);
  });

  test('the assistant answers from real data, written as it streams', async () => {
    await page.goto('/admin/assistant');
    const box = page.getByRole('textbox').last();
    await box.fill('what are the non delivery days?');
    await box.press('Enter');
    await expect(page.getByText(/Republic Day/).last()).toBeVisible({ timeout: 60_000 });
  });
});

test.describe.serial('a distributor, on the real API', () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await page.addInitScript(() => localStorage.setItem('dms.language', 'en'));
  });
  test.afterAll(async () => page.close());

  test('Govind signs in with the code', async () => {
    await page.goto('/login');
    await page.getByLabel(/Mobile number/).fill('9876543210');
    await page.getByRole('button', { name: 'Send code' }).click();
    await typeCode(page);
    await page.waitForURL('**/app');
    await expect(page.getByRole('heading', { name: /Namaste, Govind Kumar/ })).toBeVisible();
    await noError(page);
  });

  test('the account shows the real statement', async () => {
    await page
      .getByRole('link', { name: /View account|My account/ })
      .first()
      .click();
    await expect(page.getByRole('heading', { name: 'My account' })).toBeVisible();
    await expect(page.getByText('Outstanding').first()).toBeVisible();
    await noError(page);
  });

  test('the order screen offers the distributor’s catalogue', async () => {
    await page.goto('/app/orders/new');
    // Either the catalogue, or (D-14) first the delivery still to accept; read-only, so not accepted here.
    await expect(
      page
        .getByText(/Full Cream Milk|Toned Milk/)
        .first()
        .or(page.getByRole('heading', { name: 'Accept your last delivery first' })),
    ).toBeVisible();
    await expect(page.getByText(/Ordering is open|Ordering opens|closed/).first()).toBeVisible();
    await noError(page);
  });

  test('order history lists real orders', async () => {
    await page.goto('/app/orders');
    // Order numbers are shown with a hyphen that does not break the line.
    await expect(page.getByRole('cell', { name: /^AM\d{6}.\d{6}$/ }).first()).toBeVisible();
    await noError(page);
  });
});

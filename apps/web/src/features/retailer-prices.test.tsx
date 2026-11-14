import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { orders } from '@/lib/api';
import { setLanguage } from '@/lib/i18n';
import { issueSession } from '@/mocks/store';
import { renderApp } from '@/test/app';
import { trackMissingKeys } from '@/test/render';

const GOVIND = 101; // distributor 1
const SLOW = 30_000;

describe('retailer price list (DEC-044)', () => {
  it(
    'shows the distributor the retail price per piece and per crate, read-only',
    async () => {
      const user = userEvent.setup();
      issueSession(GOVIND);
      await renderApp('/app/retailer-prices');
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Retailer price list' }),
      ).toBeInTheDocument();
      // Toned Milk 500 ML: retail ₹29.89, 28 per crate → ₹836.92 a crate, MRP ₹31.
      const milk = await screen.findByRole('table', { name: 'Milk' }, { timeout: 15_000 });
      const row = within(milk)
        .getAllByRole('row')
        .find((r) => r.textContent?.includes('Toned Milk') && r.textContent.includes('500 ML'))!;
      expect(row).toHaveTextContent('₹29.89');
      expect(row).toHaveTextContent('₹836.92');
      expect(row).toHaveTextContent('₹31.00');
      expect(screen.queryByRole('button', { name: /Save|Edit/ })).toBeNull();

      await user.type(screen.getByRole('searchbox'), 'paneer');
      expect(await screen.findByRole('table', { name: 'Paneer' })).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole('table', { name: 'Milk' })).toBeNull());
    },
    SLOW,
  );

  it('never sends the dairy’s purchase price to a distributor', async () => {
    issueSession(GOVIND);
    const catalogue = await orders.catalogue(undefined);
    const toned = catalogue.items.find((i) => i.sku === 'TM-500')!;
    expect(toned).toMatchObject({ price: '29.26', retailPrice: '29.89', mrp: '31.00' });
    expect(JSON.stringify(catalogue)).not.toContain('purchase');
  });

  it(
    'renders in Hindi with no missing translations',
    async () => {
      const missing = trackMissingKeys();
      setLanguage('hi');
      issueSession(GOVIND);
      await renderApp('/app/retailer-prices');
      expect(
        await screen.findByRole('heading', { level: 1, name: 'रिटेलर मूल्य सूची' }),
      ).toBeInTheDocument();
      await screen.findByRole('table', { name: 'दूध' }, { timeout: 15_000 });
      missing.stop();
      expect(missing.keys).toEqual([]);
      setLanguage('en');
    },
    SLOW,
  );
});

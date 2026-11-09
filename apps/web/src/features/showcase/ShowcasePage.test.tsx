import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderUi, trackMissingKeys } from '@/test/render';
import { ShowcasePage } from './ShowcasePage';

describe('ShowcasePage', () => {
  it.each(['en', 'hi'] as const)(
    'renders every section in %s without missing translations',
    async (lang) => {
      const missing = trackMissingKeys();
      await renderUi(<ShowcasePage />, { lang });
      missing.stop();
      expect(missing.keys).toEqual([]);
      expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(10);
    },
  );

  it('keeps the cart total in step with quantities (₹2,410.00 from the reference PDF)', async () => {
    const user = userEvent.setup();
    await renderUi(<ShowcasePage />);
    expect(screen.getByText('View cart (4 items)')).toBeInTheDocument();
    expect(screen.getAllByText('₹2,410.00').length).toBeGreaterThan(0);

    await user.click(screen.getByLabelText('Increase quantity of Toned Milk 1 L Pouch'));
    expect(screen.getByText('₹2,458.00')).toBeInTheDocument();
  });

  it('pages through the sample orders', async () => {
    const user = userEvent.setup();
    await renderUi(<ShowcasePage />);
    expect(screen.getByText('Showing 1–10 of 47')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Next'));
    expect(screen.getByText('Showing 11–20 of 47')).toBeInTheDocument();
  });
});

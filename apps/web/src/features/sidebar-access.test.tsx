import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { isApiError } from '@dms/api-client';
import { ADMIN_PAGES } from '@dms/contracts';
import { ADMIN_NAV, pageKeyOf } from '@/app/navigation';
import { administration, catalogueAdmin, orders } from '@/lib/api';
import { db, issueSession } from '@/mocks/store';
import { renderApp } from '@/test/app';

const ADMIN = 2;
const OPS = 3; // Pooja Yadav, Operations
const SLOW = 30_000;

/** Link names in the admin sidebar, in order. */
async function sidebarLinks() {
  // Each render in a test mounts a fresh app; the latest one is last.
  const nav = (await screen.findAllByRole('navigation', { name: 'Administration' })).at(-1)!;
  return within(nav)
    .getAllByRole('link')
    .map((a) => a.textContent);
}

describe('sidebar access per user (DEC-063)', () => {
  it('lists the same pages, in the same order and with the same permissions, as the sidebar', () => {
    const nav = ADMIN_NAV.flatMap((g) => g.items.map((i) => [pageKeyOf(i), i.permission]));
    expect(nav).toEqual(ADMIN_PAGES.map((p) => [p.key, p.permission]));
  });

  it(
    'shows a user only the pages an admin ticked, and blocks the rest',
    async () => {
      issueSession(ADMIN);
      await renderApp('/admin/users');
      await administration.setUserPages(OPS, ['orders', 'dispatch', 'crates']);
      expect(db().users.find((u) => u.id === OPS)?.pages).toEqual(['orders', 'dispatch', 'crates']);
      expect(db().audit.at(-1)?.action).toBe('user.pages');

      // Pooja's sidebar has exactly those pages; Dispatch is new for her role.
      issueSession(OPS);
      const { router } = await renderApp('/admin');
      // Without the dashboard she starts on her first page.
      await waitFor(() => expect(router.state.location.pathname).toBe('/admin/orders'), {
        timeout: 15_000,
      });
      expect(await sidebarLinks()).toEqual(['Orders', 'Dispatch', 'Crates']);

      // A page her role allows but that was not ticked is blocked by link too.
      await renderApp('/admin/prices');
      expect((await screen.findAllByText("You don't have access")).at(-1)).toBeInTheDocument();
      await renderApp('/admin/demand-sheet');
      expect((await screen.findAllByText("You don't have access")).at(-1)).toBeInTheDocument();
      // The server refuses the data behind it as well.
      const error = await catalogueAdmin.prices({ page: 1, pageSize: 5 }).catch((e: unknown) => e);
      expect(isApiError(error, 'FORBIDDEN')).toBe(true);
      // A ticked page and its detail pages work.
      expect((await orders.list({ page: 1, pageSize: 5 })).data).toBeDefined();
    },
    SLOW,
  );

  it(
    'goes back to the roles when "Same as their roles" is saved',
    async () => {
      issueSession(ADMIN);
      await renderApp('/admin/users');
      await administration.setUserPages(OPS, ['orders']);
      await administration.setUserPages(OPS, null);
      issueSession(OPS);
      await renderApp('/admin');
      const links = await sidebarLinks();
      expect(links).toContain('Dashboard');
      expect(links).toContain('Prices');
      expect(links).not.toContain('Dispatch');
    },
    SLOW,
  );

  it(
    'refuses changing your own sidebar, or ticking nothing',
    async () => {
      issueSession(ADMIN);
      await renderApp('/admin/users');
      const self = await administration.setUserPages(ADMIN, ['orders']).catch((e: unknown) => e);
      expect(isApiError(self, 'VALIDATION_FAILED')).toBe(true);
      const none = await administration.setUserPages(OPS, []).catch((e: unknown) => e);
      expect(isApiError(none, 'VALIDATION_FAILED')).toBe(true);
      issueSession(OPS);
      await renderApp('/admin');
      const denied = await administration.setUserPages(4, ['orders']).catch((e: unknown) => e);
      expect(isApiError(denied, 'FORBIDDEN')).toBe(true);
    },
    SLOW,
  );

  it(
    'lets an admin choose pages in the Sidebar access dialog, with a live preview',
    async () => {
      const user = userEvent.setup();
      db().users.find((u) => u.id === OPS)!.pages = null;
      issueSession(ADMIN);
      await renderApp('/admin/users');
      await user.click(await screen.findByRole('button', { name: 'Actions for Pooja Yadav' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Sidebar access' }));
      const dialog = await screen.findByRole('dialog', { name: 'Sidebar access for Pooja Yadav' });

      // Following the roles: the checklist is locked; turn it off to choose.
      await user.click(within(dialog).getByRole('switch', { name: 'Same as their roles' }));
      // Untick the whole Catalogue section (half ticked: one click ticks all, the next clears it).
      const catalogue = within(dialog).getByRole('checkbox', { name: 'All of Catalogue' });
      expect(catalogue).toHaveAttribute('data-state', 'indeterminate');
      await user.click(catalogue);
      await user.click(catalogue);
      expect(catalogue).toHaveAttribute('data-state', 'unchecked');
      // And tick Dispatch, which her role does not give.

      await user.click(within(dialog).getByRole('checkbox', { name: 'Dispatch' }));
      expect(within(dialog).getByText('Added')).toBeInTheDocument();
      const preview = within(dialog).getByRole('complementary', { name: 'Their sidebar' });
      expect(within(preview).queryByText('Prices')).not.toBeInTheDocument();
      expect(within(preview).getByText('Dispatch')).toBeInTheDocument();

      await user.click(within(dialog).getByRole('button', { name: 'Save sidebar' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      const pages = db().users.find((u) => u.id === OPS)!.pages!;
      expect(pages).toContain('dispatch');
      expect(pages).not.toContain('prices');
      expect(pages).not.toContain('products');
      expect(await screen.findAllByText(/Custom sidebar/)).not.toHaveLength(0);
    },
    SLOW,
  );
});

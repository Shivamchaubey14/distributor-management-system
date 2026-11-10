import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { Providers } from '@/app/Providers';
import { routes } from '@/app/routes';
import { restoreSession } from '@/lib/api';

/** Renders the whole app at a path, after the same session restore main.tsx performs. */
export async function renderApp(path: string) {
  await restoreSession();
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(
    <Providers>
      <RouterProvider router={router} />
    </Providers>,
  );
  return { router, ...view };
}

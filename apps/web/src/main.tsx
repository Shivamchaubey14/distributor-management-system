import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { Providers } from '@/app/Providers';
import { routes } from '@/app/routes';
import { restoreSession } from '@/lib/api';
import { watchErrors } from '@/lib/report-errors';
import { watchStaleCode } from '@/lib/stale-code';
import { dropSplash, runSplash, splashMode, startDeferredSplash } from '@/splash';
import { useAuth } from '@/stores/auth';
import './index.css';

async function startMockApi(): Promise<void> {
  // Written out (not via MOCKS_ENABLED) so the bundler can evaluate it at build
  // time and leave the mock API out of production builds entirely.
  if (
    import.meta.env.VITE_API_MOCKS === 'true' ||
    (import.meta.env.DEV && import.meta.env.VITE_API_MOCKS !== 'false')
  ) {
    const { worker } = await import('@/mocks/browser');
    await worker.start({ onUnhandledRequest: 'bypass', quiet: true });
    // A change saved in another tab shows here at once (the demand sheet, orders, crates).
    const { followOtherTabs } = await import('@/mocks/store');
    const { queryClient } = await import('@/lib/api');
    followOtherTabs(() => void queryClient.invalidateQueries());
  }
}

// The opening splash belongs to the sign-in page (index.html decides from the
// address); when it plays, it leaves once it has finished and the app is ready.
let appReady!: () => void;
const ready = new Promise<void>((resolve) => (appReady = resolve));
const mode = splashMode();
if (mode === 'play') runSplash(ready);
else if (mode === 'off') dropSplash();

async function bootstrap(): Promise<void> {
  const root = document.getElementById('root');
  if (!root) throw new Error('Root element #root is missing');

  await startMockApi();
  watchErrors();
  watchStaleCode();
  await restoreSession();
  // "/" opens sign-in when nobody is signed in: then the intro plays; otherwise straight in.
  if (mode === 'decide') {
    if (useAuth.getState().status === 'authenticated') dropSplash();
    else {
      startDeferredSplash();
      runSplash(ready);
    }
  }

  const router = createBrowserRouter(routes);
  createRoot(root).render(
    <StrictMode>
      <Providers>
        <RouterProvider router={router} />
      </Providers>
    </StrictMode>,
  );
  // Two frames: React has committed and the first screen has painted.
  requestAnimationFrame(() => requestAnimationFrame(() => appReady()));
}

// A failed start must not leave the splash covering the error.
void bootstrap().catch((e: unknown) => {
  if (splashMode() === 'decide') dropSplash();
  appReady();
  throw e;
});

import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end checks of the web app on the real API (the Phase 3 gate):
 * `pnpm --filter @dms/web dev:live` on :5173 with the API (and the AI
 * service for the assistant) running. Read-only: the screens are opened and
 * checked against the dairy's data; nothing is created or changed.
 *
 * The API rotates the refresh token on every use and ends the session when an
 * old one comes back, so each role signs in once and its checks run one after
 * another in that one browser session (serial, a shared page).
 *
 *   pnpm --filter @dms/web e2e:live
 */
const BASE = process.env.E2E_LIVE_URL ?? 'http://127.0.0.1:5173';

export default defineConfig({
  testDir: './e2e-live',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: BASE,
    channel: process.env.CI ? undefined : 'msedge',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
  },
  webServer: {
    command: 'pnpm exec vite --mode live --host 127.0.0.1 --port 5173 --strictPort',
    url: BASE,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});

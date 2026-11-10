import { defineConfig, devices } from '@playwright/test';

/**
 * Smoke tests against the static demo build (mock API inside the bundle),
 * served by `vite preview`. Build first with `pnpm build:demo`.
 *
 * Locally the installed Edge is used, so no browser download is needed on the
 * dev laptop; CI installs Chromium (`npx playwright install chromium`).
 */
const PORT = 4173;

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  // One worker keeps memory low on the dev laptop.
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: process.env.CI ? undefined : 'msedge',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], channel: process.env.CI ? undefined : 'msedge' },
    },
    {
      name: 'phone',
      use: { ...devices['Pixel 7'], channel: process.env.CI ? undefined : 'msedge' },
      grep: /@phone/,
    },
  ],
  webServer: {
    command: `pnpm exec vite preview --outDir dist-demo --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});

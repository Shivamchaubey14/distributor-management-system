import { defineConfig } from 'vitest/config';

// Local settings (TEST_DATABASE_URL) from apps/api/.env when present.
try {
  process.loadEnvFile('.env');
} catch {
  // No .env: database suites are skipped.
}

export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup.ts'],
    // Zod must be set up for OpenAPI before any contract schema is created (as in app.ts).
    setupFiles: ['./src/openapi/zod-setup.ts'],
    // The database suites share one test database.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});

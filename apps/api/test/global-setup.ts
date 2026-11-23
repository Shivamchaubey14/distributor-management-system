/**
 * Integration tests run against their own MySQL database (TEST_DATABASE_URL,
 * e.g. dms_test): migrations and the system seed are applied once per run.
 * Without TEST_DATABASE_URL the database suites are skipped (e.g. on a
 * machine without MySQL).
 */
import { execSync } from 'node:child_process';

export default function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return;
  // A safety net: never run tests against a database not meant for them.
  if (!/test/i.test(new URL(url).pathname))
    throw new Error('TEST_DATABASE_URL must name a test database (its name must contain "test")');
  const env = { ...process.env, DATABASE_URL: url, SHADOW_DATABASE_URL: '' };
  execSync('prisma migrate deploy', { env, stdio: 'pipe' });
  execSync('tsx prisma/seed.ts --system-only', { env, stdio: 'pipe' });
}

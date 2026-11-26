import { describe, expect, it } from 'vitest';
import { isStaleCode } from './stale-code';

describe('out-of-date page code', () => {
  it('recognises a page whose code is gone, in each browser', () => {
    for (const m of [
      'Failed to fetch dynamically imported module: http://localhost:5173/src/features/dashboard/AdminDashboardPage.tsx',
      'Importing a module script failed.',
      'error loading dynamically imported module',
    ])
      expect(isStaleCode(new TypeError(m))).toBe(true);
    expect(isStaleCode(new Error('Network down'))).toBe(false);
    expect(isStaleCode(undefined)).toBe(false);
  });
});

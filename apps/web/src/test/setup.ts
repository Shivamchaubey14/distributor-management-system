import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { businessDateOf } from '@dms/domain';
import { queryClient } from '@/lib/api';
import { i18n } from '@/lib/i18n';
import { server } from '@/mocks/server';
import { resetMockDb } from '@/mocks/store';
import { useAuth } from '@/stores/auth';

// Pages are lazy-loaded; the first import of each can take a moment in tests.
configure({ asyncUtilTimeout: 5000 });

/**
 * Ordering is open from midnight until 15:30 the day before delivery
 * (DEC-057), so flows that place orders run at a fixed 10:00 IST today: the
 * window for tomorrow is open whatever the real time.
 */
export const TEST_NOW = new Date(`${businessDateOf(new Date())}T10:00:00+05:30`);
const RealDate = Date;
const offset = TEST_NOW.getTime() - RealDate.now();
// "Now" is the real clock moved to 10:00 IST: it keeps ticking, so waits still work.
class ShiftedDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(RealDate.now() + offset);
    else super(...(args as [string | number | Date]));
  }
  static override now() {
    return RealDate.now() + offset;
  }
}
globalThis.Date = ShiftedDate as DateConstructor;

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  // The demo data was made when the store loaded; make it again at the test time.
  resetMockDb();
});

afterEach(async () => {
  cleanup();
  server.resetHandlers();
  queryClient.clear();
  localStorage.clear();
  sessionStorage.clear();
  resetMockDb();
  useAuth.setState({ status: 'loading', accessToken: null, principal: null });
  await i18n.changeLanguage('en');
  localStorage.clear();
});

afterAll(() => server.close());

// Radix primitives use these browser APIs that jsdom does not implement.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= () => {};
// jsdom logs "not implemented" for scrolling the window.
window.scrollTo = () => {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};
window.matchMedia ??= (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }) as MediaQueryList;

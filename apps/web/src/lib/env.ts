/**
 * Mock API switch. On in development unless VITE_API_MOCKS=false; off in
 * production builds unless VITE_API_MOCKS=true (a UI-review demo build).
 */
export const MOCKS_ENABLED: boolean =
  import.meta.env.VITE_API_MOCKS === 'true' ||
  (import.meta.env.DEV && import.meta.env.VITE_API_MOCKS !== 'false');

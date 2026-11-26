/**
 * A page's code can go out of date under an open tab: after a deploy (the old
 * chunk is gone) or when the dev server re-bundles. Loading that page then fails
 * with "Failed to fetch dynamically imported module". Reloading once fetches the
 * current code; a second failure within a minute is a real error and is shown.
 */
const KEY = 'dms.staleReloadAt';
const STALE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i;

export function isStaleCode(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return STALE.test(message);
}

/** Reloads the page for fresh code, at most once a minute. True if it reloads. */
export function reloadForFreshCode(): boolean {
  const last = Number(sessionStorage.getItem(KEY) ?? 0);
  if (Date.now() - last < 60_000) return false;
  sessionStorage.setItem(KEY, String(Date.now()));
  window.location.reload();
  return true;
}

/** Vite's own signal that a preload failed in a built app. */
export function watchStaleCode(): void {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadForFreshCode()) event.preventDefault();
  });
}

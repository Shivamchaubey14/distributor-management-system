/**
 * Runs the opening splash that index.html paints before any code loads: the
 * truck intro from 5 s to 10 s (DEC-053), on the sign-in page only (opening
 * any other page, or the site while signed in, goes straight to the app). It leaves when the
 * intro has finished (or is skipped) AND the app has rendered, fading into
 * the app. If the video cannot play, stalls, or the browser has no MP4, the
 * logo shows instead until the app is ready, so a splash never blocks work.
 */
import { resources } from '@dms/i18n';

/** The part of the intro that plays, in seconds of the source video (5 s long). */
export const SPLASH_START_S = 5;
export const SPLASH_END_S = 10;
/** Longest the splash may wait on a stalled video before giving way. */
const MAX_STALL_MS = 4000;
/** Hard ceiling, whatever happens: the clip itself is 5 s. */
const MAX_TOTAL_MS = 12_000;
const FADE_MS = 500;

function labels() {
  let lang: 'en' | 'hi' = 'en';
  try {
    if (localStorage.getItem('dms.language') === 'hi') lang = 'hi';
  } catch {
    // Storage blocked: English.
  }
  document.documentElement.lang = lang;
  return resources[lang].common.splash;
}

declare global {
  interface Window {
    /** Set by index.html when the splash waits to know whether to play (path "/"). */
    __dmsStartSplash?: () => void;
  }
}

export type SplashMode = 'play' | 'decide' | 'off';

/** What index.html decided from the address: play now, decide after sign-in check, or not at all. */
export function splashMode(): SplashMode {
  const mode = document.getElementById('splash')?.getAttribute('data-mode');
  return mode === 'play' || mode === 'decide' ? mode : 'off';
}

/** Take the splash away without playing it (signed in, or not the sign-in page). */
export function dropSplash(): void {
  const el = document.getElementById('splash');
  const video = el?.querySelector('video');
  video?.pause();
  video?.removeAttribute('src');
  el?.remove();
}

/** Start the intro that was waiting (path "/", nobody signed in: they land on sign-in). */
export function startDeferredSplash(): void {
  window.__dmsStartSplash?.();
  document.getElementById('splash')?.setAttribute('data-mode', 'play');
}

export function runSplash(appReady: Promise<void>): void {
  const el = document.getElementById('splash');
  if (!el) return;
  const video = el.querySelector('video');
  const skip = el.querySelector<HTMLButtonElement>('.splash-skip');
  const root = document.getElementById('root');
  const text = labels();
  el.setAttribute('aria-label', text.label);
  if (skip) skip.textContent = text.skip;
  // Keep focus and screen readers off the app until the splash has gone.
  root?.setAttribute('inert', '');

  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const still = () => {
    el.classList.add('is-still');
    video?.pause();
    finish();
  };

  if (!video || !video.canPlayType('video/mp4')) {
    still();
  } else {
    // Media fragments (#t=5) start most browsers at 5 s; make sure of it.
    const toStart = () => {
      if (video.currentTime < SPLASH_START_S - 0.25) video.currentTime = SPLASH_START_S;
    };
    if (video.readyState >= 1) toStart();
    video.addEventListener('loadedmetadata', toStart, { once: true });
    // The video may already be playing by the time this code arrives.
    if (!video.paused && video.readyState >= 3) el.classList.add('is-ready');
    else video.addEventListener('playing', () => el.classList.add('is-ready'), { once: true });
    video.addEventListener('ended', () => finish(), { once: true });
    // The #t=5,10 fragment pauses at 10 s in most browsers; stop there in all of them.
    const atEnd = () => {
      if (video.currentTime >= SPLASH_END_S - 0.05) {
        video.pause();
        video.removeEventListener('timeupdate', atEnd);
        finish();
      }
    };
    video.addEventListener('timeupdate', atEnd);
    video.addEventListener('error', still, { once: true });
    // Autoplay refused: the logo instead of a frozen first frame.
    void video.play().catch(still);

    // A slow connection should not hold people at the gate.
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    video.addEventListener('waiting', () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => finish(), MAX_STALL_MS);
    });
    video.addEventListener('playing', () => clearTimeout(stallTimer));
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') finish();
  };
  skip?.addEventListener('click', () => finish());
  document.addEventListener('keydown', onKey);
  skip?.focus({ preventScroll: true });
  if (video && (video.ended || video.currentTime >= SPLASH_END_S - 0.05)) finish();
  const ceiling = setTimeout(() => finish(), MAX_TOTAL_MS);

  void Promise.all([finished, appReady]).then(() => {
    clearTimeout(ceiling);
    document.removeEventListener('keydown', onKey);
    root?.removeAttribute('inert');
    el.classList.add('is-out');
    setTimeout(() => {
      video?.pause();
      video?.removeAttribute('src');
      video?.load();
      el.remove();
    }, FADE_MS);
  });
}

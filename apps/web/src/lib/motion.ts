/**
 * Motion system (GSAP). One place for durations, easing, distances and
 * staggers, plus the hooks the app uses: page entrance, staggered reveals,
 * table rows, dialog entrance and number count-up.
 *
 * Rules every helper follows:
 * - Nothing is hidden before JavaScript runs: animations use `from` tweens
 *   started in a layout effect, so content is visible if GSAP never runs.
 * - Reduced motion (OS setting) and automated tests switch animation off;
 *   content then appears at once with nothing changed.
 * - Only transform and opacity are animated, and inline styles are cleared
 *   at the end so no animation leaves a transform behind.
 * - Every tween is scoped with useGSAP and reverted on unmount (safe under
 *   React Strict Mode's double effects).
 * - Animations never delay an action: clicks and navigation happen at once.
 */
import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { useRef, type RefObject } from 'react';

gsap.registerPlugin(useGSAP);

/** Durations in seconds: micro 150–250 ms, components 250–450 ms, screens 350–650 ms. */
export const DURATION = { micro: 0.18, component: 0.32, screen: 0.42, count: 0.7 } as const;
export const EASE = { out: 'power2.out', outStrong: 'power3.out', inOut: 'power2.inOut' } as const;
/** Small, calm movement: a few pixels, never a slide across the screen. */
export const DISTANCE = { page: 8, item: 10, row: 6 } as const;
export const STAGGER = { items: 0.045, rows: 0.025 } as const;
/** Never stagger more than this many elements: the rest appear with the last one. */
const MAX_STAGGERED = 12;

const REDUCED = '(prefers-reduced-motion: reduce)';

/** False under reduced motion, in tests, and where matchMedia is missing. */
export function motionAllowed(): boolean {
  if (import.meta.env.MODE === 'test') return false;
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return !window.matchMedia(REDUCED).matches;
}

/** Phones get shorter movement. */
const scaleForViewport = (px: number) =>
  typeof window !== 'undefined' && window.innerWidth < 640 ? Math.round(px * 0.6) : px;

function capped<T extends Element>(items: T[]) {
  return items.slice(0, MAX_STAGGERED);
}

/**
 * Page entrance for the routed content region. Runs when `key` changes (the
 * pathname), fades the region in with a small rise and staggers the page's
 * top-level sections. The previous page is already gone (React Router swaps
 * it synchronously), so nothing overlaps and nothing waits.
 */
export function usePageTransition(scope: RefObject<HTMLElement | null>, key: string) {
  useGSAP(
    () => {
      const root = scope.current;
      if (!root || !motionAllowed()) return;
      const page = root.firstElementChild;
      const sections = page ? capped(Array.from(page.children)) : [];
      const tl = gsap.timeline({ defaults: { ease: EASE.outStrong } });
      tl.from(root, {
        autoAlpha: 0,
        y: scaleForViewport(DISTANCE.page),
        duration: DURATION.screen,
        clearProps: 'opacity,visibility,transform',
      });
      if (sections.length > 1)
        tl.from(
          sections,
          {
            autoAlpha: 0,
            y: scaleForViewport(DISTANCE.item),
            duration: DURATION.component,
            stagger: STAGGER.items,
            clearProps: 'opacity,visibility,transform',
          },
          0.06,
        );
    },
    { scope, dependencies: [key], revertOnUpdate: true },
  );
}

/**
 * Staggered reveal of the children marked `data-reveal` inside `scope`, when
 * `ready` turns true (e.g. data has loaded) or `key` changes.
 */
export function useReveal(
  scope: RefObject<HTMLElement | null>,
  { ready = true, key }: { ready?: boolean; key?: unknown } = {},
) {
  useGSAP(
    () => {
      if (!ready || !scope.current || !motionAllowed()) return;
      const items = capped(Array.from(scope.current.querySelectorAll('[data-reveal]')));
      if (!items.length) return;
      gsap.from(items, {
        autoAlpha: 0,
        y: scaleForViewport(DISTANCE.item),
        duration: DURATION.component,
        ease: EASE.outStrong,
        stagger: STAGGER.items,
        clearProps: 'opacity,visibility,transform',
      });
    },
    { scope, dependencies: [ready, key], revertOnUpdate: true },
  );
}

/**
 * Table rows ease in when the rows change (load, filter, next page). Only the
 * first rows are staggered; large tables are not animated row by row.
 */
export function useRowsReveal(scope: RefObject<HTMLElement | null>, key: unknown) {
  useGSAP(
    () => {
      if (!scope.current || !motionAllowed()) return;
      const rows = capped(Array.from(scope.current.querySelectorAll('tbody > tr[data-row]')));
      if (!rows.length) return;
      gsap.from(rows, {
        autoAlpha: 0,
        y: DISTANCE.row,
        duration: DURATION.component,
        ease: EASE.out,
        stagger: STAGGER.rows,
        clearProps: 'opacity,visibility,transform',
      });
    },
    { scope, dependencies: [key], revertOnUpdate: true },
  );
}

/**
 * Dialog or drawer entrance: called from a ref callback when the panel mounts.
 * Exit is done in CSS (data-state=closed keyframes), which Radix waits for.
 */
export function animatePanelIn(el: HTMLElement | null, kind: 'dialog' | 'drawer' = 'dialog') {
  if (!el || !motionAllowed()) return;
  gsap.from(
    el,
    kind === 'drawer'
      ? {
          xPercent: -100,
          duration: DURATION.component,
          ease: EASE.outStrong,
          clearProps: 'transform',
        }
      : {
          autoAlpha: 0,
          y: 10,
          scale: 0.97,
          duration: DURATION.component,
          ease: EASE.outStrong,
          clearProps: 'opacity,visibility,transform',
        },
  );
}

/**
 * Counts a number from its previous value to `value`, writing the formatted
 * text straight into `target` (no re-render per frame). The final text is
 * always exactly `format(value)`, the real figure.
 */
export function useCountUp(
  target: RefObject<HTMLElement | null>,
  value: number,
  format: (n: number) => string,
  /** Changes when the formatting changes (e.g. the language), to redraw at once. */
  formatKey: string,
) {
  const previous = useRef<number | null>(null);
  const formatter = useRef(format);
  formatter.current = format;
  useGSAP(
    () => {
      const el = target.current;
      const from = previous.current;
      previous.current = value;
      if (!el) return;
      const format = formatter.current;
      el.textContent = format(value);
      // First paint shows the real value; only later changes count.
      if (from === null || from === value || !motionAllowed()) return;
      const counter = { n: from };
      const integer = Number.isInteger(value) && Number.isInteger(from);
      gsap.to(counter, {
        n: value,
        duration: DURATION.count,
        ease: EASE.out,
        onUpdate: () => {
          el.textContent = format(integer ? Math.round(counter.n) : counter.n);
        },
        onComplete: () => {
          el.textContent = format(value);
        },
      });
    },
    { dependencies: [value, formatKey] },
  );
}

/**
 * Ref callback for a grid of cards: staggers its children in once, when the
 * grid appears (i.e. when its data has loaded). A module-level function, so
 * React calls it only on mount and unmount, never on re-renders.
 */
export function staggerChildren(node: HTMLElement | null) {
  if (!node || !motionAllowed()) return;
  const items = capped(Array.from(node.children));
  if (!items.length) return;
  gsap.from(items, {
    autoAlpha: 0,
    y: scaleForViewport(DISTANCE.item),
    duration: DURATION.component,
    ease: EASE.outStrong,
    stagger: STAGGER.items,
    clearProps: 'opacity,visibility,transform',
  });
}

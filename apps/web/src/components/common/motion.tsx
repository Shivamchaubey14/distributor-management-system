import { useRef, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { formatNumber } from '@dms/i18n';
import { useLanguage } from '@/lib/i18n';
import { useCountUp, usePageTransition } from '@/lib/motion';
import { cn } from '@/lib/utils';

/**
 * The routed content region of a shell. Animates in when the path changes
 * (not on query-string changes such as filters or tabs), so the header and
 * sidebar stay still and only the page moves.
 */
export function RouteTransition({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const ref = useRef<HTMLDivElement>(null);
  usePageTransition(ref, pathname);
  return <div ref={ref}>{children}</div>;
}

/**
 * A number that counts from its previous value to the new one. The first
 * render shows the real figure, and the last frame always does.
 */
export function AnimatedNumber({ value, className }: { value: number; className?: string }) {
  const lang = useLanguage();
  const ref = useRef<HTMLSpanElement>(null);
  useCountUp(ref, value, (n) => formatNumber(n, lang), lang);
  return (
    <span ref={ref} className={cn('tabular', className)}>
      {formatNumber(value, lang)}
    </span>
  );
}

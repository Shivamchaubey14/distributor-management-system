import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

const SIZE = 224;
const C = SIZE / 2;
const R = C - 6;
const DAY = 24 * 60;
/** The hands move in 5-minute steps, the same as the quick choices. */
const STEP = 5;
/** Pointer further out than this (share of the radius) moves the minute hand. */
const MINUTE_RING = 0.6;

const parse = (v: string) => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const format = (total: number) => {
  const t = ((total % DAY) + DAY) % DAY;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
const at = (deg: number, r: number) => {
  const rad = (deg * Math.PI) / 180;
  return { x: C + r * Math.sin(rad), y: C - r * Math.cos(rad) };
};

type Hand = 'hour' | 'minute';

/**
 * A clock face whose hands are dragged to set a time ("HH:mm", 24-hour).
 * Drag near the rim for minutes and near the middle for hours; dragging the
 * minute hand past 12 moves the hour on. Each hand is also a slider for the
 * keyboard (arrow keys: 5 minutes, or 1 hour), and AM / PM switch halves.
 */
export function AnalogClockPicker({
  value,
  onChange,
  size = SIZE,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Width of the clock face in pixels; it scales down on narrow screens. */
  size?: number;
  className?: string;
}) {
  const { t } = useTranslation('ui');
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Hand | null>(null);
  const total = parse(value) ?? 0;
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  const pm = hours >= 12;
  const set = (next: number) => onChange(format(next));

  const minuteDeg = minutes * 6;
  const hourDeg = (hours % 12) * 30 + minutes * 0.5;

  /** Angle (0 at 12, clockwise) and distance of a pointer from the centre. */
  const locate = (e: PointerEvent) => {
    const box = svg.current!.getBoundingClientRect();
    const dx = ((e.clientX - box.left) / box.width) * SIZE - C;
    const dy = ((e.clientY - box.top) / box.height) * SIZE - C;
    return { deg: (Math.atan2(dx, -dy) * 180) / Math.PI + 360, dist: Math.hypot(dx, dy) / R };
  };

  const moveTo = (hand: Hand, deg: number, carry: boolean) => {
    if (hand === 'minute') {
      const m = (Math.round((deg % 360) / 6 / STEP) * STEP) % 60;
      let h = hours;
      // Dragging past 12 carries the hour forward or back; a tap that jumps there does not.
      if (carry && minutes >= 45 && m <= 15 && m !== minutes) h += 1;
      else if (carry && minutes <= 15 && m >= 45 && m !== minutes) h -= 1;
      set(h * 60 + m);
    } else {
      const h12 = Math.round((deg % 360) / 30) % 12;
      set(((pm ? 12 : 0) + h12) * 60 + minutes);
    }
  };

  const down = (e: PointerEvent<SVGSVGElement>) => {
    const { deg, dist } = locate(e);
    const hand: Hand = dist > MINUTE_RING ? 'minute' : 'hour';
    svg.current!.setPointerCapture(e.pointerId);
    setDrag(hand);
    moveTo(hand, deg, false);
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    if (drag) moveTo(drag, locate(e).deg, true);
  };
  const up = () => setDrag(null);

  const keys = (hand: Hand) => (e: KeyboardEvent) => {
    const step = hand === 'minute' ? STEP : 60;
    const by = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step }[
      e.key as 'ArrowUp'
    ];
    if (by === undefined) return;
    e.preventDefault();
    // Minutes snap to the 5-minute grid first.
    set(
      hand === 'minute' && minutes % STEP
        ? total - (minutes % STEP) + (by > 0 ? STEP : 0)
        : total + by,
    );
  };

  const hand = (which: Hand) => {
    const deg = which === 'minute' ? minuteDeg : hourDeg;
    const len = which === 'minute' ? R * 0.78 : R * 0.5;
    const tip = at(0, len);
    return (
      <g
        role="slider"
        tabIndex={0}
        aria-label={t(which === 'minute' ? 'clock.minuteHand' : 'clock.hourHand')}
        aria-valuemin={0}
        aria-valuemax={which === 'minute' ? 59 : 23}
        aria-valuenow={which === 'minute' ? minutes : hours}
        aria-valuetext={value}
        onKeyDown={keys(which)}
        className={cn(
          'cursor-grab outline-none focus-visible:[&>line]:stroke-[7]',
          // Glide between times, but follow the pointer exactly while dragging.
          drag
            ? 'cursor-grabbing'
            : 'motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out',
        )}
        style={{ transform: `rotate(${deg}deg)`, transformOrigin: `${C}px ${C}px` }}
      >
        <line
          x1={C}
          y1={C + (which === 'minute' ? 14 : 10)}
          x2={tip.x}
          y2={tip.y}
          stroke="currentColor"
          strokeWidth={which === 'minute' ? 4 : 6}
          strokeLinecap="round"
          className={which === 'minute' ? 'text-primary' : 'text-text'}
        />
        {which === 'minute' ? (
          <circle
            cx={tip.x}
            cy={tip.y}
            r={9}
            className="fill-primary/20 text-primary"
            stroke="currentColor"
            strokeWidth={2}
          />
        ) : null}
      </g>
    );
  };

  return (
    <div className={cn('flex flex-col items-center gap-3', className)}>
      <svg
        ref={svg}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        width={size}
        height={size}
        className="max-w-full touch-none select-none"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        aria-label={t('clock.label', { time: value })}
        role="group"
      >
        <circle
          cx={C}
          cy={C}
          r={R}
          className="fill-surface text-border"
          stroke="currentColor"
          strokeWidth={2}
        />
        <circle cx={C} cy={C} r={R - 10} className="fill-primary-tint" />
        {Array.from({ length: 60 }, (_, i) => {
          const major = i % 5 === 0;
          const a = at(i * 6, R - 4);
          const b = at(i * 6, R - (major ? 14 : 9));
          return (
            <line
              key={i}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke="currentColor"
              strokeWidth={major ? 2.5 : 1}
              strokeLinecap="round"
              className={major ? 'text-text-secondary' : 'text-border-strong'}
            />
          );
        })}
        {Array.from({ length: 12 }, (_, i) => {
          const n = i === 0 ? 12 : i;
          const p = at(i * 30, R - 30);
          const current = hours % 12 === i;
          return (
            <text
              key={n}
              x={p.x}
              y={p.y}
              textAnchor="middle"
              dominantBaseline="central"
              className={cn(
                'pointer-events-none font-display text-[15px] tabular',
                current ? 'fill-primary font-bold' : 'fill-text-secondary font-semibold',
              )}
            >
              {n}
            </text>
          );
        })}
        {hand('hour')}
        {hand('minute')}
        <circle cx={C} cy={C} r={7} className="fill-primary" />
        <circle cx={C} cy={C} r={2.5} className="fill-surface" />
      </svg>
      <div className="flex items-center gap-3">
        <span
          className="font-display text-[1.75rem] font-bold leading-none tabular text-text"
          aria-hidden
        >
          {String(hours % 12 || 12).padStart(2, '0')}:{String(minutes).padStart(2, '0')}
        </span>
        <div
          className="inline-flex rounded-md border border-border p-0.5"
          role="group"
          aria-label={t('clock.half')}
        >
          {(['AM', 'PM'] as const).map((half) => {
            const active = (half === 'PM') === pm;
            return (
              <button
                key={half}
                type="button"
                aria-pressed={active}
                onClick={() => !active && set(total + (half === 'PM' ? 720 : -720))}
                className={cn(
                  'rounded-sm px-2.5 py-1 text-caption font-bold transition-colors',
                  active
                    ? 'bg-primary text-text-on-primary'
                    : 'text-text-muted hover:bg-surface-hover',
                )}
              >
                {t(`clock.${half}`)}
              </button>
            );
          })}
        </div>
      </div>
      <p className="text-caption text-text-muted">{t('clock.hint')}</p>
    </div>
  );
}

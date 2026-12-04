import { useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { TbEraser as Eraser } from 'react-icons/tb';
import { SIGNATURE_BOX } from '@dms/contracts';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const W = SIGNATURE_BOX.width;
const H = SIGNATURE_BOX.height;
/** Points closer than this (in box units) add nothing but size. */
const STEP = 2.5;
const fmt = (n: number) => String(Math.round(Math.min(Math.max(n, 0), 10_000) * 10) / 10);

/** Strokes as SVG path data, "M x y L x y …" per stroke, as the phone's pad makes it (DEC-072). */
export function strokesToPath(strokes: [number, number][][]) {
  return strokes
    .filter((s) => s.length > 0)
    .map((s) =>
      s
        .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${fmt(x)} ${fmt(y)}`)
        // A tap is a dot: a stroke of one point is drawn as a tiny line.
        .concat(s.length === 1 ? [`L${fmt(s[0]![0] + 0.5)} ${fmt(s[0]![1])}`] : [])
        .join(' '),
    )
    .join(' ');
}

/**
 * DEC-075: a signature box for the web (mouse, pen or finger), 3 : 1 as on the
 * printed line. The signature is SVG path data in a 600 x 200 box, the same as
 * the phone's, so it prints sharp on the PDF. `value` is the saved path (shown
 * until the box is cleared); `onChange` gets the new path, or null when cleared.
 */
export function SignaturePad({
  value,
  onChange,
  label,
  className,
  id,
  'aria-describedby': describedBy,
}: {
  value: string | null;
  onChange: (path: string | null) => void;
  label: string;
  className?: string;
  /** Set by FormField, so its label and helper text belong to the box. */
  id?: string;
  'aria-describedby'?: string;
}) {
  const { t } = useTranslation('common');
  const [strokes, setStrokes] = useState<[number, number][][]>([]);
  const drawing = useRef(false);
  const box = useRef<SVGSVGElement>(null);

  const point = (e: PointerEvent<SVGSVGElement>): [number, number] => {
    const r = box.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };
  const down = (e: PointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    // Drawing over a saved signature starts afresh.
    setStrokes((s) => [...(strokes.length || !value ? s : []), [point(e)]]);
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    if (!drawing.current) return;
    const p = point(e);
    setStrokes((s) => {
      const last = s[s.length - 1]!;
      const [x, y] = last[last.length - 1]!;
      if (Math.hypot(p[0] - x, p[1] - y) < STEP) return s;
      return [...s.slice(0, -1), [...last, p]];
    });
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    setStrokes((s) => {
      const path = strokesToPath(s);
      onChange(path.length >= 8 ? path : null);
      return s;
    });
  };
  const shown = strokes.length ? strokesToPath(strokes) : value;

  return (
    <div className={cn('space-y-1.5', className)}>
      <svg
        ref={box}
        id={id}
        aria-describedby={describedBy}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={label}
        className="block aspect-[3/1] w-full max-w-md cursor-crosshair touch-none rounded-md border border-dashed border-border-strong bg-surface"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <line
          x1={30}
          x2={W - 30}
          y1={H - 40}
          y2={H - 40}
          className="stroke-border"
          strokeWidth={2}
        />
        {shown ? (
          <path
            d={shown}
            fill="none"
            stroke="currentColor"
            strokeWidth={5}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-info-text"
          />
        ) : null}
      </svg>
      <div className="flex max-w-md items-center justify-between gap-2">
        <p className="text-caption text-text-muted">{t('signature.hint')}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!shown}
          onClick={() => {
            setStrokes([]);
            onChange(null);
          }}
        >
          <Eraser className="size-4" aria-hidden />
          {t('signature.clear')}
        </Button>
      </div>
    </div>
  );
}

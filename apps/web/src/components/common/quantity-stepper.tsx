import { TbMinus as Minus, TbPlus as Plus } from 'react-icons/tb';
import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { checkQuantity, stepQuantity, type QuantityRule } from '@dms/domain';
import { translateValidation } from '@dms/i18n';
import { cn } from '@/lib/utils';

export interface QuantityStepperProps {
  value: number;
  onChange: (value: number) => void;
  rule: QuantityRule;
  /** Product name, used in accessible labels. */
  name: string;
  disabled?: boolean;
  size?: 'md' | 'lg';
  className?: string;
  /** Accessible labels when the value is not the whole quantity (e.g. crates). */
  labels?: { increase: string; decrease: string; quantity: string };
}

const HOLD_DELAY_MS = 400;
const HOLD_INTERVAL_MS = 90;

/**
 * − [ 20 ] + with tap-to-type entry. Steps follow the product's order
 * multiple; stepping below the minimum returns 0 (removes the line). Typed
 * values that break the rules are kept and explained, not silently changed.
 */
export function QuantityStepper({
  value,
  onChange,
  rule,
  name,
  disabled,
  size = 'md',
  className,
  labels,
}: QuantityStepperProps) {
  const { t, i18n } = useTranslation('ui');
  const [draft, setDraft] = useState<string | null>(null);
  const hintId = useId();
  const valueRef = useRef(value);
  valueRef.current = value;
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdInterval = useRef<ReturnType<typeof setInterval> | null>(null);

  const violation = value > 0 ? checkQuantity(value, rule) : null;
  const hint = violation
    ? translateValidation(
        i18n,
        violation.code,
        'params' in violation ? violation.params : undefined,
      )
    : null;

  const stopHold = () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    if (holdInterval.current) clearInterval(holdInterval.current);
    holdTimer.current = null;
    holdInterval.current = null;
  };
  useEffect(() => stopHold, []);

  const step = (direction: 1 | -1) => {
    onChange(stepQuantity(valueRef.current, direction, rule));
  };

  const startHold = (direction: 1 | -1) => (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    step(direction);
    holdTimer.current = setTimeout(() => {
      holdInterval.current = setInterval(() => step(direction), HOLD_INTERVAL_MS);
    }, HOLD_DELAY_MS);
  };

  const commitDraft = () => {
    if (draft === null) return;
    const digits = draft.replace(/\D/g, '');
    onChange(digits === '' ? 0 : Math.min(Number(digits), 100_000));
    setDraft(null);
  };

  const buttonClass = cn(
    'flex shrink-0 items-center justify-center rounded-full border transition-colors disabled:opacity-40',
    size === 'lg' ? 'size-12' : 'size-10',
  );

  return (
    <div className={cn('inline-flex flex-col items-end gap-1', className)}>
      <div className="inline-flex items-center gap-1.5">
        <button
          type="button"
          className={cn(
            buttonClass,
            'border-border-input bg-surface text-primary-text hover:bg-primary-soft',
          )}
          aria-label={labels?.decrease ?? t('stepper.decrease', { name })}
          disabled={disabled || value <= 0}
          onPointerDown={startHold(-1)}
          onPointerUp={stopHold}
          onPointerLeave={stopHold}
          // Keyboard and assistive-tech activation arrive as clicks with detail 0.
          onClick={(e) => e.detail === 0 && step(-1)}
        >
          <Minus className="size-4" />
        </button>
        <input
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          aria-label={labels?.quantity ?? t('stepper.quantity', { name })}
          aria-invalid={violation ? true : undefined}
          aria-describedby={hint ? hintId : undefined}
          disabled={disabled}
          value={draft ?? String(value)}
          onFocus={(e) => {
            setDraft(String(value));
            e.currentTarget.select();
          }}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 6))}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              // Step from what is typed so far, and keep the field showing the result.
              const typed = draft === null ? value : Number(draft.replace(/\D/g, '') || 0);
              const next = stepQuantity(typed, e.key === 'ArrowUp' ? 1 : -1, rule);
              onChange(next);
              setDraft(String(next));
            }
          }}
          className={cn(
            'h-10 w-14 rounded-sm border bg-surface text-center text-base font-semibold tabular text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25',
            size === 'lg' && 'h-12 w-16',
            violation ? 'border-danger-text' : 'border-border-input',
          )}
        />
        <button
          type="button"
          className={cn(
            buttonClass,
            'border-primary bg-primary text-text-on-primary hover:bg-primary-hover',
          )}
          aria-label={labels?.increase ?? t('stepper.increase', { name })}
          disabled={disabled}
          onPointerDown={startHold(1)}
          onPointerUp={stopHold}
          onPointerLeave={stopHold}
          // Keyboard and assistive-tech activation arrive as clicks with detail 0.
          onClick={(e) => e.detail === 0 && step(1)}
        >
          <Plus className="size-4" />
        </button>
      </div>
      {hint ? (
        <p id={hintId} role="alert" className="text-caption text-danger-text">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

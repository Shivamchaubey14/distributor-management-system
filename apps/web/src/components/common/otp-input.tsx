import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

export interface OtpInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Called once all digits are entered. */
  onComplete?: (value: string) => void;
  length?: number;
  invalid?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  describedBy?: string;
}

/**
 * One box per digit. Typing moves forward, backspace moves back, and pasting
 * or browser/SMS autofill (autocomplete="one-time-code") fills every box.
 */
export function OtpInput({
  value,
  onChange,
  onComplete,
  length = 6,
  invalid,
  disabled,
  autoFocus,
  describedBy,
}: OtpInputProps) {
  const { t } = useTranslation('auth');
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? '');

  useEffect(() => {
    if (autoFocus) refs.current[0]?.focus();
  }, [autoFocus]);

  const commit = (next: string) => {
    const clean = next.replace(/\D/g, '').slice(0, length);
    onChange(clean);
    if (clean.length === length) onComplete?.(clean);
    return clean;
  };

  const setDigit = (index: number, raw: string) => {
    const incoming = raw.replace(/\D/g, '');
    if (incoming.length > 1) {
      // Autofill or paste into one box: spread across all boxes.
      const clean = commit(incoming);
      refs.current[Math.min(clean.length, length - 1)]?.focus();
      return;
    }
    const chars = digits.slice();
    chars[index] = incoming;
    const joined = chars.join('');
    commit(joined);
    if (incoming && index < length - 1) refs.current[index + 1]?.focus();
  };

  const onKeyDown = (index: number) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace' && !digits[index] && index > 0) {
      event.preventDefault();
      const chars = digits.slice();
      chars[index - 1] = '';
      commit(chars.join(''));
      refs.current[index - 1]?.focus();
    }
    if (event.key === 'ArrowLeft' && index > 0) refs.current[index - 1]?.focus();
    if (event.key === 'ArrowRight' && index < length - 1) refs.current[index + 1]?.focus();
  };

  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    const clean = commit(event.clipboardData.getData('text'));
    refs.current[Math.min(clean.length, length - 1)]?.focus();
  };

  return (
    <div className="flex justify-between gap-2" role="group" aria-label={t('otp.groupLabel')}>
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            refs.current[index] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          maxLength={index === 0 ? length : 1}
          value={digit}
          disabled={disabled}
          aria-label={t('otp.digitLabel', { index: index + 1, length })}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onChange={(e) => setDigit(index, e.target.value)}
          onKeyDown={onKeyDown(index)}
          onPaste={onPaste}
          onFocus={(e) => e.currentTarget.select()}
          className={cn(
            'h-14 w-12 rounded-md border bg-surface text-center text-title tabular text-text transition-colors focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 disabled:bg-surface-muted sm:w-13',
            invalid ? 'border-danger-text' : 'border-border-input',
          )}
        />
      ))}
    </div>
  );
}

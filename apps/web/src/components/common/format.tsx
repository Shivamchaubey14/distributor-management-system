import {
  formatBusinessDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  formatTime,
} from '@dms/i18n';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** Renders a wire money string ("1080.00") as ₹1,080.00 in the current language. */
export function Money({
  value,
  compact,
  className,
}: {
  value: string;
  compact?: boolean;
  className?: string;
}) {
  const lang = useLanguage();
  return <span className={cn('tabular', className)}>{formatMoney(value, lang, { compact })}</span>;
}

export function NumberText({ value, className }: { value: number; className?: string }) {
  const lang = useLanguage();
  return <span className={cn('tabular', className)}>{formatNumber(value, lang)}</span>;
}

/** Business date ("2025-09-01") as "01 Sep 2025". */
export function DateText({
  value,
  style = 'short',
  className,
}: {
  value: string;
  style?: 'short' | 'long';
  className?: string;
}) {
  const lang = useLanguage();
  return (
    <time dateTime={value} className={className}>
      {formatBusinessDate(value, lang, style)}
    </time>
  );
}

/** Timestamp in IST, as time only or date and time. */
export function TimeText({
  value,
  withDate,
  className,
}: {
  value: string;
  withDate?: boolean;
  className?: string;
}) {
  const lang = useLanguage();
  return (
    <time dateTime={value} className={className}>
      {withDate ? formatDateTime(value, lang) : formatTime(value, lang)}
    </time>
  );
}

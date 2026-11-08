import { TbMoon as Moon, TbSunrise as Sunrise } from 'react-icons/tb';
import type { IconType } from 'react-icons';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { CycleSlotState } from '@dms/domain';
import { formatBusinessDate, formatCountdown, localized } from '@dms/i18n';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/primitives';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { Money } from './format';
import { AnimatedNumber } from './motion';
import { OrderStatusBadge } from './status-badge';

export interface StatCardProps {
  label: string;
  value: number | ReactNode;
  icon?: IconType;
  tone?: 'neutral' | 'success' | 'danger' | 'warning' | 'info';
  /** Makes the card a filter toggle (e.g. retailer status tiles). */
  onSelect?: () => void;
  selected?: boolean;
  className?: string;
}

/** Solid icon chip per tone; icons are decorative, the label carries the meaning. */
const iconTone: Record<NonNullable<StatCardProps['tone']>, string> = {
  neutral: 'bg-surface-muted text-text-muted ring-1 ring-border',
  info: 'bg-primary-tint text-primary',
  success: 'bg-success-soft text-success-text',
  warning: 'bg-warning-soft text-warning-text',
  danger: 'bg-danger-soft text-danger',
};

/** Card wash and an even, lightly tinted border per tone (no heavy edges). */
const cardTone: Record<NonNullable<StatCardProps['tone']>, string> = {
  neutral: 'from-surface-muted border-border',
  info: 'from-primary-tint border-border',
  success: 'from-success-soft border-success-border',
  warning: 'from-warning-soft border-warning-border',
  danger: 'from-danger-soft border-danger-border',
};

export function StatCard({
  label,
  value,
  icon: Icon,
  tone = 'info',
  onSelect,
  selected,
  className,
}: StatCardProps) {
  const body = (
    <>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-label text-text-neutral">{label}</span>
        <span className="text-title text-text tabular">
          {typeof value === 'number' ? <AnimatedNumber value={value} /> : value}
        </span>
      </div>
      {Icon ? (
        <span
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-xl',
            iconTone[tone],
          )}
        >
          <Icon className="size-5" aria-hidden />
        </span>
      ) : null}
    </>
  );
  const base = cn(
    'flex items-center justify-between gap-3 rounded-lg border bg-gradient-to-br to-surface p-4 text-left shadow-sm',
    cardTone[tone],
    selected && 'border-primary ring-2 ring-primary/20',
    className,
  );
  if (onSelect) {
    return (
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className={cn(base, 'transition-shadow hover:shadow-sm')}
      >
        {body}
      </button>
    );
  }
  return <div className={base}>{body}</div>;
}

export interface CycleCardProps {
  cycleCode: string;
  nameEn: string;
  nameHi: string | null;
  deliveryDate: string | null;
  cutoffAt: string | null;
  /** When ordering opens for this delivery (DEC-057); before it, placing waits. */
  opensAt?: string | null;
  state: CycleSlotState;
  submitted: number;
  expected: number;
  orderValue: string | null;
  now: Date;
  onAction?: () => void;
  /**
   * The only active cycle: on wider screens the card spans the row and lays
   * out side by side (cycle, value, action) instead of stacking.
   */
  wide?: boolean;
  /**
   * DEC-061: the order is submitted but not paid, so it is not placed yet. The
   * card says "Payment pending" and its button pays (onPay) instead of opening it.
   */
  awaitingPayment?: boolean;
  onPay?: () => void;
}

/** Dashboard card for one delivery cycle (AM sunrise, PM evening). */
export function CycleCard(props: CycleCardProps) {
  const { t } = useTranslation(['ui', 'common']);
  const lang = useLanguage();
  const Icon = props.cycleCode === 'PM' ? Moon : Sunrise;
  const notYetOpen = !!props.opensAt && props.now.getTime() < Date.parse(props.opensAt);
  const countdown =
    props.cutoffAt && !notYetOpen ? formatCountdown(props.cutoffAt, props.now, lang) : null;
  const awaiting = !!props.awaitingPayment;
  const placed = props.state !== 'NOT_PLACED' && props.state !== 'DRAFT' && !awaiting;
  const evening = props.cycleCode === 'PM';
  const wide = props.wide;

  return (
    // Morning reads warm, evening cool; a soft wash and an even tinted border, no dark edge.
    <Card
      className={cn(
        'flex flex-col gap-4 bg-gradient-to-br to-surface to-70% p-4 shadow-sm',
        evening ? 'border-info/25 from-info-soft/70' : 'border-orange/30 from-orange-soft',
        wide && 'md:flex-row md:items-center md:gap-8 md:px-6 md:py-5 md:to-50%',
      )}
    >
      <div
        className={cn(
          'flex items-start justify-between gap-3',
          wide && 'md:flex-1 md:items-center',
        )}
      >
        <div className="flex items-center gap-3">
          <span
            className={cn(
              'flex size-11 items-center justify-center rounded-xl',
              evening
                ? 'bg-surface text-info ring-1 ring-info/25'
                : 'bg-surface text-orange ring-1 ring-orange/30',
            )}
          >
            <Icon className="size-5" aria-hidden />
          </span>
          <div>
            <p className="text-subheading text-text">
              {localized(props.nameEn, props.nameHi, lang)}
            </p>
            {props.deliveryDate ? (
              <p className="text-caption text-text-muted">
                {t('cycleCard.deliveryOn', { date: formatBusinessDate(props.deliveryDate, lang) })}
              </p>
            ) : null}
          </div>
        </div>
        {awaiting ? (
          <Badge tone="danger">{t('cycleCard.paymentPending')}</Badge>
        ) : (
          <OrderStatusBadge status={props.state} />
        )}
      </div>

      <div
        className={cn(
          'flex items-end justify-between gap-3',
          wide && 'md:flex-1 md:border-l md:border-border md:pl-8',
        )}
      >
        <div>
          <p className="text-display text-text tabular">
            {props.orderValue ? <Money value={props.orderValue} /> : '—'}
          </p>
          <p className="text-caption text-text-muted">
            {t('cycleCard.submittedOfExpected', {
              submitted: props.submitted,
              expected: props.expected,
            })}
          </p>
        </div>
        <p className={cn('text-label', countdown ? 'text-warning-text' : 'text-text-muted')}>
          {countdown
            ? t('common:time.cutoffIn', { duration: countdown })
            : notYetOpen && props.opensAt
              ? t('common:time.opensIn', {
                  duration: formatCountdown(props.opensAt, props.now, lang) ?? '',
                })
              : t('common:time.cutoffPassed')}
        </p>
      </div>

      {awaiting && (props.onPay ?? props.onAction) ? (
        <Button
          className={cn(wide && 'md:w-56 md:shrink-0')}
          onClick={props.onPay ?? props.onAction}
        >
          {t('cycleCard.payToPlace')}
        </Button>
      ) : props.onAction ? (
        <Button
          variant={placed ? 'outline' : 'primary'}
          className={cn(wide && 'md:w-56 md:shrink-0')}
          onClick={props.onAction}
          disabled={!placed && !countdown}
        >
          {placed ? t('cycleCard.viewOrder') : t('cycleCard.placeOrder')}
        </Button>
      ) : null}
    </Card>
  );
}

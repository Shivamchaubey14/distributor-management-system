import { useTranslation } from 'react-i18next';
import { checkQuantity, joinCrates, splitCrates, type QuantityRule } from '@dms/domain';
import { translateValidation } from '@dms/i18n';
import { cn } from '@/lib/utils';
import { QuantityStepper } from './quantity-stepper';

const ONE: QuantityRule = { minOrderQty: 1, orderMultiple: 1 };

/**
 * Quantity as whole crates plus loose pieces (D-12: a milk crate holds 28
 * half-litre or 24 one-litre pouches). The value is always the total in
 * pieces; extra pieces roll over into crates.
 */
export function CrateQuantityInput({
  value,
  onChange,
  unitsPerCrate,
  rule,
  name,
  className,
}: {
  value: number;
  onChange: (value: number) => void;
  unitsPerCrate: number;
  rule: QuantityRule;
  name: string;
  className?: string;
}) {
  const { t, i18n } = useTranslation('ui');
  const { crates, pieces } = splitCrates(value, unitsPerCrate);
  const violation = value > 0 ? checkQuantity(value, rule) : null;

  return (
    <div className={cn('inline-flex flex-col items-end gap-1', className)}>
      <div className="flex flex-wrap items-end justify-end gap-3">
        {/* The crate sits in the row, left of the crate stepper, at a readable size. */}
        <img
          src="/brand/crates/crate-photo.png"
          alt=""
          className="h-10 w-16 shrink-0 object-contain"
          aria-hidden
        />
        <div className="flex flex-col items-center gap-1">
          <span className="text-caption font-semibold text-text-muted">
            {t('crateQty.crates', { n: unitsPerCrate })}
          </span>
          <QuantityStepper
            value={crates}
            onChange={(c) => onChange(joinCrates(c, pieces, unitsPerCrate))}
            rule={ONE}
            name={name}
            labels={{
              increase: t('crateQty.moreCrates', { name }),
              decrease: t('crateQty.fewerCrates', { name }),
              quantity: t('crateQty.cratesOf', { name }),
            }}
          />
        </div>
        <div className="flex flex-col items-center gap-1">
          <span className="text-caption font-semibold text-text-muted">{t('crateQty.pieces')}</span>
          <QuantityStepper
            value={pieces}
            onChange={(p) => onChange(joinCrates(crates, p, unitsPerCrate))}
            rule={ONE}
            name={name}
            labels={{
              increase: t('crateQty.morePieces', { name }),
              decrease: t('crateQty.fewerPieces', { name }),
              quantity: t('crateQty.piecesOf', { name }),
            }}
          />
        </div>
      </div>
      <p
        className={cn('text-caption tabular', violation ? 'text-danger-text' : 'text-primary-text')}
        role={violation ? 'alert' : undefined}
        aria-live="polite"
      >
        {violation
          ? translateValidation(
              i18n,
              violation.code,
              'params' in violation ? violation.params : undefined,
            )
          : t('crateQty.total', { count: value })}
      </p>
    </div>
  );
}

/** "2 crates + 5 pcs" for a quantity, or just the number when not sold by the crate. */
export function useCrateText() {
  const { t } = useTranslation('ui');
  return (quantity: number, unitsPerCrate: number | null) => {
    if (!unitsPerCrate) return null;
    const { crates, pieces } = splitCrates(quantity, unitsPerCrate);
    const parts = [];
    if (crates) parts.push(t('crateQty.crateCount', { count: crates }));
    if (pieces || !crates) parts.push(t('crateQty.pieceCount', { count: pieces }));
    return parts.join(' + ');
  };
}

import {
  TbBottle as Bottle,
  TbBowlSpoon as Bowl,
  TbCheese as Cheese,
  TbCup as Cup,
  TbGlassFull as Glass,
  TbMilk as Milk,
  TbShoppingBag as ShoppingBag,
  TbShoppingCartPlus as CartPlus,
} from 'react-icons/tb';
import type { IconType } from 'react-icons';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { stepQuantity, type QuantityRule } from '@dms/domain';
import { formatMoney, localized } from '@dms/i18n';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/primitives';
import { useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { Money } from './format';
import { CrateQuantityInput } from './crate-quantity';
import { QuantityStepper } from './quantity-stepper';

export interface ProductRowProps {
  nameEn: string;
  nameHi: string | null;
  packLabel: string;
  packLabelHi?: string | null;
  price: string;
  mrp?: string | null;
  imageUrl?: string | null;
  rule: QuantityRule;
  isAvailable: boolean;
  unavailableReason?: string | null;
  quantity: number;
  onQuantityChange: (quantity: number) => void;
  /** Pieces per crate; when set, the quantity is entered as crates and loose pieces. */
  unitsPerCrate?: number | null;
  /** Category icon key (milk, curd, paneer, ghee, beverage, flavoured, yoghurt) for the picture when there is no photo. */
  iconKey?: string | null;
}

/** Picture per category until the dairy uploads its own product photos. */
const CATEGORY_ART: Record<string, { icon: IconType; className: string }> = {
  milk: { icon: Milk, className: 'bg-info-soft text-info' },
  curd: { icon: Bowl, className: 'bg-accent-soft text-warning' },
  paneer: { icon: Cheese, className: 'bg-orange-soft text-orange' },
  ghee: { icon: Bottle, className: 'bg-accent-soft text-warning-text' },
  beverage: { icon: Glass, className: 'bg-primary-soft text-brand-hover' },
  flavoured: { icon: Bottle, className: 'bg-orange-soft text-orange' },
  yoghurt: { icon: Cup, className: 'bg-info-soft text-info' },
};

/**
 * The product's picture tile: its photo fitted on white, or its category's
 * picture until a photo is uploaded. Same tile in the catalogue, cart and review.
 */
export function ProductPicture({
  imageUrl,
  iconKey,
  size = 'md',
}: {
  imageUrl?: string | null;
  iconKey?: string | null;
  size?: 'sm' | 'md';
}) {
  const art = iconKey ? CATEGORY_ART[iconKey] : undefined;
  const ArtIcon = art?.icon ?? Milk;
  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-md',
        size === 'sm' ? 'size-11' : 'size-16',
        imageUrl
          ? 'bg-surface ring-1 ring-border'
          : (art?.className ?? 'bg-primary-soft text-primary-accent'),
      )}
    >
      {imageUrl ? (
        <img src={imageUrl} alt="" loading="lazy" className="size-full object-contain" />
      ) : (
        <ArtIcon className={size === 'sm' ? 'size-6' : 'size-8'} strokeWidth={1.5} aria-hidden />
      )}
    </div>
  );
}

/** "Toned Milk 500 ML": the name with the pack size, for labels that must tell packs apart. */
export function withPack(name: string, pack: string): string {
  const size = pack.split(' · ')[0]?.trim();
  return size ? `${name} ${size}` : name;
}

/** A catalogue line: image, name, pack, price, then Add to cart or the quantity stepper. */
export function ProductRow(props: ProductRowProps) {
  const { t } = useTranslation('ui');
  const lang = useLanguage();
  const name = localized(props.nameEn, props.nameHi, lang);
  const pack = localized(props.packLabel, props.packLabelHi, lang);
  // Several packs share a name (Toned Milk 6 L, 1 L, 500 ML): labels carry the size.
  const label = withPack(name, pack);
  const perCrate = props.unitsPerCrate ?? null;

  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-4 border-b border-border px-4 py-3 last:border-0 sm:flex-nowrap',
        !props.isAvailable && 'opacity-60',
      )}
    >
      <ProductPicture imageUrl={props.imageUrl} iconKey={props.iconKey} />
      <div className="min-w-0 flex-1">
        <p className="text-subheading text-text">{name}</p>
        <p className="text-caption text-text-muted">{pack}</p>
        <div className="mt-1 flex flex-wrap items-baseline gap-2">
          <Money value={props.price} className="text-sm font-semibold text-primary-text" />
          {props.mrp ? (
            <span className="whitespace-nowrap text-caption text-text-muted">
              {t('product.mrp', { amount: formatMoney(props.mrp, lang) })}
            </span>
          ) : null}
          {perCrate ? <Badge tone="info">{t('product.perCrate', { n: perCrate })}</Badge> : null}
          {props.rule.orderMultiple > 1 ? (
            <Badge tone="neutral">
              {t('product.multipleOf', { multiple: props.rule.orderMultiple })}
            </Badge>
          ) : null}
        </div>
      </div>
      <div className="ml-auto">
        {props.isAvailable && props.quantity === 0 ? (
          <Button
            variant="outline"
            className="border-primary/40 text-primary-text hover:bg-primary-soft"
            aria-label={t('product.addLabel', { name: label })}
            // By the crate: one full crate to start with; otherwise the first valid quantity.
            onClick={() =>
              props.onQuantityChange(perCrate ? perCrate : stepQuantity(0, 1, props.rule))
            }
          >
            <CartPlus aria-hidden />
            {t('product.add')}
          </Button>
        ) : props.isAvailable && perCrate ? (
          <CrateQuantityInput
            value={props.quantity}
            onChange={props.onQuantityChange}
            unitsPerCrate={perCrate}
            rule={props.rule}
            name={label}
          />
        ) : props.isAvailable ? (
          <QuantityStepper
            value={props.quantity}
            onChange={props.onQuantityChange}
            rule={props.rule}
            name={label}
          />
        ) : (
          <Badge tone="warning">{props.unavailableReason ?? t('product.unavailable')}</Badge>
        )}
      </div>
    </div>
  );
}

/** Sticky bottom bar with line count and order value; appears once the cart has lines. */
export function CartBar({
  lineCount,
  total,
  onOpen,
  className,
}: {
  lineCount: number;
  total: string;
  onOpen: () => void;
  className?: string;
}) {
  const { t } = useTranslation('ui');
  return (
    <AnimatePresence>
      {lineCount > 0 ? (
        <motion.div
          initial={{ y: 24, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 24, opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
          className={cn('sticky bottom-4 z-10', className)}
        >
          <button
            type="button"
            onClick={onOpen}
            className="flex h-14 w-full items-center justify-between gap-3 rounded-md bg-primary px-5 text-text-on-primary shadow-md transition-colors hover:bg-primary-hover"
          >
            <span className="flex items-center gap-2 font-semibold">
              <ShoppingBag className="size-5" aria-hidden />
              <motion.span key={lineCount} initial={{ scale: 1.15 }} animate={{ scale: 1 }}>
                {t('cart.summary', { count: lineCount })}
              </motion.span>
            </span>
            <span className="font-semibold">
              <Money value={total} />
            </span>
          </button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

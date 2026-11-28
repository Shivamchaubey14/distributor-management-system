/**
 * Quantity controls for ordering, as the web (CrateQuantityInput,
 * QuantityStepper) but sized for thumbs: round 44 dp buttons, the value
 * between them. Products sold by the crate take crates and loose pieces
 * (D-12); the value is always the total in pieces.
 */
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, View } from 'react-native';
import { joinCrates, splitCrates } from '@dms/domain';
import { Text } from '@/components/ui';
import { CATEGORIES } from '@/lib/catalogue';
import type { DemoProduct } from '@/lib/catalogue';
import { colors, radii } from '@/theme';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro bundles images through require.
const CRATE = require('../../../assets/brand/crate.png');

function RoundButton({
  icon,
  onPress,
  disabled,
  label,
  filled,
}: {
  icon: 'add' | 'remove';
  onPress: () => void;
  disabled?: boolean;
  label: string;
  filled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        width: 38,
        height: 38,
        borderRadius: 19,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: filled ? (pressed ? colors.primaryHover : colors.primary) : colors.surface,
        borderWidth: filled ? 0 : 1,
        borderColor: colors.borderStrong,
        opacity: disabled ? 0.4 : 1,
        transform: [{ scale: pressed ? 0.94 : 1 }],
      })}
    >
      <Ionicons name={icon} size={20} color={filled ? colors.textOnPrimary : colors.text} />
    </Pressable>
  );
}

/** − value +, never below zero. */
export function Stepper({
  value,
  onChange,
  labels,
}: {
  value: number;
  onChange: (value: number) => void;
  labels: { increase: string; decrease: string; quantity: string };
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <RoundButton
        icon="remove"
        label={labels.decrease}
        disabled={value <= 0}
        onPress={() => onChange(Math.max(0, value - 1))}
      />
      <View
        accessibilityLabel={`${labels.quantity}: ${value}`}
        style={{
          minWidth: 40,
          height: 38,
          paddingHorizontal: 8,
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text variant="subheading" weight="bold">
          {value}
        </Text>
      </View>
      <RoundButton icon="add" label={labels.increase} filled onPress={() => onChange(value + 1)} />
    </View>
  );
}

/** Crates and loose pieces, with the running total in pieces. */
export function CrateQuantity({
  value,
  onChange,
  unitsPerCrate,
  name,
}: {
  value: number;
  onChange: (value: number) => void;
  unitsPerCrate: number;
  name: string;
}) {
  const { t } = useTranslation('ui');
  const { t: m } = useTranslation('mobile');
  const { crates, pieces } = splitCrates(value, unitsPerCrate);
  const row = (label: string, hint: string | null, control: React.ReactNode, picture?: boolean) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {picture ? (
        <Image source={CRATE} style={{ width: 32, height: 24 }} resizeMode="contain" />
      ) : (
        <View style={{ width: 32, alignItems: 'center' }}>
          <Ionicons name="cube-outline" size={18} color={colors.primaryAccent} />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text variant="label" weight="bold" color={colors.textSecondary} singleLine>
          {label}
        </Text>
        {hint ? (
          <Text variant="caption" color={colors.textMuted} singleLine>
            {hint}
          </Text>
        ) : null}
      </View>
      {control}
    </View>
  );
  return (
    <View
      style={{
        gap: 10,
        padding: 12,
        borderRadius: radii.lg,
        backgroundColor: colors.primaryTint,
      }}
    >
      {row(
        m('orders.crates'),
        t('product.perCrate', { n: unitsPerCrate }),
        <Stepper
          value={crates}
          onChange={(c) => onChange(joinCrates(c, pieces, unitsPerCrate))}
          labels={{
            increase: t('crateQty.moreCrates', { name }),
            decrease: t('crateQty.fewerCrates', { name }),
            quantity: t('crateQty.cratesOf', { name }),
          }}
        />,
        true,
      )}
      {row(
        t('crateQty.pieces'),
        null,
        <Stepper
          value={pieces}
          onChange={(p) => onChange(joinCrates(crates, p, unitsPerCrate))}
          labels={{
            increase: t('crateQty.morePieces', { name }),
            decrease: t('crateQty.fewerPieces', { name }),
            quantity: t('crateQty.piecesOf', { name }),
          }}
        />,
      )}
      <View style={{ height: 1, backgroundColor: colors.primarySoftHover }} />
      <Text variant="caption" weight="bold" color={colors.primaryText} align="right">
        {t('crateQty.total', { count: value })}
      </Text>
    </View>
  );
}

/** The right control for a product: crates and pieces, or a plain stepper. */
export function ProductQuantity({
  product,
  name,
  value,
  onChange,
}: {
  product: DemoProduct;
  name: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const { t } = useTranslation('ui');
  return product.unitsPerCrate ? (
    <CrateQuantity
      value={value}
      onChange={onChange}
      unitsPerCrate={product.unitsPerCrate}
      name={name}
    />
  ) : (
    <Stepper
      value={value}
      onChange={onChange}
      labels={{
        increase: t('stepper.increase', { name }),
        decrease: t('stepper.decrease', { name }),
        quantity: t('stepper.quantity', { name }),
      }}
    />
  );
}

/** "2 crates + 5 pcs" for a quantity sold by the crate. */
export function useCrateText() {
  const { t } = useTranslation('ui');
  return (quantity: number, unitsPerCrate: number | null) => {
    if (!unitsPerCrate) return null;
    const { crates, pieces } = splitCrates(quantity, unitsPerCrate);
    const parts: string[] = [];
    if (crates) parts.push(t('crateQty.crateCount', { count: crates }));
    if (pieces || !crates) parts.push(t('crateQty.pieceCount', { count: pieces }));
    return parts.join(' + ');
  };
}

const CATEGORY_ICON: Record<string, React.ComponentProps<typeof Ionicons>['name']> = {
  milk: 'water',
  curd: 'ice-cream',
  paneer: 'cube',
  flavoured: 'wine',
  beverage: 'beer',
  yoghurt: 'nutrition',
};

/** The product photo, or its category icon on a soft tile. */
export function ProductPicture({ product, size = 64 }: { product: DemoProduct; size?: number }) {
  const icon = CATEGORY_ICON[CATEGORIES.find((c) => c.id === product.categoryId)?.iconKey ?? ''];
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: 14,
        overflow: 'hidden',
        backgroundColor: colors.primaryTint,
        borderWidth: 1,
        borderColor: colors.borderSubtle,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {product.photo ? (
        <Image source={product.photo} style={{ width: size, height: size }} resizeMode="cover" />
      ) : (
        <Ionicons name={icon ?? 'cube-outline'} size={size * 0.42} color={colors.primaryAccent} />
      )}
    </View>
  );
}

import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, FlatList, Pressable, ScrollView, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fromPaise, lineTotal, sumPaise, toPaise, type BusinessDate } from '@dms/domain';
import { formatBusinessDate, formatCountdown, formatMoney, formatTime, localized } from '@dms/i18n';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale } from '@/components/motion';
import { ProductPicture, ProductQuantity, useCrateText } from '@/components/orders/quantity';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { Button, Text } from '@/components/ui';
import { type DemoProduct } from '@/lib/catalogue';
import { useCatalogue, useLiveProducts, type LiveProduct } from '@/lib/catalogue-live';
import { useMasters } from '@/lib/masters-live';
import { OrderWindowCard, useWindowOpenNow } from '@/components/order-window';
import {
  activeCycles,
  ROUTE,
  awaitingAcceptance,
  cutoffOf,
  cycleOf,
  nextDelivery,
  orderInSlot,
  productById,
  useOrders,
  type CycleCode,
  orderHref,
  placedHref,
} from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { announce } from '@/lib/events';
import { useCart } from '@/stores/cart';
import { colors, radii, shadows } from '@/theme';

type Step = 'products' | 'cart' | 'review';
const STEPS: Step[] = ['products', 'cart', 'review'];

const packOf = (p: DemoProduct) => `${p.packSize} ${p.uom}`.trim();

/**
 * New order (and changing one): choose the delivery, add products, review,
 * place (FR-ORD-01..11). The same steps as the web portal, laid out for the
 * phone: sticky step bar, swipeable category chips, thumb-sized steppers and
 * a floating cart bar.
 */
export default function NewOrderScreen() {
  const { t } = useTranslation(['portal', 'orders']);
  const params = useLocalSearchParams<{ edit?: string; cycle?: string }>();
  const editId = params.edit ? Number(params.edit) : null;
  const orders = useOrders((s) => s.orders);
  const cart = useCart();
  const [step, setStep] = useState<Step>('products');

  // Changing an order: load it into the cart once. A new order starts clean.
  useEffect(() => {
    if (editId) {
      const o = orders.find((x) => x.id === editId);
      if (o && cart.editing?.orderId !== o.id)
        cart.load(
          { cycle: o.cycleCode, date: o.deliveryDate },
          Object.fromEntries(o.lines.map((l) => [l.productId, l.quantity])),
          { orderId: o.id, orderNumber: o.orderNumber },
        );
    } else if (cart.editing) cart.clear();
  }, [editId]);

  const lineCount = Object.keys(cart.lines).length;
  const waiting = editId ? [] : awaitingAcceptance(orders);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={
          cart.editing
            ? t('portal:ordering.editTitle', { number: cart.editing.orderNumber ?? '' })
            : t('portal:ordering.title')
        }
        fallback={editId ? orderHref(editId) : '/home'}
      />
      {waiting.length ? (
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          <AcceptFirst />
        </ScrollView>
      ) : (
        <>
          <StepBar step={step} canAdvance={lineCount > 0 && !!cart.slot} onSelect={setStep} />
          {step === 'products' ? (
            <ProductsStep preferredCycle={params.cycle} onViewCart={() => setStep('cart')} />
          ) : step === 'cart' ? (
            <CartStep onAddMore={() => setStep('products')} onContinue={() => setStep('review')} />
          ) : (
            <ReviewStep onEdit={() => setStep('cart')} />
          )}
        </>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Steps bar
// ---------------------------------------------------------------------------

function StepBar({
  step,
  canAdvance,
  onSelect,
}: {
  step: Step;
  canAdvance: boolean;
  onSelect: (s: Step) => void;
}) {
  const { t } = useTranslation('portal');
  const current = STEPS.indexOf(step);
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={t('ordering.stepsLabel')}
      style={{
        flexDirection: 'row',
        gap: 6,
        marginHorizontal: 16,
        marginTop: 12,
        marginBottom: 4,
        padding: 5,
        borderRadius: radii.lg + 4,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.borderSubtle,
        ...shadows.sm,
      }}
    >
      {STEPS.map((s, i) => {
        const active = i === current;
        const done = i < current;
        const enabled = i === 0 || canAdvance;
        return (
          <Pressable
            key={s}
            accessibilityRole="tab"
            accessibilityState={{ selected: active, disabled: !enabled }}
            disabled={!enabled || active}
            onPress={() => onSelect(s)}
            style={{
              flex: 1,
              minHeight: 42,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              borderRadius: radii.lg,
              backgroundColor: active ? colors.primary : done ? colors.primarySoft : 'transparent',
              opacity: enabled ? 1 : 0.5,
            }}
          >
            <View
              style={{
                width: 22,
                height: 22,
                borderRadius: 11,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: active
                  ? colors.surface
                  : done
                    ? colors.primary
                    : colors.surfaceHover,
              }}
            >
              {done ? (
                <Ionicons name="checkmark" size={14} color={colors.textOnPrimary} />
              ) : (
                <Text
                  variant="caption"
                  weight="bold"
                  color={active ? colors.primaryText : colors.textMuted}
                >
                  {i + 1}
                </Text>
              )}
            </View>
            <Text
              variant="label"
              weight="bold"
              singleLine
              style={{ flexShrink: 1 }}
              color={active ? colors.textOnPrimary : done ? colors.primaryText : colors.textMuted}
            >
              {t(`ordering.steps.${s}`)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Accept first (D-14)
// ---------------------------------------------------------------------------

function AcceptFirst() {
  const { t } = useTranslation(['orders', 'common']);
  const lang = useLang();
  const orders = useOrders((s) => s.orders);
  const accept = useOrders((s) => s.accept);
  const waiting = awaitingAcceptance(orders);
  return (
    <View
      style={[
        {
          gap: 14,
          padding: 16,
          borderRadius: radii.lg + 8,
          backgroundColor: colors.primarySoft,
          borderWidth: 1,
          borderColor: colors.primarySoftHover,
        },
      ]}
    >
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View
          style={{
            width: 48,
            height: 48,
            borderRadius: 14,
            backgroundColor: colors.surface,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="checkmark-done" size={24} color={colors.primary} />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="subheading" weight="bold">
            {t('orders:acceptance.blockTitle', { count: waiting.length })}
          </Text>
          <Text color={colors.textMuted}>{t('orders:acceptance.blockBody')}</Text>
        </View>
      </View>
      <GroupedList>
        {waiting.map((w) => (
          <View key={w.id} style={{ padding: 14, gap: 10 }}>
            <View>
              <Text weight="bold">{w.orderNumber}</Text>
              <Text variant="caption" color={colors.textMuted}>
                {t('orders:acceptance.deliveredFor', {
                  date: formatBusinessDate(w.deliveryDate, lang),
                  cycle: t(`common:cycle.${w.cycleCode}`),
                })}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button
                variant="secondary"
                size="sm"
                title={t('orders:acceptance.view')}
                onPress={() => router.push(orderHref(w.id))}
                style={{ flex: 1 }}
              />
              <Button
                size="sm"
                icon="checkmark"
                title={t('orders:acceptance.accept')}
                onPress={() => accept(w.id)}
                style={{ flex: 1 }}
              />
            </View>
          </View>
        ))}
      </GroupedList>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Step 1: delivery and products
// ---------------------------------------------------------------------------

function SlotPicker({ preferredCycle }: { preferredCycle?: string }) {
  const { t } = useTranslation(['portal']);
  const lang = useLang();
  const orders = useOrders((s) => s.orders);
  const cart = useCart();
  const now = new Date();
  // Re-render when the dairy changes cycles or non-delivery days.
  useMasters((s) => s.cycles);
  useMasters((s) => s.holidays);
  const slots = activeCycles().map((c) => {
    const date = nextDelivery(now, c.code);
    return { cycle: c.code as CycleCode, date, existing: orderInSlot(orders, c.code, date) };
  });

  // Pick the requested cycle, or the first one without an order.
  useEffect(() => {
    if (cart.slot || cart.editing) return;
    const choice =
      slots.find((s) => s.cycle === preferredCycle && !s.existing) ??
      slots.find((s) => !s.existing);
    if (choice) cart.setSlot({ cycle: choice.cycle, date: choice.date });
  }, []);

  if (cart.editing && cart.slot) {
    return (
      <View
        style={{
          flexDirection: 'row',
          gap: 16,
          padding: 14,
          borderRadius: radii.lg + 4,
          backgroundColor: colors.primarySoft,
        }}
      >
        <Fact label={t('ordering.cycle')} value={t(`common:cycle.${cart.slot.cycle}`)} />
        <Fact
          label={t('ordering.delivery')}
          value={formatBusinessDate(cart.slot.date, lang, 'long')}
        />
      </View>
    );
  }

  return (
    <View style={{ gap: 10 }}>
      {slots.map((s) => {
        const c = cycleOf(s.cycle);
        const selected = cart.slot?.cycle === s.cycle && cart.slot.date === s.date;
        const evening = false; // one morning cycle (DEC-057)
        const cutoff = cutoffOf(s.cycle, s.date);
        return (
          <PressableScale
            key={s.cycle}
            onPress={() => {
              if (s.existing) router.push(orderHref(s.existing.id));
              else cart.setSlot({ cycle: s.cycle, date: s.date });
            }}
            accessibilityLabel={localized(c.nameEn, c.nameHi, lang)}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                padding: 14,
                borderRadius: radii.lg + 4,
                borderWidth: selected ? 2 : 1,
                borderColor: selected ? colors.primary : colors.border,
                backgroundColor: selected ? colors.primaryTint : colors.surface,
              }}
            >
              <View
                style={{
                  width: 46,
                  height: 46,
                  borderRadius: 14,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: evening ? colors.infoSoft : colors.primarySoft,
                }}
              >
                <Ionicons
                  name={evening ? 'moon' : 'sunny'}
                  size={22}
                  color={evening ? colors.info : colors.primaryAccent}
                />
              </View>
              <View style={{ flex: 1, gap: 1 }}>
                <Text variant="subheading" weight="bold" singleLine>
                  {localized(c.nameEn, c.nameHi, lang)}
                </Text>
                <Text variant="caption" color={colors.textMuted}>
                  {t('ordering.deliveryOn', { date: formatBusinessDate(s.date, lang, 'long') })}
                </Text>
                <Text variant="caption" weight="bold" color={colors.primaryText}>
                  {t('ordering.orderBy', {
                    time: formatTime(cutoff, lang),
                    left: formatCountdown(cutoff, now, lang) ?? '',
                  })}
                </Text>
                {s.existing ? (
                  <View style={{ flexDirection: 'row', marginTop: 4 }}>
                    <Badge tone="info">{t('ordering.alreadyPlaced')}</Badge>
                  </View>
                ) : null}
              </View>
              {s.existing ? (
                <Ionicons name="chevron-forward" size={20} color={colors.textMuted} />
              ) : (
                <Ionicons
                  name={selected ? 'radio-button-on' : 'radio-button-off'}
                  size={24}
                  color={selected ? colors.primary : colors.borderStrong}
                />
              )}
            </View>
          </PressableScale>
        );
      })}
    </View>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexShrink: 1 }}>
      <Text variant="caption" color={colors.textMuted}>
        {label}
      </Text>
      <Text weight="bold">{value}</Text>
    </View>
  );
}

function ProductsStep({
  preferredCycle,
  onViewCart,
}: {
  preferredCycle?: string;
  onViewCart: () => void;
}) {
  const { t } = useTranslation(['portal', 'ui']);
  const lang = useLang();
  const cart = useCart();
  const windowIsOpen = useWindowOpenNow();
  const [category, setCategory] = useState<number | 'all'>('all');
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  // Only active products in active categories, as the dairy keeps them (catalogue-live).
  const products = useLiveProducts();
  const categories = useCatalogue((s) => s.categories);
  const listed = useMemo(
    () =>
      products.filter(
        (p) => p.isActive && categories.some((c) => c.id === p.categoryId && c.isActive),
      ),
    [products, categories],
  );
  const visible = useMemo(
    () =>
      listed.filter(
        (p) =>
          (category === 'all' || p.categoryId === category) &&
          (!needle ||
            p.nameEn.toLowerCase().includes(needle) ||
            (p.nameHi ?? '').includes(q.trim()) ||
            p.sku.toLowerCase().includes(needle)),
      ),
    [listed, category, needle, q],
  );
  const used = categories.filter((c) => listed.some((p) => p.categoryId === c.id));

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={visible}
        keyExtractor={(p) => String(p.id)}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 120 }}
        ListHeaderComponent={
          <View style={{ gap: 14, marginBottom: 2 }}>
            {/* DEC-057: the live window; adding is off while it is closed. */}
            <OrderWindowCard />
            <SlotPicker preferredCycle={preferredCycle} />
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingHorizontal: 14,
                minHeight: 48,
                borderRadius: radii.lg + 4,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.border,
              }}
            >
              <Ionicons name="search" size={18} color={colors.textMuted} />
              <TextInput
                value={q}
                onChangeText={setQ}
                placeholder={t('portal:ordering.search')}
                placeholderTextColor={colors.textDisabled}
                accessibilityLabel={t('portal:ordering.search')}
                style={{ flex: 1, paddingVertical: 10, color: colors.text, fontSize: 15 }}
              />
              {q ? (
                <Pressable onPress={() => setQ('')} hitSlop={8} accessibilityRole="button">
                  <Ionicons name="close-circle" size={18} color={colors.textMuted} />
                </Pressable>
              ) : null}
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              accessibilityLabel={t('portal:ordering.categories')}
              style={{ marginHorizontal: -16 }}
              contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
            >
              {[
                { id: 'all' as const, label: t('portal:ordering.all') },
                ...used.map((c) => ({ id: c.id, label: localized(c.nameEn, c.nameHi, lang) })),
              ].map((c) => {
                const on = category === c.id;
                return (
                  <Pressable
                    key={String(c.id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    onPress={() => setCategory(c.id)}
                    style={{
                      paddingHorizontal: 16,
                      height: 38,
                      justifyContent: 'center',
                      borderRadius: radii.full,
                      backgroundColor: on ? colors.primary : colors.surface,
                      borderWidth: 1,
                      borderColor: on ? colors.primary : colors.primarySoftHover,
                    }}
                  >
                    <Text
                      variant="label"
                      weight="bold"
                      color={on ? colors.textOnPrimary : colors.primaryText}
                    >
                      {c.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        }
        ListEmptyComponent={
          <View style={{ alignItems: 'center', padding: 32, gap: 8 }}>
            <Ionicons name="search-outline" size={32} color={colors.textMuted} />
            <Text color={colors.textMuted}>{t('portal:ordering.noProducts')}</Text>
          </View>
        }
        extraData={windowIsOpen}
        renderItem={({ item }) => (
          <ProductCard
            closed={!windowIsOpen}
            product={item}
            quantity={cart.lines[item.id] ?? 0}
            onChange={(qty) => cart.setQuantity(item.id, qty)}
          />
        )}
      />
      <CartBar onOpen={onViewCart} />
    </View>
  );
}

function ProductCard({
  product,
  quantity,
  onChange,
  closed,
}: {
  product: LiveProduct;
  quantity: number;
  onChange: (qty: number) => void;
  /** The ordering window is closed (DEC-057): nothing can be added. */
  closed?: boolean;
}) {
  const { t } = useTranslation(['ui', 'portal']);
  const lang = useLang();
  const name = localized(product.nameEn, product.nameHi, lang);
  const label = `${name} ${packOf(product)}`;
  return (
    <View
      style={[
        {
          gap: 12,
          padding: 14,
          borderRadius: radii.lg + 4,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: quantity > 0 ? colors.primarySoftHover : colors.borderSubtle,
        },
        shadows.sm,
      ]}
    >
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <ProductPicture product={product} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text weight="bold" numberOfLines={2}>
            {name}
          </Text>
          <Text variant="caption" color={colors.textMuted} singleLine>
            {packOf(product)} · {product.packType}
            {product.unitsPerCrate
              ? ` · ${t('product.perCrate', { n: product.unitsPerCrate })}`
              : ''}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 2 }}>
            <Text variant="subheading" weight="bold" color={colors.primaryText}>
              {formatMoney(product.price, lang)}
            </Text>
            <Text variant="caption" color={colors.textMuted}>
              {t('product.mrp', { amount: formatMoney(product.mrp, lang) })}
            </Text>
          </View>
        </View>
      </View>
      {closed ? (
        <Text variant="caption" weight="semibold" color={colors.textMuted}>
          {t('mobile:window.addClosed')}
        </Text>
      ) : !product.isAvailable ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            padding: 10,
            borderRadius: radii.md,
            backgroundColor: colors.primarySoft,
          }}
        >
          <Ionicons name="pause-circle-outline" size={18} color={colors.orangeText} />
          <Text variant="caption" weight="semibold" color={colors.orangeText} style={{ flex: 1 }}>
            {localized(product.reasonEn ?? '', product.reasonHi, lang) ||
              t('mobile:catalogue.unavailable')}
          </Text>
        </View>
      ) : quantity > 0 ? (
        <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(120)}>
          <ProductQuantity product={product} name={label} value={quantity} onChange={onChange} />
        </Animated.View>
      ) : (
        <Button
          variant="secondary"
          size="sm"
          icon="add"
          title={t('product.add')}
          accessibilityLabel={t('product.addLabel', { name: label })}
          // A product sold by the crate starts at one crate.
          onPress={() => onChange(product.unitsPerCrate ?? 1)}
        />
      )}
    </View>
  );
}

/** Floating bar: items and total, opens the cart. */
function CartBar({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation('ui');
  const lang = useLang();
  const insets = useSafeAreaInsets();
  const lines = useCart((s) => s.lines);
  const count = Object.keys(lines).length;
  if (count === 0) return null;
  const total = cartTotal(lines);
  return (
    <Animated.View
      entering={FadeIn.duration(200)}
      exiting={FadeOut.duration(150)}
      layout={LinearTransition}
      style={{
        position: 'absolute',
        left: 16,
        right: 16,
        bottom: Math.max(insets.bottom, 12) + 8,
      }}
    >
      <PressableScale onPress={onOpen} accessibilityLabel={t('cart.summary', { count })}>
        <View
          style={[
            {
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingHorizontal: 16,
              paddingVertical: 12,
              borderRadius: radii.full,
              backgroundColor: colors.primary,
            },
            shadows.lg,
          ]}
        >
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: 'rgba(255,255,255,0.2)',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="cart" size={20} color={colors.textOnPrimary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="label" weight="bold" color={colors.textOnPrimary} singleLine>
              {t('cart.summary', { count })}
            </Text>
            <Text variant="caption" color="rgba(255,255,255,0.85)" singleLine>
              {t('cart.total', { amount: formatMoney(total, lang) })}
            </Text>
          </View>
          <Ionicons name="arrow-forward" size={20} color={colors.textOnPrimary} />
        </View>
      </PressableScale>
    </Animated.View>
  );
}

const cartTotal = (lines: Record<number, number>) =>
  fromPaise(
    sumPaise(
      Object.entries(lines).map(([id, q]) =>
        lineTotal(q, toPaise(productById(Number(id))?.price ?? '0')),
      ),
    ),
  );

const cartGst = (lines: Record<number, number>) =>
  fromPaise(
    sumPaise(
      Object.entries(lines).map(([id, q]) => {
        const p = productById(Number(id));
        if (!p) return 0;
        const gross = lineTotal(q, toPaise(p.price));
        const rate = Number(p.taxRate);
        return Math.round((gross * rate) / (100 + rate));
      }),
    ),
  );

// ---------------------------------------------------------------------------
// Step 2: cart
// ---------------------------------------------------------------------------

function CartStep({ onAddMore, onContinue }: { onAddMore: () => void; onContinue: () => void }) {
  const { t } = useTranslation(['portal', 'orders']);
  const lang = useLang();
  const cart = useCart();
  const [clearing, setClearing] = useState(false);
  const entries = Object.entries(cart.lines).map(([id, q]) => ({
    product: productById(Number(id))!,
    quantity: q,
  }));

  if (entries.length === 0)
    return (
      <View
        style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 }}
      >
        <View
          style={{
            width: 72,
            height: 72,
            borderRadius: 36,
            backgroundColor: colors.primarySoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="cart-outline" size={34} color={colors.primary} />
        </View>
        <Text variant="subheading" weight="bold">
          {t('orders:cart.empty')}
        </Text>
        <Text color={colors.textMuted} align="center">
          {t('orders:cart.emptyHint')}
        </Text>
        <Button title={t('portal:ordering.addMore')} icon="add" onPress={onAddMore} />
      </View>
    );

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <Text variant="heading" weight="bold">
            {t('portal:ordering.cartTitle')}
          </Text>
          <Text variant="caption" color={colors.textMuted}>
            {t('portal:ordering.cartHint')}
          </Text>
        </View>
        <Button
          variant="ghost"
          size="sm"
          icon="trash-outline"
          title={t('orders:cart.clear')}
          onPress={() => setClearing(true)}
        />
      </View>
      {entries.map(({ product, quantity }) => {
        const name = localized(product.nameEn, product.nameHi, lang);
        return (
          <Animated.View
            key={product.id}
            layout={LinearTransition}
            exiting={FadeOut.duration(150)}
            style={[
              {
                gap: 12,
                padding: 14,
                borderRadius: radii.lg + 4,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.borderSubtle,
              },
              shadows.sm,
            ]}
          >
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <ProductPicture product={product} size={52} />
              <View style={{ flex: 1 }}>
                <Text weight="bold" numberOfLines={2}>
                  {name}
                </Text>
                <Text variant="caption" color={colors.textMuted}>
                  {packOf(product)} · {formatMoney(product.price, lang)}
                </Text>
                <Text weight="bold" color={colors.primaryText} style={{ marginTop: 2 }}>
                  {formatMoney(fromPaise(lineTotal(quantity, toPaise(product.price))), lang)}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('portal:ordering.remove', { name })}
                onPress={() => cart.setQuantity(product.id, 0)}
                hitSlop={8}
                style={{ padding: 6 }}
              >
                <Ionicons name="trash-outline" size={20} color={colors.dangerText} />
              </Pressable>
            </View>
            <ProductQuantity
              product={product}
              name={`${name} ${packOf(product)}`}
              value={quantity}
              onChange={(qty) => cart.setQuantity(product.id, qty)}
            />
          </Animated.View>
        );
      })}
      <Totals lines={cart.lines} />
      <View style={{ gap: 10 }}>
        <Button
          title={t('portal:ordering.continueReview')}
          icon="arrow-forward"
          onPress={onContinue}
        />
        <Button variant="secondary" title={t('portal:ordering.addMore')} onPress={onAddMore} />
      </View>
      <Sheet
        visible={clearing}
        onClose={() => setClearing(false)}
        title={t('orders:cart.clearConfirm')}
      >
        <Button
          variant="danger"
          title={t('orders:cart.clear')}
          onPress={() => {
            for (const id of Object.keys(cart.lines)) cart.setQuantity(Number(id), 0);
            setClearing(false);
          }}
        />
        <Button
          variant="ghost"
          title={t('common:actions.cancel')}
          onPress={() => setClearing(false)}
        />
      </Sheet>
    </ScrollView>
  );
}

function Totals({ lines }: { lines: Record<number, number> }) {
  const { t } = useTranslation(['portal', 'common', 'orders']);
  const lang = useLang();
  const count = Object.keys(lines).length;
  const quantity = Object.values(lines).reduce((n, q) => n + q, 0);
  return (
    <View
      style={{
        gap: 6,
        padding: 16,
        borderRadius: radii.lg + 4,
        backgroundColor: colors.primarySoft,
        borderWidth: 1,
        borderColor: colors.primarySoftHover,
      }}
    >
      <Text variant="caption" color={colors.textSecondary}>
        {t('common:units.items', { count })} ·{' '}
        {t('portal:ordering.totalQuantity', { count: quantity })}
      </Text>
      <View
        style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}
      >
        <Text weight="bold">{t('portal:ordering.orderValue')}</Text>
        <Text variant="title" weight="bold" color={colors.primaryText}>
          {formatMoney(cartTotal(lines), lang)}
        </Text>
      </View>
      <Text variant="caption" color={colors.textMuted}>
        {t('orders:fields.gstIncluded', { amount: formatMoney(cartGst(lines), lang) })}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Step 3: review and place
// ---------------------------------------------------------------------------

function ReviewStep({ onEdit }: { onEdit: () => void }) {
  const { t } = useTranslation(['portal', 'orders', 'common', 'errors']);
  const lang = useLang();
  const cart = useCart();
  const place = useOrders((s) => s.place);
  const change = useOrders((s) => s.change);
  const crateText = useCrateText();
  const [slotTaken, setSlotTaken] = useState<number | null>(null);
  const [busy, setBusy] = useState<'place' | 'draft' | null>(null);
  const slot = cart.slot;
  const entries = Object.entries(cart.lines).map(([id, q]) => ({
    product: productById(Number(id))!,
    quantity: q,
  }));

  if (!slot) return null;
  const cutoff = cutoffOf(slot.cycle, slot.date as BusinessDate);

  const submit = (asDraft: boolean) => {
    setBusy(asDraft ? 'draft' : 'place');
    // The demo waits a moment, as the request would; with the API the request is the wait.
    setTimeout(async () => {
      const result = await (cart.editing
        ? change(cart.editing.orderId, cart.lines)
        : place(slot, cart.lines, asDraft));
      setBusy(null);
      if ('error' in result) {
        const takenId = 'orderId' in result ? Number(result.orderId) : 0;
        if (result.error === 'SLOT_TAKEN' && takenId) setSlotTaken(takenId);
        else
          Alert.alert(
            result.error === 'SLOT_TAKEN'
              ? t('portal:ordering.slotTakenTitle')
              : t(`errors:${result.error === 'EMPTY' ? 'VALIDATION_FAILED' : result.error}`),
          );
        return;
      }
      // No connection (DEC-068): saved to be sent when online, not placed; no confirmation screen.
      if ('queued' in result) {
        Alert.alert(t('mobile:offline.queued.title'), t('mobile:offline.queued.body'));
        router.replace('/orders');
        setTimeout(() => useCart.getState().clear(), 0);
        return;
      }
      // Leave first, then empty the cart, so this step never renders without a slot.
      if (cart.editing || result.order.status === 'DRAFT')
        router.replace(orderHref(result.order.id));
      else {
        const o = result.order;
        announce(
          'ORDER',
          'placed',
          {
            en: { number: o.orderNumber ?? '', date: formatBusinessDate(o.deliveryDate, 'en') },
            hi: { number: o.orderNumber ?? '', date: formatBusinessDate(o.deliveryDate, 'hi') },
          },
          orderHref(o.id),
        );
        router.replace(placedHref(o.id));
      }
      setTimeout(() => useCart.getState().clear(), 0);
    }, 450);
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <Text variant="heading" weight="bold">
            {t('portal:ordering.reviewTitle')}
          </Text>
          <Text variant="caption" color={colors.textMuted}>
            {t('portal:ordering.reviewHint')}
          </Text>
        </View>
        <Button
          variant="ghost"
          size="sm"
          icon="create-outline"
          title={t('portal:ordering.editCart')}
          onPress={onEdit}
        />
      </View>

      <GroupedList>
        {entries.map(({ product, quantity }) => (
          <View key={product.id} style={{ flexDirection: 'row', gap: 12, padding: 14 }}>
            <ProductPicture product={product} size={44} />
            <View style={{ flex: 1 }}>
              <Text weight="bold" numberOfLines={2}>
                {localized(product.nameEn, product.nameHi, lang)}
              </Text>
              <Text variant="caption" color={colors.textMuted}>
                {packOf(product)} · {quantity} × {formatMoney(product.price, lang)}
              </Text>
              {product.unitsPerCrate ? (
                <Text variant="caption" weight="semibold" color={colors.primaryText}>
                  {crateText(quantity, product.unitsPerCrate)}
                </Text>
              ) : null}
            </View>
            <Text weight="bold">
              {formatMoney(fromPaise(lineTotal(quantity, toPaise(product.price))), lang)}
            </Text>
          </View>
        ))}
      </GroupedList>

      <View
        style={[
          {
            gap: 10,
            padding: 16,
            borderRadius: radii.lg + 4,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.borderSubtle,
          },
          shadows.sm,
        ]}
      >
        <Text variant="subheading" weight="bold">
          {t('portal:ordering.deliveryDetails')}
        </Text>
        <Row label={t('orders:fields.cycle')} value={t(`common:cycle.${slot.cycle}`)} />
        <Row
          label={t('orders:fields.deliveryDate')}
          value={formatBusinessDate(slot.date, lang, 'long')}
        />
        <Row label={t('orders:fields.route')} value={ROUTE.name} />
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            padding: 10,
            borderRadius: radii.md,
            backgroundColor: colors.primaryTint,
          }}
        >
          <Ionicons name="time-outline" size={16} color={colors.primary} />
          <Text variant="caption" weight="bold" color={colors.primaryText} style={{ flex: 1 }}>
            {t('orders:cart.editableUntil', {
              time: `${formatTime(cutoff, lang)}, ${formatBusinessDate(cutoff.slice(0, 10), lang)}`,
            })}
          </Text>
        </View>
      </View>

      <Totals lines={cart.lines} />
      <Text variant="caption" color={colors.textMuted}>
        {t('portal:ordering.priceNote')}
      </Text>

      <View style={{ gap: 10 }}>
        <Button
          icon="checkmark"
          title={cart.editing ? t('portal:ordering.saveChanges') : t('portal:ordering.placeOrder')}
          loading={busy === 'place'}
          disabled={entries.length === 0 || busy !== null}
          onPress={() => submit(false)}
        />
        {cart.editing ? null : (
          <Button
            variant="outline"
            title={t('portal:ordering.saveDraft')}
            loading={busy === 'draft'}
            disabled={entries.length === 0 || busy !== null}
            onPress={() => submit(true)}
          />
        )}
        <Button variant="ghost" title={t('portal:ordering.backToCart')} onPress={onEdit} />
      </View>

      <Sheet
        visible={slotTaken !== null}
        onClose={() => setSlotTaken(null)}
        title={t('portal:ordering.slotTakenTitle')}
        subtitle={t('portal:ordering.slotTakenBody')}
      >
        <Button
          title={t('portal:ordering.openExisting')}
          onPress={() => {
            const id = slotTaken;
            setSlotTaken(null);
            if (id) router.replace(orderHref(id));
          }}
        />
      </Sheet>
    </ScrollView>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
      <Text color={colors.textMuted}>{label}</Text>
      <Text weight="bold" style={{ flexShrink: 1 }} align="right">
        {value}
      </Text>
    </View>
  );
}

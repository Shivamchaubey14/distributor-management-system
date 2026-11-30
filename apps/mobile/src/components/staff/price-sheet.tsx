/**
 * Add a price (prices.manage), as the web's price dialog: for everyone (base),
 * a route or one distributor; distributor price, retail price, MRP, purchase
 * cost and GST; starting at midnight today or on a later date. The previous
 * price at the same level ends then.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { addDays, businessDateOf, type PriceScope } from '@dms/domain';
import { formatBusinessDate, formatMoney, localized } from '@dms/i18n';
import { Sheet } from '@/components/sheet';
import { Chip } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Dropdown, Field, Text } from '@/components/ui';
import { resolvePrice, useCatalogue, useLiveProducts } from '@/lib/catalogue-live';
import { productLabel } from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { liveRoutes, useDistributors } from '@/lib/staff/dairy';
import { audit } from '@/lib/staff/platform';
import { colors } from '@/theme';

const MONEY = /^\d{1,6}(\.\d{1,2})?$/;
const GST = ['0', '5', '12', '18'];

export function PriceSheet({
  visible,
  productId,
  onClose,
}: {
  visible: boolean;
  /** Fixed product (from its page); otherwise a product is picked. */
  productId?: number;
  onClose: () => void;
}) {
  const { t } = useTranslation(['catalogue', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const products = useLiveProducts();
  const prices = useCatalogue((s) => s.prices);
  const addPrice = useCatalogue((s) => s.addPrice);
  const distributors = useDistributors().filter((d) => d.status === 'ACTIVE' && d.code);
  const today = businessDateOf(new Date());
  const [pid, setPid] = useState(String(productId ?? products[0]?.id ?? 1));
  const [scope, setScope] = useState<PriceScope>('BASE');
  const [ref, setRef] = useState<number | null>(null);
  const [price, setPrice] = useState('');
  const [retail, setRetail] = useState('');
  const [mrp, setMrp] = useState('');
  const [purchase, setPurchase] = useState('');
  const [gst, setGst] = useState('0');
  const [days, setDays] = useState(1);
  const [error, setError] = useState<string | null>(null);

  const product = products.find((p) => p.id === Number(pid));
  const current = resolvePrice(prices, Number(pid), {
    distributorId: scope === 'DISTRIBUTOR' ? ref : null,
    routeId: scope === 'ROUTE' ? ref : null,
  });

  // Start from what is charged now, so only the change has to be typed.
  useEffect(() => {
    if (!visible) return;
    setPid(String(productId ?? products[0]?.id ?? 1));
    setScope('BASE');
    setRef(null);
    setDays(1);
    setError(null);
  }, [visible, productId]);
  useEffect(() => {
    setPrice(current?.price ?? '');
    setRetail(current?.retailPrice ?? '');
    setMrp(current?.mrp ?? '');
    setPurchase(current?.purchasePrice ?? '');
    setGst(current?.taxRate ?? product?.taxRate ?? '0');
  }, [pid, scope, ref, visible]);

  const money = (v: string) => (v ? (MONEY.test(v) ? v : null) : '');
  const save = async () => {
    const values = [price, retail, mrp, purchase].map(money);
    if (!price || values.some((v) => v === null)) return setError(t('mobile:manage.badAmount'));
    if (scope !== 'BASE' && ref === null) return setError(t('mobile:manage.pickScope'));
    const date = addDays(today, days);
    const res = await addPrice({
      productId: Number(pid),
      scope,
      scopeRefId: scope === 'BASE' ? null : ref,
      scopeLabel:
        scope === 'ROUTE'
          ? (liveRoutes().find((r) => r.id === ref)?.code ?? null)
          : scope === 'DISTRIBUTOR'
            ? (distributors.find((d) => d.id === ref)?.code ?? null)
            : null,
      price: Number(price).toFixed(2),
      retailPrice: retail ? Number(retail).toFixed(2) : null,
      mrp: mrp ? Number(mrp).toFixed(2) : null,
      purchasePrice: purchase ? Number(purchase).toFixed(2) : null,
      taxRate: gst,
      effectiveFrom: new Date(`${date}T00:00:00+05:30`).toISOString(),
      createdBy: staff.name,
    });
    if (typeof res === 'string')
      return setError(
        res === 'DUPLICATE'
          ? t('mobile:manage.priceDuplicate')
          : res === 'PAST_DATE'
            ? t('catalogue:prices.effectiveHelper')
            : res === 'PRICE' || res === 'SCOPE'
              ? t('mobile:manage.badAmount')
              : t(`errors:${res}`),
      );
    audit({
      actor: staff.name,
      action: 'price.create',
      entityType: 'price',
      entityId: String(res.id),
      before: current ? { price: current.price } : null,
      after: { productId: res.productId, scope: res.scope, price: res.price, effectiveFrom: date },
    });
    toast(
      t('catalogue:prices.toast.added', {
        name: product
          ? `${localized(product.nameEn, product.nameHi, lang)} ${productLabel(product)}`
          : '',
      }),
    );
    onClose();
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={t('catalogue:prices.add')}
      subtitle={t('catalogue:prices.addHint')}
    >
      <ScrollView
        style={{ maxHeight: 520 }}
        contentContainerStyle={{ gap: 12 }}
        keyboardShouldPersistTaps="handled"
      >
        {productId === undefined ? (
          <Dropdown
            label={t('catalogue:prices.columns.product')}
            value={pid}
            onChange={setPid}
            options={products.map((p) => ({
              value: String(p.id),
              label: `${localized(p.nameEn, p.nameHi, lang)} · ${productLabel(p)}`,
            }))}
          />
        ) : null}
        <Text variant="label">{t('catalogue:prices.columns.level')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {(['BASE', 'ROUTE', 'DISTRIBUTOR'] as PriceScope[]).map((s) => (
            <Chip
              key={s}
              label={t(`catalogue:prices.scope.${s}`)}
              on={scope === s}
              onPress={() => {
                setScope(s);
                setRef(null);
              }}
            />
          ))}
        </View>
        <Text variant="caption" color={colors.textMuted}>
          {t(`catalogue:prices.scopeHelp.${scope}`)}
        </Text>
        {scope === 'ROUTE' ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {liveRoutes()
              .filter((r) => r.isActive)
              .map((r) => (
                <Chip
                  key={r.id}
                  label={localized(r.nameEn, r.nameHi, lang)}
                  on={ref === r.id}
                  onPress={() => setRef(r.id)}
                />
              ))}
          </View>
        ) : null}
        {scope === 'DISTRIBUTOR' ? (
          <Dropdown
            label={t('catalogue:prices.distributor')}
            value={ref === null ? '' : String(ref)}
            onChange={(v) => setRef(Number(v))}
            options={[
              { value: '', label: t('mobile:manage.pickDistributor') },
              ...distributors.map((d) => ({
                value: String(d.id),
                label: `${d.firmName} · ${d.code}`,
              })),
            ]}
          />
        ) : null}
        {current ? (
          <Text variant="caption" weight="semibold" color={colors.textSecondary}>
            {t('mobile:manage.nowCharged', { price: formatMoney(current.price, lang) })}
          </Text>
        ) : null}
        <Field
          label={t('catalogue:prices.columns.price')}
          required
          prefix="₹"
          keyboardType="decimal-pad"
          value={price}
          onChangeText={setPrice}
          helper={t('catalogue:prices.gstInclusive')}
        />
        <Field
          label={t('catalogue:prices.columns.retail')}
          prefix="₹"
          keyboardType="decimal-pad"
          value={retail}
          onChangeText={setRetail}
        />
        <Field
          label={t('catalogue:prices.columns.mrp')}
          prefix="₹"
          keyboardType="decimal-pad"
          value={mrp}
          onChangeText={setMrp}
        />
        <Field
          label={t('catalogue:prices.columns.purchase')}
          prefix="₹"
          keyboardType="decimal-pad"
          value={purchase}
          onChangeText={setPurchase}
        />
        <Text variant="label">{t('catalogue:prices.columns.gst')}</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {GST.map((g) => (
            <Chip key={g} label={`${g}%`} on={gst === g} onPress={() => setGst(g)} />
          ))}
        </View>
        <Text variant="label">{t('catalogue:prices.columns.effectiveFrom')}</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          {[0, 1, 2, 3, 7, 14, 30].map((n) => (
            <Chip
              key={n}
              label={
                n === 0
                  ? t('mobile:staff.today')
                  : n === 1
                    ? t('mobile:staff.tomorrow')
                    : formatBusinessDate(addDays(today, n), lang)
              }
              on={days === n}
              onPress={() => setDays(n)}
            />
          ))}
        </ScrollView>
        {error ? (
          <Text variant="caption" color={colors.dangerText} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
      </ScrollView>
      <Button icon="checkmark" title={t('catalogue:prices.save')} onPress={save} />
      <Button variant="ghost" title={t('common:actions.cancel')} onPress={onClose} />
    </Sheet>
  );
}

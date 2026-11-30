import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { localized } from '@dms/i18n';
import { ScreenHeader } from '@/components/screen-header';
import { Chip, SectionTitle } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Field, Text } from '@/components/ui';
import { useCatalogue } from '@/lib/catalogue-live';
import { useLang } from '@/lib/i18n';
import { useMasters } from '@/lib/masters-live';
import { useStaff } from '@/lib/staff/access';
import { audit } from '@/lib/staff/platform';
import { colors, radii } from '@/theme';

const MONEY = /^\d{1,6}(\.\d{1,2})?$/;

/**
 * Add a product (products.manage), as the web's product form: category, SKU,
 * names, pack, crate, ordering rules and the base price it starts with.
 * Distributors can order it at once; photos are added on the web.
 */
export default function StaffNewProductScreen() {
  const { t } = useTranslation(['catalogue', 'mobile', 'common', 'errors']);
  const lang = useLang();
  const staff = useStaff();
  const categories = useCatalogue((s) => s.categories).filter((c) => c.isActive);
  const units = useMasters((s) => s.rows.uom).filter((u) => u.isActive);
  const addProduct = useCatalogue((s) => s.addProduct);
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? 1);
  const [sku, setSku] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [nameHi, setNameHi] = useState('');
  const [packSize, setPackSize] = useState('');
  const [uom, setUom] = useState(units[0]?.code ?? 'ML');
  const [packType, setPackType] = useState('Pouch');
  const [perCrate, setPerCrate] = useState('');
  const [min, setMin] = useState('1');
  const [multiple, setMultiple] = useState('1');
  const [price, setPrice] = useState('');
  const [mrp, setMrp] = useState('');
  const [gst, setGst] = useState('5');
  const [error, setError] = useState<string | null>(null);

  const box = (children: React.ReactNode) => (
    <View
      style={{
        gap: 12,
        padding: 14,
        borderRadius: radii.lg + 4,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.borderSubtle,
      }}
    >
      {children}
    </View>
  );
  const save = async () => {
    if ((mrp && !MONEY.test(mrp)) || !MONEY.test(price))
      return setError(t('mobile:manage.badAmount'));
    const res = await addProduct(
      {
        sku,
        categoryId,
        nameEn,
        nameHi,
        packSize,
        uom,
        packType,
        unitsPerCrate: perCrate ? Number(perCrate) : null,
        minOrderQty: Math.max(1, Number(min) || 1),
        orderMultiple: Math.max(1, Number(multiple) || 1),
        price,
        mrp: mrp || null,
        taxRate: gst,
      },
      staff.name,
    );
    if (typeof res === 'string')
      return setError(
        res === 'CODE_TAKEN' || res === 'DUPLICATE'
          ? t('mobile:manage.skuTaken')
          : res === 'PRICE'
            ? t('mobile:manage.badAmount')
            : res === 'NAME' || res === 'SCOPE' || res === 'PAST_DATE'
              ? t('mobile:manage.fillRequired')
              : t(`errors:${res as string}` as 'errors:INTERNAL_ERROR'),
      );
    audit({
      actor: staff.name,
      action: 'product.create',
      entityType: 'product',
      entityId: res.sku,
      before: null,
      after: { nameEn: res.nameEn, price: res.price },
    });
    toast(t('catalogue:products.toast.saved', { name: res.nameEn }));
    router.replace(`/products/${res.id}` as Href);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('catalogue:products.add')}
        subtitle={t('catalogue:products.formHint')}
        fallback={'/products' as Href}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <SectionTitle>{t('catalogue:products.sections.basics')}</SectionTitle>
        {box(
          <>
            <Text variant="label">{t('catalogue:products.columns.category')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {categories.map((c) => (
                <Chip
                  key={c.id}
                  label={localized(c.nameEn, c.nameHi, lang)}
                  on={categoryId === c.id}
                  onPress={() => setCategoryId(c.id)}
                />
              ))}
            </View>
            <Field
              label={t('catalogue:products.fields.sku')}
              required
              autoCapitalize="characters"
              value={sku}
              onChangeText={setSku}
              maxLength={30}
            />
            <Field
              label={t('mobile:manage.nameEn')}
              required
              value={nameEn}
              onChangeText={setNameEn}
              maxLength={120}
            />
            <Field
              label={t('mobile:manage.nameHi')}
              value={nameHi}
              onChangeText={setNameHi}
              maxLength={120}
            />
          </>,
        )}
        <SectionTitle hint={t('catalogue:products.sections.packHint')}>
          {t('catalogue:products.sections.pack')}
        </SectionTitle>
        {box(
          <>
            <Field
              label={t('catalogue:products.fields.packSize')}
              required
              keyboardType="decimal-pad"
              value={packSize}
              onChangeText={setPackSize}
              maxLength={10}
            />
            <Text variant="label">{t('catalogue:products.fields.uom')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {units.map((u) => (
                <Chip
                  key={u.id}
                  label={u.code}
                  on={uom === u.code}
                  onPress={() => setUom(u.code)}
                />
              ))}
            </View>
            <Field
              label={t('catalogue:products.fields.packType')}
              placeholder={t('catalogue:products.fields.packTypeExample')}
              value={packType}
              onChangeText={setPackType}
              maxLength={30}
            />
            <Field
              label={t('catalogue:products.fields.unitsPerCrate')}
              keyboardType="number-pad"
              value={perCrate}
              onChangeText={(v) => setPerCrate(v.replace(/\D/g, ''))}
            />
          </>,
        )}
        <SectionTitle hint={t('catalogue:products.sections.orderingHint')}>
          {t('catalogue:products.sections.ordering')}
        </SectionTitle>
        {box(
          <>
            <Field
              label={t('catalogue:products.fields.minOrderQty')}
              keyboardType="number-pad"
              value={min}
              onChangeText={(v) => setMin(v.replace(/\D/g, ''))}
            />
            <Field
              label={t('catalogue:products.fields.orderMultiple')}
              helper={t('catalogue:products.fields.orderMultipleHelper')}
              keyboardType="number-pad"
              value={multiple}
              onChangeText={(v) => setMultiple(v.replace(/\D/g, ''))}
            />
          </>,
        )}
        <SectionTitle>{t('catalogue:prices.title')}</SectionTitle>
        {box(
          <>
            <Field
              label={t('catalogue:prices.columns.price')}
              required
              prefix="₹"
              keyboardType="decimal-pad"
              helper={t('catalogue:prices.gstInclusive')}
              value={price}
              onChangeText={setPrice}
            />
            <Field
              label={t('catalogue:prices.columns.mrp')}
              prefix="₹"
              keyboardType="decimal-pad"
              value={mrp}
              onChangeText={setMrp}
            />
            <Text variant="label">{t('catalogue:prices.columns.gst')}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {['0', '5', '12', '18'].map((g) => (
                <Chip key={g} label={`${g}%`} on={gst === g} onPress={() => setGst(g)} />
              ))}
            </View>
          </>,
        )}
        {error ? (
          <Text variant="caption" color={colors.dangerText} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
        <Button icon="checkmark" title={t('catalogue:products.create')} onPress={save} />
      </ScrollView>
    </View>
  );
}

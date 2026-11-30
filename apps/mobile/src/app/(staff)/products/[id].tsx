import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { formatDateTime, formatMoney, localized } from '@dms/i18n';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { Reveal } from '@/components/motion';
import { ProductPicture } from '@/components/orders/quantity';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { ButtonRow, InfoRow } from '@/components/staff/admin';
import { SectionTitle } from '@/components/staff/parts';
import { PriceSheet } from '@/components/staff/price-sheet';
import { toast } from '@/components/toast';
import { Button, Field, Text } from '@/components/ui';
import { inForce, useCatalogue, useLiveProducts, type PriceRow } from '@/lib/catalogue-live';
import { productLabel } from '@/lib/demo-orders';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { audit } from '@/lib/staff/platform';
import { colors, radii, shadows } from '@/theme';

/**
 * One product for staff (as the web admin's product page): availability with
 * the reason distributors see, active or not, ordering rules (minimum and
 * multiple), and its prices by level with what is scheduled and what ended.
 */
export default function StaffProductScreen() {
  const { t } = useTranslation(['catalogue', 'mobile', 'common', 'masters']);
  const lang = useLang();
  const staff = useStaff();
  const { id } = useLocalSearchParams<{ id: string }>();
  const p = useLiveProducts().find((x) => x.id === Number(id));
  const categories = useCatalogue((s) => s.categories);
  const allPrices = useCatalogue((s) => s.prices);
  const setRules = useCatalogue((s) => s.setRules);
  const [unavailable, setUnavailable] = useState(false);
  const [reasonEn, setReasonEn] = useState('');
  const [reasonHi, setReasonHi] = useState('');
  const [rules, setRulesOpen] = useState(false);
  const [min, setMin] = useState('1');
  const [multiple, setMultiple] = useState('1');
  const [error, setError] = useState<string | null>(null);
  const [pricing, setPricing] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const [photoSheet, setPhotoSheet] = useState(false);
  const setPhoto = useCatalogue((s) => s.setPhoto);
  const hasOwnPhoto = useCatalogue((s) => !!s.photos[Number(id)]);

  if (!p)
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ScreenHeader title={t('mobile:manage.notFound')} fallback={'/products' as Href} />
      </View>
    );

  const canManage = staff.can('products.manage');
  // A square photo from the camera or gallery; distributors see it at once.
  const applyPhoto = (r: ImagePicker.ImagePickerResult) => {
    const uri = r.canceled ? null : r.assets[0]?.uri;
    if (!uri) return;
    setPhoto(p.id, uri);
    audit({
      actor: staff.name,
      action: 'product.update',
      entityType: 'product',
      entityId: p.sku,
      before: null,
      after: { photo: 'changed' },
    });
    toast(t('catalogue:products.toast.updated', { name }));
    setPhotoSheet(false);
  };
  const name = localized(p.nameEn, p.nameHi, lang);
  const cat = categories.find((c) => c.id === p.categoryId);
  const prices = allPrices
    .filter((r) => r.productId === p.id)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  const now = Date.now();
  const state = (r: PriceRow) =>
    inForce(r, now) ? 'current' : Date.parse(r.effectiveFrom) > now ? 'scheduled' : 'ended';
  const change = (patch: Parameters<typeof setRules>[1], action: string) => {
    setRules(p.id, patch);
    audit({
      actor: staff.name,
      action,
      entityType: 'product',
      entityId: p.sku,
      before: null,
      after: patch as Record<string, unknown>,
    });
    toast(t('catalogue:products.toast.updated', { name }));
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={name}
        subtitle={`${productLabel(p)} · ${p.sku}`}
        fallback={'/products' as Href}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 40 }}>
        <Reveal index={0}>
          <View
            style={[
              {
                borderRadius: radii.lg + 6,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.borderSubtle,
                padding: 16,
                gap: 12,
              },
              shadows.sm,
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ gap: 6, alignItems: 'center' }}>
                <ProductPicture product={p} size={72} />
                {canManage ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('mobile:manage.changePhoto')}
                    onPress={() => setPhotoSheet(true)}
                    hitSlop={6}
                  >
                    <Text variant="caption" weight="bold" color={colors.primaryText} singleLine>
                      {t('mobile:manage.photo')}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text variant="subheading" weight="bold">
                  {name}
                </Text>
                <Text variant="caption" color={colors.textMuted}>
                  {productLabel(p)} · {p.packType}
                  {cat ? ` · ${localized(cat.nameEn, cat.nameHi, lang)}` : ''}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {!p.isActive ? (
                    <Badge tone="neutral">{t('mobile:manage.inactive')}</Badge>
                  ) : p.isAvailable ? (
                    <Badge tone="success">{t('catalogue:products.available')}</Badge>
                  ) : (
                    <Badge tone="warning">{t('catalogue:products.unavailable')}</Badge>
                  )}
                </View>
              </View>
            </View>
            {!p.isAvailable && p.isActive ? (
              <View
                style={{ borderRadius: radii.md, backgroundColor: colors.primarySoft, padding: 10 }}
              >
                <Text variant="caption" weight="semibold" color={colors.orangeText}>
                  {localized(p.reasonEn ?? '', p.reasonHi, lang) ||
                    t('catalogue:products.unavailable')}
                </Text>
              </View>
            ) : null}
            {canManage ? (
              <ButtonRow stack>
                <Button
                  variant="secondary"
                  icon={p.isActive ? 'eye-off-outline' : 'eye-outline'}
                  title={
                    p.isActive ? t('masters:actions.deactivate') : t('masters:actions.activate')
                  }
                  onPress={() =>
                    p.isActive
                      ? setDeactivating(true)
                      : change({ isActive: true }, 'product.status')
                  }
                />
                {p.isActive ? (
                  <Button
                    variant={p.isAvailable ? 'secondary' : 'primary'}
                    icon={p.isAvailable ? 'pause-circle-outline' : 'play-circle-outline'}
                    title={
                      p.isAvailable
                        ? t('mobile:manage.markUnavailable')
                        : t('mobile:manage.markAvailable')
                    }
                    onPress={() => {
                      if (!p.isAvailable)
                        return change(
                          { isAvailable: true, reasonEn: null, reasonHi: null },
                          'product.status',
                        );
                      setReasonEn('');
                      setReasonHi('');
                      setUnavailable(true);
                    }}
                  />
                ) : null}
              </ButtonRow>
            ) : null}
          </View>
        </Reveal>

        <Reveal index={1} style={{ gap: 10 }}>
          <SectionTitle
            right={
              canManage ? (
                <Button
                  size="sm"
                  variant="ghost"
                  icon="create-outline"
                  title={t('mobile:manage.edit')}
                  onPress={() => {
                    setMin(String(p.minOrderQty));
                    setMultiple(String(p.orderMultiple));
                    setError(null);
                    setRulesOpen(true);
                  }}
                />
              ) : undefined
            }
            hint={t('catalogue:products.sections.orderingHint')}
          >
            {t('catalogue:products.sections.ordering')}
          </SectionTitle>
          <GroupedList>
            <InfoRow
              label={t('catalogue:products.fields.minOrderQty')}
              value={String(p.minOrderQty)}
            />
            <InfoRow
              label={t('catalogue:products.fields.orderMultiple')}
              value={String(p.orderMultiple)}
            />
            {p.unitsPerCrate ? (
              <InfoRow
                label={t('catalogue:products.fields.unitsPerCrate')}
                value={String(p.unitsPerCrate)}
              />
            ) : null}
          </GroupedList>
        </Reveal>

        <Reveal index={2} style={{ gap: 10 }}>
          <SectionTitle
            right={
              staff.can('prices.manage') ? (
                <Button
                  size="sm"
                  variant="ghost"
                  icon="add"
                  title={t('mobile:manage.newPrice')}
                  onPress={() => setPricing(true)}
                />
              ) : undefined
            }
          >
            {t('catalogue:prices.title')}
          </SectionTitle>
          <GroupedList>
            {prices.map((r) => (
              <InfoRow
                key={r.id}
                label={`${t(`catalogue:prices.scope.${r.scope}`)}${r.scopeLabel ? ` · ${r.scopeLabel}` : ''} · ${t('catalogue:prices.fromShort')} ${formatDateTime(r.effectiveFrom, lang)}`}
                value={
                  <View style={{ gap: 2 }}>
                    <Text weight="bold">{formatMoney(r.price, lang)}</Text>
                    <Text variant="caption" color={colors.textMuted}>
                      {[
                        r.retailPrice
                          ? `${t('catalogue:prices.columns.retail')} ${formatMoney(r.retailPrice, lang)}`
                          : null,
                        r.mrp
                          ? `${t('catalogue:prices.columns.mrp')} ${formatMoney(r.mrp, lang)}`
                          : null,
                        `${r.taxRate}% GST`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                }
                right={
                  <Badge
                    tone={
                      state(r) === 'current'
                        ? 'success'
                        : state(r) === 'scheduled'
                          ? 'info'
                          : 'neutral'
                    }
                  >
                    {t(`catalogue:prices.state.${state(r)}`)}
                  </Badge>
                }
              />
            ))}
          </GroupedList>
        </Reveal>
      </ScrollView>

      <PriceSheet visible={pricing} productId={p.id} onClose={() => setPricing(false)} />

      <Sheet
        visible={photoSheet}
        onClose={() => setPhotoSheet(false)}
        title={t('mobile:manage.changePhoto')}
        subtitle={t('mobile:manage.photoHint')}
      >
        <Button
          icon="camera-outline"
          title={t('mobile:documents.takePhoto')}
          onPress={async () => {
            const perm = await ImagePicker.requestCameraPermissionsAsync();
            if (!perm.granted) return toast(t('mobile:documents.cameraDenied'), 'error');
            const r = await ImagePicker.launchCameraAsync({
              mediaTypes: ['images'],
              quality: 0.7,
              allowsEditing: true,
              aspect: [1, 1],
            });
            applyPhoto(r);
          }}
        />
        <Button
          variant="secondary"
          icon="images-outline"
          title={t('mobile:documents.choosePhoto')}
          onPress={async () => {
            const r = await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              quality: 0.8,
              allowsEditing: true,
              aspect: [1, 1],
            });
            applyPhoto(r);
          }}
        />
        {hasOwnPhoto ? (
          <Button
            variant="ghost"
            icon="trash-outline"
            title={t('mobile:manage.removePhoto')}
            onPress={() => {
              setPhoto(p.id, null);
              setPhotoSheet(false);
            }}
          />
        ) : null}
      </Sheet>

      <Sheet
        visible={unavailable}
        onClose={() => setUnavailable(false)}
        title={t('catalogue:products.unavailableDialog.title', { name })}
        subtitle={t('catalogue:products.unavailableDialog.body')}
      >
        <Field
          label={t('catalogue:products.fields.reasonEn')}
          placeholder={t('catalogue:products.unavailableDialog.example')}
          value={reasonEn}
          onChangeText={setReasonEn}
          maxLength={120}
        />
        <Field
          label={t('catalogue:products.fields.reasonHi')}
          value={reasonHi}
          onChangeText={setReasonHi}
          maxLength={120}
        />
        <Button
          icon="pause-circle-outline"
          title={t('mobile:manage.markUnavailable')}
          onPress={() => {
            change(
              {
                isAvailable: false,
                reasonEn: reasonEn.trim() || null,
                reasonHi: reasonHi.trim() || null,
              },
              'product.status',
            );
            setUnavailable(false);
          }}
        />
        <Button
          variant="ghost"
          title={t('common:actions.cancel')}
          onPress={() => setUnavailable(false)}
        />
      </Sheet>

      <Sheet
        visible={deactivating}
        onClose={() => setDeactivating(false)}
        title={t('masters:confirm.deactivateTitle', { name })}
        subtitle={t('catalogue:products.deactivateBody')}
      >
        <Button
          variant="danger"
          title={t('masters:actions.deactivate')}
          onPress={() => {
            change({ isActive: false }, 'product.status');
            setDeactivating(false);
          }}
        />
        <Button
          variant="ghost"
          title={t('common:actions.cancel')}
          onPress={() => setDeactivating(false)}
        />
      </Sheet>

      <Sheet
        visible={rules}
        onClose={() => setRulesOpen(false)}
        title={t('catalogue:products.sections.ordering')}
        subtitle={t('catalogue:products.sections.orderingHint')}
      >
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
          error={error}
        />
        <Button
          icon="checkmark"
          title={t('common:actions.save')}
          onPress={() => {
            const m = Number(min);
            const k = Number(multiple);
            if (!(m >= 1 && m <= 9999 && k >= 1 && k <= 9999))
              return setError(t('mobile:manage.badNumber'));
            change({ minOrderQty: m, orderMultiple: k }, 'product.update');
            setRulesOpen(false);
          }}
        />
        <Button
          variant="ghost"
          title={t('common:actions.cancel')}
          onPress={() => setRulesOpen(false)}
        />
      </Sheet>
    </View>
  );
}

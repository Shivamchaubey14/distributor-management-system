/**
 * Add or edit a retailer (FR-RET-04, -05): grouped sections (shop, contact,
 * address), the route shown as fixed (one route per distributor, DEC-052),
 * and for a new shop the option to capture its location there and then.
 * Checked with the same schema the API uses (@dms/contracts).
 */
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TextInput } from 'react-native';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { retailerInputSchema, type Retailer } from '@dms/contracts';
import { formatIndianMobile } from '@dms/domain';
import { apiErrorText } from '@/lib/api';
import { CaptureLocationSheet, accuracyQuality } from '@/components/retailers/capture-location';
import { toast } from '@/components/toast';
import { Button, Field, Text } from '@/components/ui';
import { ROUTE } from '@/lib/demo-orders';
import {
  retailerHref,
  useRetailers,
  type CapturedLocation,
  type RetailerInput,
} from '@/lib/demo-retailers';
import { colors, radii, shadows } from '@/theme';

type Values = Record<keyof RetailerInput, string>;
type Errors = Partial<Record<keyof RetailerInput, string>>;

const local = (e164: string | null) => (e164 ? formatIndianMobile(e164) : '');

export function RetailerForm({ retailer }: { retailer: Retailer | null }) {
  const { t } = useTranslation(['parties', 'mobile', 'validation', 'common']);
  const insets = useSafeAreaInsets();
  const add = useRetailers((s) => s.add);
  const update = useRetailers((s) => s.update);
  const [values, setValues] = useState<Values>({
    shopName: retailer?.shopName ?? '',
    ownerName: retailer?.ownerName ?? '',
    mobile: local(retailer?.mobile ?? null),
    altMobile: local(retailer?.altMobile ?? null),
    address: retailer?.address ?? '',
    locality: retailer?.locality ?? '',
    city: retailer?.city ?? '',
    pincode: retailer?.pincode ?? '',
  });
  const [errors, setErrors] = useState<Errors>({});
  const [location, setLocation] = useState<CapturedLocation | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [busy, setBusy] = useState(false);
  const refs = useRef<Partial<Record<keyof RetailerInput, ComponentRef<typeof TextInput> | null>>>(
    {},
  );

  const set = (k: keyof RetailerInput) => (v: string) => {
    setValues((s) => ({ ...s, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };
  const message = (code: string) => t(`validation:${code.replace(/^validation\./, '')}`);

  const save = () => {
    const parsed = retailerInputSchema.safeParse({
      shopName: values.shopName,
      ownerName: values.ownerName || null,
      mobile: values.mobile,
      altMobile: values.altMobile.trim() ? values.altMobile : null,
      address: values.address || null,
      locality: values.locality || null,
      city: values.city || null,
      pincode: values.pincode.trim() ? values.pincode.trim() : null,
      routeId: ROUTE.id,
    });
    if (!parsed.success) {
      const next: Errors = {};
      for (const issue of parsed.error.issues) {
        const k = issue.path[0] as keyof RetailerInput;
        if (!next[k]) next[k] = message(issue.message);
      }
      setErrors(next);
      const first = (Object.keys(values) as (keyof RetailerInput)[]).find((k) => next[k]);
      if (first) refs.current[first]?.focus();
      return;
    }
    const v = parsed.data;
    const input: RetailerInput = {
      shopName: v.shopName,
      ownerName: v.ownerName ?? null,
      mobile: v.mobile,
      altMobile: v.altMobile ?? null,
      address: v.address ?? null,
      locality: v.locality ?? null,
      city: v.city ?? null,
      pincode: v.pincode ?? null,
    };
    setBusy(true);
    // The demo waits a moment, as the request would; with the API the request is the wait.
    setTimeout(async () => {
      let result: Awaited<ReturnType<typeof add>>;
      try {
        result = await (retailer ? update(retailer.id, input) : add(input, location));
      } catch (err) {
        setBusy(false);
        Alert.alert(apiErrorText(t, err));
        return;
      }
      setBusy(false);
      if ('error' in result) {
        setErrors({ mobile: t('mobile:retailers.duplicate') });
        refs.current.mobile?.focus();
        return;
      }
      if (retailer) {
        toast(t('mobile:retailers.saved'));
        if (router.canGoBack()) router.back();
        else router.replace(retailerHref(retailer.id));
      } else {
        toast(t('mobile:retailers.added', { name: result.retailer.shopName }));
        router.replace(retailerHref(result.retailer.id));
      }
    }, 400);
  };

  const field = (
    k: keyof RetailerInput,
    label: string,
    extra: Partial<React.ComponentProps<typeof Field>> = {},
  ) => (
    <Field
      ref={(r) => {
        refs.current[k] = r;
      }}
      label={label}
      value={values[k]}
      onChangeText={set(k)}
      error={errors[k]}
      returnKeyType="next"
      {...extra}
    />
  );

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 24 }}
      >
        <Text variant="caption" color={colors.textMuted}>
          {t('parties:retailers.formHint')}
        </Text>

        <Section icon="storefront-outline" title={t('mobile:retailers.step.details')}>
          {field('shopName', t('parties:retailers.columns.shop'), {
            required: true,
            autoCapitalize: 'words',
            maxLength: 150,
          })}
          {field('ownerName', t('parties:retailers.fields.owner'), {
            autoCapitalize: 'words',
            maxLength: 120,
          })}
          <View style={{ gap: 6 }}>
            <Text variant="label">{t('mobile:retailers.route')}</Text>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                minHeight: 48,
                paddingHorizontal: 14,
                borderRadius: radii.md,
                backgroundColor: colors.primaryTint,
                borderWidth: 1,
                borderColor: colors.primarySoftHover,
              }}
            >
              <Ionicons name="navigate" size={18} color={colors.primary} />
              <Text weight="bold" style={{ flex: 1 }}>
                {ROUTE.name}
              </Text>
              <Ionicons name="lock-closed-outline" size={16} color={colors.textMuted} />
            </View>
            <Text variant="caption" color={colors.textMuted}>
              {t('mobile:retailers.routeNote')}
            </Text>
          </View>
        </Section>

        <Section icon="call-outline" title={t('mobile:retailers.contact')}>
          {field('mobile', t('parties:distributors.columns.mobile'), {
            required: true,
            prefix: '+91',
            keyboardType: 'phone-pad',
            maxLength: 11,
            helper: t('parties:retailers.mobileHelper'),
          })}
          {field('altMobile', t('parties:distributors.fields.altMobile'), {
            prefix: '+91',
            keyboardType: 'phone-pad',
            maxLength: 11,
          })}
        </Section>

        <Section icon="home-outline" title={t('parties:distributors.fields.address')}>
          {field('address', t('parties:distributors.fields.address1'), { maxLength: 255 })}
          {field('locality', t('parties:distributors.fields.locality'), { maxLength: 100 })}
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}>
              {field('city', t('parties:distributors.fields.city'), { maxLength: 80 })}
            </View>
            <View style={{ flex: 1 }}>
              {field('pincode', t('parties:distributors.fields.pincode'), {
                keyboardType: 'number-pad',
                maxLength: 6,
                returnKeyType: 'done',
              })}
            </View>
          </View>
        </Section>

        {retailer ? null : (
          <Section icon="location-outline" title={t('mobile:retailers.step.location')}>
            {location ? (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  padding: 12,
                  borderRadius: radii.md,
                  backgroundColor:
                    accuracyQuality(location.accuracyM) === 'good'
                      ? colors.successSoft
                      : colors.primarySoft,
                }}
              >
                <Ionicons name="location" size={20} color={colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text weight="bold">
                    {t('mobile:location.accuracy', { m: Math.round(location.accuracyM) })}
                  </Text>
                  <Text variant="caption" color={colors.textMuted}>
                    {t('mobile:location.coords', {
                      lat: location.latitude.toFixed(5),
                      lng: location.longitude.toFixed(5),
                    })}
                  </Text>
                </View>
                <Button
                  variant="ghost"
                  size="sm"
                  icon="refresh"
                  title={t('mobile:location.retry')}
                  onPress={() => setCapturing(true)}
                />
              </View>
            ) : (
              <>
                <Text variant="caption" color={colors.textMuted}>
                  {t('mobile:retailers.addLocationHint')}
                </Text>
                <Button
                  variant="secondary"
                  icon="locate"
                  title={t('mobile:location.capture')}
                  onPress={() => setCapturing(true)}
                />
              </>
            )}
          </Section>
        )}
      </ScrollView>

      <View
        style={{
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: Math.max(insets.bottom, 12),
          backgroundColor: colors.surface,
          borderTopWidth: 1,
          borderTopColor: colors.borderSubtle,
        }}
      >
        <Button
          icon="checkmark"
          title={retailer ? t('common:actions.save') : t('mobile:retailers.save')}
          loading={busy}
          disabled={busy}
          onPress={save}
        />
      </View>

      <CaptureLocationSheet
        visible={capturing}
        shopName={values.shopName || undefined}
        onClose={() => setCapturing(false)}
        onSave={(l) => {
          setLocation(l);
          setCapturing(false);
        }}
      />
    </KeyboardAvoidingView>
  );
}

function Section({
  icon,
  title,
  children,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  children: ReactNode;
}) {
  return (
    <View
      style={[
        {
          gap: 14,
          padding: 16,
          borderRadius: radii.lg + 4,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.borderSubtle,
        },
        shadows.sm,
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View
          style={{
            width: 30,
            height: 30,
            borderRadius: 10,
            backgroundColor: colors.primarySoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={icon} size={16} color={colors.primary} />
        </View>
        <Text variant="subheading" weight="bold">
          {title}
        </Text>
      </View>
      {children}
    </View>
  );
}

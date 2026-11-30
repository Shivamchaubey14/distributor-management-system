import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { localized } from '@dms/i18n';
import { LIVE } from '@/lib/api';
import { ScreenHeader } from '@/components/screen-header';
import { Chip, SectionTitle } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Field, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { distributorOf } from '@/lib/staff/dairy';
import {
  createDistributor,
  detailsOf,
  updateDistributor,
  type DistributorFormError,
  createDistributorLive,
  FORM_ERRORS,
  updateDistributorLive,
} from '@/lib/staff/parties';
import { colors, radii } from '@/theme';

/**
 * Add a distributor the dairy onboards itself (distributors.create), or edit
 * one (distributors.update), as the web's distributor form: firm and owner,
 * mobile they sign in with by OTP, email, GSTIN and PAN, address, and the
 * route they are on (changing it needs distributors.routes.assign).
 */
export default function StaffDistributorFormScreen() {
  const { t } = useTranslation(['parties', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const editing = id ? distributorOf(Number(id)) : undefined;
  const info = editing ? detailsOf(editing) : undefined;
  // The stored address reads "line, city, district, state pin"; editing starts from its first part.
  const line = info?.address.split(',').slice(0, -3).join(',').trim() ?? '';
  const pin = info?.address.match(/(\d{6})$/)?.[1] ?? '';
  const [firm, setFirm] = useState(editing?.firmName ?? '');
  const [owner, setOwner] = useState(editing?.ownerName ?? '');
  const [mobile, setMobile] = useState(editing?.mobile.replace('+91', '') ?? '');
  const [email, setEmail] = useState(info?.email ?? '');
  const [gstin, setGstin] = useState(info?.gstin ?? '');
  const [pan, setPan] = useState('');
  const [address, setAddress] = useState(line);
  const [city, setCity] = useState(info?.city ?? '');
  const [district, setDistrict] = useState(info?.district ?? '');
  const [pincode, setPincode] = useState(pin);
  const [routeId, setRouteId] = useState<number | null>(
    editing?.routeId ?? (staff.routes.length === 1 ? staff.routes[0]!.id : null),
  );
  const [error, setError] = useState<{ field: DistributorFormError } | null>(null);
  const canRoute = !editing || staff.can('distributors.routes.assign');

  const err = (f: DistributorFormError) =>
    error?.field === f
      ? {
          FIRM: t('mobile:manage.fillRequired'),
          OWNER: t('mobile:manage.fillRequired'),
          MOBILE: t('mobile:manage.badMobile'),
          MOBILE_TAKEN: t('mobile:manage.mobileTaken'),
          EMAIL: t('mobile:manage.badEmail'),
          GSTIN: t('mobile:manage.badGstin'),
          PAN: t('mobile:manage.badPan'),
          ADDRESS: t('mobile:manage.fillRequired'),
          PINCODE: t('mobile:manage.badPincode'),
          ROUTE: t('mobile:manage.pickScope'),
        }[f]
      : null;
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
    const input = {
      firmName: firm,
      ownerName: owner,
      mobile: `+91${mobile}`,
      email: email.trim() || null,
      gstin: gstin.trim() || null,
      pan: pan.trim() || null,
      address,
      city,
      district,
      pincode,
      routeId,
    };
    // An API refusal that is not about one field is shown as a message.
    const shown = (e: string) =>
      FORM_ERRORS.includes(e)
        ? setError({ field: e as DistributorFormError })
        : toast(t(`errors:${e}` as 'errors:INTERNAL_ERROR'), 'error');
    if (editing) {
      const e = LIVE
        ? await updateDistributorLive(editing.id, input)
        : updateDistributor(editing.id, { ...input, pan: input.pan }, staff.name);
      if (e) return shown(e);
      toast(t('parties:distributors.toast.saved', { name: input.firmName.trim() }));
      router.back();
      return;
    }
    const res = LIVE ? await createDistributorLive(input) : createDistributor(input, staff.name);
    if (typeof res === 'string') return shown(res);
    toast(t('parties:distributors.toast.created', { name: res.firmName, code: res.code ?? '' }));
    router.replace(`/distributors/${res.id}` as Href);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={
          editing
            ? t('parties:distributors.editTitle', { name: editing.firmName })
            : t('parties:distributors.add')
        }
        subtitle={
          editing ? t('parties:distributors.editHint') : t('parties:distributors.createHint')
        }
        fallback={'/distributors' as Href}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <SectionTitle>{t('parties:distributors.sections.business')}</SectionTitle>
        {box(
          <>
            <Field
              label={t('parties:distributors.fields.firm')}
              required
              value={firm}
              onChangeText={setFirm}
              maxLength={150}
              error={err('FIRM')}
            />
            <Field
              label={t('parties:distributors.fields.owner')}
              required
              value={owner}
              onChangeText={setOwner}
              maxLength={120}
              error={err('OWNER')}
            />
            <Field
              label={t('parties:distributors.columns.mobile')}
              helper={t('parties:distributors.fields.mobileHelper')}
              required
              prefix="+91"
              keyboardType="phone-pad"
              value={mobile}
              onChangeText={(v) => setMobile(v.replace(/\D/g, '').slice(0, 10))}
              error={err('MOBILE') ?? err('MOBILE_TAKEN')}
            />
            <Field
              label={t('parties:distributors.fields.email')}
              keyboardType="email-address"
              autoCapitalize="none"
              value={email}
              onChangeText={setEmail}
              maxLength={120}
              error={err('EMAIL')}
            />
            <Field
              label={t('parties:distributors.fields.gstin')}
              autoCapitalize="characters"
              value={gstin}
              onChangeText={setGstin}
              maxLength={15}
              error={err('GSTIN')}
            />
            <Field
              label={t('parties:distributors.fields.pan')}
              helper={
                editing && info
                  ? t('parties:distributors.fields.panKeep', { masked: info.panMasked })
                  : undefined
              }
              autoCapitalize="characters"
              value={pan}
              onChangeText={setPan}
              maxLength={10}
              error={err('PAN')}
            />
          </>,
        )}
        <SectionTitle>{t('parties:distributors.sections.address')}</SectionTitle>
        {box(
          <>
            <Field
              label={t('parties:distributors.fields.address1')}
              required
              value={address}
              onChangeText={setAddress}
              maxLength={200}
              error={err('ADDRESS')}
            />
            <Field
              label={t('parties:distributors.fields.city')}
              required
              value={city}
              onChangeText={setCity}
              maxLength={80}
            />
            <Field
              label={t('parties:distributors.fields.district')}
              value={district}
              onChangeText={setDistrict}
              maxLength={80}
            />
            <Field
              label={t('parties:distributors.fields.pincode')}
              required
              keyboardType="number-pad"
              value={pincode}
              onChangeText={(v) => setPincode(v.replace(/\D/g, '').slice(0, 6))}
              error={err('PINCODE')}
            />
          </>,
        )}
        <SectionTitle hint={t('parties:distributors.fields.routeHelper')}>
          {t('parties:distributors.sections.route')}
        </SectionTitle>
        {box(
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {staff.routes.map((r) => (
                <Chip
                  key={r.id}
                  label={localized(r.nameEn, r.nameHi, lang)}
                  on={routeId === r.id}
                  onPress={() => (canRoute ? setRouteId(r.id) : undefined)}
                />
              ))}
            </View>
            {err('ROUTE') ? (
              <Text variant="caption" color={colors.dangerText}>
                {err('ROUTE')}
              </Text>
            ) : null}
          </>,
        )}
        <Button
          icon="checkmark"
          title={editing ? t('common:actions.save') : t('parties:distributors.createAndActivate')}
          onPress={save}
        />
      </ScrollView>
    </View>
  );
}

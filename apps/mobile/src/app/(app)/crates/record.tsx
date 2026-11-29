import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { addDays, businessDateOf, type BusinessDate } from '@dms/domain';
import { formatBusinessDate } from '@dms/i18n';
import { apiErrorText } from '@/lib/api';
import { PressableScale } from '@/components/motion';
import { Stepper } from '@/components/orders/quantity';
import { ShopAvatar } from '@/components/retailers/parts';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { toast } from '@/components/toast';
import { Button, Text } from '@/components/ui';
import { crateBalance, useRetailers } from '@/lib/demo-retailers';
import { usePlatform } from '@/lib/staff/platform';
import { useLang } from '@/lib/i18n';
import { colors, radii, shadows } from '@/theme';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro bundles images through require.
const CRATE = require('../../../../assets/brand/crate.png');

type Kind = 'RETAILER_RETURN' | 'RETAILER_ISSUE';

/**
 * Record a return from a shop or an issue to a shop (FR-CRT-01..05, -14):
 * the kind, an active shop (searchable), the date (today or up to 3 days
 * back), the number of milk crates and notes. A return of more than the shop
 * holds warns but can still be saved.
 */
export default function RecordCratesScreen() {
  const { t } = useTranslation(['crates', 'mobile', 'common']);
  const lang = useLang();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ kind?: string; shop?: string }>();
  const retailers = useRetailers((s) => s.retailers);
  const moves = useRetailers((s) => s.moves);
  const record = useRetailers((s) => s.recordCrates);
  const today = businessDateOf(new Date());
  const [kind, setKind] = useState<Kind>(
    params.kind === 'RETAILER_ISSUE' ? 'RETAILER_ISSUE' : 'RETAILER_RETURN',
  );
  const [shopId, setShopId] = useState<number | null>(params.shop ? Number(params.shop) : null);
  const [date, setDate] = useState<BusinessDate>(today);
  const [quantity, setQuantity] = useState(0);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [warn, setWarn] = useState(false);
  // Back-dating allowed, as set in Settings (Q-16).
  const backdate = usePlatform((s) => s.settings.crates.backdateDays);
  const shop = retailers.find((r) => r.id === shopId) ?? null;
  const holds = shop ? crateBalance(moves, shop.id) : 0;
  const after = kind === 'RETAILER_RETURN' ? holds - quantity : holds + quantity;
  const dates = Array.from({ length: backdate + 1 }, (_, i) => addDays(today, -i));

  const save = async () => {
    let move: Awaited<ReturnType<typeof record>>;
    try {
      move = await record({
        kind,
        retailerId: shop!.id,
        date,
        quantity,
        notes: notes.trim() || null,
      });
    } catch (err) {
      setError(apiErrorText(t, err));
      return;
    }
    toast(
      t(kind === 'RETAILER_RETURN' ? 'crates:record.returnSaved' : 'crates:record.issueSaved', {
        number: move.number,
      }),
    );
    if (router.canGoBack()) router.back();
    else router.replace('/crates' as Href);
  };
  const submit = () => {
    if (!shop || quantity < 1) {
      setError(t('crates:record.missing'));
      return;
    }
    setError(null);
    // FR-CRT-14: a warning, not a block.
    if (kind === 'RETAILER_RETURN' && after < 0) setWarn(true);
    else save();
  };

  const dayLabel = (d: BusinessDate, i: number) =>
    i === 0
      ? t('mobile:crates.today')
      : i === 1
        ? t('mobile:crates.yesterday')
        : t('mobile:crates.daysAgo', { count: i });

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={
          kind === 'RETAILER_RETURN'
            ? t('mobile:crates.recordReturn')
            : t('mobile:crates.recordIssue')
        }
        fallback={'/crates' as Href}
      />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 24 }}
        >
          <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', gap: 10 }}>
            {(['RETAILER_RETURN', 'RETAILER_ISSUE'] as Kind[]).map((k) => {
              const on = kind === k;
              const ret = k === 'RETAILER_RETURN';
              return (
                <PressableScale
                  key={k}
                  style={{ flex: 1 }}
                  onPress={() => setKind(k)}
                  accessibilityLabel={t(`crates:kinds.${k}`)}
                >
                  <View
                    accessibilityState={{ checked: on }}
                    style={{
                      gap: 6,
                      padding: 14,
                      minHeight: 112,
                      borderRadius: radii.lg + 4,
                      borderWidth: on ? 2 : 1,
                      borderColor: on ? colors.primary : colors.border,
                      backgroundColor: on ? colors.primaryTint : colors.surface,
                    }}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Ionicons
                        name={ret ? 'arrow-down-circle' : 'arrow-up-circle'}
                        size={26}
                        color={ret ? colors.info : colors.primaryAccent}
                      />
                      <Ionicons
                        name={on ? 'radio-button-on' : 'radio-button-off'}
                        size={22}
                        color={on ? colors.primary : colors.borderStrong}
                      />
                    </View>
                    <Text weight="bold">{t(`crates:kinds.${k}`)}</Text>
                    <Text variant="caption" color={colors.textMuted}>
                      {t(`crates:kindsHint.${k}`)}
                    </Text>
                  </View>
                </PressableScale>
              );
            })}
          </View>

          <View style={{ gap: 6 }}>
            <Text variant="label">
              {t('crates:record.retailer')}
              <Text variant="label" color={colors.dangerText}>
                {' *'}
              </Text>
            </Text>
            <PressableScale
              onPress={() => setPicking(true)}
              accessibilityLabel={shop?.shopName ?? t('mobile:crates.pickShop')}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  minHeight: 64,
                  padding: 12,
                  borderRadius: radii.md,
                  borderWidth: 1,
                  borderColor: error && !shop ? colors.danger : colors.borderInput,
                  backgroundColor: colors.surface,
                }}
              >
                {shop ? (
                  <>
                    <ShopAvatar name={shop.shopName} size={40} />
                    <View style={{ flex: 1 }}>
                      <Text weight="bold" numberOfLines={1}>
                        {shop.shopName}
                      </Text>
                      <Text variant="caption" color={colors.textMuted}>
                        {shop.code} · {t('crates:record.holds', { count: holds })}
                      </Text>
                    </View>
                  </>
                ) : (
                  <>
                    <Ionicons name="storefront-outline" size={22} color={colors.textMuted} />
                    <Text color={colors.textMuted} style={{ flex: 1 }}>
                      {t('mobile:crates.pickShop')}
                    </Text>
                  </>
                )}
                <Ionicons name="chevron-down" size={20} color={colors.textMuted} />
              </View>
            </PressableScale>
          </View>

          <View style={{ gap: 6 }}>
            <Text variant="label">{t('crates:record.date')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {dates.map((d, i) => {
                const on = date === d;
                return (
                  <Pressable
                    key={d}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={formatBusinessDate(d, lang, 'long')}
                    onPress={() => setDate(d)}
                    style={{
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                      borderRadius: radii.lg,
                      backgroundColor: on ? colors.primary : colors.surface,
                      borderWidth: 1,
                      borderColor: on ? colors.primary : colors.primarySoftHover,
                      alignItems: 'center',
                    }}
                  >
                    <Text
                      variant="label"
                      weight="bold"
                      color={on ? colors.textOnPrimary : colors.primaryText}
                      singleLine
                    >
                      {dayLabel(d, i)}
                    </Text>
                    <Text
                      variant="caption"
                      color={on ? 'rgba(255,255,255,0.85)' : colors.textMuted}
                      singleLine
                    >
                      {formatBusinessDate(d, lang).replace(/\s\d{4}$/, '')}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text variant="caption" color={colors.textMuted}>
              {t('crates:record.dateHelper')}
            </Text>
          </View>

          <View
            style={[
              {
                gap: 12,
                padding: 16,
                borderRadius: radii.lg + 4,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: error && quantity < 1 ? colors.danger : colors.borderSubtle,
                alignItems: 'center',
              },
              shadows.sm,
            ]}
          >
            <Text weight="bold">{t('mobile:crates.howMany')}</Text>
            <Image source={CRATE} style={{ width: 96, height: 66 }} resizeMode="contain" />
            <Stepper
              value={quantity}
              onChange={setQuantity}
              labels={{
                increase: t('crates:lines.increase', { name: t('crates:record.crates') }),
                decrease: t('crates:lines.decrease', { name: t('crates:record.crates') }),
                quantity: t('crates:lines.quantity', { name: t('crates:record.crates') }),
              }}
            />
            {shop && quantity > 0 ? (
              <Text
                variant="caption"
                weight="bold"
                color={after < 0 ? colors.dangerText : colors.primaryText}
              >
                {t('mobile:crates.afterSave', { count: after })}
              </Text>
            ) : null}
          </View>

          <View style={{ gap: 6 }}>
            <Text variant="label">{t('crates:record.notes')}</Text>
            <TextInput
              value={notes}
              onChangeText={setNotes}
              multiline
              maxLength={500}
              accessibilityLabel={t('crates:record.notes')}
              style={{
                minHeight: 72,
                padding: 12,
                borderRadius: radii.md,
                borderWidth: 1,
                borderColor: colors.borderInput,
                backgroundColor: colors.surface,
                color: colors.text,
                textAlignVertical: 'top',
                fontSize: 15,
              }}
            />
          </View>
          {error ? (
            <Text color={colors.dangerText} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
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
            title={
              kind === 'RETAILER_RETURN'
                ? t('crates:record.saveReturn')
                : t('crates:record.saveIssue')
            }
            onPress={submit}
          />
        </View>
      </KeyboardAvoidingView>

      <ShopPicker
        visible={picking}
        onClose={() => setPicking(false)}
        onPick={(id) => {
          setShopId(id);
          setError(null);
          setPicking(false);
        }}
      />
      <Sheet
        visible={warn}
        onClose={() => setWarn(false)}
        title={t('crates:record.negativeTitle')}
        subtitle={t('crates:record.negativeWarning')}
      >
        <Button
          variant="primary"
          title={t('crates:record.saveAnyway')}
          onPress={() => {
            setWarn(false);
            save();
          }}
        />
        <Button variant="ghost" title={t('common:actions.back')} onPress={() => setWarn(false)} />
      </Sheet>
    </View>
  );
}

/** Active shops only (FR-RET-07), searchable, with what each holds. */
function ShopPicker({
  visible,
  onClose,
  onPick,
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (id: number) => void;
}) {
  const { t } = useTranslation(['mobile', 'crates']);
  const retailers = useRetailers((s) => s.retailers);
  const moves = useRetailers((s) => s.moves);
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const list = useMemo(
    () =>
      retailers
        .filter((r) => r.status === 'ACTIVE')
        .filter(
          (r) =>
            !needle ||
            r.shopName.toLowerCase().includes(needle) ||
            r.code.toLowerCase().includes(needle) ||
            (r.ownerName ?? '').toLowerCase().includes(needle),
        )
        .sort((a, b) => a.shopName.localeCompare(b.shopName)),
    [retailers, needle],
  );
  return (
    <Sheet visible={visible} onClose={onClose} title={t('mobile:crates.pickShop')}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 12,
          minHeight: 46,
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: colors.border,
        }}
      >
        <Ionicons name="search" size={18} color={colors.textMuted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={t('mobile:crates.searchShop')}
          placeholderTextColor={colors.textDisabled}
          accessibilityLabel={t('mobile:crates.searchShop')}
          style={{ flex: 1, paddingVertical: 8, color: colors.text, fontSize: 15 }}
        />
      </View>
      {list.length === 0 ? (
        <Text color={colors.textMuted}>{t('mobile:crates.noShops')}</Text>
      ) : (
        list.map((r) => (
          <PressableScale key={r.id} onPress={() => onPick(r.id)} accessibilityLabel={r.shopName}>
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 }}
            >
              <ShopAvatar name={r.shopName} size={40} />
              <View style={{ flex: 1 }}>
                <Text weight="bold" numberOfLines={1}>
                  {r.shopName}
                </Text>
                <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                  {r.code} · {r.ownerName}
                </Text>
              </View>
              <Text variant="caption" weight="bold" color={colors.primaryText}>
                {t('crates:record.holds', { count: crateBalance(moves, r.id) })}
              </Text>
            </View>
          </PressableScale>
        ))
      )}
    </Sheet>
  );
}

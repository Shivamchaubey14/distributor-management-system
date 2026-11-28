/**
 * The top of Home: a compact greeting, the balance hero (what the distributor
 * owes, as banking apps lead with the balance) and the quick-action row.
 */
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, type Href } from 'expo-router';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { toPaise } from '@dms/domain';
import { formatBusinessDate, formatMoney } from '@dms/i18n';
import { PressableScale } from '@/components/motion';
import { Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { colors, radii, shadows } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

export interface HomeProfile {
  fullName: string;
  firmName: string;
  code: string;
  route: string;
}

/** Date, "Namaste, name" and the firm line, compact like an app greeting. */
export function Greeting({ today, profile }: { today: string; profile?: HomeProfile }) {
  const { t } = useTranslation(['portal', 'mobile']);
  const lang = useLang();
  return (
    <View style={{ gap: 2, paddingHorizontal: 4 }}>
      <Text variant="label" color={colors.textMuted} singleLine>
        {formatBusinessDate(today, lang, 'long')}
      </Text>
      <Text variant="title" weight="bold" singleLine>
        {profile ? t('portal:home.welcome', { name: profile.fullName }) : t('mobile:home.greeting')}
      </Text>
      {profile ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Ionicons name="storefront-outline" size={14} color={colors.primaryText} />
          <Text variant="label" color={colors.primaryText} singleLine style={{ flexShrink: 1 }}>
            {[profile.firmName, profile.code, profile.route].join(' · ')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** What the distributor owes (or has paid ahead), with short-supply credit. */
export function BalanceHero({ outstanding, credit }: { outstanding: string; credit: string }) {
  const { t } = useTranslation('accounts');
  const lang = useLang();
  const advance = toPaise(outstanding) < 0;
  return (
    <PressableScale
      onPress={() => router.push('/account' as Href)}
      accessibilityLabel={t('home.view')}
    >
      <View style={[{ borderRadius: radii.lg + 8, overflow: 'hidden' }, shadows.md]}>
        <LinearGradient
          colors={[colors.primaryAccent, colors.primary, colors.primaryActive]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        {/* Soft light shapes, as on the brand mark. */}
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            right: -50,
            top: -60,
            width: 180,
            height: 180,
            borderRadius: 90,
            backgroundColor: 'rgba(255,255,255,0.12)',
          }}
        />
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            right: 40,
            bottom: -70,
            width: 140,
            height: 140,
            borderRadius: 70,
            backgroundColor: 'rgba(255,255,255,0.08)',
          }}
        />
        <View style={{ padding: 20, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name="wallet-outline" size={18} color="rgba(255,255,255,0.9)" />
            <Text variant="label" weight="semibold" color="rgba(255,255,255,0.9)" singleLine>
              {advance ? t('totals.advance') : t('totals.outstanding')}
            </Text>
          </View>
          <Text
            variant="display"
            weight="bold"
            color={colors.textOnPrimary}
            singleLine
            style={{ fontSize: 34, lineHeight: 42 }}
          >
            {formatMoney(outstanding.replace(/^-/, ''), lang)}
          </Text>
          {toPaise(credit) > 0 ? (
            <Text variant="caption" color="rgba(255,255,255,0.85)" singleLine>
              {t('home.credit', { amount: formatMoney(credit, lang) })}
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: 8 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: radii.full,
                backgroundColor: colors.surface,
              }}
            >
              <Text variant="label" weight="bold" color={colors.primaryText} singleLine>
                {t('home.view')}
              </Text>
              <Ionicons name="arrow-forward" size={14} color={colors.primaryText} />
            </View>
          </View>
        </View>
      </View>
    </PressableScale>
  );
}

/** Four round actions in a row, the way mobile apps place their main shortcuts. */
export function QuickActionsRow() {
  const { t } = useTranslation(['portal', 'nav']);
  const actions: { label: string; icon: IconName; to: Href }[] = [
    { label: t('nav:newOrder'), icon: 'add', to: '/orders/new' },
    { label: t('nav:retailers'), icon: 'storefront-outline', to: '/retailers' },
    {
      label: t('portal:home.returnCrates'),
      icon: 'cube-outline',
      to: '/crates/record?kind=RETAILER_RETURN' as Href,
    },
    // DEC-074: the assistant places, changes and cancels orders and opens payment.
    { label: t('nav:assistant'), icon: 'sparkles-outline', to: '/assistant' as Href },
  ];
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
      {actions.map((a, i) => (
        <PressableScale
          key={a.label}
          onPress={() => router.navigate(a.to)}
          accessibilityLabel={a.label}
          style={{ flex: 1, alignItems: 'center', gap: 8 }}
        >
          {i === 0 ? (
            <LinearGradient
              colors={[colors.primaryAccent, colors.primary]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[styles.action, shadows.sm]}
            >
              <Ionicons name={a.icon} size={26} color={colors.textOnPrimary} />
            </LinearGradient>
          ) : (
            <View
              style={[
                styles.action,
                {
                  backgroundColor: colors.surface,
                  borderWidth: 1,
                  borderColor: colors.primarySoftHover,
                },
                shadows.sm,
              ]}
            >
              <Ionicons name={a.icon} size={24} color={colors.primary} />
            </View>
          )}
          <Text variant="caption" weight="semibold" align="center" singleLine>
            {a.label}
          </Text>
        </PressableScale>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  action: {
    width: 58,
    height: 58,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

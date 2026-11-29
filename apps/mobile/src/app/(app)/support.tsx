import { Ionicons } from '@expo/vector-icons';
import { type Href } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, ScrollView, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { formatIndianMobile } from '@dms/domain';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { Text } from '@/components/ui';
import { usePlatform } from '@/lib/staff/platform';
import { colors, radii, shadows } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** Help and support (FR-PRF-06): the dairy's contacts, tap to act, and common questions. */
export default function SupportScreen() {
  const { t } = useTranslation('mobile');
  const [open, setOpen] = useState<number | null>(0);
  // The dairy's contacts as set in Settings (staff app or web).
  const SUPPORT = usePlatform((s) => s.settings.support);
  const contacts: {
    icon: IconName;
    label: string;
    value: string;
    url: string | null;
    color: string;
    bg: string;
  }[] = [
    {
      icon: 'call',
      label: t('support.call'),
      value: SUPPORT.phone ? formatIndianMobile(SUPPORT.phone) : '—',
      url: SUPPORT.phone ? `tel:${SUPPORT.phone}` : null,
      color: colors.success,
      bg: colors.successSoft,
    },
    {
      icon: 'logo-whatsapp',
      label: t('support.whatsapp'),
      value: SUPPORT.whatsapp ? formatIndianMobile(SUPPORT.whatsapp) : t('support.noWhatsapp'),
      url: SUPPORT.whatsapp ? `https://wa.me/${SUPPORT.whatsapp.replace('+', '')}` : null,
      color: colors.success,
      bg: colors.successSoft,
    },
    {
      icon: 'mail',
      label: t('support.email'),
      value: SUPPORT.email ?? '—',
      url: SUPPORT.email ? `mailto:${SUPPORT.email}` : null,
      color: colors.info,
      bg: colors.infoSoft,
    },
  ];
  const faq = [1, 2, 3, 4] as const;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title={t('support.title')} fallback={'/more' as Href} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }}>
        <Reveal index={0}>
          <GroupedList>
            {contacts.map((c) => (
              <PressableScale
                key={c.label}
                onPress={c.url ? () => void Linking.openURL(c.url!) : undefined}
                accessibilityLabel={`${c.label}: ${c.value}`}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    padding: 14,
                    opacity: c.url ? 1 : 0.55,
                  }}
                >
                  <View
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 22,
                      backgroundColor: c.bg,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Ionicons name={c.icon} size={22} color={c.color} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text weight="bold">{c.label}</Text>
                    <Text variant="caption" color={colors.textMuted} numberOfLines={1}>
                      {c.value}
                    </Text>
                  </View>
                  {c.url ? (
                    <Ionicons name="open-outline" size={18} color={colors.textMuted} />
                  ) : null}
                </View>
              </PressableScale>
            ))}
          </GroupedList>
        </Reveal>

        <Reveal index={1} style={{ gap: 10 }}>
          <Text variant="heading" weight="bold" style={{ paddingHorizontal: 4 }}>
            {t('support.faq')}
          </Text>
          {faq.map((n, i) => {
            const expanded = open === i;
            return (
              <PressableScale
                key={n}
                onPress={() => setOpen(expanded ? null : i)}
                accessibilityLabel={t(`support.q${n}`)}
              >
                <View
                  accessibilityState={{ expanded }}
                  style={[
                    {
                      gap: 8,
                      padding: 14,
                      borderRadius: radii.lg + 4,
                      backgroundColor: colors.surface,
                      borderWidth: 1,
                      borderColor: expanded ? colors.primarySoftHover : colors.borderSubtle,
                    },
                    shadows.sm,
                  ]}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Text weight="bold" style={{ flex: 1 }}>
                      {t(`support.q${n}`)}
                    </Text>
                    <Ionicons
                      name={expanded ? 'chevron-up' : 'chevron-down'}
                      size={18}
                      color={colors.textMuted}
                    />
                  </View>
                  {expanded ? (
                    <Animated.View entering={FadeIn.duration(180)}>
                      <Text color={colors.textSecondary}>{t(`support.a${n}`)}</Text>
                    </Animated.View>
                  ) : null}
                </View>
              </PressableScale>
            );
          })}
        </Reveal>
      </ScrollView>
    </View>
  );
}

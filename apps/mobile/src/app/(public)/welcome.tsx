import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Trans, useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { BrandHeader } from '@/components/brand';
import { Button, Screen, Text, type IconName } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { colors, radii, shadows } from '@/theme';

/** Welcome, as the web sign-in panel: logo, headline, the three points, then the buttons. */
export default function WelcomeScreen() {
  const { t } = useTranslation(['auth', 'common']);
  const lang = useLang();
  const points: { icon: IconName; text: string }[] = [
    { icon: 'sunny-outline', text: t('auth:brand.point1') },
    { icon: 'cube-outline', text: t('auth:brand.point2') },
    { icon: 'language-outline', text: t('auth:brand.point3') },
  ];
  const headline = lang === 'hi' ? undefined : { fontFamily: 'Quicksand_700Bold' };
  return (
    <Screen edges={['top', 'bottom']} contentStyle={{ gap: 28, paddingTop: 24 }}>
      <BrandHeader width={240} />
      <View style={{ gap: 10 }}>
        <Text variant="display" style={[{ fontSize: 34, lineHeight: 42 }, headline]}>
          <Trans
            t={t}
            i18nKey="auth:brand.headline"
            components={{
              em: (
                <Text
                  variant="display"
                  color={colors.primaryText}
                  style={[{ fontSize: 34, lineHeight: 42 }, headline]}
                />
              ),
            }}
          />
        </Text>
        <Text color={colors.textSecondary}>{t('common:tagline')}</Text>
      </View>
      <View style={{ gap: 14 }}>
        {points.map((p) => (
          <View key={p.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: radii.md,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.primarySoftHover,
                alignItems: 'center',
                justifyContent: 'center',
                ...shadows.sm,
              }}
            >
              <Ionicons name={p.icon} size={20} color={colors.primary} />
            </View>
            <Text variant="subheading" style={{ flex: 1 }}>
              {p.text}
            </Text>
          </View>
        ))}
      </View>
      <View style={{ gap: 12, marginTop: 8 }}>
        <Button title={t('auth:login.title')} onPress={() => router.push('/login')} />
        <Button
          variant="secondary"
          title={`${t('auth:login.newDistributor')} ${t('auth:login.registerHere')}`}
          onPress={() => router.push('/register')}
        />
      </View>
    </Screen>
  );
}

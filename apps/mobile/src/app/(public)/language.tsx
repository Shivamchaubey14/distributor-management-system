import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import type { Language } from '@dms/domain';
import { BrandHeader } from '@/components/brand';
import { Button, Screen, Text } from '@/components/ui';
import { applyLanguage, useLang } from '@/lib/i18n';
import { useSession } from '@/stores/session';
import { colors, radii } from '@/theme';

const OPTIONS: { value: Language; label: string; sample: string }[] = [
  { value: 'en', label: 'English', sample: 'Fresh every morning' },
  { value: 'hi', label: 'हिन्दी', sample: 'हर सुबह ताज़ा' },
];

/** First launch only: pick English or Hindi (both labels are shown in their own script). */
export default function LanguageScreen() {
  const { t } = useTranslation('mobile');
  const current = useLang();
  const [choice, setChoice] = useState<Language>(current);
  const setLanguage = useSession((s) => s.setLanguage);

  return (
    <Screen edges={['top', 'bottom']}>
      <BrandHeader />
      <View style={{ gap: 4 }}>
        <Text variant="title" quicksand>
          {t('language.title')}
        </Text>
        <Text color={colors.textMuted}>{t('language.subtitle')}</Text>
      </View>
      <View accessibilityRole="radiogroup" style={{ gap: 12 }}>
        {OPTIONS.map((o) => {
          const on = choice === o.value;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => {
                setChoice(o.value);
                applyLanguage(o.value);
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                padding: 16,
                borderRadius: radii.lg,
                borderWidth: on ? 2 : 1,
                borderColor: on ? colors.primary : colors.border,
                backgroundColor: on ? colors.primarySoft : colors.surface,
              }}
            >
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: on ? colors.primaryAccent : colors.primaryTint,
                }}
              >
                <Text
                  variant="heading"
                  color={on ? colors.textOnPrimary : colors.primaryText}
                  style={{
                    fontFamily:
                      o.value === 'hi' ? 'TiroDevanagariHindi_400Regular' : 'Outfit_700Bold',
                  }}
                >
                  {o.value === 'hi' ? 'अ' : 'A'}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  variant="subheading"
                  style={o.value === 'hi' ? { fontFamily: 'TiroDevanagariHindi_400Regular' } : null}
                >
                  {o.label}
                </Text>
                <Text
                  variant="caption"
                  color={colors.textMuted}
                  style={o.value === 'hi' ? { fontFamily: 'TiroDevanagariHindi_400Regular' } : null}
                >
                  {o.sample}
                </Text>
              </View>
              <Ionicons
                name={on ? 'radio-button-on' : 'radio-button-off'}
                size={24}
                color={on ? colors.primary : colors.borderStrong}
              />
            </Pressable>
          );
        })}
      </View>
      <Button
        title={t('language.continue')}
        icon="arrow-forward"
        onPress={() => {
          setLanguage(choice);
          router.replace('/welcome');
        }}
      />
    </Screen>
  );
}

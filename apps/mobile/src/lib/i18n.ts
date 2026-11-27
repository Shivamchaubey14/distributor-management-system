/**
 * The shared English and Hindi catalogues (@dms/i18n), the same text as the
 * web app, bound to React through react-i18next. The phone's language is the
 * default until the user picks one on the first screen.
 */
import { getLocales } from 'expo-localization';
import { initReactI18next, useTranslation } from 'react-i18next';
import { createI18n } from '@dms/i18n';
import type { Language } from '@dms/domain';

export const deviceLanguage = (): Language =>
  getLocales()[0]?.languageCode === 'hi' ? 'hi' : 'en';

export const i18n = createI18n(deviceLanguage(), (instance) => instance.use(initReactI18next), {
  react: { useSuspense: false },
});

export function applyLanguage(lang: Language) {
  if (i18n.language !== lang) void i18n.changeLanguage(lang);
}

/** The current language; re-renders when it changes. */
export function useLang(): Language {
  const { i18n: current } = useTranslation();
  return current.language === 'hi' ? 'hi' : 'en';
}

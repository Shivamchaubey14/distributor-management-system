import { initReactI18next, useTranslation } from 'react-i18next';
import { LANGUAGES, type Language } from '@dms/domain';
import { createI18n, DEFAULT_LANGUAGE } from '@dms/i18n';

const STORAGE_KEY = 'dms.language';

function readStoredLanguage(): Language {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && (LANGUAGES as readonly string[]).includes(stored)) return stored as Language;
  } catch {
    // Storage can be unavailable (private mode); fall back to the default.
  }
  return DEFAULT_LANGUAGE;
}

/** True when the user has picked a language on this device. */
export function hasStoredLanguage(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

function applyDocumentLanguage(lang: Language): void {
  document.documentElement.lang = lang;
}

export const i18n = createI18n(readStoredLanguage(), (instance) => instance.use(initReactI18next));
applyDocumentLanguage(i18n.language as Language);

i18n.on('languageChanged', (lang) => {
  applyDocumentLanguage(lang as Language);
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Ignore: the choice still applies for this session.
  }
});

/** Current language, typed. */
export function useLanguage(): Language {
  const { i18n: instance } = useTranslation();
  return (instance.resolvedLanguage ?? instance.language) as Language;
}

export async function setLanguage(lang: Language): Promise<void> {
  await i18n.changeLanguage(lang);
}

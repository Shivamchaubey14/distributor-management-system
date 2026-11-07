import i18next, { type i18n as I18n, type InitOptions } from 'i18next';
import type { Language } from '@dms/domain';
import { NAMESPACES, resources } from './resources';

export * from './format';
export { NAMESPACES, resources, type Namespace } from './resources';

export const DEFAULT_LANGUAGE: Language = 'en';

/**
 * Creates an isolated i18next instance with the shared catalogues. Web and
 * mobile add their React binding (react-i18next) via `use()` before init.
 */
export function createI18n(
  lang: Language = DEFAULT_LANGUAGE,
  extend?: (instance: I18n) => I18n,
  options: Partial<InitOptions> = {},
): I18n {
  const base = i18next.createInstance();
  const instance = extend ? extend(base) : base;
  void instance.init({
    resources,
    lng: lang,
    fallbackLng: DEFAULT_LANGUAGE,
    ns: NAMESPACES,
    defaultNS: 'common',
    interpolation: { escapeValue: false },
    returnNull: false,
    initAsync: false,
    ...options,
  });
  return instance;
}

/**
 * Translates a validation key produced by the shared Zod schemas
 * ("validation.quantity.min") with optional params.
 */
export function translateValidation(
  i18n: I18n,
  key: string,
  params?: Record<string, unknown>,
): string {
  const path = key.startsWith('validation.') ? key.slice('validation.'.length) : key;
  return i18n.t(path, {
    ns: 'validation',
    ...params,
    defaultValue: i18n.t('invalid', { ns: 'validation' }),
  });
}

/** Translates an API error code, falling back to the generic error. */
export function translateError(i18n: I18n, code: string | undefined): string {
  if (!code) return i18n.t('INTERNAL_ERROR', { ns: 'errors' });
  return i18n.t(code, { ns: 'errors', defaultValue: i18n.t('INTERNAL_ERROR', { ns: 'errors' }) });
}

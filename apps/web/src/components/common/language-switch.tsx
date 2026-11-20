import { TbLanguage as Languages } from 'react-icons/tb';
import { useTranslation } from 'react-i18next';
import { LANGUAGES, type Language } from '@dms/domain';
import { setLanguage, useLanguage } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/** English / हिन्दी switch; persists the choice (NFR-I18N-03). */
export function LanguageSwitch({ className }: { className?: string }) {
  const { t } = useTranslation();
  const lang = useLanguage();
  return (
    <div
      role="radiogroup"
      aria-label={t('language.label')}
      className={cn(
        'inline-flex items-center gap-1 rounded-full bg-primary-soft p-1 ring-1 ring-primary-soft-hover',
        className,
      )}
    >
      <span className="flex size-8 items-center justify-center rounded-full bg-surface text-primary-text shadow-sm">
        <Languages className="size-4" aria-hidden />
      </span>
      {LANGUAGES.map((code: Language) => {
        const active = lang === code;
        return (
          <button
            key={code}
            type="button"
            role="radio"
            aria-checked={active}
            lang={code}
            onClick={() => void setLanguage(code)}
            className={cn(
              'h-8 rounded-full px-3.5 text-label font-semibold transition-colors',
              active
                ? 'bg-gradient-to-r from-primary to-primary-hover text-text-on-primary shadow-sm'
                : 'text-primary-text hover:bg-surface/80',
            )}
          >
            {t(`language.${code}`)}
          </button>
        );
      })}
    </div>
  );
}

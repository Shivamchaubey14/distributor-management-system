import type { Language } from '@dms/domain';
import { Segmented } from '@/components/ui';
import { applyLanguage, useLang } from '@/lib/i18n';
import { useSession } from '@/stores/session';

/** English / हिन्दी pill, as in the web header. Saves the choice. */
export function LanguageSwitch({ size = 'sm' }: { size?: 'sm' | 'md' }) {
  const lang = useLang();
  const setLanguage = useSession((s) => s.setLanguage);
  return (
    <Segmented<Language>
      size={size}
      label="Language / भाषा"
      value={lang}
      onChange={(v) => {
        setLanguage(v);
        applyLanguage(v);
      }}
      options={[
        { value: 'en', label: 'English', fontFamily: 'Nunito_700Bold' },
        { value: 'hi', label: 'हिन्दी', fontFamily: 'TiroDevanagariHindi_400Regular' },
      ]}
    />
  );
}

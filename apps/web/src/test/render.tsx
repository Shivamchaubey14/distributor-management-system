import { render, type RenderOptions } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import type { Language } from '@dms/domain';
import { TooltipProvider } from '@/components/ui/primitives';
import { i18n } from '@/lib/i18n';

function Providers({ children }: { children: ReactNode }) {
  return (
    <I18nextProvider i18n={i18n}>
      <TooltipProvider>{children}</TooltipProvider>
    </I18nextProvider>
  );
}

export async function renderUi(
  ui: ReactElement,
  { lang = 'en', ...options }: RenderOptions & { lang?: Language } = {},
) {
  await i18n.changeLanguage(lang);
  return render(ui, { wrapper: Providers, ...options });
}

/** Collects translation keys requested but missing from the catalogues. */
export function trackMissingKeys(): { keys: string[]; stop: () => void } {
  const keys: string[] = [];
  const previous = i18n.options.saveMissing;
  i18n.options.saveMissing = true;
  const handler = (lngs: readonly string[], ns: string, key: string) => {
    keys.push(`${lngs.join(',')}:${ns}:${key}`);
  };
  i18n.on('missingKey', handler);
  return {
    keys,
    stop: () => {
      i18n.off('missingKey', handler);
      i18n.options.saveMissing = previous;
    },
  };
}

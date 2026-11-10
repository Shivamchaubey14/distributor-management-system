import { TbBox as Boxes, TbLanguage as Languages, TbSunrise as Sunrise } from 'react-icons/tb';
import { Trans, useTranslation } from 'react-i18next';
import { Outlet } from 'react-router';
import { LanguageSwitch } from '@/components/common/language-switch';
import { BrandMark } from '@/app/shell-parts';

/**
 * Two-column sign-in layout: brand panel on large screens, form on the right.
 * On large screens one grid holds both columns, so the headline and the form
 * share a row and start at the same height ("Your one stop solution…" level
 * with "Sign in"); the spacer rows above and below keep that row centred.
 */
export function AuthLayout() {
  const { t } = useTranslation(['auth', 'common']);
  const points = [
    { icon: Sunrise, text: t('brand.point1') },
    { icon: Boxes, text: t('brand.point2') },
    { icon: Languages, text: t('brand.point3') },
  ];

  return (
    <div className="relative grid min-h-dvh bg-bg lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-[auto_1fr_auto_1fr]">
      {/* Saffron sign-in: a warm light panel behind the left column. */}
      <div
        className="pointer-events-none absolute inset-y-0 left-0 hidden w-[calc(100%*5/11)] overflow-hidden border-r border-primary-soft-hover bg-gradient-to-br from-primary-tint via-primary-soft to-primary-soft-hover lg:block"
        aria-hidden
      >
        <span className="absolute -right-24 -top-24 size-80 rounded-full bg-surface/50" />
        <span className="absolute -bottom-32 right-10 size-96 rounded-full bg-primary-muted/20" />
      </div>

      {/* Row 1: logo on the panel, language switch over the form. */}
      <div className="relative z-10 hidden px-12 pt-12 lg:col-start-1 lg:row-start-1 lg:block">
        <BrandMark />
      </div>
      <div className="relative z-10 flex items-center justify-between gap-4 px-4 pt-6 sm:px-8 lg:col-start-2 lg:row-start-1">
        <span className="lg:hidden">
          <BrandMark />
        </span>
        <LanguageSwitch className="ml-auto" />
      </div>

      {/* Row 3: headline and form, top edges level. */}
      <div className="relative z-10 hidden max-w-xl px-12 lg:col-start-1 lg:row-start-3 lg:block">
        <p className="font-quicksand text-[2.5rem] font-semibold leading-[3rem] tracking-[-0.01em] text-text">
          <Trans
            t={t}
            i18nKey="brand.headline"
            components={{ em: <em className="not-italic text-primary-text" /> }}
          />
        </p>
        <p className="mt-3 text-base text-text-secondary">{t('common:tagline')}</p>
        <ul className="mt-10 flex flex-col gap-4">
          {points.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-center gap-3 text-base font-semibold text-text">
              <span className="flex size-10 items-center justify-center rounded-md bg-surface text-primary shadow-xs ring-1 ring-primary-soft-hover">
                <Icon className="size-5" aria-hidden />
              </span>
              {text}
            </li>
          ))}
        </ul>
      </div>
      <main
        id="main"
        className="relative z-10 flex justify-center px-4 py-10 sm:px-8 lg:col-start-2 lg:row-start-3 lg:py-0 [&_h1]:font-quicksand [&_h1]:font-bold"
      >
        <div className="w-full max-w-md">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

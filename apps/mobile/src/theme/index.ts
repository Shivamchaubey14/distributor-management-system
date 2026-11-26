/**
 * Mobile theme: the shared Saffron design tokens (@dms/design-tokens), the
 * same colours, radii and type scale as the web app, plus the font families
 * loaded in the root layout.
 *
 * React Native cannot pick a weight from one family on Android, so each
 * weight is its own family. Hindi uses Tiro Devanagari Hindi (one weight).
 */
import { Nunito_400Regular } from '@expo-google-fonts/nunito/400Regular';
import { Nunito_600SemiBold } from '@expo-google-fonts/nunito/600SemiBold';
import { Nunito_700Bold } from '@expo-google-fonts/nunito/700Bold';
import { Quicksand_700Bold } from '@expo-google-fonts/quicksand/700Bold';
import { Outfit_600SemiBold } from '@expo-google-fonts/outfit/600SemiBold';
import { Outfit_700Bold } from '@expo-google-fonts/outfit/700Bold';
import { TiroDevanagariHindi_400Regular } from '@expo-google-fonts/tiro-devanagari-hindi/400Regular';
import {
  HINDI_LINE_HEIGHT_FACTOR,
  colors,
  nativeShadows,
  radii,
  spacing,
  statusTone,
  typeScale,
} from '@dms/design-tokens';
import type { Language } from '@dms/domain';

export { colors, radii, spacing, statusTone };
export const shadows = nativeShadows;

export const fontFiles = {
  Nunito_400Regular,
  Nunito_600SemiBold,
  Nunito_700Bold,
  Outfit_600SemiBold,
  Outfit_700Bold,
  Quicksand_700Bold,
  TiroDevanagariHindi_400Regular,
} as const;

export type TextVariant = keyof typeof typeScale;
type Weight = 'regular' | 'semibold' | 'bold';

/** Headings use Outfit, everything else Nunito (as on the web). */
const DISPLAY: TextVariant[] = ['display', 'title', 'heading'];

function family(variant: TextVariant, weight: Weight, lang: Language) {
  if (lang === 'hi') return 'TiroDevanagariHindi_400Regular';
  if (DISPLAY.includes(variant)) return weight === 'bold' ? 'Outfit_700Bold' : 'Outfit_600SemiBold';
  if (weight === 'bold') return 'Nunito_700Bold';
  if (weight === 'semibold') return 'Nunito_600SemiBold';
  return 'Nunito_400Regular';
}

/** Text style for a variant in the current language (Hindi gets taller lines). */
export function textStyle(variant: TextVariant, lang: Language, weight?: Weight) {
  const t = typeScale[variant];
  const w: Weight = weight ?? (t.weight >= 700 ? 'bold' : t.weight >= 600 ? 'semibold' : 'regular');
  return {
    fontFamily: family(variant, w, lang),
    fontSize: t.size,
    lineHeight: Math.round(t.lineHeight * (lang === 'hi' ? HINDI_LINE_HEIGHT_FACTOR : 1)),
    color: colors.text,
  };
}

/** Spacing scale by step: space(4) = 16. */
export const space = (step: number) => spacing[step] ?? step * 4;

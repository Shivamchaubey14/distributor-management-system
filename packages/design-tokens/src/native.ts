import {
  HINDI_LINE_HEIGHT_FACTOR,
  colors,
  radii,
  spacing,
  typeScale,
  type TypeStyle,
} from './tokens';

/** React Native text style for a type-scale entry, adjusted for Hindi. */
export function nativeTextStyle(style: TypeStyle, lang: 'en' | 'hi') {
  const t = typeScale[style];
  return {
    fontSize: t.size,
    lineHeight: Math.round(t.lineHeight * (lang === 'hi' ? HINDI_LINE_HEIGHT_FACTOR : 1)),
    fontWeight: String(t.weight) as '400' | '500' | '600' | '700',
    color: colors.text,
  };
}

/** React Native shadows mirror the web elevation levels. */
export const nativeShadows = {
  sm: {
    shadowColor: '#1C1917',
    shadowOpacity: 0.06,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  md: {
    shadowColor: '#1C1917',
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  lg: {
    shadowColor: '#1C1917',
    shadowOpacity: 0.12,
    shadowRadius: 32,
    shadowOffset: { width: 0, height: 12 },
    elevation: 12,
  },
} as const;

export const nativeTheme = { colors, radii, spacing, shadows: nativeShadows } as const;
export type NativeTheme = typeof nativeTheme;

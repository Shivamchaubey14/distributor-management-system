/**
 * Design tokens (docs/DESIGN_SYSTEM.md). The single source for colours, type,
 * spacing, radii and shadows on web (Tailwind theme CSS, generated) and mobile
 * (React Native theme object). Contrast is enforced by tokens.test.ts.
 */

/**
 * Saffron palette (supplied by the business, 23 Nov 2026; DEC-040). Warm
 * orange brand on warm stone neutrals. Every text pairing meets WCAG AA
 * 4.5:1 as supplied; brand orange-500 is for fills, icons and indicators only.
 */
export const palette = {
  orange: {
    50: '#FFF8F3',
    100: '#FFF0E5',
    200: '#FFDCC2',
    300: '#FFBC8A',
    400: '#FB914A',
    /** Brand (fills only: 3.1:1 with white). */
    500: '#EF6A17',
    /** Primary: buttons and links carrying or being text (4.76:1). */
    600: '#C9480A',
    700: '#B23F0B',
    800: '#963509',
    900: '#7A2C0A',
  },
  neutral: {
    0: '#FFFFFF',
    25: '#FDFBF9',
    50: '#F7F5F2',
    75: '#FAF8F6',
    100: '#F2EFEB',
    150: '#EEEAE5',
    200: '#E7E2DC',
    300: '#D6D0C9',
    400: '#A8A29B',
    500: '#958E86',
    600: '#6F6862',
    700: '#57534E',
    800: '#292524',
    900: '#1C1917',
  },
  success: { text: '#157A3C', soft: '#EAF7EF', border: '#BFE5CD', solid: '#22A05A' },
  warning: { text: '#8A5300', soft: '#FDF5D8', border: '#F2DD94', solid: '#E0A800' },
  error: { text: '#C0271D', soft: '#FDEFEE', border: '#F6C7C3', solid: '#DC3B2F' },
  info: { text: '#1F5FC4', soft: '#EDF3FD', border: '#C3D6F5', solid: '#3B7BE0' },
  pending: { text: '#6440C0', soft: '#F2EEFC', border: '#D6CBF3', solid: '#7C5AD6' },
  chart: ['#EF6A17', '#0E8C88', '#4A6FD4', '#D9A21B', '#8A5CC9'],
} as const;

const o = palette.orange;
const n = palette.neutral;

/** Semantic colour roles used by components. Components never use the palette directly. */
export const colors = {
  bg: n[50],
  surface: n[0],
  /** Secondary background: table headers, info cards, modal footers. */
  surfaceMuted: n[75],
  /** Hover background for rows, menu items and ghost buttons. */
  surfaceHover: n[100],
  border: n[200],
  borderSubtle: n[150],
  borderStrong: n[300],
  borderInput: n[500],
  text: n[900],
  textSecondary: n[700],
  textMuted: n[600],
  textDisabled: n[400],
  textNeutral: n[700],
  textOnPrimary: n[0],

  /** Filled buttons and anything else carrying white text. */
  primary: o[600],
  primaryHover: o[700],
  primaryActive: o[800],
  /** Orange text, links and icons on white, page or tinted backgrounds. */
  primaryText: o[800],
  /** Soft orange: active menu item, selected chips, hero wash. */
  primarySoft: o[100],
  primarySoftHover: o[200],
  primaryTint: o[50],
  primaryMuted: o[300],
  /** The brand orange itself, for fills, indicators, icon chips and charts. */
  primaryAccent: o[500],

  brand: o[500],
  brandHover: o[600],
  focusRing: o[500],

  success: palette.success.solid,
  successText: palette.success.text,
  successSoft: palette.success.soft,
  successBorder: palette.success.border,
  fresh: palette.success.solid,
  freshSoft: palette.success.soft,

  /** Yellow accent (highlights, pending money). */
  accent: palette.warning.solid,
  accentSoft: palette.warning.soft,

  info: palette.info.solid,
  infoText: palette.info.text,
  infoSoft: palette.info.soft,
  infoBorder: palette.info.border,
  orange: o[400],
  orangeText: o[700],
  orangeSoft: o[50],

  pending: palette.pending.solid,
  pendingText: palette.pending.text,
  pendingSoft: palette.pending.soft,

  /** Warm off-white sidebar with a hairline border and an orange active indicator. */
  sidebar: n[25],
  sidebarDeep: n[25],
  sidebarRaised: n[100],
  sidebarText: n[700],
  sidebarTextMuted: n[600],
  sidebarActive: o[100],
  sidebarActiveIcon: o[600],
  sidebarIndicator: o[500],

  warning: palette.warning.solid,
  warningText: palette.warning.text,
  warningSoft: palette.warning.soft,
  warningBorder: palette.warning.border,

  danger: palette.error.solid,
  dangerText: palette.error.text,
  dangerSoft: palette.error.soft,
  dangerBorder: palette.error.border,
  dangerHover: '#A51F17',

  chart1: palette.chart[0],
  chart2: palette.chart[1],
  chart3: palette.chart[2],
  chart4: palette.chart[3],
  chart5: palette.chart[4],
  chartGrid: n[150],
  chartAxis: n[600],
} as const;
export type ColorToken = keyof typeof colors;

/** Status badge styling: tinted background with a -700 text colour (DESIGN_SYSTEM.md §1.2). */
export const statusTone = {
  neutral: { bg: colors.surfaceHover, fg: colors.textNeutral },
  info: { bg: colors.infoSoft, fg: colors.infoText },
  success: { bg: colors.successSoft, fg: colors.successText },
  warning: { bg: colors.warningSoft, fg: colors.warningText },
  danger: { bg: colors.dangerSoft, fg: colors.dangerText },
  pending: { bg: colors.pendingSoft, fg: colors.pendingText },
} as const;
export type StatusTone = keyof typeof statusTone;

export const orderStatusTone = {
  NOT_PLACED: 'warning',
  DRAFT: 'neutral',
  SUBMITTED: 'info',
  CONFIRMED: 'success',
  PROCESSING: 'info',
  DISPATCHED: 'info',
  DELIVERED: 'success',
  CANCELLED: 'neutral',
  REJECTED: 'danger',
} as const satisfies Record<string, StatusTone>;

/**
 * Saffron fonts: Nunito for body text, Outfit for headings, Quicksand for the
 * sign-in headline, Tiro Devanagari Hindi for Hindi. Neither Latin font has
 * Devanagari glyphs, so Hindi text falls through to Tiro in both stacks.
 */
export const fonts = {
  sans: '"Nunito Variable", Nunito, "Tiro Devanagari Hindi", system-ui, -apple-system, "Segoe UI", sans-serif',
  display:
    '"Outfit Variable", Outfit, "Tiro Devanagari Hindi", system-ui, -apple-system, "Segoe UI", sans-serif',
  latin: 'Nunito',
  latinDisplay: 'Outfit',
  devanagari: 'Tiro Devanagari Hindi',
} as const;

/** Type scale: size and line height in px (web) / dp (mobile). Hindi line height × 1.15. */
export const typeScale = {
  /** Display number (hero figures). */
  display: { size: 30, lineHeight: 36, weight: 600 },
  /** Page title. */
  title: { size: 24, lineHeight: 32, weight: 600 },
  /** Section title. */
  heading: { size: 18, lineHeight: 26, weight: 600 },
  /** Card title. */
  subheading: { size: 16, lineHeight: 24, weight: 600 },
  body: { size: 15, lineHeight: 22, weight: 400 },
  bodyWeb: { size: 14, lineHeight: 22, weight: 400 },
  label: { size: 13, lineHeight: 18, weight: 600 },
  caption: { size: 12, lineHeight: 16, weight: 400 },
} as const;
export type TypeStyle = keyof typeof typeScale;

export const HINDI_LINE_HEIGHT_FACTOR = 1.15;

export const spacing = [0, 4, 8, 12, 16, 20, 24, 32, 40, 48] as const;

/** Saffron radii: inputs and buttons 8, cards 12 (modals use Tailwind's 2xl, 16). */
export const radii = { xs: 4, sm: 6, md: 8, lg: 12, full: 9999 } as const;

export const shadows = {
  xs: '0 1px 2px rgba(28,25,23,.05)',
  /** Cards. */
  sm: '0 1px 2px rgba(28,25,23,.04), 0 1px 3px rgba(28,25,23,.06)',
  /** Card hover, popovers. */
  md: '0 4px 12px rgba(28,25,23,.08), 0 1px 3px rgba(28,25,23,.06)',
  /** Dropdowns, toasts. */
  lg: '0 8px 24px rgba(28,25,23,.10), 0 2px 6px rgba(28,25,23,.06)',
  /** Modals. */
  xl: '0 24px 48px -12px rgba(28,25,23,.24), 0 4px 12px rgba(28,25,23,.08)',
  sticky: '0 1px 0 rgba(28,25,23,.06), 0 6px 10px -6px rgba(28,25,23,.10)',
  focus: '0 0 0 2px #FFFFFF, 0 0 0 4px #EF6A17',
  focusInput: '0 0 0 3px rgba(239,106,23,.20)',
} as const;

export const motion = {
  micro: 120,
  enter: 180,
  sheet: 280,
  easing: 'cubic-bezier(.2,0,0,1)',
} as const;

/** Minimum touch target on mobile (dp). */
export const TOUCH_TARGET = 48;

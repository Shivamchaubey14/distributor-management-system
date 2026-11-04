import { describe, expect, it } from 'vitest';
import { renderThemeCss } from './css';
import { contrastRatio } from './contrast';
import { colors, statusTone } from './tokens';

const AA_TEXT = 4.5;
const AA_NON_TEXT = 3;

describe('contrast (NFR-UX-01, WCAG 2.1 AA)', () => {
  it('computes known ratios', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
  });

  const textOnBackgrounds: [string, string][] = [
    ['text', 'surface'],
    ['text', 'bg'],
    ['textMuted', 'surface'],
    ['textMuted', 'bg'],
    ['primaryText', 'surface'],
    ['primaryText', 'bg'],
    ['primaryText', 'primarySoft'],
    ['successText', 'surface'],
    ['successText', 'successSoft'],
    ['warningText', 'surface'],
    ['warningText', 'warningSoft'],
    ['dangerText', 'surface'],
    ['dangerText', 'dangerSoft'],
    ['textOnPrimary', 'primary'],
    ['textOnPrimary', 'dangerText'],
    ['sidebarText', 'sidebar'],
    ['sidebarText', 'sidebarDeep'],
    ['sidebarText', 'sidebarRaised'],
    ['sidebarTextMuted', 'sidebar'],
    ['sidebarTextMuted', 'sidebarDeep'],
    ['successText', 'freshSoft'],
    ['text', 'freshSoft'],
    ['textMuted', 'primarySoft'],
    ['textMuted', 'freshSoft'],
    ['textMuted', 'infoSoft'],
    ['textMuted', 'accentSoft'],
    ['infoText', 'infoSoft'],
    ['infoText', 'surface'],
    ['orangeText', 'orangeSoft'],
    ['orangeText', 'surface'],
    ['text', 'accent'],
    ['textOnPrimary', 'primaryHover'],
    ['primaryText', 'surfaceMuted'],
    ['primary', 'surface'],
    ['textSecondary', 'surface'],
    ['textSecondary', 'surfaceHover'],
    ['pendingText', 'pendingSoft'],
    ['textOnPrimary', 'primaryActive'],
    ['sidebarText', 'sidebarActive'],
    ['text', 'sidebarActive'],
    ['textMuted', 'pendingSoft'],
  ];

  it.each(textOnBackgrounds)('%s on %s meets 4.5:1', (fg, bg) => {
    const ratio = contrastRatio(
      colors[fg as keyof typeof colors],
      colors[bg as keyof typeof colors],
    );
    expect(ratio).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('every status badge is readable', () => {
    for (const tone of Object.values(statusTone)) {
      expect(contrastRatio(tone.fg, tone.bg)).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });

  it('form control borders meet 3:1', () => {
    expect(contrastRatio(colors.borderInput, colors.surface)).toBeGreaterThanOrEqual(AA_NON_TEXT);
  });

  it('documents which Saffron colours are fill-only (DEC-040)', () => {
    // Brand orange-500 and the solid status colours fail as text; deeper shades carry text instead.
    expect(contrastRatio(colors.textOnPrimary, colors.brand)).toBeLessThan(AA_TEXT);
    expect(contrastRatio(colors.brand, colors.surface)).toBeLessThan(AA_TEXT);
    expect(contrastRatio(colors.warning, colors.surface)).toBeLessThan(AA_TEXT);
    expect(contrastRatio(colors.fresh, colors.surface)).toBeLessThan(AA_TEXT);
  });
});

describe('generated theme.css', () => {
  it('is up to date with the tokens (regenerate with `pnpm build:css`)', async () => {
    await expect(renderThemeCss()).toMatchFileSnapshot('../theme.css');
  });
});

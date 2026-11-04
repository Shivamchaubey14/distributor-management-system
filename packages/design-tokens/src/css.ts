import { colors, fonts, motion, radii, shadows, typeScale } from './tokens';

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/**
 * Renders the Tailwind v4 theme block. Each colour becomes a utility
 * (bg-primary, text-text-muted, border-border-input …).
 */
export function renderThemeCss(): string {
  const lines: string[] = [
    '/* Generated from @dms/design-tokens. Do not edit: run `pnpm --filter @dms/design-tokens build:css`. */',
    '@theme {',
  ];
  for (const [name, value] of Object.entries(colors)) {
    lines.push(`  --color-${kebab(name)}: ${value};`);
  }
  lines.push(`  --font-sans: ${fonts.sans};`);
  lines.push(`  --font-display: ${fonts.display};`);
  for (const [name, style] of Object.entries(typeScale)) {
    lines.push(`  --text-${kebab(name)}: ${style.size / 16}rem;`);
    lines.push(`  --text-${kebab(name)}--line-height: ${style.lineHeight / 16}rem;`);
    lines.push(`  --text-${kebab(name)}--font-weight: ${style.weight};`);
  }
  for (const [name, value] of Object.entries(radii)) {
    lines.push(`  --radius-${name}: ${value === 9999 ? '9999px' : `${value / 16}rem`};`);
  }
  for (const [name, value] of Object.entries(shadows)) {
    lines.push(`  --shadow-${name}: ${value};`);
  }
  lines.push(`  --ease-standard: ${motion.easing};`);
  lines.push('}');
  lines.push('');
  lines.push(
    '/* Devanagari needs extra line height so vowel signs above the line are not clipped. */',
  );
  lines.push(':lang(hi) {');
  lines.push('  line-height: 1.65;');
  lines.push('}');
  return `${lines.join('\n')}\n`;
}

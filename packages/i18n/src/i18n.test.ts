import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createI18n,
  formatBusinessDate,
  formatCountdown,
  formatMoney,
  formatNumber,
  localized,
  translateError,
  translateValidation,
} from './index';

describe('formatting', () => {
  it('formats rupees with Indian grouping and Western digits in both languages', () => {
    expect(formatMoney('1080.00', 'en')).toBe('₹1,080.00');
    expect(formatMoney('108000.00', 'en')).toBe('₹1,08,000.00');
    expect(formatMoney('108000.00', 'hi')).toMatch(/1,08,000\.00/);
    expect(formatMoney('108000.00', 'hi')).not.toMatch(/[०-९]/);
    expect(formatNumber(108000, 'hi')).toBe('1,08,000');
  });

  it('formats business dates without shifting the day', () => {
    expect(formatBusinessDate('2025-09-01', 'en')).toMatch(/^01 Sep/);
    expect(formatBusinessDate('2025-09-01', 'hi')).toMatch(/^01 सि/);
    expect(formatBusinessDate('2025-12-31', 'en')).toMatch(/2025$/);
  });

  it('formats countdowns', () => {
    const now = new Date('2025-09-01T03:10:00Z');
    expect(formatCountdown('2025-09-01T08:30:00Z', now, 'en')).toBe('5 h 20 m');
    expect(formatCountdown('2025-09-01T08:30:00Z', now, 'hi')).toBe('5 घं 20 मि');
    expect(formatCountdown('2025-09-01T03:40:00Z', now, 'en')).toBe('30 m');
    expect(formatCountdown('2025-09-01T03:00:00Z', now, 'en')).toBeNull();
  });

  it('falls back to English master data', () => {
    expect(localized('Toned Milk', 'टोंड दूध', 'hi')).toBe('टोंड दूध');
    expect(localized('Toned Milk', null, 'hi')).toBe('Toned Milk');
    expect(localized('Toned Milk', 'टोंड दूध', 'en')).toBe('Toned Milk');
  });
});

describe('translation', () => {
  it('translates in both languages with plurals', () => {
    const en = createI18n('en');
    const hi = createI18n('hi');
    expect(en.t('units.items', { count: 1 })).toBe('1 item');
    expect(en.t('units.items', { count: 4 })).toBe('4 items');
    expect(hi.t('units.crates', { count: 3 })).toBe('3 क्रेट');
    expect(hi.t('status.SUBMITTED', { ns: 'orders' })).toBe('जमा किया');
  });

  it('translates schema validation keys and API error codes', () => {
    const hi = createI18n('hi');
    expect(translateValidation(hi, 'validation.quantity.multiple', { multiple: 12 })).toBe(
      '12 के गुणकों में ऑर्डर करें',
    );
    expect(translateValidation(hi, 'validation.nonexistent')).toBe('कृपया यह जानकारी जाँचें');
    expect(translateError(hi, 'CUTOFF_PASSED')).toBe('इस डिलीवरी के लिए ऑर्डर बंद हो गए हैं।');
    expect(translateError(hi, 'SOMETHING_NEW')).toBe(translateError(hi, 'INTERNAL_ERROR'));
  });

  it('switches language on an existing instance', async () => {
    const i18n = createI18n('en');
    expect(i18n.t('actions.save')).toBe('Save');
    await i18n.changeLanguage('hi');
    expect(i18n.t('actions.save')).toBe('सेव करें');
  });
});

describe('locale checker', () => {
  const script = join(import.meta.dirname, '..', 'scripts', 'check-locales.mjs');

  it('passes on the real catalogues', () => {
    expect(execFileSync('node', [script], { encoding: 'utf8' })).toMatch(/passed/);
  });

  it('reports missing keys and placeholder mismatches', () => {
    const dir = mkdtempSync(join(tmpdir(), 'locales-'));
    mkdirSync(join(dir, 'en'));
    mkdirSync(join(dir, 'hi'));
    writeFileSync(join(dir, 'en', 'a.json'), JSON.stringify({ x: 'Hi {{name}}', y: 'Y' }));
    writeFileSync(join(dir, 'hi', 'a.json'), JSON.stringify({ x: 'नमस्ते {{naam}}' }));
    let output = '';
    try {
      execFileSync('node', [script, dir], { encoding: 'utf8', stdio: 'pipe' });
    } catch (e) {
      output = String((e as { stderr: string }).stderr);
    }
    expect(output).toContain('a:y: missing in hi');
    expect(output).toContain('a:x: placeholders differ');
  });
});

describe('amount in words', () => {
  it('writes rupees the Indian way, as on receipts', async () => {
    const { amountInWords } = await import('./format');
    expect(amountInWords('33.00')).toBe('Rupees Thirty Three Only');
    expect(amountInWords('10944.00')).toBe('Rupees Ten Thousand Nine Hundred Forty Four Only');
    expect(amountInWords('123456.50')).toBe(
      'Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Fifty Paise Only',
    );
    expect(amountInWords('25000000.00')).toBe('Rupees Two Crore Fifty Lakh Only');
  });
});

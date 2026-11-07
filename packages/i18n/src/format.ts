import type { Language } from '@dms/domain';

/**
 * Formatting helpers. Components must use these (or the Money / DateText
 * components built on them) instead of formatting strings by hand.
 *
 * Both languages use Western digits (assumption A-07) and Indian digit
 * grouping (₹1,08,000.00). Business dates are shown as calendar dates and
 * timestamps in Asia/Kolkata.
 */

const LOCALE: Record<Language, string> = { en: 'en-IN', hi: 'hi-IN' };
const TIME_ZONE = 'Asia/Kolkata';

const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();

function numberFormat(lang: Language, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `n|${lang}|${JSON.stringify(options)}`;
  let fmt = cache.get(key) as Intl.NumberFormat | undefined;
  if (!fmt) {
    fmt = new Intl.NumberFormat(LOCALE[lang], { numberingSystem: 'latn', ...options });
    cache.set(key, fmt);
  }
  return fmt;
}

function dateFormat(lang: Language, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `d|${lang}|${JSON.stringify(options)}`;
  let fmt = cache.get(key) as Intl.DateTimeFormat | undefined;
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(LOCALE[lang], { numberingSystem: 'latn', ...options });
    cache.set(key, fmt);
  }
  return fmt;
}

/** "1080.00" → "₹1,080.00"; "108000.00" → "₹1,08,000.00". Display only, never arithmetic. */
export function formatMoney(
  amount: string,
  lang: Language,
  opts: { compact?: boolean } = {},
): string {
  const value = Number(amount);
  if (opts.compact) {
    return numberFormat(lang, {
      style: 'currency',
      currency: 'INR',
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value);
  }
  return numberFormat(lang, { style: 'currency', currency: 'INR' }).format(value);
}

/** 108000 → "1,08,000" */
export function formatNumber(value: number, lang: Language): string {
  return numberFormat(lang, { maximumFractionDigits: 2 }).format(value);
}

/** Business date "2025-09-01" → "01 Sep 2025" / "01 सित॰ 2025". */
export function formatBusinessDate(
  date: string,
  lang: Language,
  style: 'short' | 'long' = 'short',
): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const instant = new Date(Date.UTC(y, m - 1, d));
  return dateFormat(lang, {
    day: '2-digit',
    month: style === 'long' ? 'long' : 'short',
    year: 'numeric',
    weekday: style === 'long' ? 'long' : undefined,
    timeZone: 'UTC',
  }).format(instant);
}

/** ISO timestamp → time in IST, e.g. "2:00 pm". */
export function formatTime(iso: string, lang: Language): string {
  return dateFormat(lang, { hour: 'numeric', minute: '2-digit', timeZone: TIME_ZONE }).format(
    new Date(iso),
  );
}

/** ISO timestamp → "01 Sep 2025, 2:00 pm" in IST. */
export function formatDateTime(iso: string, lang: Language): string {
  return dateFormat(lang, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: TIME_ZONE,
  }).format(new Date(iso));
}

/**
 * Remaining time until a deadline as "5 h 20 m" / "5 घं 20 मि".
 * Returns null once the deadline has passed.
 */
export function formatCountdown(untilIso: string, now: Date, lang: Language): string | null {
  const ms = new Date(untilIso).getTime() - now.getTime();
  if (ms <= 0) return null;
  const totalMinutes = Math.floor(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const [h, m] = lang === 'hi' ? ['घं', 'मि'] : ['h', 'm'];
  if (hours === 0) return `${minutes} ${m}`;
  return `${hours} ${h} ${minutes} ${m}`;
}

/** A live countdown clock, "HH:MM:SS" (minutes and seconds two-digit); 00:00:00 once passed. */
export function formatClock(untilIso: string, now: Date): string {
  const total = Math.max(0, Math.floor((new Date(untilIso).getTime() - now.getTime()) / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(total / 3600))}:${two(Math.floor(total / 60) % 60)}:${two(total % 60)}`;
}

/** Picks the Hindi value when the language is Hindi and a value exists, else English. */
export function localized(en: string, hi: string | null | undefined, lang: Language): string {
  return lang === 'hi' && hi ? hi : en;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowThousand(n: number): string {
  const parts: string[] = [];
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} Hundred`);
    n %= 100;
  }
  if (n >= 20) {
    parts.push(TENS[Math.floor(n / 10)]! + (n % 10 ? ` ${ONES[n % 10]}` : ''));
  } else if (n > 0) {
    parts.push(ONES[n]!);
  }
  return parts.join(' ');
}

/**
 * A rupee amount in words, Indian style, as on receipts:
 * "1,23,456.50" → "Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Fifty Paise Only".
 */
export function amountInWords(value: string): string {
  const [rupeesPart = '0', paisePart = '00'] = value.replace(/^-/, '').split('.');
  let rupees = Number(rupeesPart);
  const paise = Number(paisePart.padEnd(2, '0').slice(0, 2));
  const words: string[] = [];
  const crore = Math.floor(rupees / 10_000_000);
  rupees %= 10_000_000;
  const lakh = Math.floor(rupees / 100_000);
  rupees %= 100_000;
  const thousand = Math.floor(rupees / 1000);
  rupees %= 1000;
  if (crore) words.push(`${belowThousand(crore)} Crore`);
  if (lakh) words.push(`${belowThousand(lakh)} Lakh`);
  if (thousand) words.push(`${belowThousand(thousand)} Thousand`);
  if (rupees) words.push(belowThousand(rupees));
  const main = words.length ? `Rupees ${words.join(' ')}` : 'Rupees Zero';
  return paise ? `${main} and ${belowThousand(paise)} Paise Only` : `${main} Only`;
}

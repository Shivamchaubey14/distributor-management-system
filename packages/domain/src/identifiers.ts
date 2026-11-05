import type { BusinessDate } from './business-time';
import type { CrateTxnType } from './enums';

/** "2025-09-02" → "250902" */
function compactDate(date: BusinessDate): string {
  return date.slice(2, 4) + date.slice(5, 7) + date.slice(8, 10);
}

function sequence(seq: number): string {
  if (!Number.isInteger(seq) || seq < 1 || seq > 999_999) {
    throw new RangeError(`Sequence out of range: ${seq}`);
  }
  return String(seq).padStart(6, '0');
}

/** Order number, e.g. AM250902-000123: cycle code, delivery date, daily sequence. */
export function formatOrderNumber(
  cycleCode: string,
  deliveryDate: BusinessDate,
  seq: number,
): string {
  return `${cycleCode.toUpperCase()}${compactDate(deliveryDate)}-${sequence(seq)}`;
}

const CRATE_PREFIX: Record<CrateTxnType, string> = {
  RETAILER_RETURN: 'CR',
  DAIRY_RETURN: 'CR',
  RETAILER_ISSUE: 'CI',
  DAIRY_ISSUE: 'CI',
  ADJUSTMENT: 'CA',
};

/** Crate transaction number, e.g. CR250901-000045. */
export function formatCrateTxnNumber(
  type: CrateTxnType,
  txnDate: BusinessDate,
  seq: number,
): string {
  return `${CRATE_PREFIX[type]}${compactDate(txnDate)}-${sequence(seq)}`;
}

/**
 * Normalises an Indian mobile number to E.164 (+91XXXXXXXXXX).
 * Accepts spaces, dashes, a leading 0, 91 or +91. Returns null if invalid.
 */
export function normaliseIndianMobile(input: string): string | null {
  let digits = input.replace(/[\s\-()]/g, '');
  if (digits.startsWith('+91')) digits = digits.slice(3);
  else if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

/** "+919876543210" → "98765 43210" for display. */
export function formatIndianMobile(e164: string): string {
  const local = e164.replace(/^\+91/, '');
  return local.length === 10 ? `${local.slice(0, 5)} ${local.slice(5)}` : e164;
}

export const PAN_PATTERN = /^[A-Z]{5}\d{4}[A-Z]$/;
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const GSTIN_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function isValidPan(value: string): boolean {
  return PAN_PATTERN.test(value);
}

export function isValidIfsc(value: string): boolean {
  return IFSC_PATTERN.test(value);
}

/** GSTIN check: format plus the mod-36 check character. */
export function isValidGstin(value: string): boolean {
  if (!GSTIN_PATTERN.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const code = GSTIN_CHARSET.indexOf(value.charAt(i));
    const product = code * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  const check = GSTIN_CHARSET.charAt((36 - (sum % 36)) % 36);
  return check === value.charAt(14);
}

/** Masks all but the last four characters, e.g. account numbers: "••••1234". */
export function maskTail(value: string, visible = 4): string {
  if (value.length <= visible) return value;
  return '•'.repeat(4) + value.slice(-visible);
}

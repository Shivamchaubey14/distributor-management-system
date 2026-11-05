/**
 * Money is handled as integer paise inside business logic and as a fixed
 * two-decimal string ("1080.00") on the wire. Floating-point rupee values are
 * never used for arithmetic.
 */

export type Paise = number;

const MONEY_PATTERN = /^(-)?(\d{1,13})(?:\.(\d{1,2}))?$/;

export class MoneyError extends Error {
  override name = 'MoneyError';
}

function assertSafe(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`${label} is outside the safe integer range`);
  }
}

/** Parses a decimal rupee string ("54", "54.5", "54.50") into paise. */
export function toPaise(value: string): Paise {
  const match = MONEY_PATTERN.exec(value.trim());
  if (!match) {
    throw new MoneyError(`Invalid money value: "${value}"`);
  }
  const [, sign, rupees = '0', fraction = ''] = match;
  const paise = Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
  assertSafe(paise, 'Amount');
  return sign ? -paise : paise;
}

/** Formats paise as a two-decimal rupee string, e.g. 108000 → "1080.00". */
export function fromPaise(paise: Paise): string {
  assertSafe(paise, 'Amount');
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const fraction = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}${rupees}.${fraction}`;
}

/** Line value for an integer quantity at a unit price in paise. */
export function lineTotal(quantity: number, unitPricePaise: Paise): Paise {
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new MoneyError('Quantity must be a non-negative integer');
  }
  const total = quantity * unitPricePaise;
  assertSafe(total, 'Line total');
  return total;
}

export function sumPaise(values: readonly Paise[]): Paise {
  const total = values.reduce((acc, value) => acc + value, 0);
  assertSafe(total, 'Total');
  return total;
}

/** Integer division rounded half-up (for non-negative numerator, positive denominator). */
function divideHalfUp(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/**
 * Parses a GST rate such as "5", "5.00" or "12.5" into basis points (500, 500, 1250).
 */
export function rateToBasisPoints(rate: string): number {
  const match = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(rate.trim());
  if (!match) {
    throw new MoneyError(`Invalid tax rate: "${rate}"`);
  }
  const [, whole = '0', fraction = ''] = match;
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/**
 * GST component of a tax-inclusive amount: amount × rate / (100 + rate),
 * rounded half-up to the paisa. Prices are GST-inclusive (decision D-06).
 */
export function includedTax(amountPaise: Paise, rateBasisPoints: number): Paise {
  if (amountPaise < 0) {
    return -includedTax(-amountPaise, rateBasisPoints);
  }
  if (rateBasisPoints === 0) {
    return 0;
  }
  return divideHalfUp(amountPaise * rateBasisPoints, 10_000 + rateBasisPoints);
}

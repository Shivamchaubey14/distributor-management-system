export interface QuantityRule {
  minOrderQty: number;
  orderMultiple: number;
}

export type QuantityViolation =
  | { code: 'validation.quantity.integer' }
  | { code: 'validation.quantity.min'; params: { min: number } }
  | { code: 'validation.quantity.multiple'; params: { multiple: number } }
  | { code: 'validation.quantity.max'; params: { max: number } };

/** Upper bound per line, to catch typing mistakes such as an extra zero. */
export const MAX_LINE_QUANTITY = 100_000;

/** Validates a line quantity. Zero is not a valid line; remove the line instead. */
export function checkQuantity(quantity: number, rule: QuantityRule): QuantityViolation | null {
  if (!Number.isInteger(quantity) || quantity < 1) {
    return { code: 'validation.quantity.integer' };
  }
  if (quantity < rule.minOrderQty) {
    return { code: 'validation.quantity.min', params: { min: rule.minOrderQty } };
  }
  if (rule.orderMultiple > 1 && quantity % rule.orderMultiple !== 0) {
    return { code: 'validation.quantity.multiple', params: { multiple: rule.orderMultiple } };
  }
  if (quantity > MAX_LINE_QUANTITY) {
    return { code: 'validation.quantity.max', params: { max: MAX_LINE_QUANTITY } };
  }
  return null;
}

/** The smallest valid quantity: the minimum rounded up to the order multiple. */
export function firstValidQuantity(rule: QuantityRule): number {
  const step = Math.max(1, rule.orderMultiple);
  const min = Math.max(1, rule.minOrderQty);
  return Math.ceil(min / step) * step;
}

/**
 * Next value for a quantity stepper. Stepping up from 0 jumps to the first
 * valid quantity; stepping down below it returns 0, which removes the line.
 */
export function stepQuantity(current: number, direction: 1 | -1, rule: QuantityRule): number {
  const step = Math.max(1, rule.orderMultiple);
  const first = firstValidQuantity(rule);
  if (direction === 1) {
    if (current < first) return first;
    const next = (Math.floor(current / step) + 1) * step;
    return Math.min(next, MAX_LINE_QUANTITY);
  }
  if (current <= first) return 0;
  const prev = Math.ceil(current / step) * step - step;
  return prev < first ? 0 : prev;
}

/** Whole crates and loose pieces in a quantity, e.g. 61 at 28 per crate → 2 crates + 5. */
export function splitCrates(
  quantity: number,
  unitsPerCrate: number | null,
): { crates: number; pieces: number } {
  if (!unitsPerCrate || unitsPerCrate < 1) return { crates: 0, pieces: quantity };
  return { crates: Math.floor(quantity / unitsPerCrate), pieces: quantity % unitsPerCrate };
}

/** Crates and loose pieces back to a quantity in pieces. */
export function joinCrates(crates: number, pieces: number, unitsPerCrate: number | null): number {
  return Math.max(0, crates) * (unitsPerCrate ?? 0) + Math.max(0, pieces);
}

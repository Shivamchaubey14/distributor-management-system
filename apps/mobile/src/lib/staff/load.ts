/**
 * What a load needs (as the web's dispatch page): crates for the pieces sent
 * of each product sold by the crate, and the extra charge or credit when the
 * dairy sends more or less than ordered, at the order price (DEC-048, DEC-049).
 */
import { fromPaise, lineTotal, sumPaise, toPaise } from '@dms/domain';
import { productById, type DemoLine } from '../demo-orders';

/** Crates needed for these quantities (part crates count as a crate). */
export function cratesNeeded(lines: DemoLine[], sent?: Record<number, number>): number {
  return lines.reduce((n, l) => {
    const per = productById(l.productId)?.unitsPerCrate;
    const q = sent?.[l.productId] ?? l.dispatchedQuantity ?? l.quantity;
    return per ? n + Math.ceil(q / per) : n;
  }, 0);
}

/** Extra charged and credit given for what is sent compared with what was ordered. */
export function adjustment(lines: DemoLine[], sent: Record<number, number>) {
  const diffs = lines.map((l) => {
    const q = sent[l.productId] ?? l.quantity;
    return lineTotal(q, toPaise(l.unitPrice)) - lineTotal(l.quantity, toPaise(l.unitPrice));
  });
  return {
    extra: fromPaise(sumPaise(diffs.filter((d) => d > 0))),
    credit: fromPaise(sumPaise(diffs.filter((d) => d < 0).map((d) => -d))),
  };
}

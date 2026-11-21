/**
 * Running numbers (DATABASE_DESIGN.md §3.5 document_counters): the next value
 * in a series, taken under a row lock inside the caller's transaction, so two
 * requests at once can never get the same number. A new series starts above
 * the highest number already in use (`floor`).
 *
 * `last_value` is quoted: LAST_VALUE is a function name in MySQL 8.
 */
import type { Prisma } from '../generated/prisma/client';

export async function nextNumber(
  tx: Prisma.TransactionClient,
  scope: string,
  period: string,
  floor = 0,
): Promise<number> {
  await tx.$executeRaw`
    INSERT IGNORE INTO document_counters (scope, period, \`last_value\`)
    VALUES (${scope}, ${period}, ${floor})`;
  const [row] = await tx.$queryRaw<{ value: number }[]>`
    SELECT \`last_value\` AS value FROM document_counters
    WHERE scope = ${scope} AND period = ${period} FOR UPDATE`;
  const next = Math.max(Number(row?.value ?? 0), floor) + 1;
  await tx.$executeRaw`
    UPDATE document_counters SET \`last_value\` = ${next}
    WHERE scope = ${scope} AND period = ${period}`;
  return next;
}

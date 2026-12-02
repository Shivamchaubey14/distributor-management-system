/**
 * What the shared rules (packages/domain) make of every question in the
 * assistant's question bank, as the API sends it to the AI service. The AI
 * service's routing test reads the result (apps/ai/tests/question_hints.json),
 * so it sees exactly what the live system sees.
 *
 *   pnpm --filter @dms/api assistant:hints     (after changing the bank or the shared rules)
 */
import '../src/openapi/zod-setup';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readHints } from '../src/modules/assistant/routes';

const dir = resolve(import.meta.dirname, '../../ai/tests');
const bank = JSON.parse(readFileSync(resolve(dir, 'question_bank.json'), 'utf8')) as {
  modules: { questions: [string, string, string?][] }[];
};
// The test's "today" (apps/ai/tests/test_service.py TODAY).
const TODAY = '2026-12-01';
const out: Record<string, unknown> = {};
for (const m of bank.modules)
  for (const [q] of m.questions)
    out[q] = readHints(q, TODAY, /[ऀ-ॿ]/.test(q) ? 'hi' : 'en');
writeFileSync(resolve(dir, 'question_hints.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`${Object.keys(out).length} questions`);

import { z } from 'zod';
import {
  grnSchema,
  stockRegisterSchema,
  type GrnInput,
  type StockAdjustInput,
} from '@dms/contracts';
import type { ApiClient } from './http';

const expectedSchema = z.array(
  z.object({ productId: z.number(), pieces: z.number(), crates: z.number() }),
);

/** Goods received notes and the stock register (DEC-059). */
export function grnApi(client: ApiClient) {
  return {
    list: (
      query: { from?: string; to?: string; status?: string; q?: string },
      signal?: AbortSignal,
    ) => client.request('GET', '/grns', { query, schema: z.array(grnSchema), signal }),
    get: (id: number, signal?: AbortSignal) =>
      client.request('GET', `/grns/${id}`, { schema: grnSchema, signal }),
    /** What distributors ordered for a delivery, per product (the GRN's reference). */
    expected: (date: string, signal?: AbortSignal) =>
      client.request('GET', '/grns/expected', { query: { date }, schema: expectedSchema, signal }),
    create: (input: GrnInput) =>
      client.request('POST', '/grns', { body: input, schema: grnSchema }),
    update: (id: number, input: GrnInput) =>
      client.request('PUT', `/grns/${id}`, { body: input, schema: grnSchema }),
    /** DEC-075: the receiver signs a GRN already recorded. */
    sign: (id: number, signature: string) =>
      client.request('PUT', `/grns/${id}/signature`, { body: { signature }, schema: grnSchema }),
    cancel: (id: number, reason: string) =>
      client.request('POST', `/grns/${id}/cancel`, { body: { reason }, schema: grnSchema }),
    stock: (date: string, signal?: AbortSignal) =>
      client.request('GET', '/stock', { query: { date }, schema: stockRegisterSchema, signal }),
    adjust: (input: StockAdjustInput) =>
      client.request('POST', '/stock/adjust', { body: input, schema: z.unknown() }),
  };
}

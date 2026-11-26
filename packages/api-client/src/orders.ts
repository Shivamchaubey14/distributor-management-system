import {
  catalogueResponseSchema,
  demandSheetSchema,
  dispatchBoardSchema,
  dispatchOrderSchema,
  dispatchSlipSchema,
  distributorDashboardSchema,
  orderDetailSchema,
  orderSlotsSchema,
  orderSummarySchema,
  orderWindowBoardSchema,
  windowExtensionSchema,
  pageMetaSchema,
  repeatCartSchema,
  type CreateOrderInput,
  type DispatchInput,
  type DispatchSlipInput,
  type OrderLineInput,
  type StaffTransitionInput,
  type WindowExtensionInput,
} from '@dms/contracts';
import { z } from 'zod';
import type { ApiClient } from './http';

type Query = Record<string, string | number | boolean | undefined | null>;

/** Ordering, for distributors and staff (API_SPECIFICATION.md §2, "Orders"). */
export function ordersApi(client: ApiClient) {
  return {
    catalogue: (routeId: number | undefined, signal?: AbortSignal) =>
      client.request('GET', '/catalogue', {
        query: { routeId },
        schema: catalogueResponseSchema.shape.data,
        signal,
      }),
    /** Staff (DEC-062): the catalogue priced for an order's distributor and route, to change the order. */
    catalogueForOrder: (orderId: number, signal?: AbortSignal) =>
      client.request('GET', `/orders/${orderId}/catalogue`, {
        schema: catalogueResponseSchema.shape.data,
        signal,
      }),
    /** Staff: the order window board (DEC-057). */
    windowBoard: (deliveryDate?: string, signal?: AbortSignal) =>
      client.request('GET', '/order-windows', {
        query: { deliveryDate },
        schema: orderWindowBoardSchema,
        signal,
      }),
    /** Staff (orders.override): keep one distributor's window open until a time. */
    extendWindow: (input: WindowExtensionInput) =>
      client.request('POST', '/order-windows', { body: input, schema: windowExtensionSchema }),
    closeExtension: (id: number) =>
      client.request('POST', `/order-windows/${id}/revoke`, { schema: windowExtensionSchema }),
    slots: (signal?: AbortSignal) =>
      client.request('GET', '/orders/slots', { schema: orderSlotsSchema, signal }),
    distributorDashboard: (signal?: AbortSignal) =>
      client.request('GET', '/dashboard/distributor', {
        schema: distributorDashboardSchema,
        signal,
      }),

    list: (query: Query, signal?: AbortSignal) =>
      client.requestPage('/orders', orderSummarySchema, pageMetaSchema, { query, signal }),
    get: (id: number, signal?: AbortSignal) =>
      client.request('GET', `/orders/${id}`, { schema: orderDetailSchema, signal }),

    /** FR-ORD-07: the same key on a retry returns the first result. */
    create: (input: CreateOrderInput, idempotencyKey: string) =>
      client.request('POST', '/orders', {
        body: input,
        schema: orderDetailSchema,
        idempotencyKey,
      }),
    update: (
      id: number,
      input: {
        version: number;
        priceListVersion: number;
        lines: OrderLineInput[];
        reason?: string;
      },
    ) => client.request('PUT', `/orders/${id}`, { body: input, schema: orderDetailSchema }),
    submit: (id: number, priceListVersion: number) =>
      client.request('POST', `/orders/${id}/submit`, {
        body: { priceListVersion },
        schema: orderDetailSchema,
      }),
    cancel: (id: number, reason?: string) =>
      client.request('POST', `/orders/${id}/cancel`, {
        body: { reason },
        schema: orderDetailSchema,
      }),
    remove: (id: number) => client.request('DELETE', `/orders/${id}`),
    repeatCart: (id: number, signal?: AbortSignal) =>
      client.request('GET', `/orders/${id}/repeat-cart`, { schema: repeatCartSchema, signal }),

    /** Distributor confirms the delivery arrived (D-14). */
    accept: (id: number) =>
      client.request('POST', `/orders/${id}/accept`, { schema: orderDetailSchema }),

    // Staff
    /** Accept a delivery for a distributor who cannot, with a reason (D-14). */
    acceptOnBehalf: (id: number, reason: string) =>
      client.request('POST', `/orders/${id}/accept-on-behalf`, {
        body: { reason },
        schema: orderDetailSchema,
      }),
    transition: (id: number, input: StaffTransitionInput) =>
      client.request('POST', `/orders/${id}/transitions`, {
        body: input,
        schema: orderDetailSchema,
      }),
    bulkTransition: (
      action: 'CONFIRM' | 'START_PROCESSING' | 'DISPATCH' | 'DELIVER',
      orderIds: number[],
    ) =>
      client.request('POST', '/orders/transitions/bulk', {
        body: { action, orderIds },
        schema: z.object({
          updated: z.array(z.number().int()),
          skipped: z.array(z.object({ id: z.number().int(), code: z.string() })),
        }),
      }),
    onBehalf: (
      input: CreateOrderInput & { distributorId: number; reason: string },
      idempotencyKey: string,
    ) =>
      client.request('POST', '/orders/on-behalf', {
        body: input,
        schema: orderDetailSchema,
        idempotencyKey,
      }),
    deliveredQuantities: (
      id: number,
      lines: { lineId: number; deliveredQuantity: number }[],
      reason: string,
    ) =>
      client.request('PUT', `/orders/${id}/delivered-quantities`, {
        body: { lines, reason },
        schema: orderDetailSchema,
      }),
    /** DEC-048: a delivery's orders for the dispatcher, route by route. */
    dispatchBoard: (
      query: { date: string; cycle: string; routeId?: number },
      signal?: AbortSignal,
    ) =>
      client.request('GET', '/dispatch', {
        query: { date: query.date, cycle: query.cycle, routeId: query.routeId },
        schema: dispatchBoardSchema,
        signal,
      }),
    dispatch: (orderId: number, input: DispatchInput) =>
      client.request('PUT', `/orders/${orderId}/dispatch`, {
        body: input,
        schema: dispatchOrderSchema,
      }),
    /** DEC-071: load part or all of what is sent onto a vehicle; issues its dispatch slip. */
    issueDispatchSlip: (orderId: number, input: DispatchSlipInput) =>
      client.request('POST', `/orders/${orderId}/dispatch-slips`, {
        body: input,
        schema: dispatchSlipSchema,
      }),
    cancelDispatchSlip: (orderId: number, slipId: number, reason: string) =>
      client.request('POST', `/orders/${orderId}/dispatch-slips/${slipId}/cancel`, {
        body: { reason },
        schema: dispatchSlipSchema,
      }),
    /** The driver signs the slip on the dispatcher's phone (DEC-072); signing again replaces it. */
    signDispatchSlip: (
      orderId: number,
      slipId: number,
      signature: string,
      signer: 'DRIVER' | 'DISPATCHER' = 'DRIVER',
    ) =>
      client.request('PUT', `/orders/${orderId}/dispatch-slips/${slipId}/signature`, {
        body: { signature, signer },
        schema: dispatchSlipSchema,
      }),

    demandSheet: (
      query: { date: string; cycle: string; routeId?: number; distributorId?: number },
      signal?: AbortSignal,
    ) =>
      client.request('GET', '/orders/demand-sheet', {
        query,
        schema: demandSheetSchema,
        signal,
      }),
  };
}
export type OrdersApi = ReturnType<typeof ordersApi>;

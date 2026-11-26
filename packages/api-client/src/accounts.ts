import {
  accountStatementSchema,
  accountSummarySchema,
  accountsOverviewSchema,
  orderPaymentOptionsSchema,
  paymentIntentSchema,
  pageMetaSchema,
  type AccountListQuery,
  type PaymentInput,
} from '@dms/contracts';
import type { ApiClient } from './http';

/** Distributor accounts: bills, short-supply credits and payments (Q-29, Q-14). */
export function accountsApi(client: ApiClient) {
  return {
    /** The signed-in distributor's own statement. */
    mine: (signal?: AbortSignal) =>
      client.request('GET', '/accounts/me', { schema: accountStatementSchema, signal }),
    list: (query: AccountListQuery, signal?: AbortSignal) =>
      client.requestPage('/accounts', accountSummarySchema, pageMetaSchema, {
        query: { ...query },
        signal,
      }),
    overview: (signal?: AbortSignal) =>
      client.request('GET', '/accounts/overview', { schema: accountsOverviewSchema, signal }),
    statement: (distributorId: number, signal?: AbortSignal) =>
      client.request('GET', `/accounts/${distributorId}`, {
        schema: accountStatementSchema,
        signal,
      }),
    /** Start a UPI payment for an order, or for the outstanding balance. */
    createIntent: (orderId?: number, useCredit = false) =>
      client.request('POST', '/payments/intents', {
        body: { orderId, useCredit },
        schema: paymentIntentSchema,
      }),
    /** DEC-061: an order's balance and the credit that could be used on it. */
    paymentOptions: (orderId: number, signal?: AbortSignal) =>
      client.request('GET', `/payments/options/${orderId}`, {
        schema: orderPaymentOptionsSchema,
        signal,
      }),
    /** DEC-061: pay an order from account credit (when the credit covers it). */
    payWithCredit: (orderId: number) =>
      client.request('POST', '/payments/credit', {
        body: { orderId },
        schema: orderPaymentOptionsSchema,
      }),
    /**
     * Staff (DEC-060): a QR for what is left to pay on an order after staff or
     * the dispatcher increased it. The distributor is told and can pay it too.
     */
    requestOrderBalance: (orderId: number) =>
      client.request('POST', `/orders/${orderId}/payment-request`, {
        schema: paymentIntentSchema,
      }),
    intent: (id: string, signal?: AbortSignal) =>
      client.request('GET', `/payments/intents/${id}`, { schema: paymentIntentSchema, signal }),
    /** Demo build only: plays the payment provider confirming the money arrived. */
    simulateIntent: (id: string) =>
      client.request('POST', `/payments/intents/${id}/simulate`, { schema: paymentIntentSchema }),
    recordPayment: (distributorId: number, input: PaymentInput, idempotencyKey: string) =>
      client.request('POST', `/accounts/${distributorId}/payments`, {
        body: input,
        schema: accountStatementSchema,
        idempotencyKey,
      }),
  };
}
export type AccountsApi = ReturnType<typeof accountsApi>;

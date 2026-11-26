import { z } from 'zod';
import {
  crateBalanceSchema,
  crateDailySchema,
  type CrateDailyQuery,
  crateTxnSchema,
  crateTypeSchema,
  distributorDocumentSchema,
  myProfileSchema,
  notificationSchema,
  announcementSchema,
  pageMetaSchema,
  type AnnouncementInput,
  type CrateAdjustmentInput,
  type CrateVerifyInput,
  type DairyCrateTxnInput,
  type RetailerCrateTxnInput,
} from '@dms/contracts';
import type { ApiClient } from './http';

type Query = Record<string, string | number | boolean | undefined | null>;

/** Crate ledger: returns, issues, dairy movements, adjustments, verification, balances (FR-CRT-01..14). */
export function cratesApi(client: ApiClient) {
  return {
    types: (signal?: AbortSignal) =>
      client.request('GET', '/crates/types', { schema: z.array(crateTypeSchema), signal }),
    recordReturn: (input: RetailerCrateTxnInput, idempotencyKey: string) =>
      client.request('POST', '/crates/returns', {
        body: input,
        schema: crateTxnSchema,
        idempotencyKey,
      }),
    recordIssue: (input: RetailerCrateTxnInput, idempotencyKey: string) =>
      client.request('POST', '/crates/issues', {
        body: input,
        schema: crateTxnSchema,
        idempotencyKey,
      }),
    recordDairyMovement: (input: DairyCrateTxnInput, idempotencyKey: string) =>
      client.request('POST', '/crates/dairy-movements', {
        body: input,
        schema: crateTxnSchema,
        idempotencyKey,
      }),
    adjust: (input: CrateAdjustmentInput) =>
      client.request('POST', '/crates/adjustments', { body: input, schema: crateTxnSchema }),
    transactions: (query: Query, signal?: AbortSignal) =>
      client.requestPage('/crates/transactions', crateTxnSchema, pageMetaSchema, { query, signal }),
    transaction: (id: number, signal?: AbortSignal) =>
      client.request('GET', `/crates/transactions/${id}`, { schema: crateTxnSchema, signal }),
    cancel: (id: number) =>
      client.request('POST', `/crates/transactions/${id}/cancel`, { schema: crateTxnSchema }),
    verify: (id: number, input: CrateVerifyInput) =>
      client.request('POST', `/crates/transactions/${id}/verify`, {
        body: input,
        schema: crateTxnSchema,
      }),
    /** Day-by-day movement and end-of-day balances for one distributor. */
    daily: (query: CrateDailyQuery, signal?: AbortSignal) =>
      client.request('GET', '/crates/daily', {
        query: { ...query } as Query,
        schema: crateDailySchema,
        signal,
      }),
    balances: (query: Query, signal?: AbortSignal) =>
      client.requestPage('/crates/balances', crateBalanceSchema, pageMetaSchema, { query, signal }),
  };
}
export type CratesApi = ReturnType<typeof cratesApi>;

/** The signed-in distributor's own profile (More screen). */
export function profileApi(client: ApiClient) {
  return {
    me: (signal?: AbortSignal) =>
      client.request('GET', '/me/profile', { schema: myProfileSchema, signal }),
    /**
     * A new or replaced document (FR-PRF-04: PDF, JPEG or PNG up to 5 MB); it
     * waits for the dairy to check it. On a phone, `file` is React Native's
     * { uri, name, type }.
     */
    uploadDocument: (file: Blob, documentTypeId: number, expiryDate?: string | null) => {
      const form = new FormData();
      form.append('file', file);
      form.append('documentTypeId', String(documentTypeId));
      if (expiryDate) form.append('expiryDate', expiryDate);
      return client.request('POST', '/me/documents', {
        formData: form,
        schema: distributorDocumentSchema,
      });
    },
  };
}

/** Inbox and announcements (FR-NTF-01, FR-NTF-05). */
export function notificationsApi(client: ApiClient) {
  return {
    list: (query: Query, signal?: AbortSignal) =>
      client.requestPage('/notifications', notificationSchema, pageMetaSchema, { query, signal }),
    unreadCount: (signal?: AbortSignal) =>
      client.request('GET', '/notifications/unread-count', {
        schema: z.object({ count: z.number().int() }),
        signal,
      }),
    markRead: (id: number) => client.request('POST', `/notifications/${id}/read`),
    markAllRead: () => client.request('POST', '/notifications/read-all'),
    announcements: (query: Query, signal?: AbortSignal) =>
      client.requestPage('/announcements', announcementSchema, pageMetaSchema, { query, signal }),
    announce: (input: AnnouncementInput, idempotencyKey: string) =>
      client.request('POST', '/announcements', {
        body: input,
        schema: announcementSchema,
        idempotencyKey,
      }),
  };
}

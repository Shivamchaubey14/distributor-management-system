import { z } from 'zod';
import {
  appSettingsSchema,
  auditLogSchema,
  bankAccountSchema,
  bankRevealSchema,
  distributorDocumentSchema,
  distributorSchema,
  distributorStatsSchema,
  pageMetaSchema,
  retailerReassignmentSchema,
  retailerSchema,
  retailerStatsSchema,
  roleSchema,
  staffUserSchema,
  type AppSettings,
  type DistributorCreateInput,
  type DistributorUpdateInput,
  type RetailerAdminCreateInput,
  type RetailerUpdateInput,
  type RoleInput,
  type StaffUserInput,
} from '@dms/contracts';
import type { DistributorStatus, RetailerStatus } from '@dms/domain';
import type { ApiClient } from './http';

type Query = Record<string, string | number | boolean | undefined | null>;

/** Distributors, the registration queue, documents and bank details (FR-ADM-01, FR-ADM-02). */
export function distributorsApi(client: ApiClient) {
  return {
    list: (query: Query, signal?: AbortSignal) =>
      client.requestPage('/distributors', distributorSchema, pageMetaSchema, { query, signal }),
    stats: (query: Query, signal?: AbortSignal) =>
      client.request('GET', '/distributors/stats', {
        query,
        schema: distributorStatsSchema,
        signal,
      }),
    get: (id: number, signal?: AbortSignal) =>
      client.request('GET', `/distributors/${id}`, { schema: distributorSchema, signal }),
    create: (input: DistributorCreateInput, idempotencyKey: string) =>
      client.request('POST', '/distributors', {
        body: input,
        schema: distributorSchema,
        idempotencyKey,
      }),
    update: (id: number, input: DistributorUpdateInput) =>
      client.request('PATCH', `/distributors/${id}`, { body: input, schema: distributorSchema }),
    approve: (id: number, routeIds: number[], primaryRouteId: number) =>
      client.request('POST', `/distributors/${id}/approve`, {
        body: { routeIds, primaryRouteId },
        schema: distributorSchema,
      }),
    reject: (id: number, reason: string) =>
      client.request('POST', `/distributors/${id}/reject`, {
        body: { reason },
        schema: distributorSchema,
      }),
    setStatus: (
      id: number,
      status: Exclude<DistributorStatus, 'PENDING_APPROVAL' | 'REJECTED'>,
      reason?: string,
    ) =>
      client.request('PATCH', `/distributors/${id}/status`, {
        body: { status, reason },
        schema: distributorSchema,
      }),
    setRoutes: (id: number, routeIds: number[], primaryRouteId: number) =>
      client.request('PUT', `/distributors/${id}/routes`, {
        body: { routeIds, primaryRouteId },
        schema: distributorSchema,
      }),
    documents: (id: number, signal?: AbortSignal) =>
      client.request('GET', `/distributors/${id}/documents`, {
        schema: z.array(distributorDocumentSchema),
        signal,
      }),
    verifyDocument: (
      id: number,
      documentId: number,
      decision: 'VERIFIED' | 'REJECTED',
      remarks?: string | null,
    ) =>
      client.request('POST', `/distributors/${id}/documents/${documentId}/verify`, {
        body: { decision, remarks },
        schema: distributorDocumentSchema,
      }),
    bankAccounts: (id: number, signal?: AbortSignal) =>
      client.request('GET', `/distributors/${id}/bank-accounts`, {
        schema: z.array(bankAccountSchema),
        signal,
      }),
    verifyBankAccount: (
      id: number,
      accountId: number,
      decision: 'VERIFIED' | 'REJECTED',
      remarks?: string | null,
    ) =>
      client.request('POST', `/distributors/${id}/bank-accounts/${accountId}/verify`, {
        body: { decision, remarks },
        schema: bankAccountSchema,
      }),
    /** Every reveal is written to the audit log by the server. */
    revealBankAccount: (id: number, accountId: number) =>
      client.request('POST', `/distributors/${id}/bank-accounts/${accountId}/reveal`, {
        schema: bankRevealSchema,
      }),
  };
}
export type DistributorsApi = ReturnType<typeof distributorsApi>;

/** Admin view of every distributor's retailers (FR-RET-01..10). */
export function retailersAdminApi(client: ApiClient) {
  return {
    list: (query: Query, signal?: AbortSignal) =>
      client.requestPage('/retailers', retailerSchema, pageMetaSchema, { query, signal }),
    stats: (query: Query, signal?: AbortSignal) =>
      client.request('GET', '/retailers/stats', { query, schema: retailerStatsSchema, signal }),
    get: (id: number, signal?: AbortSignal) =>
      client.request('GET', `/retailers/${id}`, { schema: retailerSchema, signal }),
    create: (input: RetailerAdminCreateInput, idempotencyKey: string) =>
      client.request('POST', '/retailers', { body: input, schema: retailerSchema, idempotencyKey }),
    update: (id: number, input: RetailerUpdateInput) =>
      client.request('PATCH', `/retailers/${id}`, { body: input, schema: retailerSchema }),
    setStatus: (id: number, status: RetailerStatus, reason?: string) =>
      client.request('PATCH', `/retailers/${id}/status`, {
        body: { status, reason },
        schema: retailerSchema,
      }),
    /** The shop's GPS location from the phone (FR-RET-06). */
    setLocation: (
      id: number,
      location: { latitude: number; longitude: number; accuracyM: number },
    ) =>
      client.request('PUT', `/retailers/${id}/location`, {
        body: location,
        schema: retailerSchema,
      }),
    reassign: (id: number, distributorId: number, routeId: number, reason: string) =>
      client.request('POST', `/retailers/${id}/reassign`, {
        body: { distributorId, routeId, reason },
        schema: retailerSchema,
      }),
    history: (id: number, signal?: AbortSignal) =>
      client.request('GET', `/retailers/${id}/history`, {
        schema: z.array(retailerReassignmentSchema),
        signal,
      }),
  };
}
export type RetailersAdminApi = ReturnType<typeof retailersAdminApi>;

/** Staff users, roles, settings and the audit log (FR-ADM-07..10). */
export function administrationApi(client: ApiClient) {
  return {
    users: (query: Query, signal?: AbortSignal) =>
      client.requestPage('/users', staffUserSchema, pageMetaSchema, { query, signal }),
    createUser: (input: StaffUserInput) =>
      client.request('POST', '/users', { body: input, schema: staffUserSchema }),
    updateUser: (id: number, input: StaffUserInput) =>
      client.request('PATCH', `/users/${id}`, { body: input, schema: staffUserSchema }),
    setUserStatus: (id: number, status: 'ACTIVE' | 'INACTIVE') =>
      client.request('PATCH', `/users/${id}/status`, { body: { status }, schema: staffUserSchema }),
    resetPassword: (id: number) => client.request('POST', `/users/${id}/reset-password`),
    revokeSessions: (id: number) => client.request('DELETE', `/users/${id}/sessions`),
    /** DEC-063: the sidebar pages a staff user may open; null to follow their roles again. */
    setUserPages: (id: number, pages: string[] | null) =>
      client.request('PUT', `/users/${id}/pages`, { body: { pages }, schema: staffUserSchema }),

    roles: (signal?: AbortSignal) =>
      client.request('GET', '/roles', { schema: z.array(roleSchema), signal }),
    createRole: (input: RoleInput) =>
      client.request('POST', '/roles', { body: input, schema: roleSchema }),
    updateRole: (id: number, input: RoleInput) =>
      client.request('PATCH', `/roles/${id}`, { body: input, schema: roleSchema }),
    deleteRole: (id: number) => client.request('DELETE', `/roles/${id}`),

    settings: (signal?: AbortSignal) =>
      client.request('GET', '/settings', { schema: appSettingsSchema, signal }),
    saveSettings: (settings: AppSettings) =>
      client.request('PUT', '/settings', { body: settings, schema: appSettingsSchema }),
    /** Demo build only: removes every order, payment and crate movement. */
    clearDemoOrders: () => client.request('POST', '/demo/clear-orders'),

    auditLogs: (query: Query, signal?: AbortSignal) =>
      client.requestPage('/audit-logs', auditLogSchema, pageMetaSchema, { query, signal }),
  };
}
export type AdministrationApi = ReturnType<typeof administrationApi>;

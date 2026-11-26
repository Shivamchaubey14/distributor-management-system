import { z } from 'zod';
import {
  adminDashboardSchema,
  categorySchema,
  crateTypeSchema,
  deliveryCycleSchema,
  distributorOptionSchema,
  documentTypeSchema,
  masterImportPreviewSchema,
  masterImportResultSchema,
  nonDeliveryDateSchema,
  pageMetaSchema,
  priceImportPreviewSchema,
  priceImportResultSchema,
  priceSchema,
  productImageSchema,
  productSchema,
  routeSchema,
  uomSchema,
  type CategoryInput,
  type CrateTypeInput,
  type DeliveryCycleInput,
  type DocumentTypeInput,
  type MasterImportKind,
  type NonDeliveryDateInput,
  type PriceInput,
  type PriceListQuery,
  type ProductInput,
  type ProductListQuery,
  type RouteInput,
  type UomInput,
} from '@dms/contracts';
import type { ApiClient } from './http';

/**
 * CRUD for one master list. Master lists are small, so the list call returns
 * every row (active and inactive) and screens filter on the client.
 */
function masterResource<T extends z.ZodType, I>(client: ApiClient, path: string, schema: T) {
  return {
    list: (signal?: AbortSignal) =>
      client.request('GET', path, { schema: z.array(schema), signal }),
    create: (input: I) => client.request('POST', path, { body: input, schema }),
    update: (id: number, input: I) =>
      client.request('PATCH', `${path}/${id}`, { body: input, schema }),
    setActive: (id: number, isActive: boolean) =>
      client.request('PATCH', `${path}/${id}/status`, { body: { isActive }, schema }),
  };
}
export type MasterResource<T extends z.ZodType, I> = ReturnType<typeof masterResource<T, I>>;

/** Masters (API_SPECIFICATION.md §2, "Masters"). */
export function mastersApi(client: ApiClient) {
  return {
    routes: masterResource<typeof routeSchema, RouteInput>(client, '/masters/routes', routeSchema),
    deliveryCycles: masterResource<typeof deliveryCycleSchema, DeliveryCycleInput>(
      client,
      '/masters/delivery-cycles',
      deliveryCycleSchema,
    ),
    uom: masterResource<typeof uomSchema, UomInput>(client, '/masters/uom', uomSchema),
    crateTypes: masterResource<typeof crateTypeSchema, CrateTypeInput>(
      client,
      '/masters/crate-types',
      crateTypeSchema,
    ),
    documentTypes: masterResource<typeof documentTypeSchema, DocumentTypeInput>(
      client,
      '/masters/document-types',
      documentTypeSchema,
    ),
    categories: masterResource<typeof categorySchema, CategoryInput>(
      client,
      '/categories',
      categorySchema,
    ),
    nonDeliveryDates: {
      list: (signal?: AbortSignal) =>
        client.request('GET', '/masters/non-delivery-dates', {
          schema: z.array(nonDeliveryDateSchema),
          signal,
        }),
      create: (input: NonDeliveryDateInput) =>
        client.request('POST', '/masters/non-delivery-dates', {
          body: input,
          schema: nonDeliveryDateSchema,
        }),
      remove: (id: number) => client.request('DELETE', `/masters/non-delivery-dates/${id}`),
    },
  };
}
export type MastersApi = ReturnType<typeof mastersApi>;

/** Products, prices and the price import (API_SPECIFICATION.md §2, "Catalogue and products"). */
export function catalogueAdminApi(client: ApiClient) {
  return {
    products: (query: ProductListQuery, signal?: AbortSignal) =>
      client.requestPage('/products', productSchema, pageMetaSchema, { query, signal }),
    product: (id: number, signal?: AbortSignal) =>
      client.request('GET', `/products/${id}`, { schema: productSchema, signal }),
    createProduct: (input: ProductInput) =>
      client.request('POST', '/products', { body: input, schema: productSchema }),
    /** `version` guards against overwriting someone else's edit (409 VERSION_CONFLICT). */
    updateProduct: (id: number, input: ProductInput, version: number) =>
      client.request('PATCH', `/products/${id}`, {
        body: { ...input, version },
        schema: productSchema,
      }),
    setProductStatus: (
      id: number,
      status: {
        isActive?: boolean;
        isAvailable?: boolean;
        unavailableReasonEn?: string | null;
        unavailableReasonHi?: string | null;
      },
    ) => client.request('PATCH', `/products/${id}/status`, { body: status, schema: productSchema }),
    uploadProductImage: (id: number, file: File) => {
      const form = new FormData();
      form.append('file', file);
      return client.request('POST', `/products/${id}/images`, {
        formData: form,
        schema: productImageSchema,
      });
    },
    deleteProductImage: (id: number, imageId: number) =>
      client.request('DELETE', `/products/${id}/images/${imageId}`),
    setPrimaryImage: (id: number, imageId: number) =>
      client.request('PATCH', `/products/${id}/images/${imageId}`, {
        body: { isPrimary: true },
        schema: productImageSchema,
      }),

    distributorOptions: (signal?: AbortSignal) =>
      client.request('GET', '/distributors/lookup', {
        schema: z.array(distributorOptionSchema),
        signal,
      }),

    prices: (query: PriceListQuery, signal?: AbortSignal) =>
      client.requestPage('/prices', priceSchema, pageMetaSchema, { query, signal }),
    createPrice: (input: PriceInput) =>
      client.request('POST', '/prices', { body: input, schema: priceSchema }),
    previewPriceImport: (file: File, effectiveFrom: string) => {
      const form = new FormData();
      form.append('file', file);
      form.append('effectiveFrom', effectiveFrom);
      return client.request('POST', '/prices/import/preview', {
        formData: form,
        schema: priceImportPreviewSchema,
      });
    },
    commitPriceImport: (importId: string, idempotencyKey: string) =>
      client.request('POST', '/prices/import/commit', {
        body: { importId },
        schema: priceImportResultSchema,
        idempotencyKey,
      }),
  };
}
export type CatalogueAdminApi = ReturnType<typeof catalogueAdminApi>;

export function dashboardApi(client: ApiClient) {
  return {
    admin: (query: { date: string; cycle?: string | null }, signal?: AbortSignal) =>
      client.request('GET', '/dashboard/admin', {
        query: { date: query.date, cycle: query.cycle },
        schema: adminDashboardSchema,
        signal,
      }),
  };
}

/** Masters upload (DEC-047): template download is a plain file GET on `/imports/:kind/template`. */
export function importsApi(client: ApiClient) {
  return {
    preview: (kind: MasterImportKind, file: File) => {
      const form = new FormData();
      form.append('file', file);
      return client.request('POST', `/imports/${kind}/preview`, {
        formData: form,
        schema: masterImportPreviewSchema,
      });
    },
    commit: (kind: MasterImportKind, importId: string, idempotencyKey: string) =>
      client.request('POST', `/imports/${kind}/commit`, {
        body: { importId },
        schema: masterImportResultSchema,
        idempotencyKey,
      }),
  };
}
export type ImportsApi = ReturnType<typeof importsApi>;

import type { z } from 'zod';
import { errorEnvelopeSchema, type ErrorCode, type FieldError } from '@dms/contracts';
import type { Language } from '@dms/domain';

/** Error codes the client can produce on top of the API's own codes. */
export type ClientErrorCode = ErrorCode | 'NETWORK' | 'INVALID_RESPONSE';

export class ApiError extends Error {
  override name = 'ApiError';

  constructor(
    readonly status: number,
    readonly code: ClientErrorCode,
    message: string,
    readonly details: Record<string, unknown> & { fields?: FieldError[] } = {},
    readonly requestId?: string,
  ) {
    super(message);
  }

  get fieldErrors(): FieldError[] {
    return this.details.fields ?? [];
  }
}

export function isApiError(error: unknown, code?: ClientErrorCode): error is ApiError {
  return error instanceof ApiError && (code === undefined || error.code === code);
}

export interface ApiClientOptions {
  /** e.g. "/api/v1" on web (same origin) or "https://api.example.com/api/v1" on mobile. */
  baseUrl: string;
  getAccessToken: () => string | null;
  /**
   * Obtains a new access token. Returns false when the session cannot be
   * renewed. Called at most once per request, and concurrent callers share
   * one refresh.
   */
  refresh: () => Promise<boolean>;
  /** Called when a request is rejected and the session could not be renewed. */
  onSessionExpired: () => void;
  getLanguage: () => Language;
  /** "include" on web so the httpOnly refresh cookie is sent. */
  credentials?: RequestCredentials;
  fetchImpl?: typeof fetch;
}

export interface RequestOptions<T extends z.ZodType> {
  body?: unknown;
  /** Multipart upload. The browser sets the boundary, so no Content-Type is sent. */
  formData?: FormData;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Schema for the `data` field of the success envelope. */
  schema?: T;
  /** Required on create/submit operations (API_SPECIFICATION.md §1). */
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** Skip the refresh-and-retry step (used by the auth endpoints themselves). */
  skipAuthRetry?: boolean;
}

export interface ApiClient {
  request<T extends z.ZodType>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    options?: RequestOptions<T>,
  ): Promise<z.infer<T>>;
  /** Like request(), but returns `{ data, meta }` for paginated endpoints. */
  requestPage<T extends z.ZodType, M extends z.ZodType>(
    path: string,
    itemSchema: T,
    metaSchema: M,
    options?: Omit<RequestOptions<T>, 'schema'>,
  ): Promise<{ data: z.infer<T>[]; meta: z.infer<M> }>;
  /**
   * A POST answered with Server-Sent Events: `onEvent` gets each event's
   * parsed `data` as it arrives. Errors before the stream starts are thrown
   * as for request(). Where fetch cannot stream (older React Native), the
   * events all arrive when the response ends.
   */
  stream(path: string, options: StreamOptions): Promise<void>;
}

export interface StreamOptions {
  body?: unknown;
  onEvent: (data: unknown) => void;
  signal?: AbortSignal;
}

/** Feed SSE text in; complete events' `data` come out (split across chunks is fine). */
export function sseParser(onData: (data: unknown) => void) {
  let buffer = '';
  const flush = (block: string) => {
    const data = block
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).replace(/^ /, ''))
      .join('\n');
    if (!data) return;
    try {
      onData(JSON.parse(data));
    } catch {
      // Not JSON: not one of ours; skipped.
    }
  };
  return {
    push(chunk: string) {
      buffer += chunk.replace(/\r\n?/g, '\n');
      let i: number;
      while ((i = buffer.indexOf('\n\n')) >= 0) {
        flush(buffer.slice(0, i));
        buffer = buffer.slice(i + 2);
      }
    },
    end() {
      if (buffer.trim()) flush(buffer);
      buffer = '';
    },
  };
}

function buildUrl(
  baseUrl: string,
  path: string,
  query?: RequestOptions<z.ZodType>['query'],
): string {
  const url = `${baseUrl.replace(/\/$/, '')}${path}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const fetchImpl = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  let refreshing: Promise<boolean> | null = null;

  const sharedRefresh = (): Promise<boolean> => {
    refreshing ??= options.refresh().finally(() => {
      refreshing = null;
    });
    return refreshing;
  };

  async function send(
    method: string,
    path: string,
    opts: RequestOptions<z.ZodType>,
  ): Promise<{ status: number; json: unknown }> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Accept-Language': options.getLanguage(),
      // The API requires it with the refresh cookie (CSRF defence in depth, ARCHITECTURE §6).
      'X-Requested-With': 'dms',
    };
    const token = options.getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (opts.body !== undefined && !opts.formData) headers['Content-Type'] = 'application/json';
    if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;

    let response: Response;
    try {
      response = await fetchImpl(buildUrl(options.baseUrl, path, opts.query), {
        method,
        headers,
        body: opts.formData ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
        credentials: options.credentials,
        signal: opts.signal,
      });
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') throw error;
      throw new ApiError(0, 'NETWORK', 'Network request failed');
    }

    const text = await response.text();
    let json: unknown = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        throw new ApiError(response.status, 'INVALID_RESPONSE', 'Response was not JSON');
      }
    }
    return { status: response.status, json };
  }

  function toError(status: number, json: unknown): ApiError {
    const parsed = errorEnvelopeSchema.safeParse(json);
    if (parsed.success) {
      const { code, message, details, requestId } = parsed.data.error;
      return new ApiError(status, code, message, details ?? {}, requestId);
    }
    return new ApiError(
      status,
      status >= 500 ? 'INTERNAL_ERROR' : 'INVALID_RESPONSE',
      `HTTP ${status}`,
    );
  }

  async function execute(
    method: string,
    path: string,
    opts: RequestOptions<z.ZodType>,
  ): Promise<unknown> {
    let result = await send(method, path, opts);

    if (result.status === 401 && !opts.skipAuthRetry) {
      const renewed = await sharedRefresh();
      if (!renewed) {
        options.onSessionExpired();
        throw toError(result.status, result.json);
      }
      result = await send(method, path, opts);
      if (result.status === 401) {
        options.onSessionExpired();
        throw toError(result.status, result.json);
      }
    }

    if (result.status < 200 || result.status >= 300) {
      throw toError(result.status, result.json);
    }
    return result.json;
  }

  return {
    async request(method, path, opts = {}) {
      const json = (await execute(method, path, opts)) as { data?: unknown } | null;
      if (!opts.schema) return json?.data as never;
      const parsed = opts.schema.safeParse(json?.data);
      if (!parsed.success) {
        throw new ApiError(
          200,
          'INVALID_RESPONSE',
          `Response for ${path} did not match the contract`,
        );
      }
      return parsed.data;
    },

    async stream(path, opts) {
      const open = () => {
        const headers: Record<string, string> = {
          Accept: 'text/event-stream',
          'Accept-Language': options.getLanguage(),
          'X-Requested-With': 'dms',
          'Content-Type': 'application/json',
        };
        const token = options.getAccessToken();
        if (token) headers.Authorization = `Bearer ${token}`;
        return fetchImpl(buildUrl(options.baseUrl, path), {
          method: 'POST',
          headers,
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
          credentials: options.credentials,
          signal: opts.signal,
        });
      };
      const failure = async (response: Response) => {
        const text = await response.text();
        let json: unknown = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          // Not JSON.
        }
        return toError(response.status, json);
      };
      let response: Response;
      try {
        response = await open();
        if (response.status === 401) {
          if (!(await sharedRefresh())) {
            options.onSessionExpired();
            throw await failure(response);
          }
          response = await open();
        }
      } catch (error) {
        if (error instanceof ApiError || (error as Error)?.name === 'AbortError') throw error;
        throw new ApiError(0, 'NETWORK', 'Network request failed');
      }
      if (response.status === 401) options.onSessionExpired();
      if (response.status < 200 || response.status >= 300) throw await failure(response);

      const parser = sseParser(opts.onEvent);
      const reader = response.body?.getReader?.();
      if (!reader) {
        parser.push(await response.text());
        parser.end();
        return;
      }
      const decoder = new TextDecoder();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          parser.push(decoder.decode(value, { stream: true }));
        }
      } catch (error) {
        if ((error as Error)?.name === 'AbortError') throw error;
        throw new ApiError(0, 'NETWORK', 'The answer stopped part way');
      }
      parser.push(decoder.decode());
      parser.end();
    },

    async requestPage(path, itemSchema, metaSchema, opts = {}) {
      const json = (await execute('GET', path, opts)) as { data?: unknown; meta?: unknown } | null;
      const items = Array.isArray(json?.data) ? json.data : null;
      const data = items?.map((item) => itemSchema.safeParse(item));
      const meta = metaSchema.safeParse(json?.meta);
      if (!data || data.some((r) => !r.success) || !meta.success) {
        throw new ApiError(
          200,
          'INVALID_RESPONSE',
          `Response for ${path} did not match the contract`,
        );
      }
      return { data: data.map((r) => r.data as z.infer<typeof itemSchema>), meta: meta.data };
    },
  };
}

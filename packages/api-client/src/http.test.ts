import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError, createApiClient, type ApiClientOptions } from './http';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function setup(responses: Response[], overrides: Partial<ApiClientOptions> = {}) {
  const fetchImpl = vi.fn(async () => responses.shift() ?? json(500, {}));
  let token = 'old';
  const options: ApiClientOptions = {
    baseUrl: '/api/v1/',
    getAccessToken: () => token,
    refresh: vi.fn(async () => {
      token = 'new';
      return true;
    }),
    onSessionExpired: vi.fn(),
    getLanguage: () => 'hi',
    fetchImpl: fetchImpl as unknown as typeof fetch,
    ...overrides,
  };
  return { client: createApiClient(options), fetchImpl, options };
}

const okSchema = z.object({ ok: z.boolean() });

describe('api client', () => {
  it('sends auth, language and idempotency headers and builds the URL', async () => {
    const { client, fetchImpl } = setup([json(200, { data: { ok: true } })]);
    await client.request('POST', '/orders', {
      body: { a: 1 },
      query: { page: 2, q: '', status: undefined },
      idempotencyKey: 'k-1',
      schema: okSchema,
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/orders?page=2');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer old',
      'Accept-Language': 'hi',
      'Idempotency-Key': 'k-1',
      'Content-Type': 'application/json',
    });
  });

  it('refreshes once on 401 and retries with the new token', async () => {
    const { client, fetchImpl, options } = setup([
      json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired' } }),
      json(200, { data: { ok: true } }),
    ]);
    await expect(client.request('GET', '/auth/me', { schema: okSchema })).resolves.toEqual({
      ok: true,
    });
    expect(options.refresh).toHaveBeenCalledTimes(1);
    const retryInit = (fetchImpl.mock.calls[1] as unknown as [string, RequestInit])[1];
    expect(retryInit.headers).toMatchObject({ Authorization: 'Bearer new' });
  });

  it('shares one refresh between concurrent requests', async () => {
    const expired = () => json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired' } });
    const { client, options } = setup([
      expired(),
      expired(),
      json(200, { data: { ok: true } }),
      json(200, { data: { ok: true } }),
    ]);
    await Promise.all([client.request('GET', '/a'), client.request('GET', '/b')]);
    expect(options.refresh).toHaveBeenCalledTimes(1);
  });

  it('ends the session when refresh fails', async () => {
    const { client, options } = setup(
      [json(401, { error: { code: 'UNAUTHENTICATED', message: 'no' } })],
      { refresh: vi.fn(async () => false) },
    );
    await expect(client.request('GET', '/auth/me')).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
    expect(options.onSessionExpired).toHaveBeenCalled();
  });

  it('does not refresh for auth endpoints', async () => {
    const { client, options } = setup([
      json(401, { error: { code: 'OTP_INVALID', message: 'bad' } }),
    ]);
    await expect(
      client.request('POST', '/auth/otp/verify', { skipAuthRetry: true }),
    ).rejects.toMatchObject({ code: 'OTP_INVALID', status: 401 });
    expect(options.refresh).not.toHaveBeenCalled();
  });

  it('maps error envelopes, network failures and contract drift', async () => {
    const { client } = setup([
      json(409, {
        error: {
          code: 'ORDER_SLOT_TAKEN',
          message: 'taken',
          details: { orderId: 5 },
          requestId: 'r1',
        },
      }),
      json(200, { data: { ok: 'yes' } }),
    ]);
    const conflict = await client.request('POST', '/orders').catch((e: unknown) => e);
    expect(conflict).toBeInstanceOf(ApiError);
    expect(conflict).toMatchObject({ status: 409, code: 'ORDER_SLOT_TAKEN', requestId: 'r1' });
    expect((conflict as ApiError).details.orderId).toBe(5);

    await expect(client.request('GET', '/x', { schema: okSchema })).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });

    const offline = createApiClient({
      ...setup([]).options,
      fetchImpl: (async () => {
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof fetch,
    });
    await expect(offline.request('GET', '/x')).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('validates paginated responses', async () => {
    const { client } = setup([json(200, { data: [{ ok: true }], meta: { total: 1 } })]);
    await expect(
      client.requestPage('/list', okSchema, z.object({ total: z.number() })),
    ).resolves.toEqual({ data: [{ ok: true }], meta: { total: 1 } });
  });
});

describe('multipart uploads', () => {
  it('sends the file intact as multipart without a hand-set Content-Type', async () => {
    const { client, fetchImpl } = setup([json(201, { data: { ok: true } })]);
    const form = new FormData();
    form.append('file', new File(['%PDF-1.4'], 'pan.pdf', { type: 'application/pdf' }));
    form.append('documentTypeId', '1');
    await client.request('POST', '/registrations/me/documents', {
      formData: form,
      schema: okSchema,
    });

    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.headers).not.toHaveProperty('Content-Type');
    // Round-trip through a real Request to check what a server would receive.
    const received = await new Request('http://x/', { method: 'POST', body: init.body }).formData();
    const file = received.get('file') as File;
    expect(file.name).toBe('pan.pdf');
    expect(file.type).toBe('application/pdf');
    expect(await file.text()).toBe('%PDF-1.4');
    expect(received.get('documentTypeId')).toBe('1');
  });
});

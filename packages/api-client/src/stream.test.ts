import { describe, expect, it, vi } from 'vitest';
import { assistantApi } from './assistant';
import { ApiError, createApiClient, sseParser } from './http';

const REPLY = {
  conversationId: 'c1',
  messageId: 'm1',
  intent: 'ORDERS_SUMMARY',
  blocks: [{ type: 'text', text: 'There are 2 orders.' }],
  trace: [],
  suggestions: [],
  engine: 'qwen3:1.7b (local)',
};

/** A streamed response that arrives in the given pieces. */
function sse(pieces: string[], status = 200) {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const p of pieces) controller.enqueue(enc.encode(p));
      controller.close();
    },
  });
  return new Response(body, { status, headers: { 'Content-Type': 'text/event-stream' } });
}

const event = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;

function client(responses: Response[]) {
  const fetchImpl = vi.fn(async () => responses.shift()!);
  let token = 'old';
  return {
    fetchImpl,
    api: assistantApi(
      createApiClient({
        baseUrl: '/api/v1',
        getAccessToken: () => token,
        refresh: async () => {
          token = 'new';
          return true;
        },
        onSessionExpired: vi.fn(),
        getLanguage: () => 'en',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ),
  };
}

describe('streamed answers', () => {
  it('parses events split across chunks, with CRLF too', () => {
    const got: unknown[] = [];
    const p = sseParser((d) => got.push(d));
    p.push('data: {"a"');
    p.push(':1}\r\n\r\ndata: {"b":2}\n');
    p.push('\n: comment\n\ndata: not json\n\n');
    p.push('data: {"c":3}');
    p.end();
    expect(got).toEqual([{ a: 1 }, { b: 2 }, { c: 3 }]);
  });

  it('hands each step and piece of text over as it arrives, then returns the reply', async () => {
    const whole =
      event({ type: 'delta', text: 'There are ' }) + event({ type: 'delta', text: '2 orders.' });
    const { api, fetchImpl } = client([
      sse([
        event({ type: 'status', text: 'Reading orders' }),
        whole.slice(0, 20),
        whole.slice(20),
        event({ type: 'reply', reply: REPLY }),
      ]),
    ]);
    const seen: string[] = [];
    const reply = await api.stream({ text: 'orders?' }, (e) =>
      seen.push(e.type === 'delta' || e.type === 'status' ? `${e.type}:${e.text}` : e.type),
    );
    expect(seen).toEqual(['status:Reading orders', 'delta:There are ', 'delta:2 orders.', 'reply']);
    expect(reply.intent).toBe('ORDERS_SUMMARY');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/assistant/messages/stream');
    expect(init.headers).toMatchObject({
      Accept: 'text/event-stream',
      Authorization: 'Bearer old',
    });
  });

  it('renews the session once, and throws errors before or during the stream', async () => {
    const expired = new Response(
      JSON.stringify({ error: { code: 'TOKEN_EXPIRED', message: 'x' } }),
      { status: 401 },
    );
    const { api, fetchImpl } = client([expired, sse([event({ type: 'reply', reply: REPLY })])]);
    await api.stream({ text: 'hi' }, () => {});
    expect((fetchImpl.mock.calls[1] as unknown as [string, RequestInit])[1].headers).toMatchObject({
      Authorization: 'Bearer new',
    });

    const down = new Response(
      JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'down' } }),
      { status: 503 },
    );
    await expect(client([down]).api.stream({ text: 'hi' }, () => {})).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });

    const midway = client([
      sse([event({ type: 'error', code: 'SERVICE_UNAVAILABLE', message: 'model down' })]),
    ]);
    await expect(midway.api.stream({ text: 'hi' }, () => {})).rejects.toBeInstanceOf(ApiError);
  });
});

/**
 * The assistant's front door (ADR-19): who may ask, what goes to the AI
 * service (the hints, the user's own token, the shared secret), and that only
 * a reply in the contract's shape comes back.
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDb } from '../../../test/reset';
import { createApp } from '../../app';
import type { Env } from '../../config/env';
import { createDb, type Db } from '../../core/db';
import { memoryRateStore } from '../../core/rate-limit';
import type { Prisma } from '../../generated/prisma/client';
import { buildAuthDeps } from '../auth/deps';
import { noPrincipalCache } from '../auth/principal-cache';
import type { AuthDeps } from '../auth/routes';
import { startSession } from '../auth/sessions';
import { readHints } from './routes';

const url = process.env.TEST_DATABASE_URL;
const SECRET = 's'.repeat(40);

const REPLY = {
  conversationId: 'conv_1',
  messageId: 'msg_1',
  intent: 'ORDERS_SUMMARY',
  blocks: [{ type: 'text', text: 'There are 2 orders.' }],
  trace: [{ step: 'Understood', detail: 'orders_summary (by the model)' }],
  suggestions: [],
  engine: 'qwen3:1.7b (local)',
};

describe('assistant hints', () => {
  it('reads dates, order numbers, times and reasons with the shared rules', () => {
    const h = readHints(
      'keep window open for Govind till 7 pm because the van broke down',
      '2026-12-01',
    );
    expect(h).toMatchObject({
      rulesTool: 'keep_window_open',
      time: '19:00',
      reason: 'the van broke down',
    });
    expect(readHints('kal ki demand sheet excel', '2026-12-01')).toMatchObject({
      rulesTool: 'demand_sheet',
      date: '2026-12-02',
      wantsExcel: true,
    });
    expect(readHints('status of am261202-000004', '2026-12-01').orderNumber).toBe(
      'AM261202-000004',
    );
  });
});

describe.skipIf(!url)('POST /assistant/messages', () => {
  let db: Db;
  let auth: AuthDeps;
  const tokens: Record<string, string> = {};
  const sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] =
    [];
  let answer: () => Response = () => Response.json(REPLY);
  const fakeFetch = (async (u: string, init: RequestInit) => {
    sent.push({
      url: u,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)),
    });
    return answer();
  }) as unknown as typeof fetch;
  let env: Env;
  const logger = pino({ level: 'silent' });
  const appWith = (configured: boolean) =>
    createApp({
      env,
      logger,
      auth,
      assistant: configured
        ? { serviceUrl: 'http://ai.test', serviceToken: SECRET, fetch: fakeFetch }
        : {},
    });

  async function sessionFor(data: Prisma.UserUncheckedCreateInput, role: string) {
    const roleId = (await db.role.findUniqueOrThrow({ where: { code: role } })).id;
    const u = await db.user.create({ data: { ...data, roles: { create: { roleId } } } });
    const s = await startSession(
      db,
      auth.keys,
      u,
      { deviceUid: `a-${u.id}`, platform: 'WEB' },
      { ip: null, userAgent: null, requestId: 't' },
      'test',
    );
    return s.accessToken;
  }

  beforeAll(async () => {
    db = createDb(url!, 2);
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    env = {
      NODE_ENV: 'test',
      CORS_ORIGINS: [],
      JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
      JWT_KEY_ID: 't',
      FILES_DIR: mkdtempSync(path.join(tmpdir(), 'dms-ai-')),
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 6).toString('base64'),
    } as unknown as Env;
    auth = await buildAuthDeps(
      env,
      db,
      logger,
      memoryRateStore(),
      { sendOtp: async () => {} },
      noPrincipalCache,
    );
    await resetDb(db);
    tokens.ops = await sessionFor(
      { userType: 'STAFF', fullName: 'Ops', mobile: '+919800000810', email: 'ops@a.in' },
      'OPS_STAFF',
    );
    tokens.dispatcher = await sessionFor(
      { userType: 'STAFF', fullName: 'Dispatcher', mobile: '+919800000811', email: 'd@a.in' },
      'DISPATCHER',
    );
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  const ask = (
    app: ReturnType<typeof createApp>,
    who: string,
    text = 'kal ke order kitne hain',
    lang = 'hi',
  ) =>
    request(app)
      .post('/api/v1/assistant/messages')
      .set('Authorization', `Bearer ${tokens[who]}`)
      .set('Accept-Language', lang)
      .send({ text });

  it('needs assistant.use', async () => {
    await ask(appWith(true), 'dispatcher').expect(403);
    expect(sent).toHaveLength(0);
  });

  it('answers 503 when no AI service is set up', async () => {
    const res = await ask(appWith(false), 'ops').expect(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('forwards the question with the hints, the user and their own token', async () => {
    const res = await ask(appWith(true), 'ops').expect(200);
    expect(res.body.data).toEqual(REPLY);
    const call = sent.at(-1)!;
    expect(call.url).toBe('http://ai.test/v1/messages');
    expect(call.headers.Authorization).toBe(`Bearer ${SECRET}`);
    expect(call.headers['X-User-Token']).toBe(tokens.ops);
    expect(call.body).toMatchObject({
      text: 'kal ke order kitne hain',
      lang: 'hi',
      user: { name: 'Ops', type: 'STAFF' },
    });
    expect((call.body.hints as { rulesTool: string }).rulesTool).toBe('orders_summary');
    // Only the tools this user's permissions allow.
    const tools = (call.body.user as { tools: string[] }).tools;
    expect(tools).toContain('confirm_orders');
    expect(tools).not.toContain('record_payment');
    // DEC-074: a distributor's own tools are not staff's.
    expect(tools).not.toContain('place_order');
    expect(tools).toContain('app_guide');
  });

  it("passes the pay and document blocks of a distributor's reply (DEC-074)", async () => {
    const reply = {
      ...REPLY,
      intent: 'PAY',
      blocks: [
        { type: 'pay', label: 'Pay ₹924.00', amount: '924.00', orderId: 5, orderNumber: 'AM1' },
        { type: 'document', kind: 'DISPATCH_SLIP', label: 'Slip', orderId: 5, slipId: 2 },
      ],
    };
    answer = () => Response.json(reply);
    const res = await ask(appWith(true), 'ops').expect(200);
    // A document block is either a slip or a GRN: the other ids come back as null.
    expect(res.body.data.blocks).toEqual([reply.blocks[0], { ...reply.blocks[1], grnId: null }]);
    answer = () => Response.json(REPLY);
  });

  it('refuses a reply that does not match the contract, or a service that is down', async () => {
    answer = () => Response.json({ hello: 'world' });
    expect((await ask(appWith(true), 'ops').expect(503)).body.error.code).toBe(
      'SERVICE_UNAVAILABLE',
    );
    answer = () => new Response('boom', { status: 500 });
    await ask(appWith(true), 'ops').expect(503);
    answer = () => {
      throw new TypeError('fetch failed');
    };
    await ask(appWith(true), 'ops').expect(503);
    answer = () => Response.json(REPLY);
  });

  it('streams the answer through, checking each event', async () => {
    const enc = new TextEncoder();
    const events = [
      { type: 'status', text: 'Reading the orders…' },
      { type: 'delta', text: 'There are ' },
      { type: 'bogus' },
      { type: 'delta', text: '2 orders.' },
      { type: 'reply', reply: REPLY },
    ];
    answer = () =>
      new Response(
        new ReadableStream({
          start(c) {
            const text = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
            c.enqueue(enc.encode(text.slice(0, 30)));
            c.enqueue(enc.encode(text.slice(30)));
            c.close();
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    const res = await request(appWith(true))
      .post('/api/v1/assistant/messages/stream')
      .set('Authorization', `Bearer ${tokens.ops}`)
      .send({ text: 'orders tomorrow' })
      .expect(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(sent.at(-1)!.url).toBe('http://ai.test/v1/messages/stream');
    const got = res.text
      .split('\n\n')
      .filter((b) => b.startsWith('data: '))
      .map((b) => JSON.parse(b.slice(6)) as { type: string });
    // The event that is not in the contract is dropped.
    expect(got.map((e) => e.type)).toEqual(['status', 'delta', 'delta', 'reply']);

    // A stream that ends without a reply ends with an error event.
    answer = () =>
      new Response('data: {"type":"delta","text":"Th"}\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    const cut = await request(appWith(true))
      .post('/api/v1/assistant/messages/stream')
      .set('Authorization', `Bearer ${tokens.ops}`)
      .send({ text: 'orders tomorrow' })
      .expect(200);
    expect(cut.text).toContain('"type":"error"');
    answer = () => Response.json(REPLY);
  });
});

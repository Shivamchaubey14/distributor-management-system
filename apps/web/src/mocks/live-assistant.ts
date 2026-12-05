/**
 * Development switch: the real AI assistant inside the demo (ADR-19).
 *
 * With VITE_LIVE_ASSISTANT=true in a development build, the assistant page
 * talks to the real API and AI service (local model) while every other page
 * stays on the demo data. The browser signs in to the real API as the same
 * demo person (the demo password; the fixed development code when a second
 * step is asked) and forwards only:
 *
 *   - the questions (POST /assistant/messages), and
 *   - the actions the assistant proposes, which are rewritten to /__live/…
 *     so a confirmed action changes the real records it was built from,
 *     never the demo copies.
 *
 * It does nothing in production builds. Until milestone 3.10 moves the whole
 * web app onto the API, this is how the assistant can be tried in the app.
 */
import { sseParser } from '@dms/api-client';
import type { AssistantReply, AssistantStreamEvent } from '@dms/contracts';
import { http } from 'msw';
import { DEMO_PASSWORD, type MockUser } from './data';
import { sseResponse } from './assistant-stream';
import { API, requirePermission } from './respond';

export const LIVE_ASSISTANT: boolean =
  import.meta.env.DEV && import.meta.env.VITE_LIVE_ASSISTANT === 'true';

const LIVE_API: string =
  (import.meta.env.VITE_LIVE_API_URL as string | undefined) ?? 'http://localhost:4000/api/v1';
const LIVE = '/__live';
/** The development builds' fixed sign-in code (OTP_FIXED_CODE in apps/api/.env). */
const DEV_CODE = '123456';

type LiveSession = { userId: number; token: string; until: number };
const SESSION_KEY = 'dms.liveAssistant.session';

/** Kept for the token's life and across page reloads, so the API is signed in to rarely. */
let session: LiveSession | null = (() => {
  try {
    const kept = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null') as LiveSession | null;
    return kept && kept.until > Date.now() ? kept : null;
  } catch {
    return null;
  }
})();

function keep(s: LiveSession | null) {
  session = s;
  try {
    if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Not kept across reloads; it still works.
  }
}

/** The API refused the sign-in: its own reason is passed on (e.g. RATE_LIMITED), not "unavailable". */
class SignInRefused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const failed = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, requestId: 'live-assistant' } }, { status });

async function call(path: string, init: RequestInit = {}, token?: string) {
  return fetch(`${LIVE_API}${path}`, {
    ...init,
    // The API's refresh cookie: renewing it needs no new sign-in (and no new code by SMS).
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'dms',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
}

/** Sign in to the real API as the same demo person. */
async function signIn(user: MockUser): Promise<string> {
  const device = { deviceUid: `web-live-assistant-${user.id}`, platform: 'WEB' };
  let res = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ login: user.email ?? user.mobile, password: DEMO_PASSWORD, device }),
  });
  type Body = { data?: Record<string, unknown>; error?: { code?: string; message?: string } };
  let body = (await res.json().catch(() => ({}))) as Body;
  if (res.ok && body.data?.kind === 'secondFactor') {
    res = await call('/auth/login/2fa', {
      method: 'POST',
      body: JSON.stringify({ challengeId: body.data.challengeId, code: DEV_CODE }),
    });
    body = (await res.json().catch(() => ({}))) as Body;
  }
  const tokens = (body.data?.tokens ?? body.data) as
    { accessToken?: string; accessTokenExpiresAt?: string } | undefined;
  if (!res.ok || !tokens?.accessToken)
    throw new SignInRefused(
      res.ok ? 401 : res.status,
      body.error?.code ?? 'UNAUTHENTICATED',
      body.error?.message ?? 'Sign-in to the API was refused',
    );
  // Until a minute before the token runs out (15 minutes when the API does not say).
  const expires = Date.parse(tokens.accessTokenExpiresAt ?? '') || Date.now() + 15 * 60_000;
  keep({ userId: user.id, token: tokens.accessToken, until: expires - 60_000 });
  return tokens.accessToken;
}

/** Renew with the refresh cookie (no sign-in, no code); null when that session is gone. */
async function renew(user: MockUser): Promise<string | null> {
  if (session && session.userId !== user.id) return null;
  try {
    const res = await call('/auth/refresh', { method: 'POST', body: '{}' });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      data?: { accessToken?: string; accessTokenExpiresAt?: string };
    };
    if (!body.data?.accessToken) return null;
    const expires = Date.parse(body.data.accessTokenExpiresAt ?? '') || Date.now() + 15 * 60_000;
    keep({ userId: user.id, token: body.data.accessToken, until: expires - 60_000 });
    return body.data.accessToken;
  } catch {
    return null;
  }
}

async function tokenFor(user: MockUser) {
  if (session && session.userId === user.id && Date.now() < session.until) return session.token;
  // Renew first; sign in (which may send a code) only when the session cannot be renewed.
  return (await renew(user)) ?? signIn(user);
}

/** Send one request to the real API as the user (signing in again once if the token ran out). */
async function forward(user: MockUser, method: string, path: string, request: Request) {
  const body = method === 'GET' || method === 'DELETE' ? undefined : await request.text();
  const headers: Record<string, string> = {
    'Accept-Language': request.headers.get('Accept-Language') ?? 'en',
  };
  const key = request.headers.get('Idempotency-Key');
  if (key) headers['Idempotency-Key'] = key;
  try {
    let res = await call(path, { method, body, headers }, await tokenFor(user));
    if (res.status === 401) {
      keep(null);
      res = await call(path, { method, body, headers }, await tokenFor(user));
    }
    return res;
  } catch (err) {
    if (err instanceof SignInRefused) return failed(err.status, err.code, err.message);
    return failed(503, 'SERVICE_UNAVAILABLE', 'The API is not reachable');
  }
}

export const liveAssistantHandlers = [
  http.post(`${API}/assistant/messages`, async ({ request }) => {
    const user = requirePermission(request, 'assistant.use');
    if (user instanceof Response) return user;
    const res = await forward(user, 'POST', '/assistant/messages', request);
    if (!res.ok)
      return new Response(res.body, {
        status: res.status,
        headers: { 'Content-Type': 'application/json' },
      });
    const body = (await res.json()) as { data: AssistantReply };
    // Confirmed actions go to the real API too.
    for (const b of body.data.blocks)
      if (b.type === 'action') b.request = { ...b.request, path: `${LIVE}${b.request.path}` };
    return Response.json(body);
  }),
  // The answer as the local model writes it, passed through event by event.
  http.post(`${API}/assistant/messages/stream`, async ({ request }) => {
    const user = requirePermission(request, 'assistant.use');
    if (user instanceof Response) return user;
    const res = await forward(user, 'POST', '/assistant/messages/stream', request);
    if (!res.ok || !res.body)
      return new Response(res.body, {
        status: res.status,
        headers: { 'Content-Type': 'application/json' },
      });
    const reader = res.body.getReader();
    return sseResponse(async (emit) => {
      const parser = sseParser((data) => {
        const event = data as AssistantStreamEvent;
        if (event.type === 'reply')
          for (const b of event.reply.blocks)
            if (b.type === 'action') b.request = { ...b.request, path: `${LIVE}${b.request.path}` };
        emit(event);
      });
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parser.push(decoder.decode(value, { stream: true }));
      }
      parser.end();
    });
  }),
  http.all(`${API}${LIVE}/*`, async ({ request }) => {
    const user = requirePermission(request, 'assistant.use');
    if (user instanceof Response) return user;
    const url = new URL(request.url);
    const path = url.pathname.slice(`${API}${LIVE}`.length) + url.search;
    const res = await forward(user, request.method, path, request);
    return new Response(res.status === 204 ? null : res.body, {
      status: res.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }),
];

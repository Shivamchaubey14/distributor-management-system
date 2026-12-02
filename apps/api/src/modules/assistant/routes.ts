/**
 * The AI assistant's front door (ADR-19, DEC-066): POST /assistant/messages.
 *
 * The API reads what it can from the question with the shared rules
 * (packages/domain assistant.ts: dates, "kal", order numbers, amounts, times,
 * a reason) and hands it, with the user's own access token, to the AI service
 * (apps/ai). The service's tools call this API as the user, so the assistant
 * never reads or does more than the user may; a change comes back as an
 * action the user confirms on the normal endpoint. The reply is checked
 * against the contract before it goes out.
 */
import type { Request, RequestHandler } from 'express';
import {
  assistantToolsFor,
  assistantMessageInputSchema,
  assistantReplySchema,
  assistantStreamEventSchema,
  type AssistantStreamEvent,
} from '@dms/contracts';
import {
  assistantAmount,
  assistantByDelivery,
  assistantDate,
  assistantDraftKind,
  assistantDraftLang,
  assistantMarksUnavailable,
  assistantOrderNumber,
  assistantPaymentMode,
  assistantPeriod,
  assistantReason,
  assistantTime,
  assistantWantsExcel,
  businessDateOf,
  detectAssistantTool,
} from '@dms/domain';
import type { Logger } from 'pino';
import { AppError } from '../../core/http/errors';
import { ok } from '../../core/http/respond';
import { defineRoutes } from '../../core/http/routes';
import { limit, type RateStore } from '../../core/rate-limit';
import { principalOf } from '../auth/middleware';

export interface AssistantDeps {
  /** Where the AI service listens; unset means the assistant is not set up here. */
  serviceUrl?: string;
  serviceToken?: string;
  rates: RateStore;
  logger: Logger;
  /** How long to wait for an answer: a local model on a CPU can take a while. */
  timeoutMs?: number;
  fetch?: typeof fetch;
}

const unavailable = () =>
  new AppError(503, 'SERVICE_UNAVAILABLE', 'The assistant is not available right now');

/** What the shared rules read from the question (the model decides what is asked). */
export function readHints(text: string, today: string, lang: 'en' | 'hi' = 'en') {
  const period = assistantPeriod(text, today as never);
  return {
    rulesTool: detectAssistantTool(text),
    date: assistantDate(text, today as never),
    byDelivery: assistantByDelivery(text),
    amount: assistantAmount(text),
    time: assistantTime(text),
    orderNumber: assistantOrderNumber(text)?.toUpperCase() ?? null,
    reason: assistantReason(text),
    paymentMode: assistantPaymentMode(text),
    marksUnavailable: assistantMarksUnavailable(text),
    period: { from: period.from, to: period.to, key: period.key },
    wantsExcel: assistantWantsExcel(text),
    draftKind: assistantDraftKind(text),
    draftLang: assistantDraftLang(text, lang),
  };
}

function bearerOf(req: Request): string {
  const h = req.headers.authorization ?? '';
  return h.startsWith('Bearer ') ? h.slice(7) : '';
}

export function assistantRoutes(deps: AssistantDeps, authenticate: RequestHandler) {
  const r = defineRoutes('/assistant', authenticate);
  const call = deps.fetch ?? fetch;

  /** Checks, then what the AI service is sent for this question. */
  async function prepare(req: Request) {
    const p = principalOf(req);
    const input = assistantMessageInputSchema.parse(req.body);
    // A local model is a shared, slow resource: a fair share per person.
    await limit(deps.rates, `assistant:${p.userId}`, 20, 60_000);
    if (!deps.serviceUrl || !deps.serviceToken) throw unavailable();
    const today = businessDateOf(new Date());
    const lang = req.headers['accept-language']?.startsWith('hi') ? 'hi' : 'en';
    return {
      p,
      body: {
        text: input.text,
        conversationId: input.conversationId ?? null,
        today,
        // The app's language: the answer comes back in it (as the demo does).
        lang,
        user: {
          id: p.userId,
          name: p.fullName,
          type: p.userType,
          permissions: p.permissions,
          // The tools this user may use (each also needs its own permission).
          // DEC-074: a distributor gets their own tools; staff the dairy-wide ones.
          tools: assistantToolsFor(p.permissions, p.userType),
        },
        hints: readHints(input.text, today, lang),
      },
    };
  }

  /** Ask the AI service; any failure to reach it is a 503. */
  async function ask(req: Request, path: string, body: unknown, signal: AbortSignal) {
    try {
      const upstream = await call(`${deps.serviceUrl!.replace(/\/$/, '')}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deps.serviceToken}`,
          'X-User-Token': bearerOf(req),
          'X-Request-Id': String(req.id ?? ''),
        },
        body: JSON.stringify(body),
        signal,
      });
      if (!upstream.ok) {
        deps.logger.warn({ status: upstream.status }, 'AI service refused the message');
        throw unavailable();
      }
      return upstream;
    } catch (err) {
      if (err instanceof AppError) throw err;
      deps.logger.warn({ err }, 'AI service not reachable');
      throw unavailable();
    }
  }

  r.post('/messages', ['assistant.use'], async (req, res) => {
    const { p, body } = await prepare(req);
    const upstream = await ask(
      req,
      '/v1/messages',
      body,
      AbortSignal.timeout(deps.timeoutMs ?? 120_000),
    );
    const parsed = assistantReplySchema.safeParse(await upstream.json().catch(() => null));
    if (!parsed.success) {
      deps.logger.error(
        { issues: parsed.error.issues.slice(0, 5) },
        'AI service reply does not match the contract',
      );
      throw unavailable();
    }
    deps.logger.info(
      { intent: parsed.data.intent, engine: parsed.data.engine, userId: p.userId },
      'assistant answered',
    );
    ok(res, parsed.data);
  });

  /**
   * The same answer as it is written (Server-Sent Events): each step, the text
   * as the model writes it, then the whole reply. Every event is checked
   * against the contract; the model stops when the user leaves.
   */
  r.post('/messages/stream', ['assistant.use'], async (req, res) => {
    const { p, body } = await prepare(req);
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), deps.timeoutMs ?? 120_000);
    res.on('close', () => stop.abort());
    const upstream = await ask(req, '/v1/messages/stream', body, stop.signal);
    res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      Connection: 'keep-alive',
    });
    res.flushHeaders();
    const send = (event: AssistantStreamEvent) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    let answered = false;
    const onEvent = (data: unknown) => {
      const event = assistantStreamEventSchema.safeParse(data);
      if (!event.success) {
        deps.logger.error(
          { issues: event.error.issues.slice(0, 5) },
          'AI service event does not match the contract',
        );
        return;
      }
      if (event.data.type === 'reply') {
        answered = true;
        deps.logger.info(
          { intent: event.data.reply.intent, engine: event.data.reply.engine, userId: p.userId },
          'assistant answered (streamed)',
        );
      }
      send(event.data);
    };
    try {
      const reader = upstream.body?.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n?/g, '\n');
        let i: number;
        while ((i = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, i);
          buffer = buffer.slice(i + 2);
          const data = block
            .split('\n')
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trim())
            .join('\n');
          if (data) onEvent(JSON.parse(data));
        }
      }
    } catch (err) {
      if (!stop.signal.aborted) deps.logger.warn({ err }, 'AI service stream broke');
    } finally {
      clearTimeout(timer);
    }
    if (!answered && !res.writableEnded && !stop.signal.aborted)
      send({ type: 'error', code: 'SERVICE_UNAVAILABLE', message: 'The answer stopped part way' });
    res.end();
  });

  return { router: r.router, routes: r.routes };
}

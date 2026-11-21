/**
 * Structured JSON logs (ADR-14): Pino, with secrets and personal data redacted
 * wherever they might appear (tokens, passwords, OTPs, cookies, mobile numbers).
 * In development the logs are pretty-printed if pino-pretty is installed.
 */
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { pino, type Logger } from 'pino';
import type { Env } from '../config/env';

export const REDACT = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.newPassword',
  '*.otp',
  '*.code',
  '*.pin',
  '*.refreshToken',
  '*.accessToken',
  '*.token',
  '*.mobile',
  '*.accountNumber',
];

export function createLogger(env: Pick<Env, 'LOG_LEVEL' | 'NODE_ENV'>): Logger {
  return pino({
    level: env.LOG_LEVEL,
    redact: { paths: REDACT, censor: '[redacted]' },
    base: { service: 'dms-api' },
    ...(env.NODE_ENV === 'development'
      ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss' } } }
      : {}),
  });
}

/** The request id: the caller's X-Request-Id when it looks safe, else a new UUID. */
export function requestIdOf(req: IncomingMessage): string {
  const given = req.headers['x-request-id'];
  return typeof given === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(given) ? given : randomUUID();
}

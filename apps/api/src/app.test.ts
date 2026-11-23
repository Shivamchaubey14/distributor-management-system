import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from './app';
import { envSchema, loadEnv } from './config/env';
import { AppError } from './core/http/errors';
import { errorHandler } from './core/http/error-handler';

const logger = pino({ level: 'silent' });
const env = { CORS_ORIGINS: ['http://localhost:5173'], NODE_ENV: 'test' as const };

describe('API skeleton (milestone 3.0)', () => {
  it('says it is alive, with a request id on every response', async () => {
    const res = await request(createApp({ env, logger })).get('/api/v1/health/live');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', version: '0.1.0' });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps a safe request id the caller sends', async () => {
    const res = await request(createApp({ env, logger }))
      .get('/api/v1/health/live')
      .set('X-Request-Id', 'abc12345-test');
    expect(res.headers['x-request-id']).toBe('abc12345-test');
  });

  it('is ready when every configured dependency answers, and skips the rest', async () => {
    const app = createApp({ env, logger, probes: { database: async () => {} } });
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', checks: { database: 'up', redis: 'skipped' } });
  });

  it('is not ready when a dependency is down', async () => {
    const app = createApp({
      env,
      logger,
      probes: {
        database: async () => {
          throw new Error('no db');
        },
      },
    });
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.checks.database).toBe('down');
  });

  it('answers unknown routes with the error envelope', async () => {
    const res = await request(createApp({ env, logger })).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND' });
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('rejects a body that is not JSON with a 400 envelope', async () => {
    const res = await request(createApp({ env, logger }))
      .post('/api/v1/health/live')
      .set('Content-Type', 'application/json')
      .send('{not json');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('turns app errors, Zod failures and crashes into the envelope', async () => {
    const app = createApp({ env, logger });
    // A test-only router mounted before the 404 handler.
    const express = (await import('express')).default;
    const probe = express();
    probe.use((req, _res, next) => {
      (req as unknown as { id: string }).id = 'req-1';
      (req as unknown as { log: typeof logger }).log = logger;
      next();
    });
    probe.get('/app', () => {
      throw new AppError(409, 'CUTOFF_PASSED', 'Too late', { cutoffAt: 'x' });
    });
    probe.get('/zod', () => {
      z.object({ quantity: z.number().int() }).parse({ quantity: 'a' });
    });
    probe.get('/crash', () => {
      throw new Error('secret detail');
    });
    probe.use(errorHandler);
    const a = await request(probe).get('/app');
    expect(a.status).toBe(409);
    expect(a.body).toEqual({
      error: {
        code: 'CUTOFF_PASSED',
        message: 'Too late',
        details: { cutoffAt: 'x' },
        requestId: 'req-1',
      },
    });
    const zres = await request(probe).get('/zod');
    expect(zres.status).toBe(400);
    expect(zres.body.error.details.fields[0].path).toBe('quantity');
    const c = await request(probe).get('/crash');
    expect(c.status).toBe(500);
    expect(c.body.error).toMatchObject({ code: 'INTERNAL_ERROR', message: 'Something went wrong' });
    expect(JSON.stringify(c.body)).not.toContain('secret detail');
    expect(app).toBeTruthy();
  });

  it('serves an OpenAPI document generated from the contracts', async () => {
    const res = await request(createApp({ env, logger })).get('/api/v1/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(res.body.paths['/health/ready']).toBeDefined();
    expect(res.body.components.schemas.ErrorEnvelope).toBeDefined();
  });

  it('sends security headers and allows the web origin only', async () => {
    const app = createApp({ env, logger });
    const ok = await request(app).get('/api/v1/health/live').set('Origin', 'http://localhost:5173');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    expect(ok.headers['x-powered-by']).toBeUndefined();
    const other = await request(app).get('/api/v1/health/live').set('Origin', 'https://evil.test');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('configuration', () => {
  it('has safe defaults for local development', () => {
    expect(loadEnv({})).toMatchObject({ APP_ROLE: 'api', PORT: 4000, HOST: '127.0.0.1' });
  });

  it('splits the allowed origins', () => {
    expect(envSchema.parse({ CORS_ORIGINS: 'http://a.test, http://b.test' }).CORS_ORIGINS).toEqual([
      'http://a.test',
      'http://b.test',
    ]);
  });

  it('stops with a clear message on bad values', () => {
    // Every problem is named, so one start-up shows them all.
    expect(() => loadEnv({ PORT: 'abc', APP_ROLE: 'cron' })).toThrow(/PORT/);
    expect(() => loadEnv({ PORT: 'abc', APP_ROLE: 'cron' })).toThrow(/APP_ROLE/);
  });
});

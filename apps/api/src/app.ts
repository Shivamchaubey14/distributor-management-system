/**
 * The Express app factory (ARCHITECTURE §4): builds the app without listening,
 * so tests drive it with Supertest. Order matters: request id and logging
 * first, then security headers and CORS, body parsing, routes, and the 404
 * and error handlers last.
 */
// First: Zod must be set up for OpenAPI before the contracts' schemas are created.
import './openapi/zod-setup';
import cors from 'cors';
import path from 'node:path';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { Env } from './config/env';
import { healthRouter, type Probes } from './core/health';
import { errorHandler, notFoundHandler } from './core/http/error-handler';
import { requestIdOf } from './core/logger';
import type { RouteDeclaration } from './core/http/routes';
import { adminRoutes } from './modules/admin/routes';
import { masterRoutes } from './modules/catalogue/masters';
import { catalogueRoutes } from './modules/catalogue/products';
import { paymentRoutes } from './modules/accounts/payments';
import { accountRoutes } from './modules/accounts/routes';
import { dashboardRoutes } from './modules/dashboard/routes';
import { importRoutes } from './modules/imports/routes';
import { notificationRoutes } from './modules/notifications/routes';
import { assistantRoutes, type AssistantDeps } from './modules/assistant/routes';
import { crateRoutes } from './modules/crates/routes';
import { reportRoutes } from './modules/reports/routes';
import { stockRoutes } from './modules/stock/routes';
import { orderRoutes } from './modules/orders/routes';
import { distributorRoutes } from './modules/parties/distributors';
import { retailerRoutes } from './modules/parties/retailers';
import { authenticate } from './modules/auth/middleware';
import { authRouter, type AuthDeps } from './modules/auth/routes';
import { buildOpenApi } from './openapi/document';
import type { PushSender } from './core/push';
import { Monitor } from './modules/monitoring/monitor';
import { monitoringRoutes } from './modules/monitoring/routes';

export const API_PREFIX = '/api/v1';
export const VERSION = '0.1.0';

/** DEC-070: what the monitor needs beyond the rest (the main process passes it). */
export interface MonitoringOptions {
  push?: PushSender;
  pushProvider?: string;
  smsProvider?: string;
  /** How soon a part that just went bad is checked again before alerting (ms; default 5 s). */
  confirmMs?: number;
}

export interface AppDeps {
  env: Pick<Env, 'CORS_ORIGINS' | 'NODE_ENV'>;
  logger: Logger;
  probes?: Probes;
  /** Sign-in and sessions (milestone 3.2); absent until the database is configured. */
  auth?: AuthDeps;
  /** The AI assistant's service (ADR-19); without it the endpoint answers 503. */
  assistant?: Pick<AssistantDeps, 'serviceUrl' | 'serviceToken' | 'timeoutMs' | 'fetch'>;
  /** Monitoring (DEC-070): the push sender for alerts and which providers are set. */
  monitoring?: MonitoringOptions;
}

export function createApp({
  env,
  logger,
  probes = {},
  auth,
  assistant,
  monitoring,
}: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  // Behind the reverse proxy in staging and production (one hop).
  app.set('trust proxy', 1);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = requestIdOf(req);
        res.setHeader('X-Request-Id', id);
        return id;
      },
      // Health probes every few seconds would drown the logs.
      autoLogging: { ignore: (req) => req.url?.startsWith(`${API_PREFIX}/health`) ?? false },
    }),
  );
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGINS,
      credentials: true,
      exposedHeaders: ['X-Request-Id', 'Retry-After'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  const api = express.Router();
  api.use('/health', healthRouter(probes, VERSION));
  // Generated from the contracts (ADR-12); built once.
  const openapi = buildOpenApi(VERSION);
  api.get('/openapi.json', (_req, res) => {
    res.json(openapi);
  });
  // Public files (product photos): long-cached, and loadable by the web app on another origin.
  if (auth) {
    api.use(
      '/files/products',
      (_req, res, next) => {
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        next();
      },
      express.static(path.resolve(auth.filesDir, 'products'), {
        immutable: true,
        maxAge: '365d',
        index: false,
        dotfiles: 'deny',
      }),
    );
  }
  // Every module route declares who may call it (core/http/routes.ts); the list is kept for tests.
  const routes: RouteDeclaration[] = [];
  if (auth) {
    const signIn = authRouter(auth);
    api.use(signIn.router);
    const guard = authenticate(auth.db, auth.keys, auth.principals);
    const admin = adminRoutes({ db: auth.db, principals: auth.principals, authenticate: guard });
    const masters = masterRoutes(auth.db, guard);
    const catalogue = catalogueRoutes(auth.db, auth.kv, auth.files, guard);
    const distributors = distributorRoutes({
      db: auth.db,
      keys: auth.keys,
      principals: auth.principals,
      privateFiles: auth.privateFiles,
      fieldKey: auth.fieldKey,
      cookieSecure: auth.cookieSecure,
      authenticate: guard,
    });
    const retailers = retailerRoutes(auth.db, guard);
    const orders = orderRoutes(auth.db, auth.files, guard);
    const accounts = accountRoutes(auth.db, guard);
    // The payment provider's stand-in is never mounted in production.
    const payments = paymentRoutes(auth.db, guard, { simulate: env.NODE_ENV !== 'production' });
    const dashboard = dashboardRoutes(auth.db, guard);
    const notifications = notificationRoutes(auth.db, guard);
    const imports = importRoutes(auth.db, auth.kv, guard);
    // DEC-070: every part's health, incidents and errors; the main process starts its timer.
    const monitor = new Monitor({
      db: auth.db,
      logger,
      push: monitoring?.push,
      ...(monitoring?.confirmMs ? { confirmMs: monitoring.confirmMs } : {}),
      ...(probes.redis ? { redis: probes.redis } : {}),
      ai: { url: assistant?.serviceUrl, fetch: assistant?.fetch },
      env: {
        NODE_ENV: env.NODE_ENV,
        PUSH_PROVIDER: monitoring?.pushProvider ?? 'console',
        SMS_PROVIDER: monitoring?.smsProvider ?? 'console',
      },
      filesDir: auth.filesDir,
      paymentsProvider: env.NODE_ENV !== 'production' ? 'stand-in' : 'none',
    });
    app.locals.monitor = monitor;
    const watch = monitoringRoutes(auth.db, monitor, auth.rates, guard);
    const stock = stockRoutes(auth.db, guard);
    const crates = crateRoutes(auth.db, guard);
    const reports = reportRoutes(auth.db, guard, auth.filesDir);
    const ai = assistantRoutes({ ...assistant, rates: auth.rates, logger }, guard);
    // The catalogue's /distributors/lookup comes before /distributors/:id.
    for (const r of [
      ...admin.routers,
      ...masters,
      ...catalogue.routers,
      ...distributors.routers,
      { base: '/retailers', router: retailers.router },
      ...orders.routers,
      { base: '/accounts', router: accounts.router },
      ...payments.routers,
      { base: '/dashboard', router: dashboard.router },
      ...notifications.routers,
      { base: '/imports', router: imports.router },
      { base: '/monitoring', router: watch.router },
      ...stock.routers,
      { base: '/crates', router: crates.router },
      { base: '/reports', router: reports.router },
      { base: '/assistant', router: ai.router },
    ])
      api.use(r.base, r.router);
    routes.push(
      ...signIn.routes,
      ...admin.routes,
      ...masters.flatMap((m) => m.routes),
      ...catalogue.routes,
      ...distributors.routes,
      ...retailers.routes,
      ...orders.routes,
      ...accounts.routes,
      ...payments.routes,
      ...dashboard.routes,
      ...notifications.routes,
      ...imports.routes,
      ...watch.routes,
      ...stock.routes,
      ...crates.routes,
      ...reports.routes,
      ...ai.routes,
    );
  }
  app.locals.routes = routes;
  app.use(API_PREFIX, api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

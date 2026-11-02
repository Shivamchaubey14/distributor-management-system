# Technical Architecture

## 1. System architecture

```mermaid
flowchart TB
  subgraph Clients
    WEB["Web app (React + Vite SPA)<br/>Admin panel + Distributor portal"]
    MOB["Mobile app (Expo / React Native)<br/>Android + iOS"]
  end

  subgraph Edge
    RP["Reverse proxy (Nginx / Caddy)<br/>TLS, gzip, static web, /api → API"]
  end

  subgraph Backend
    API["API service (Node.js, Express, TS)<br/>REST /api/v1, OpenAPI"]
    WK["Worker service (same codebase)<br/>BullMQ: notifications, exports, auto-confirm, reminders"]
  end

  subgraph Data
    DB[("MySQL 8<br/>primary data")]
    RD[("Redis<br/>rate limits, OTP throttle, cache, queues")]
    OS[("S3-compatible object storage<br/>images, documents, exports")]
  end

  subgraph External
    SMS[SMS gateway, DLT]
    PUSH[Expo Push → FCM / APNs]
    ERP[ERP / SAP, future]
  end

  WEB --> RP --> API
  MOB --> RP
  API --> DB & RD & OS
  WK --> DB & RD & OS
  API -- enqueue --> RD
  WK --> SMS & PUSH
  WK -. outbox events .-> ERP
```

**One codebase, two processes:** `apps/api` builds one artifact that starts either as `api` (HTTP) or `worker` (BullMQ consumers and schedulers), chosen by an environment variable. Domain code is shared, and either side scales on its own.

## 2. Repository strategy: a monorepo

**Recommendation: a pnpm-workspaces monorepo with Turborepo.** The main reason is that the web app, the mobile app and the API must enforce _the same_ business rules and validation. With one repository, the Zod schemas, the order state machine, the permission codes and the translation catalogues live once and are imported everywhere. Separate repositories would force us to publish and version internal packages for every change.

```
distributor-management-system/
├── apps/
│   ├── api/                 Express API + worker (Prisma, BullMQ)
│   ├── web/                 React + Vite SPA (admin + distributor portal)
│   └── mobile/              Expo app (Expo Router)
├── packages/
│   ├── contracts/           Zod request/response schemas → TS types + OpenAPI
│   ├── domain/              Pure business logic: order state machine, cutoff calc,
│   │                        pricing resolution, quantity rules, number formats
│   ├── api-client/          Typed fetch client + TanStack Query hooks (web + mobile)
│   ├── i18n/                en/hi catalogues, i18next setup, formatters, key checker
│   ├── design-tokens/       Colours, spacing, radii, type scale → Tailwind preset + RN theme
│   └── config/              Shared ESLint, Prettier, tsconfig bases
├── infrastructure/
│   ├── docker/              Dockerfiles, compose overrides per environment
│   └── deployment/          Nginx/Caddy config, deployment runbooks
├── docs/
├── docker-compose.yml       Local dev: mysql, redis, minio, mailpit
├── .env.example
└── README.md
```

The brief proposed `shared-types` and `validation` packages. They are merged into `contracts`, because with Zod the types are _inferred from_ the validators, and keeping them separate would duplicate the definitions. `domain` is added as its own package so that business rules have no framework dependency and can be unit-tested in isolation.

## 3. Key technology decisions

| #      | Decision               | Choice                                                                                                                                                               | Why                                                                                                                                                                                                                                                                                                                                                 |
| ------ | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ADR-01 | Web framework          | **React + Vite SPA** (not Next.js)                                                                                                                                   | The whole web app sits behind login: no SEO, no public content, no benefit from SSR. A static SPA is simpler to host (any static server behind the reverse proxy), has one rendering model, has no Node runtime for the frontend, and shares more code with React Native. Next.js would add server components and caching semantics we do not need. |
| ADR-02 | Web routing            | React Router (data mode), lazy route modules                                                                                                                         | Mature, code-splitting per route, loaders integrate with TanStack Query                                                                                                                                                                                                                                                                             |
| ADR-03 | Web UI kit             | Tailwind CSS + shadcn/ui (Radix primitives) + Lucide                                                                                                                 | Accessible primitives; we own the component source so it matches the design system; tokens come from `design-tokens`                                                                                                                                                                                                                                |
| ADR-04 | Data tables            | TanStack Table (headless) on shadcn table                                                                                                                            | Server-side pagination, sort, filter, column visibility                                                                                                                                                                                                                                                                                             |
| ADR-05 | State                  | TanStack Query (server state), Zustand (client state: cart, UI prefs, auth session)                                                                                  | Clear split. Zustand is small and works the same in React Native.                                                                                                                                                                                                                                                                                   |
| ADR-06 | Forms                  | React Hook Form + Zod resolver, using schemas from `contracts`                                                                                                       | One schema validates the client form and the server request                                                                                                                                                                                                                                                                                         |
| ADR-07 | Mobile                 | Expo (latest SDK at project start) + **Expo Router** + TypeScript, dev builds via EAS                                                                                | File-based routing mirrors the web, deep links come built in, and OTA updates are possible through EAS Update                                                                                                                                                                                                                                       |
| ADR-08 | Mobile lists           | FlashList for the catalogue, orders and retailers                                                                                                                    | Smooth with hundreds of rows on low-end Android                                                                                                                                                                                                                                                                                                     |
| ADR-09 | Mobile storage         | expo-secure-store (tokens, PIN flag), expo-sqlite (cache + outbox), MMKV not needed                                                                                  | Fewer native dependencies                                                                                                                                                                                                                                                                                                                           |
| ADR-10 | API                    | Express 5 + TypeScript, layered (routes → controllers → services → repositories)                                                                                     | Matches the brief, and the team knows it                                                                                                                                                                                                                                                                                                            |
| ADR-11 | ORM                    | Prisma with MySQL 8                                                                                                                                                  | Type-safe queries, migrations. Raw SQL is used only where Prisma lacks a feature (generated columns, `SELECT … FOR UPDATE` counters).                                                                                                                                                                                                               |
| ADR-12 | Validation and OpenAPI | Zod + `zod-to-openapi` from `contracts`                                                                                                                              | OpenAPI is generated, never hand-written, so it cannot drift from the code                                                                                                                                                                                                                                                                          |
| ADR-13 | Jobs                   | BullMQ on Redis                                                                                                                                                      | Auto-confirm at cutoff, reminders, push fan-out, exports, image processing                                                                                                                                                                                                                                                                          |
| ADR-14 | Logging                | Pino (JSON) with redaction, `pino-http` with a request id                                                                                                            | Fast and structured. Ships to any log backend.                                                                                                                                                                                                                                                                                                      |
| ADR-15 | Exports                | ExcelJS (xlsx). PDF via HTML template → headless Chromium (Playwright) **in the worker only**                                                                        | Correct Devanagari shaping in PDFs (risk R-07). Chromium never runs in the API process.                                                                                                                                                                                                                                                             |
| ADR-16 | Images                 | `sharp` in the worker → WebP 128/384/768                                                                                                                             | Small payloads for mobile                                                                                                                                                                                                                                                                                                                           |
| ADR-17 | Testing                | Vitest + Supertest (API against a real MySQL), Vitest + RTL (web), Jest + RNTL (mobile), Playwright (web E2E), Maestro (mobile E2E), k6 (load)                       | Real database tests catch the bugs that matter here (constraints, transactions, decimals)                                                                                                                                                                                                                                                           |
| ADR-18 | IDs                    | Integer autoincrement PKs (BIGINT for high-volume tables), plus a business number for documents shown to users (order no., CR no.) and a client UUID for idempotency | Best InnoDB index locality. User-facing numbers are separate from PKs.                                                                                                                                                                                                                                                                              |

Each ADR is written out in full in [`docs/adr/`](adr/README.md).

## 4. API internal structure

```
apps/api/src/
├── app.ts                    express app factory (testable, no listen)
├── server.ts / worker.ts     process entrypoints
├── config/                   env schema (Zod), fails fast on bad config
├── core/
│   ├── http/                 response envelope, error classes, error handler, pagination helpers
│   ├── auth/                 jwt, principal loader, requirePermission
│   ├── security/             rate limiters, helmet/cors config, upload guard, crypto (AES-GCM)
│   ├── db/                   prisma client, transaction helper, scoped repository base
│   ├── idempotency/          middleware + store
│   ├── audit/                audit writer
│   ├── outbox/               domain event writer
│   └── i18n/                 server-side translation for push, SMS and exports
├── modules/
│   ├── auth/  distributors/  retailers/  products/  categories/  prices/
│   ├── orders/  crates/  reports/  notifications/  masters/  users/  settings/  audit/
│   │   └── each: *.routes.ts  *.controller.ts  *.service.ts  *.repository.ts  *.test.ts
├── jobs/                     queue definitions + processors
└── openapi/                  document assembly from contracts
```

Rules: controllers only translate between HTTP and service calls; services hold the business rules and the transactions; repositories hold Prisma queries and **always** take a scope. Pure rules (cutoff, state machine, price resolution) come from `packages/domain`.

## 5. Web application structure

- **Two shells, one app:** `/admin/*` (sidebar layout, for staff roles) and `/app/*` (distributor portal, top-bar layout that mirrors the mobile information architecture). Users are routed to the right shell after login based on their role. The shells share components, the API client and translations.
- **Role-based navigation:** menu items are declared with a `permission`, and both the sidebar and the route guards filter on the principal's permissions, which the API returns in `/auth/me`.
- **Folder layout:** `src/app` (router, providers), `src/features/<module>` (pages, components, hooks), `src/components/ui` (shadcn primitives), `src/components/common` (DataTable, PageHeader, EmptyState, StatusBadge, FilterBar, Money, DateText), `src/lib`.
- **Mock-first in Phase 2:** the web app is built against **MSW (Mock Service Worker)** handlers that implement the API contracts from `packages/contracts`, with realistic seeded fixtures. When the real API arrives in Phase 3, the handlers are switched off. No component code changes, and nothing fake ships to production because MSW is excluded from production builds.

## 6. Security architecture

| Concern               | Design                                                                                                                                                                                                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Distributor auth      | Mobile + OTP → access JWT (15 min, `sub`, `typ`, `did` distributorId, `sid` sessionId) + refresh token (opaque, 256-bit random, stored as a SHA-256 hash, 30 days, rotated, with family tracking)                                                                            |
| Staff auth            | Password (Argon2id) + optional OTP 2FA; the same token model                                                                                                                                                                                                                 |
| Token storage: web    | Access token in memory. Refresh token in an `HttpOnly; Secure; SameSite=Strict` cookie `dms_rt`, path `/api/v1/auth` (refresh and logout; logout needs it to end the session). The refresh call also requires a custom header (`X-Requested-With`) as CSRF defence in depth. |
| Token storage: mobile | Both tokens in SecureStore (Keychain/Keystore). The refresh token is sent in the body.                                                                                                                                                                                       |
| JWT                   | EdDSA or RS256 keys from the environment, with `kid` to support rotation. Signatures are verified with the algorithm pinned.                                                                                                                                                 |
| Authorization         | Permission middleware plus scoped repositories (USER_ROLES.md §6)                                                                                                                                                                                                            |
| Input                 | Zod on body, query and params (unknown keys stripped). Prisma parameterises all SQL, and raw SQL uses `Prisma.sql` tagged templates only.                                                                                                                                    |
| Output                | Response DTOs are built explicitly. Prisma entities are never serialised directly, so hidden fields (hashes, encrypted values) cannot leak.                                                                                                                                  |
| Abuse                 | Redis-backed rate limits (SRS §13), OTP send throttling per number and IP, and an optional captcha on web registration after repeated failures                                                                                                                               |
| Files                 | Upload guard (magic-byte check, size, allow-list), random keys, a private bucket, signed GET URLs valid 5 minutes, AV scanning (ClamAV) optional in production                                                                                                               |
| Secrets               | Validated environment schema. Per-environment secrets. Production secrets in the host's secret store, never in images.                                                                                                                                                       |
| Audit                 | `audit_logs` written in the same transaction as the change: actor, action, entity, before/after (with sensitive fields masked), IP, user agent, request id                                                                                                                   |
| Transport             | TLS 1.2+ at the proxy and HSTS. The mobile app allows HTTPS only in production builds.                                                                                                                                                                                       |

## 7. Mobile offline architecture

```
UI (screens) ──► TanStack Query (persisted to SQLite via persister)
     │                │
     │                └── master data queries: staleTime long, refetch on reconnect
     ▼
Zustand stores (cart, session, network)          expo-network listener + /health ping
     │
     ▼
Outbox (SQLite table: id uuid, type, payload json, status, attempts, nextAttemptAt, lastError, dependsOn)
     │
     ▼
Sync engine: single-flight loop, FIFO per type, dependency-aware, exponential backoff with jitter
```

- **Cache:** catalogue, the resolved price list (with `priceListVersion`), categories, cycles, routes, crate types and retailers, synced by delta (`?updatedSince=`), and the last 60 days of own orders.
- **Allowed offline operations:** see SRS §14. Order submission while offline is _queued but not promised_: the UI says "Will be submitted when online. Not yet placed." The confirmation screen appears only after the server responds.
- **Idempotency:** each outbox item's UUID is sent as `Idempotency-Key`. The server stores a hash of the response per key and user for 72 h.
- **Conflicts:** the server wins. For edits to existing records (retailer edit), the client sends `version`; a conflict marks the item FAILED and shows the server's current record next to the user's change.
- **Security:** no tokens or secrets in SQLite. "Log out and clear data" wipes the database.

## 8. Mobile navigation structure

The reference PDF is inconsistent: its fourth tab is _Reports_ on one screen and _Products_ on another. Resolution: **Products is not a tab**. It is reached through New Order (the main path) and the dashboard quick action. Reports gets the tab, because Products without a cart context only duplicates ordering.

```
Root (Expo Router)
├── (public)
│   ├── language            first launch only
│   ├── login               mobile number
│   ├── otp                 OTP entry, resend timer
│   ├── register/[step]     3-step registration
│   └── application-status  pending / rejected
├── (locked)
│   └── unlock              PIN / biometrics
└── (app)  ── Bottom tabs ──────────────────────────────────────────────
    ├── home        Dashboard
    │   └── notifications
    ├── orders      Order history (filter: date, cycle, status)
    │   ├── [orderId]                 detail + timeline, Modify / Cancel
    │   └── new  ── catalogue → cart → review → confirmation   (stack, hides tabs)
    ├── retailers   List + stats tiles + search/filter
    │   ├── new
    │   ├── [retailerId]              detail, crates, call, directions
    │   └── [retailerId]/edit, /location
    ├── reports     Summary cards & charts (7/30 days), export request
    └── more        Profile hub (the PDF's "Profile" screen)
        ├── profile, bank, documents, change-pin, language
        ├── crates  (Return | Issue | History | Balances)   ← also a dashboard quick action
        ├── sync-centre (pending/failed items)
        ├── devices, help, about
        └── logout
```

Floating action: on Home and Orders, a primary **New Order** button sits in the thumb zone.

## 9. Localisation strategy (implementation)

- `packages/i18n/locales/en/*.json` and `hi/*.json`, namespaced as `common`, `auth`, `dashboard`, `catalogue`, `orders`, `retailers`, `crates`, `profile`, `reports`, `admin`, `errors` and `validation`.
- i18next with its native format (`{{name}}` interpolation, `_one`/`_other` plural suffixes resolved by `Intl.PluralRules`). This avoids the ICU parser dependency on mobile. Keys are semantic (`orders.status.SUBMITTED`), not English sentences.
- `pnpm i18n:check` runs in CI: missing namespaces, missing keys, empty values and placeholder mismatches between `en` and `hi`.
- Zod error messages are translation _keys_ via a custom error map, so validation messages are translated on both clients.
- Fonts: web self-hosts Inter and Tiro Devanagari Hindi (the business's choice, 13 Nov 2026) through `@fontsource`. Only Tiro's Devanagari subset is loaded, with a `unicode-range`, so Hindi glyphs download only when needed and Latin text and numbers always use Inter. Tiro has a single weight (400), so bold Hindi is synthesised by the browser. Mobile bundles both through `expo-font`.
- Hindi text styles use `lineHeight × 1.15` relative to English to avoid clipping the vowel signs above the line. All text containers allow wrapping, and fixed-width Hindi labels are tested.
- Translations are produced by the team and **reviewed by a native Hindi speaker from the business**, using the dairy's own terms (for example whether "Distributor" becomes वितरक or stays as डिस्ट्रीब्यूटर). A glossary will be agreed (Q-31).

## 10. Observability

Structured JSON logs (Pino) carrying the request id, user id and distributor id (no PII values). `/health/live` and `/health/ready` (database, Redis). Prometheus metrics endpoint (request latency, queue depth, job failures). Error tracking with Sentry (or a self-hosted equivalent) on the API, web and mobile, with source maps. Alerts for job failures on auto-confirm (business-critical), error rate, and p95 latency.

## 11. Environments and deployment

| Env          | Purpose                  | Data                    | Notes                                                                                     |
| ------------ | ------------------------ | ----------------------- | ----------------------------------------------------------------------------------------- |
| Development  | Local                    | Seed data               | `docker compose up` for MySQL, Redis, MinIO and Mailpit. The SMS provider is the console. |
| QA / Staging | Testing, UAT, load tests | Anonymised or synthetic | Same images as production. A test SMS provider with an allow-list of numbers.             |
| Production   | Live                     | Real                    | Backups, monitoring and alerting. Deployment by tagged release only.                      |

- **Delivery:** GitHub Actions run lint, type-check, unit and integration tests (with a MySQL service container), the i18n check, build, and Docker images. Images are tagged with the commit SHA. Deployment to QA happens on merge to `develop`; production on a release tag, with manual approval.
- **Database migrations:** `prisma migrate deploy` runs as a separate release step before the new API version starts. Migrations are written to be backwards-compatible (expand, then contract), so a rollback does not need a down-migration.
- **Mobile:** EAS Build with profiles `development`, `preview` (QA, internal distribution or TestFlight) and `production` (store). EAS Update channels per environment carry JS-only fixes. A minimum app version is enforced through `/config`.
- **Hosting:** to be decided (Q-24). The design runs on a single VM with Docker Compose for production at the initial scale, and moves to managed MySQL or Redis and containers when needed with no code change.

### Local development on the current laptop

The dev machine is low on RAM (about 8 GB). The compose file therefore uses a `lean` profile: MySQL with `innodb_buffer_pool_size=256M` and performance_schema off, Redis with `maxmemory 64mb` on host port **6380** (6379 is taken by an existing service), and MinIO only when uploads are being worked on. Mobile is tested on a physical Android device over Expo dev client rather than an emulator.

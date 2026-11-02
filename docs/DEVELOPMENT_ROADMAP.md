# Development Roadmap

The sequence follows the brief: **SRS → Web UI → Backend → Mobile → Testing & Deployment**. Each phase ends with a review gate, and nothing moves forward without sign-off. Durations assume one full-stack developer with AI-assisted delivery. They are estimates to be revisited after the blocking questions are answered.

## Phase 1: SRS and requirements ✅ blocking questions answered 13 Nov 2026, waiting for final approval

- Deliverables: everything in `docs/` (this set).
- **Gate:** SRS approved. Blocking questions Q-01 to Q-08 and Q-15 are answered (D-01 to D-08). Q-33 (crate issue recording) is needed before milestone 2.5.

## Phase 2: Web application UI (about 4–5 weeks)

| Milestone                        | Scope                                                                                                                                                                                                                                                                | Exit criteria                                     |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| 2.0 Foundation                   | Monorepo (pnpm + Turborepo), shared config, `design-tokens`, `i18n` (en/hi + checker), `contracts` (Zod schemas for every module), `domain` (order state machine, cutoff and pricing logic with unit tests), CI (lint, typecheck, test, i18n check)                  | CI green; domain tests pass                       |
| 2.1 Design system                | Tailwind preset from tokens, shadcn components themed, the common components (DataTable, FilterBar, StatusBadge, StatCard, EmptyState, Money, DateText, QuantityStepper, ConfirmDialog), and a component catalogue page showing every component in English and Hindi | UI review of the component catalogue              |
| 2.2 App shell and auth UI        | Router, admin and distributor shells, role-based navigation, login (OTP + staff password), OTP screen, registration wizard, language switch, session handling, all against **MSW mocks** generated from `contracts`                                                  | Navigable in both languages; a11y lint clean      |
| 2.3 Admin: masters and catalogue | Dashboard, products, categories, prices (including the Excel import preview), routes, cycles, UoM, crate types, document types, holidays                                                                                                                             | All CRUD flows work on mocks with validation      |
| 2.4 Admin: parties               | Distributors (including the approval queue, documents, bank verification), retailers, users, roles, settings, audit log                                                                                                                                              | Same                                              |
| 2.5 Orders and crates            | Distributor portal catalogue → cart → review → confirmation; order history and detail; admin order list, transitions, bulk dispatch, demand sheet; crate returns, issues, dispatch crate entry, balances and verification                                            | End-to-end flows on mocks; Playwright smoke tests |
| 2.6 Reports                      | Report pages with filters and charts (Recharts), export UI                                                                                                                                                                                                           |                                                   |
| **Gate**                         | **UI review** with the business on staging (static deploy plus mocks); feedback applied                                                                                                                                                                              | Sign-off                                          |

## Phase 3: Backend API (about 5–6 weeks)

| Milestone | Scope                                                                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.0       | API skeleton: config, logging, error handling, envelope, OpenAPI from `contracts`, health checks, Docker Compose (MySQL, Redis, MinIO)                  |
| 3.1       | Prisma schema and first migrations, seed (system + demo)                                                                                                |
| 3.2       | Auth: OTP (console + real SMS provider adapter), JWT, refresh rotation, devices, staff password + 2FA, rate limits                                      |
| 3.3       | RBAC: permissions, roles, principal loader, scoped repositories, the permission matrix test harness                                                     |
| 3.4       | Masters, products, categories, prices (price resolution + version), images (worker + sharp)                                                             |
| 3.5       | Distributors (registration, approval, routes, documents, bank details with encryption), retailers                                                       |
| 3.6       | Orders: slots, create/modify/cancel, idempotency, state machine, auto-confirm job, staff transitions, demand sheet                                      |
| 3.7       | Crates: transactions (returns, issues, dairy movements, adjustments), balance summary with nightly reconciliation, verification, opening-balance import |
| 3.8       | Notifications (outbox → worker → inbox + Expo push), announcements                                                                                      |
| 3.9       | Reports and exports (ExcelJS, Chromium PDF in worker)                                                                                                   |
| 3.10      | Switch the web app from MSW to the live API; fix contract gaps                                                                                          |
| **Gate**  | Integration tests green (≥ 80% coverage of services), permission matrix test green, OpenAPI published, web E2E against the real API                     |

## Phase 4: Mobile application (about 5 weeks)

| Milestone | Scope                                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 4.0       | Expo app in the monorepo, EAS profiles (dev, preview, production), RN theme from tokens, fonts, i18n, the shared `api-client`  |
| 4.1       | Splash, language, login, OTP (autofill), registration, PIN and biometrics, session restore                                     |
| 4.2       | Dashboard, notifications inbox, push registration                                                                              |
| 4.3       | Catalogue (FlashList), cart (persisted), review, confirmation; order history and detail; modify and cancel                     |
| 4.4       | Retailers (list, stats, add/edit, GPS capture, call, directions)                                                               |
| 4.5       | Crates: return, issue, history, balances                                                                                       |
| 4.6       | Profile hub: profile, bank, documents (camera capture), change PIN, help, about, devices                                       |
| 4.7       | Offline: SQLite cache, delta sync, outbox, sync centre, offline banner                                                         |
| 4.8       | Reports tab                                                                                                                    |
| **Gate**  | Maestro flows green on Android and iOS; tested on a low-end Android device; internal TestFlight and Play internal-track builds |

## Phase 5: Testing, hardening, deployment (about 2–3 weeks, overlapping Phase 4)

- Full security review (ZAP baseline, IDOR sweep, dependency audit, log redaction check).
- Load test of the cutoff peak with k6 against staging.
- Offline and network-failure test matrix.
- Browser and device compatibility pass.
- Production infrastructure, backups and restore drill, monitoring and alerting, runbooks.
- UAT with pilot distributors (recommended: 5–10 distributors on one route for 2 weeks before full rollout).
- Store submissions (Play Store, App Store).

## Indicative timeline

```mermaid
gantt
  dateFormat YYYY-MM-DD
  title DMS release 1 (indicative, starts after SRS approval)
  section Phase 2 Web UI
  Foundation & design system   :p2a, 2026-11-23, 10d
  Shell, auth, admin screens   :p2b, after p2a, 12d
  Orders, crates, reports UI   :p2c, after p2b, 10d
  section Phase 3 Backend
  Core, auth, RBAC             :p3a, after p2c, 10d
  Domain modules               :p3b, after p3a, 15d
  Notifications, reports, wiring :p3c, after p3b, 8d
  section Phase 4 Mobile
  Mobile app                   :p4, after p3c, 25d
  section Phase 5
  Hardening & UAT              :p5, after p4, 12d
```

## Recommended adjustment to the brief's sequence

The brief puts the backend entirely after the web UI. One thing is pulled earlier: **the shared `contracts` and `domain` packages are built in Phase 2.0**. The web UI is then built against MSW mocks that honour the real API contracts and the real business rules (cutoffs, state transitions, quantity rules). Phase 3 implements those contracts rather than renegotiating them, which avoids the usual rework when mock-driven UIs meet a real backend. It does not change the approved phase order.

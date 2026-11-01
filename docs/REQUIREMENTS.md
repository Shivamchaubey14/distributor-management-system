# Requirements Catalogue

This file holds the requirement IDs referenced from [SRS.md](SRS.md). Priorities use MoSCoW: **M**ust, **S**hould, **C**ould. Clients: **W** = web distributor portal, **A** = web admin panel, **M** = mobile app. A requirement that carries a `Q-nn` tag is provisional until that question is answered.

---

## Functional requirements

### AUTH: Authentication and sessions

| ID         | Requirement                                                                                                                                                                                                                                                         | Pri | Clients |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-AUTH-01 | A distributor requests an OTP with a 10-digit Indian mobile number (starting 6–9). The number is validated on the client and the server and stored in E.164 format.                                                                                                 | M   | W M     |
| FR-AUTH-02 | The OTP has 6 digits, a 5-minute TTL and is stored hashed. Resend becomes available after 30 s. At most 5 sends per number per hour and 5 verification attempts per OTP; after that the OTP is invalidated.                                                         | M   | W M     |
| FR-AUTH-03 | The response to an OTP request is identical whether or not the number is registered, so accounts cannot be enumerated. The verify step tells an unregistered number to register.                                                                                    | M   | W M     |
| FR-AUTH-04 | A successful verification issues an access token (15 min) and a refresh token (30 days, rotated on every use, bound to a device record).                                                                                                                            | M   | All     |
| FR-AUTH-05 | Reuse of a rotated refresh token revokes the whole token family and writes a security audit event.                                                                                                                                                                  | M   | All     |
| FR-AUTH-06 | Staff log in with email or mobile plus a password (Argon2id). OTP as a second factor is configurable per role.                                                                                                                                                      | M   | A       |
| FR-AUTH-07 | Forgot password for staff by OTP to the registered mobile, or by an email link.                                                                                                                                                                                     | M   | A       |
| FR-AUTH-08 | Mobile quick unlock: a 4-digit PIN, plus device biometrics where available, after the first OTP login. 5 failed PIN attempts force a fresh OTP login. (Q-05)                                                                                                        | S   | M       |
| FR-AUTH-09 | Users can list their active devices and sessions and revoke any of them. Admins can revoke all sessions of a user.                                                                                                                                                  | S   | W M A   |
| FR-AUTH-10 | Logout revokes the current device's refresh token and clears local secure storage. Cached business data stays on the device unless the user chooses "Log out and clear data".                                                                                       | M   | All     |
| FR-AUTH-11 | Inactive or suspended accounts cannot obtain tokens. Deactivation revokes their existing refresh tokens immediately.                                                                                                                                                | M   | All     |
| FR-AUTH-12 | Distributor self-registration: OTP-verified mobile, firm name, owner name, address, pincode, preferred route or area, GSTIN (optional, validated by format), PAN (validated by format), and document uploads. The record is created with `PENDING_APPROVAL`. (Q-13) | M   | W M     |
| FR-AUTH-13 | An admin approves a registration (assigning code, routes and price scope) or rejects it with a reason. The applicant is notified by push or SMS.                                                                                                                    | M   | A       |

### DASH: Dashboards

| ID         | Requirement                                                                                                                                                                                                           | Pri | Clients |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-DASH-01 | The distributor welcome card shows the distributor's name, code, primary route and the current date.                                                                                                                  | M   | W M     |
| FR-DASH-02 | Per cycle (AM and PM) for the next orderable delivery date: order status, item count, value, and a countdown to the cutoff. The "submitted / expected" counter follows A-02.                                          | M   | W M     |
| FR-DASH-03 | Order status counts: Pending (draft or not placed before cutoff), Submitted and Confirmed, split by AM and PM. (Q-04)                                                                                                 | M   | W M     |
| FR-DASH-04 | Data-quality alerts: retailers missing a location, documents rejected or expiring within 30 days, and bank details pending verification. Each alert opens the relevant filtered screen.                               | S   | W M     |
| FR-DASH-05 | Quick actions: New Order, Retailers, Return Crate, Profile.                                                                                                                                                           | M   | M       |
| FR-DASH-06 | Latest 5 orders, and the unread notification count on the bell.                                                                                                                                                       | S   | W M     |
| FR-DASH-07 | Admin KPIs for a chosen date and cycle: distributors (total, active, pending approval), retailers (total, active), orders by status, order value, and orders not yet received from active distributors before cutoff. | M   | A       |
| FR-DASH-08 | Admin charts: demand by product for the selected cycle, a 30-day order trend, and top and bottom 10 distributors by value.                                                                                            | S   | A       |

### CAT: Catalogue and cart

| ID        | Requirement                                                                                                                                                      | Pri | Clients |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-CAT-01 | List active products with image, name (in the current language, falling back to English), pack size and UoM, the distributor's resolved price, and availability. | M   | W M     |
| FR-CAT-02 | Category filter chips ("All" plus active categories in admin-defined order).                                                                                     | M   | W M     |
| FR-CAT-03 | Search by English name, Hindi name or SKU. Case-insensitive, with debounce.                                                                                      | M   | W M     |
| FR-CAT-04 | Unavailable products are shown disabled with a reason and cannot be added. (Q-10)                                                                                | M   | W M     |
| FR-CAT-05 | A quantity stepper (−/+) with 48 dp targets, plus tap-to-type numeric entry.                                                                                     | M   | W M     |
| FR-CAT-06 | Enforce the minimum order quantity and order multiple per product (for example crate multiples) on the client, and again on the server. (Q-09)                   | M   | W M     |
| FR-CAT-07 | A cart badge and a sticky footer showing line count and total value, updated live.                                                                               | M   | W M     |
| FR-CAT-08 | The cart total always equals the sum of line value (price × quantity). It is never stored independently.                                                         | M   | W M     |
| FR-CAT-09 | The cart persists locally across app restarts and works offline.                                                                                                 | M   | M       |
| FR-CAT-10 | "Repeat last order" and "Copy from order #" prefill the cart, filtered to products currently available.                                                          | S   | W M     |

### ORD: Orders

| ID        | Requirement                                                                                                                                                                                                                                                                                               | Pri | Clients |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-ORD-01 | The cart review screen lists lines (with edit quantity and remove), total quantity, order value, a clear-cart action with confirmation, cycle, delivery date and route.                                                                                                                                   | M   | W M     |
| FR-ORD-02 | The delivery dates offered come from the server: dates whose cutoff for the chosen cycle has not passed, within the look-ahead window, excluding non-delivery days. The window is **1 day** (D-05): only the next delivery date is offered. It is stored as a setting so it can change without a release. | M   | W M     |
| FR-ORD-03 | Choosing the cycle (AM or PM) is mandatory. Cycles are configurable masters, each with its own cutoff rule.                                                                                                                                                                                               | M   | W M     |
| FR-ORD-04 | The route defaults to the distributor's primary route. Only routes assigned to the distributor can be chosen.                                                                                                                                                                                             | M   | W M     |
| FR-ORD-05 | On submission the server ignores client prices and totals, resolves the current prices, validates quantities, availability, cutoff, ownership and the uniqueness of the order slot, and computes the totals.                                                                                              | M   | All     |
| FR-ORD-06 | If server prices differ from what the client displayed (the client sends the price-list version it saw), the server rejects with `PRICE_CHANGED` and the new prices. The client shows the differences and asks the user to re-confirm.                                                                    | M   | W M     |
| FR-ORD-07 | Submission is idempotent through the `Idempotency-Key` header. A retried key returns the original response without creating a duplicate.                                                                                                                                                                  | M   | All     |
| FR-ORD-08 | One active order per distributor, delivery date, cycle and route (A-02). A second submission returns `ORDER_SLOT_TAKEN` with a link to modify the existing order. (Q-03)                                                                                                                                  | M   | All     |
| FR-ORD-09 | On success, show a confirmation screen with the order number, cycle, date, route, value and the "modifiable until hh:mm" time.                                                                                                                                                                            | M   | W M     |
| FR-ORD-10 | Order number format `{CYCLE}{YYMMDD}-{6-digit seq}`, for example `AM251101-000123`. It is unique and generated inside the database transaction.                                                                                                                                                           | M   | All     |
| FR-ORD-11 | Distributors can modify the lines of, or cancel, a `SUBMITTED` order until the cutoff. Each change creates a revision with a line diff in the status history and audit log. Concurrent edits are rejected using the `version` field.                                                                      | M   | W M     |
| FR-ORD-12 | Draft save: a cart can be saved to the server as a `DRAFT` and resumed on another device. Drafts are excluded from dairy demand. Drafts for past delivery dates expire automatically.                                                                                                                     | S   | W M     |
| FR-ORD-13 | Order history: a list filterable by date range, cycle, status and route, with search by order number. Paginated.                                                                                                                                                                                          | M   | W M     |
| FR-ORD-14 | Order detail: lines with snapshot prices, totals, a status timeline (who and when), rejection or cancellation reason, and actions available in the current state.                                                                                                                                         | M   | W M A   |
| FR-ORD-15 | Admin order list across distributors with filters (date, cycle, status, distributor, route, product), sort, and CSV export.                                                                                                                                                                               | M   | A       |
| FR-ORD-16 | Automatic confirmation: at each cycle cutoff a scheduled job moves `SUBMITTED` orders to `CONFIRMED` (A-08). The job is idempotent and safe to re-run.                                                                                                                                                    | M   | System  |
| FR-ORD-17 | Staff transitions follow WORKFLOWS.md §4 only. Rejection and post-cutoff cancellation need a reason. Bulk transitions are available for PROCESSING, DISPATCHED and DELIVERED by route.                                                                                                                    | M   | A       |
| FR-ORD-18 | Staff can create or edit an order on behalf of a distributor, including after cutoff, with a mandatory reason. The order is flagged `source=ADMIN`. (Q-28)                                                                                                                                                | S   | A       |
| FR-ORD-19 | Delivered-quantity capture per line when supply falls short, with the reason recorded. (Q-29)                                                                                                                                                                                                             | C   | A       |
| FR-ORD-20 | Consolidated demand sheet: total quantity per product per route for a date and cycle, printable and exportable.                                                                                                                                                                                           | M   | A       |

### RET: Retailers

| ID        | Requirement                                                                                                                                                                                                       | Pri | Clients |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-RET-01 | Retailer list with summary tiles (Total, Active, Inactive, Location missing). Tapping a tile applies that filter.                                                                                                 | M   | W M     |
| FR-RET-02 | Search by shop name, owner name, code or mobile.                                                                                                                                                                  | M   | W M     |
| FR-RET-03 | Filters: status, route, location missing.                                                                                                                                                                         | M   | W M     |
| FR-RET-04 | Add or edit a retailer: shop name, owner name, mobile, alternate mobile, address, locality, city, pincode, route (one of the distributor's routes), and GPS location. The code is system-generated. (Q-27)        | M   | W M     |
| FR-RET-05 | Mobile number unique among active retailers of the same distributor. A warning (not a block) if the number exists under another distributor.                                                                      | S   | W M     |
| FR-RET-06 | Capture location: uses device GPS with an accuracy readout. The user confirms before saving. The capture time and accuracy are stored.                                                                            | M   | M       |
| FR-RET-07 | Activate or deactivate with a reason. Inactive retailers cannot be selected in new crate returns.                                                                                                                 | M   | W M A   |
| FR-RET-08 | Tap-to-call opens the phone dialer.                                                                                                                                                                               | M   | M       |
| FR-RET-09 | Retailer detail: profile, location (a "Directions" link opens the maps app), crate transactions and crate balance by crate type. (Orders are distributor-level, so there is no per-retailer order history; D-02.) | M   | W M     |
| FR-RET-10 | Admin: view all retailers, filter by distributor, and reassign a retailer to another distributor (history is kept).                                                                                               | M   | A       |

### CRT: Crates

| ID        | Requirement                                                                                                                                                                                     | Pri | Clients |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-CRT-01 | New return or new issue (D-08): select an active retailer (searchable) and a return date (default today, no future dates, back-dating up to N days configurable; Q-16).                         | M   | W M     |
| FR-CRT-02 | Crate types come from the master, each with a name, image and colour.                                                                                                                           | M   | W M     |
| FR-CRT-03 | One or more crate-type lines per return or issue, each quantity ≥ 1. At least one line is required.                                                                                             | M   | W M     |
| FR-CRT-04 | Optional notes, up to 500 characters.                                                                                                                                                           | M   | W M     |
| FR-CRT-05 | Submission is idempotent, gets a unique number (`CR{YYMMDD}-{seq}` for returns, `CI{YYMMDD}-{seq}` for issues), and the status starts as `SUBMITTED`.                                           | M   | W M     |
| FR-CRT-06 | History tab: a list filterable by retailer, date range and status, with detail view.                                                                                                            | M   | W M     |
| FR-CRT-07 | Operations Staff verify a return (optionally with a corrected quantity and reason) or reject it. The distributor is notified. (Q-16)                                                            | S   | A       |
| FR-CRT-08 | A distributor may cancel their own return only while it is `SUBMITTED` and on the same day.                                                                                                     | S   | W M     |
| FR-CRT-09 | Every crate movement is a ledger entry (type, direction, party, crate type, quantity). Balances are derived from the ledger, never stored as a free-standing editable number. (D-08)            | M   | System  |
| FR-CRT-11 | At dispatch, Ops record the crates issued to the distributor per crate type for each order, pre-filled from ordered quantity ÷ units per crate and editable. (Q-33)                             | M   | A       |
| FR-CRT-12 | Ops record crates the distributor returns to the dairy at the depot. (Q-33)                                                                                                                     | M   | A       |
| FR-CRT-13 | Opening balances are imported once per retailer and distributor at go-live, as `ADJUSTMENT` entries with a reason. Later manual adjustments need `crates.adjust` and a reason, and are audited. | M   | A       |
| FR-CRT-14 | A warning appears when a return would take a retailer's balance below zero. It is a warning, not a block, because opening balances may be wrong.                                                | S   | W M     |
| FR-CRT-10 | Crate balance views per retailer, per distributor and per route, by crate type, with the movement history behind each number.                                                                   | M   | W M A   |

### PRF: Profile

| ID        | Requirement                                                                                                                                                                      | Pri | Clients |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-PRF-01 | Profile header: name, distributor code, primary route, avatar or initials.                                                                                                       | M   | W M     |
| FR-PRF-02 | My Profile: view all fields. Editable fields follow Q-12. Fields that need re-verification create a change request for admin approval.                                           | M   | W M     |
| FR-PRF-03 | Bank details: account holder, masked account number (••••1234), IFSC (validated, with bank and branch looked up from the IFSC master if provided), and verification status.      | M   | W M     |
| FR-PRF-04 | Documents: list by type with status (Pending, Verified, Rejected, Expired) and expiry date. Upload or replace as PDF, JPG or PNG up to 5 MB. On mobile, a camera capture option. | M   | W M     |
| FR-PRF-05 | Change PIN (mobile) or password (web distributor portal, if passwords are adopted; Q-05).                                                                                        | M   | W M     |
| FR-PRF-06 | Help & Support: admin-configured phone, WhatsApp and email contacts (tap to act), FAQ in both languages, and support hours.                                                      | M   | W M     |
| FR-PRF-07 | About: app name, version or build, terms of service, privacy policy, licences.                                                                                                   | M   | W M     |
| FR-PRF-08 | Language switch, effective immediately and persisted to the profile.                                                                                                             | M   | W M A   |

### RPT: Reports

| ID        | Requirement                                                                                                                                                               | Pri | Clients |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-RPT-01 | Daily orders report: orders by status, cycle and route for a date.                                                                                                        | M   | W A     |
| FR-RPT-02 | AM/PM cycle report: quantity and value by product per cycle.                                                                                                              | M   | W A     |
| FR-RPT-03 | Monthly orders: per day trend, totals, and month-on-month change.                                                                                                         | M   | W A     |
| FR-RPT-04 | Product-wise: quantity and value by product and category for a range.                                                                                                     | M   | W A     |
| FR-RPT-05 | Distributor-wise orders: quantity and value per distributor (admin), and a retailer master report with location and crate status. (Orders are not retailer-linked; D-02.) | S   | W A     |
| FR-RPT-06 | Delivery report: dispatched against delivered, and short supply by route.                                                                                                 | S   | A       |
| FR-RPT-07 | Cancelled and rejected orders with reasons.                                                                                                                               | M   | W A     |
| FR-RPT-08 | Crate movements (issues and returns) by retailer, distributor, crate type and date, and crate balances with ageing (how long crates have been outstanding).               | M   | W A     |
| FR-RPT-09 | Distributor performance: order regularity (cycles ordered out of cycles available), value trend, and cancellations.                                                       | S   | A       |
| FR-RPT-10 | Common filters: date range, cycle, product, category, retailer, distributor, route, status.                                                                               | M   | W A     |
| FR-RPT-11 | Export to Excel (.xlsx) and PDF. Exports over 5,000 rows run as a background job, with a notification and a download link valid for 24 h.                                 | M   | W A     |
| FR-RPT-12 | Mobile shows a Reports tab with summary cards and charts for the distributor's own data (last 7 and 30 days), and links to request an export.                             | S   | M       |

### NTF: Notifications

| ID        | Requirement                                                                                                                                    | Pri | Clients |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-NTF-01 | In-app inbox: paginated, unread first, mark one or all as read, and deep link to the related entity.                                           | M   | W M A   |
| FR-NTF-02 | Push notifications through Expo for the events listed in SRS §8.10. The push token is registered per device and removed on logout.             | M   | M       |
| FR-NTF-03 | Notification text stored in both languages and delivered in the recipient's preferred language.                                                | M   | All     |
| FR-NTF-04 | Cutoff reminder N minutes before each cycle cutoff to distributors with no submitted order for that slot. Configurable, and users can opt out. | S   | M       |
| FR-NTF-05 | Admin announcements targeted to all distributors, by route, or to selected distributors.                                                       | S   | A       |

### ADM: Administration

| ID        | Requirement                                                                                                                                                                                                                                          | Pri | Clients |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------- |
| FR-ADM-01 | Distributor management: list, search, filter, create, edit, approve or reject registrations, activate, deactivate or suspend with a reason, assign routes and a primary route, and assign a price scope.                                             | M   | A       |
| FR-ADM-02 | Verify distributor documents and bank details (with remarks).                                                                                                                                                                                        | M   | A       |
| FR-ADM-03 | Product management: create, edit, activate or deactivate, toggle availability, bilingual names and descriptions, SKU, HSN, pack size, UoM, units per crate, min quantity, order multiple, sort order, and up to 5 images (resized to WebP variants). | M   | A       |
| FR-ADM-04 | Category management: bilingual name, icon, sort order, active flag. A category cannot be deleted while it has products.                                                                                                                              | M   | A       |
| FR-ADM-05 | Price management: effective-dated prices per product at Base, Route or Distributor scope (Q-07), with bulk upload by Excel template and a preview of differences before commit. Price history is read-only.                                          | M   | A       |
| FR-ADM-06 | Masters: routes, delivery cycles (code, bilingual name, cutoff time and day offset, active days of week), holidays or non-delivery dates, UoM, crate types, document types, support content and FAQ.                                                 | M   | A       |
| FR-ADM-07 | User management for staff: create, edit, deactivate, reset password, assign roles, and restrict the route or region scope.                                                                                                                           | M   | A       |
| FR-ADM-08 | Role management: create custom roles from the permission catalogue. System roles cannot be deleted.                                                                                                                                                  | S   | A       |
| FR-ADM-09 | Settings: OTP policy, cutoff reminder lead time, back-dating limit for crate returns, look-ahead days for delivery dates, support contacts, minimum app version (forces an update below it).                                                         | M   | A       |
| FR-ADM-10 | Audit log viewer: filter by actor, entity, action and date; shows before and after diff. Read-only. Can be exported by Super Admin.                                                                                                                  | M   | A       |

### I18N and OFF

Covered as NFR-I18N and NFR-OFF below, because they apply across every module.

---

## Non-functional requirements

### Performance (NFR-PERF)

| ID          | Requirement                                                                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| NFR-PERF-01 | API p95 latency under 300 ms for reads and under 600 ms for order submit at design load (SRS §6), measured at the API excluding the client network. |
| NFR-PERF-02 | Sustain 50 order submissions per second for 30 minutes with an error rate under 0.1% (k6 test in staging).                                          |
| NFR-PERF-03 | The mobile catalogue renders 300 products at 60 fps using a virtualised list. A cached catalogue is interactive in under 1 s.                       |
| NFR-PERF-04 | Web initial JS under 250 KB gzipped for the login route. Routes are code-split. LCP under 2.5 s on 4G.                                              |
| NFR-PERF-05 | Product images served as WebP at 3 sizes (128, 384, 768 px), lazy-loaded, with long cache headers.                                                  |
| NFR-PERF-06 | Every list endpoint is paginated (default 20, maximum 100). No unbounded queries.                                                                   |

### Security (NFR-SEC)

| ID         | Requirement                                                                                                                                                                                  |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NFR-SEC-01 | Every endpoint except health checks, OTP request/verify, registration and the public config requires authentication.                                                                         |
| NFR-SEC-02 | Every endpoint declares its required permission. A test asserts that no route lacks one.                                                                                                     |
| NFR-SEC-03 | Tenant isolation: distributor-scoped queries go through a scoped repository API. Cross-tenant access returns 404 (not 403, to avoid confirming existence).                                   |
| NFR-SEC-04 | Rate limits: OTP request 5 per hour per number and 20 per hour per IP; login 10 per 15 min per IP and account; general 300 per minute per user.                                              |
| NFR-SEC-05 | Passwords and PINs hashed with Argon2id (m=19 MiB, t=2, p=1 minimum). OTPs hashed with SHA-256 plus a server pepper.                                                                         |
| NFR-SEC-06 | Bank account numbers encrypted with AES-256-GCM. Keys come from the environment or a KMS, with key rotation supported through a key id stored with the ciphertext.                           |
| NFR-SEC-07 | Uploads: content sniffed against an allow-list (PDF, JPEG, PNG, WebP), maximum 5 MB for documents and 2 MB for product images, random object keys, private storage, signed URLs valid 5 min. |
| NFR-SEC-08 | Security headers through Helmet. CORS allow-list per environment. HTTPS only, with HSTS in production.                                                                                       |
| NFR-SEC-09 | No secrets in the repository. `.env.example` only. Secret scanning in CI.                                                                                                                    |
| NFR-SEC-10 | Logs never contain OTPs, tokens, passwords, full account numbers or full Aadhaar/PAN numbers. Pino redaction paths are enforced and tested.                                                  |
| NFR-SEC-11 | Dependency vulnerability scanning in CI (pnpm audit plus Dependabot or Renovate). No high or critical findings at release.                                                                   |
| NFR-SEC-12 | Mobile: tokens only in SecureStore. The SQLite cache holds no secrets. The app enforces a minimum app version.                                                                               |

### Reliability and data (NFR-REL)

| ID         | Requirement                                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| NFR-REL-01 | Order submit, order transitions and crate submit each run in a single database transaction, with status history written in the same transaction. |
| NFR-REL-02 | Scheduled jobs (auto-confirm, draft expiry, reminders) are idempotent and leader-safe (BullMQ repeatable jobs with locks).                       |
| NFR-REL-03 | Daily automated MySQL backups with 30-day retention and point-in-time recovery from binlogs. A restore is drill-tested every quarter.            |
| NFR-REL-04 | Health (`/health/live`, `/health/ready`) and structured logs with a request id propagated to the clients' error reports.                         |
| NFR-REL-05 | Graceful shutdown: drain HTTP, finish in-flight jobs, close pools.                                                                               |

### Usability and accessibility (NFR-UX)

| ID        | Requirement                                                                                                                       |
| --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| NFR-UX-01 | WCAG 2.1 AA on web. Text contrast at least 4.5:1, which the design-system tokens guarantee.                                       |
| NFR-UX-02 | Mobile touch targets of at least 48×48 dp. Primary actions sit in the bottom third of the screen.                                 |
| NFR-UX-03 | Every data screen implements loading (skeleton), empty (illustration plus action), error (message plus retry) and offline states. |
| NFR-UX-04 | Destructive actions (clear cart, cancel order, deactivate) need confirmation. Toasts offer undo where it is feasible.             |
| NFR-UX-05 | Forms validate inline in the user's language, keep input on error, and scroll to the first error.                                 |
| NFR-UX-06 | Respect the OS reduced-motion setting and the system font scale (layouts tested at 130% text).                                    |

### Internationalisation (NFR-I18N)

| ID          | Requirement                                                                                                      |
| ----------- | ---------------------------------------------------------------------------------------------------------------- |
| NFR-I18N-01 | All UI strings come from the shared catalogues (`en`, `hi`). A lint rule forbids JSX string literals.            |
| NFR-I18N-02 | CI fails if any key is missing or empty in either language, or if ICU placeholders differ between languages.     |
| NFR-I18N-03 | Language persists per user on the server and per device before login. The default is English.                    |
| NFR-I18N-04 | Numbers, currency and dates formatted through `Intl` with `en-IN` / `hi-IN`.                                     |
| NFR-I18N-05 | Hindi renders correctly in the web, mobile, push notifications, Excel and PDF exports (visual regression check). |
| NFR-I18N-06 | API errors carry a stable `code`. Clients map codes to translated messages.                                      |

### Offline (NFR-OFF)

| ID         | Requirement                                                                                                                                                                                                                 |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NFR-OFF-01 | The app detects connectivity (Expo Network plus a periodic API reachability probe) and shows a persistent offline banner.                                                                                                   |
| NFR-OFF-02 | Master data (catalogue, prices, categories, cycles, routes, retailers, crate types) is cached in SQLite and refreshed by delta sync (`updatedSince`) when online.                                                           |
| NFR-OFF-03 | Queued operations (crate returns, retailer add/edit, order submit) are persisted in an outbox table with a client UUID idempotency key, and retried with exponential backoff (1 s, doubling, capped at 5 min, plus jitter). |
| NFR-OFF-04 | A sync centre lists queued, failed and conflicted items with retry and discard. Each item's failure reason is shown in the user's language.                                                                                 |
| NFR-OFF-05 | A queued order is never placed if the server's validation fails. The user is notified and the cart is restored for review.                                                                                                  |
| NFR-OFF-06 | Logging out with items still in the outbox warns the user before discarding them.                                                                                                                                           |

### Maintainability (NFR-MNT)

| ID         | Requirement                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| NFR-MNT-01 | TypeScript strict mode everywhere. ESLint and Prettier enforced in CI and pre-commit.                                                    |
| NFR-MNT-02 | Request and response schemas defined once in `packages/contracts` (Zod) and shared by the API, web, mobile and OpenAPI generation.       |
| NFR-MNT-03 | Test coverage of at least 80% lines for API services and domain logic. Every FR marked _Must_ is covered by at least one automated test. |
| NFR-MNT-04 | Architecture decisions recorded as ADRs in `docs/adr/`.                                                                                  |

---

## Acceptance criteria (key requirements)

Written as Given/When/Then. The full set is maintained with the test suites.

**AC-ORD-05/06 (server pricing)**

- _Given_ the price of Toned Milk 1 L is ₹48.00, _when_ a client submits a line with `unitPrice: 1.00`, _then_ the stored line price is ₹48.00 and the total is computed from it (the client field is ignored).
- _Given_ the client saw price-list version 41 and the server is at version 42 with a changed price, _when_ the order is submitted, _then_ the response is 409 `PRICE_CHANGED` with the changed lines, and no order is created.

**AC-ORD-07 (idempotency)**

- _Given_ a submission with key K succeeded, _when_ the same key K is sent again with the same body, _then_ the original 201 response is returned and the order count is unchanged.
- _When_ K is reused with a different body, _then_ the response is 422 `IDEMPOTENCY_KEY_REUSED`.

**AC-ORD-08 (slot uniqueness)**

- _Given_ an active order exists for D-123 / 2025-09-02 / AM / route R1, _when_ D-123 submits another for the same slot, _then_ the response is 409 `ORDER_SLOT_TAKEN` with the existing order id.
- _Given_ that order is cancelled, _then_ a new submission for the slot succeeds.

**AC-ORD-11 (modify before cutoff)**

- _Given_ the AM cutoff is 14:00 the previous day, _when_ the distributor edits at 13:59:59 IST, _then_ the edit succeeds. At 14:00:00 it fails with `CUTOFF_PASSED`.
- _Given_ two devices load version 3, _when_ both save, _then_ the second gets 409 `VERSION_CONFLICT`.

**AC-SEC-03 (tenant isolation)**

- _For every_ distributor-scoped endpoint, a request by distributor A for a resource owned by distributor B returns 404, and the audit log records the attempt.

**AC-CRT-05 (crate return)**

- _Given_ a return with 2 Blue and 3 Red crates for retailer R001, _when_ submitted, _then_ one transaction with 2 lines exists, status `SUBMITTED`, and the R001 ledger shows +5 crates returned.

**AC-I18N-02**

- _Given_ a key is added only to `en`, _when_ CI runs, _then_ the i18n check fails and names the key.

---

## Test scenarios

| Area            | Scenarios                                                                                                                                                                                                                                                                                |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication  | Valid and invalid mobile; OTP expiry; resend throttle; 6th attempt lockout; unregistered number; inactive account; refresh rotation; refresh reuse revokes family; logout revokes; PIN lockout after 5 failures                                                                          |
| Registration    | Complete application; duplicate mobile; invalid GSTIN/PAN; oversized or disguised upload (an .exe renamed .pdf); approve flow; reject flow with notification                                                                                                                             |
| Catalogue       | Category filter; Hindi search; unavailable product; min and multiple enforcement; cart persistence after kill and restart; total recomputation                                                                                                                                           |
| Orders          | Happy path AM and PM; the cutoff boundary at ±1 s; slot uniqueness; tampered prices; price change between view and submit; double-tap submit; modify, cancel, re-submit; auto-confirm job run twice; every allowed and disallowed staff transition; bulk dispatch; admin on-behalf order |
| Retailers       | Create, edit, deactivate; duplicate mobile warning; GPS denied by OS; GPS low accuracy; filters and stats consistency                                                                                                                                                                    |
| Crates          | Multi-line return; back-date limit; inactive retailer blocked; verify with correction; cancel same day; history filters                                                                                                                                                                  |
| Permissions     | A matrix test: each role × each endpoint gives the expected 2xx/403/404; distributor A against B's resources for every entity                                                                                                                                                            |
| Offline/sync    | Submit crate return offline, then reconnect and sync exactly once; kill app mid-sync; server returns 5xx then succeeds; offline order replayed after cutoff gives a user notice and no order; price change during offline; logout with pending outbox                                    |
| Network failure | Timeouts on submit (the response is lost, so the retry returns the original result); slow 2G profile; request cancellation on navigation                                                                                                                                                 |
| i18n            | Every screen screenshotted in Hindi and English; long Hindi strings do not truncate primary actions; Excel and PDF Hindi rendering; push in Hindi                                                                                                                                        |
| Security        | OWASP ZAP baseline scan; JWT tampering (alg none, expired, wrong key); IDOR sweep; SQL injection payloads in search and filter; rate-limit verification; header check; log redaction check                                                                                               |
| Performance     | k6: cutoff peak profile; catalogue fetch at 2,000 concurrent users; report generation for a 1-year range in the background job                                                                                                                                                           |
| Compatibility   | Android 8, 11 and 14 (low-end 2 GB RAM device included); iOS 15 and 17; Chrome, Edge, Safari and Firefox, latest 2 versions; widths 360, 768, 1280 and 1920                                                                                                                              |

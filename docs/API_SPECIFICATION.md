# API Specification (outline)

The detailed request and response schemas are defined in `packages/contracts` (Zod) and published as OpenAPI 3.1 at `/api/v1/docs` (Swagger UI; disabled or auth-protected in production). This document fixes the conventions and the endpoint inventory.

## 1. Conventions

| Topic       | Rule                                                                                                                                                                               |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base path   | `/api/v1`. A breaking change means `/api/v2`. Additive changes stay in v1.                                                                                                         |
| Format      | JSON, UTF-8. Field names are camelCase. Money is serialised as a **string** (`"1080.00"`) so no client float rounding can happen. Dates are `YYYY-MM-DD`, timestamps ISO-8601 UTC. |
| Auth        | `Authorization: Bearer <access JWT>`. Web refresh via httpOnly cookie, mobile refresh via body.                                                                                    |
| Language    | `Accept-Language: en` or `hi`. Affects server-rendered text only (notifications, exports).                                                                                         |
| Idempotency | `Idempotency-Key: <uuid>` is **required** on `POST /orders`, `POST /orders/:id/submit`, `POST /crates/returns`, `POST /retailers` and recommended on all other POSTs               |
| Concurrency | Mutable resources return `version`. Updates send `version` in the body (or `If-Match`), and a mismatch gives 409 `VERSION_CONFLICT`.                                               |
| Pagination  | `?page=1&pageSize=20` (max 100) for admin tables; `?cursor=…&limit=20` for mobile infinite lists. The response includes a `meta` block.                                            |
| Filtering   | Explicit query params per endpoint (`status=SUBMITTED,CONFIRMED&deliveryDateFrom=…`). No generic filter language.                                                                  |
| Sorting     | `?sort=deliveryDate:desc,orderNumber:asc`, restricted to an allow-list per endpoint                                                                                                |
| Search      | `?q=` (minimum 2 characters)                                                                                                                                                       |
| Delta sync  | `?updatedSince=<ISO timestamp>` on master endpoints. Deleted records are returned with `deletedAt` set.                                                                            |
| Caching     | `ETag` on catalogue and masters. Conditional GET answers with 304.                                                                                                                 |
| Request id  | `X-Request-Id` is echoed or generated and included in every error                                                                                                                  |

### Response envelope

```json
// success
{ "data": { ... }, "meta": { "page": 1, "pageSize": 20, "total": 134 } }

// error
{ "error": { "code": "CUTOFF_PASSED", "message": "Order cutoff for AM 02-Sep-2025 was 01-Sep-2025 14:00", "details": { ... }, "requestId": "01J…" } }
```

`message` is English text for developers and logs. **Clients display a translation of `code`** (NFR-I18N-06). Field validation errors come back as `details.fields: [{ path: "lines.2.quantity", code: "validation.multipleOf", params: { multiple: 12 } }]`.

### Status codes and error codes

| HTTP      | Codes                                                                                                                                                                                          |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400       | `VALIDATION_FAILED`                                                                                                                                                                            |
| 401       | `UNAUTHENTICATED`, `INVALID_CREDENTIALS` (wrong staff login or password), `TOKEN_EXPIRED`, `OTP_INVALID`, `OTP_EXPIRED`                                                                        |
| 403       | `FORBIDDEN`, `ACCOUNT_INACTIVE`, `ACCOUNT_PENDING_APPROVAL`, `APP_VERSION_UNSUPPORTED`                                                                                                         |
| 404       | `NOT_FOUND` (also returned for other tenants' resources)                                                                                                                                       |
| 409       | `VERSION_CONFLICT`, `ORDER_SLOT_TAKEN`, `PRICE_CHANGED`, `INVALID_STATUS_TRANSITION`, `DUPLICATE`                                                                                              |
| 410       | `EXPORT_EXPIRED` (report download link older than 24 hours)                                                                                                                                    |
| 413 / 415 | `FILE_TOO_LARGE`, `FILE_TYPE_NOT_ALLOWED`                                                                                                                                                      |
| 422       | `CUTOFF_PASSED`, `DELIVERY_DATE_NOT_ALLOWED`, `ROUTE_NOT_ASSIGNED`, `PRODUCT_UNAVAILABLE`, `QUANTITY_RULE_VIOLATION`, `RETAILER_INACTIVE`, `BACKDATE_LIMIT_EXCEEDED`, `IDEMPOTENCY_KEY_REUSED` |
| 429       | `RATE_LIMITED` (with `Retry-After`), `OTP_SEND_LIMIT`, `OTP_ATTEMPTS_EXCEEDED`                                                                                                                 |
| 500       | `INTERNAL_ERROR` (no internals leaked)                                                                                                                                                         |

## 2. Endpoint inventory

Legend: **P** = permission required (see USER_ROLES.md); "own" means scoped to the caller's distributor automatically.

### Auth: `/auth`

| Method | Path                                                                     | Purpose                                                            | P                    |
| ------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------ | -------------------- |
| POST   | `/auth/otp/request`                                                      | Send OTP `{mobile, purpose}`                                       | public, rate-limited |
| POST   | `/auth/otp/verify`                                                       | Verify, then tokens, or `{registrationToken}` for new numbers      | public               |
| POST   | `/auth/login`                                                            | Staff password login, which may return `{otpRequired}`             | public               |
| POST   | `/auth/login/2fa`                                                        | Staff OTP second step                                              | public               |
| POST   | `/auth/refresh`                                                          | Rotate the refresh token                                           | refresh token        |
| POST   | `/auth/logout`                                                           | Revoke the current session                                         | auth                 |
| GET    | `/auth/me`                                                               | Principal: user, roles, permissions, distributor summary, language | auth                 |
| PATCH  | `/auth/me/preferences`                                                   | Language, notification preferences                                 | auth                 |
| POST   | `/auth/password/forgot`, `/auth/password/reset`, `/auth/password/change` | Staff password management                                          | public / auth        |
| POST   | `/auth/pin` · PUT `/auth/pin`                                            | Set or change PIN (Q-05)                                           | auth                 |
| GET    | `/auth/devices` · DELETE `/auth/devices/:id`                             | List and revoke devices                                            | auth                 |
| POST   | `/auth/devices/push-token`                                               | Register the Expo push token                                       | auth                 |

### Registration: `/registrations`

| POST | `/registrations`              | Submit a distributor application (needs `registrationToken`). Returns `{ tokens, principal, application }`: the applicant gets a session limited to their own application, so they can upload documents and check status. | public + token |
| ---- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| GET  | `/registrations/me`           | Application status                                                                                                                                                                                                        | applicant      |
| POST | `/registrations/me/documents` | Upload one document (multipart: `file`, `documentTypeId`, `expiryDate?`). PDF, JPG or PNG up to 5 MB.                                                                                                                     | applicant      |
| PUT  | `/registrations/me`           | Resubmit after rejection                                                                                                                                                                                                  | applicant      |

### Config: `/config`

| GET | `/config/public` | Minimum app version, supported languages, support contacts, OTP settings, and the document types needed by the registration form | public |
| --- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------ |

### Dashboard: `/dashboard`

| GET | `/dashboard/distributor`        | Cycle cards, status counts, alerts, recent orders | `dashboard.distributor.view` (own) |
| --- | ------------------------------- | ------------------------------------------------- | ---------------------------------- |
| GET | `/dashboard/admin?date=&cycle=` | KPIs and charts                                   | `dashboard.admin.view`             |

### Catalogue and products

| Method | Path                                                            | Purpose                                                                              | P                          |
| ------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------- |
| GET    | `/catalogue`                                                    | Active products with **resolved price for the caller** and `priceListVersion`. ETag. | `products.view` (own)      |
| GET    | `/categories` · POST · PATCH `/categories/:id`                  | Categories                                                                           | view / `categories.manage` |
| GET    | `/products` · GET `/products/:id`                               | Admin product list and detail                                                        | `products.view`            |
| POST   | `/products` · PATCH `/products/:id`                             | Create or update                                                                     | `products.manage`          |
| PATCH  | `/products/:id/status`                                          | Activate/deactivate, availability                                                    | `products.manage`          |
| POST   | `/products/:id/images` · DELETE `/products/:id/images/:imageId` | Images (multipart)                                                                   | `products.manage`          |
| GET    | `/prices?productId=&scope=&at=`                                 | Price list and history                                                               | `prices.view`              |
| POST   | `/prices`                                                       | Add an effective-dated price                                                         | `prices.manage`            |
| POST   | `/prices/import/preview` · POST `/prices/import/commit`         | Excel bulk upload with diff                                                          | `prices.manage`            |
| GET    | `/prices/import/template`                                       | `.xlsx` template listing active products with the current base price                 | `prices.manage`            |
| PATCH  | `/products/:id/images/:imageId`                                 | Make an image the main one (`{ isPrimary: true }`)                                   | `products.manage`          |
| GET    | `/distributors/lookup`                                          | Active distributors as `{ id, code, firmName }` for pickers                          | `distributors.view`        |

### Orders: `/orders`

| Method | Path                                                        | Purpose                                                                                                                                                                                                | P                                      |
| ------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| GET    | `/orders/slots`                                             | Cycles, allowed delivery dates, cutoffs, my routes, slot occupancy                                                                                                                                     | `orders.create` (own)                  |
| GET    | `/orders`                                                   | List (own for distributors; all within scope for staff) with filters                                                                                                                                   | `orders.view`                          |
| GET    | `/orders/:id`                                               | Detail with lines, totals, history, `allowedActions`                                                                                                                                                   | `orders.view`                          |
| POST   | `/orders`                                                   | Create and submit (or `status: DRAFT`). Idempotent.                                                                                                                                                    | `orders.create`                        |
| PUT    | `/orders/:id`                                               | Modify the lines of a DRAFT or SUBMITTED order before cutoff (`version`)                                                                                                                               | `orders.update`                        |
| POST   | `/orders/:id/submit`                                        | Submit a draft                                                                                                                                                                                         | `orders.create`                        |
| POST   | `/orders/:id/cancel`                                        | `{reason}`                                                                                                                                                                                             | `orders.cancel`                        |
| DELETE | `/orders/:id`                                               | Delete a draft                                                                                                                                                                                         | `orders.update`                        |
| POST   | `/orders/:id/transitions`                                   | `{action, reason?, deliveredLines?}`, staff transitions. With `DELIVER`, `deliveredLines` gives the quantity received per line (lines left out count as delivered in full); a shortfall needs `reason` | `orders.confirm` / `reject` / `fulfil` |
| POST   | `/orders/transitions/bulk`                                  | `{filter or ids, to}`, e.g. dispatch a route                                                                                                                                                           | `orders.fulfil`                        |
| PUT    | `/orders/:id/delivered-quantities`                          | Correct delivered quantities afterwards, `{lines, reason}` (Q-29); the account follows                                                                                                                 | `orders.fulfil`                        |
| POST   | `/orders/on-behalf`                                         | Staff-created order `{distributorId, …, reason}`                                                                                                                                                       | `orders.override`                      |
| GET    | `/orders/demand-sheet?date=&cycle=&routeId=&distributorId=` | Consolidated quantities per route, plus `products` (catalogue order) and `distributors` (each counted order: distributor, route, order number, lines) for the by-distributor sheet                     | `orders.view`                          |
| GET    | `/orders/:id/repeat-cart`                                   | Lines of a previous order, re-priced, for prefill                                                                                                                                                      | `orders.create` (own)                  |
| POST   | `/orders/:id/accept`                                        | Distributor confirms a delivered order arrived (D-14)                                                                                                                                                  | `orders.view` (own)                    |
| POST   | `/orders/:id/accept-on-behalf`                              | `{reason}`, staff accept for the distributor; the distributor is notified                                                                                                                              | `orders.override`                      |

### Retailers: `/retailers`

| GET   | `/retailers`              | List with `stats` (total, active, inactive, missingLocation), filters, search, `updatedSince` | `retailers.view`     |
| ----- | ------------------------- | --------------------------------------------------------------------------------------------- | -------------------- |
| GET   | `/retailers/:id`          | Detail                                                                                        | `retailers.view`     |
| POST  | `/retailers`              | Create (idempotent, `clientRef`)                                                              | `retailers.create`   |
| PATCH | `/retailers/:id`          | Update (`version`)                                                                            | `retailers.update`   |
| PUT   | `/retailers/:id/location` | `{lat, lng, accuracy}`                                                                        | `retailers.update`   |
| PATCH | `/retailers/:id/status`   | `{status, reason}`                                                                            | `retailers.status`   |
| POST  | `/retailers/:id/reassign` | `{distributorId, reason}`                                                                     | `retailers.reassign` |
| GET   | `/retailers/:id/crates`   | Retailer crate movements and balance                                                          | `retailers.view`     |

### Crates: `/crates`

| GET  | `/crates/types`                                                   | Active crate types                                                                                                                                                                                                                                     | auth            |
| ---- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| POST | `/crates/returns`                                                 | Retailer → distributor return (idempotent)                                                                                                                                                                                                             | `crates.create` |
| POST | `/crates/issues`                                                  | Distributor → retailer issue (idempotent)                                                                                                                                                                                                              | `crates.create` |
| POST | `/crates/dairy-movements`                                         | `{type: DAIRY_ISSUE / DAIRY_RETURN, distributorId, orderId?, items}`, recorded by ops                                                                                                                                                                  | `crates.dairy`  |
| POST | `/crates/adjustments`                                             | Opening balance or correction `{party, items[{crateTypeId, delta}], reason}`                                                                                                                                                                           | `crates.adjust` |
| POST | `/crates/adjustments/import`                                      | Opening balances from an Excel template (preview, then commit)                                                                                                                                                                                         | `crates.adjust` |
| GET  | `/crates/transactions`                                            | History with filters                                                                                                                                                                                                                                   | `crates.view`   |
| GET  | `/crates/transactions/:id`                                        | Detail                                                                                                                                                                                                                                                 | `crates.view`   |
| POST | `/crates/transactions/:id/cancel`                                 | Same-day cancel of own SUBMITTED return                                                                                                                                                                                                                | `crates.cancel` |
| POST | `/crates/transactions/:id/verify`                                 | `{decision, items?[{crateTypeId, verifiedQuantity}], remarks}`                                                                                                                                                                                         | `crates.verify` |
| GET  | `/crates/balances?partyType=&retailerId=&distributorId=&routeId=` | Balances by crate type (own scope for distributors)                                                                                                                                                                                                    | `crates.view`   |
| GET  | `/crates/daily?dateFrom=&dateTo=&crateTypeId=&distributorId=`     | Day-by-day movement (received from dairy, given to and back from retailers, returned to dairy, corrections) with end-of-day balances, newest first, plus the opening balances; at most 93 days. Distributors get their own; staff name the distributor | `crates.view`   |

### Distributors: `/distributors` (admin) and `/me/*` (self)

| GET   | `/distributors` · GET `/distributors/:id`                        | List and detail                                              | `distributors.view`              |
| ----- | ---------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------- |
| POST  | `/distributors` · PATCH `/distributors/:id`                      | Create and edit                                              | `distributors.create` / `update` |
| POST  | `/distributors/:id/approve` · `/reject`                          | Registration decision                                        | `distributors.approve`           |
| PATCH | `/distributors/:id/status`                                       | Activate, deactivate, suspend                                | `distributors.status`            |
| PUT   | `/distributors/:id/routes`                                       | `{routeIds, primaryRouteId}`                                 | `distributors.routes.assign`     |
| POST  | `/distributors/:id/documents/:docId/verify`                      | Verify a document                                            | `distributors.documents.verify`  |
| POST  | `/distributors/:id/bank-accounts/:accId/verify` · GET `…/reveal` | Bank verification; reveal (audited)                          | `distributors.bank.*`            |
| GET   | `/me/profile` · PATCH `/me/profile`                              | Own profile (allowed fields; others create a change request) | `profile.*`                      |
| GET   | `/me/bank-accounts` · POST · PUT `/me/bank-accounts/:id`         | Own bank details                                             | `profile.bank.manage`            |
| GET   | `/me/documents` · POST (multipart)                               | Own documents                                                | `profile.documents.manage`       |
| GET   | `/files/:key/url`                                                | Short-lived signed URL after an ownership check              | auth + ownership                 |

### Reports: `/reports`

| Method | Path                           | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                            | Permission       |
| ------ | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| GET    | `/reports/:code?…filters`      | Report as JSON: `summary`, optional `chart` (one x key, one or two measures) and `columns` plus `rows`. Codes: `daily-orders`, `cycle-summary`, `monthly-orders`, `product-wise`, `distributor-wise`, `route-wise`, `delivery`, `cancelled-orders`, `crate-movements`, `crate-balances`, `distributor-performance`. Distributors may run the first five, `cancelled-orders` and the two crate reports, always on their own data; others return 404 | `reports.view`   |
| POST   | `/reports/:code/exports`       | `{format: XLSX/PDF, filters}` → export job. Up to 5,000 rows it is `DONE` at once; larger exports run in the background and send a notification when ready (FR-RPT-11)                                                                                                                                                                                                                                                                             | `reports.export` |
| GET    | `/reports/exports`             | The caller's recent export jobs                                                                                                                                                                                                                                                                                                                                                                                                                    | `reports.export` |
| GET    | `/reports/exports/:jobId`      | Status and download URL                                                                                                                                                                                                                                                                                                                                                                                                                            | `reports.export` |
| GET    | `/reports/exports/:jobId/file` | The file, for 24 hours after it is ready; then `410 EXPORT_EXPIRED`                                                                                                                                                                                                                                                                                                                                                                                | `reports.export` |

Filters (FR-RPT-10): `dateFrom`, `dateTo` (required; `dateTo` before `dateFrom` fails with `validation.dateRange`), `deliveryCycle`, `productId`, `categoryId`, `distributorId`, `retailerId`, `routeId`, `status`. Staff with routes are limited to them.

**UPI payment requests (DEC-043):** `POST /payments/intents` `{orderId?}` (distributor; the order's amount still due, or the outstanding balance; `409 NOTHING_TO_PAY` if nothing is due) → `{id, orderId, orderNumber, amount, reference, status: PENDING/PAID/EXPIRED, expiresAt, paid: {at, utr, payerName, payerVpa, payeeName}}`; `GET /payments/intents/:id` for polling. In production the payment provider's webhook marks it paid and records the payment; the mock offers `POST /payments/intents/:id/simulate` instead.

**Order payment status (DEC-042):** order summaries and details carry `payment`: `{status: PAID/PART_PAID/PENDING, due, paid, paidOn}` (null for drafts, cancelled and rejected orders), from the distributor's payments applied oldest order first.

**Accepting deliveries (D-14):** `POST /orders` (not as a draft) and `POST /orders/:id/submit` fail with `409 DELIVERY_NOT_ACCEPTED` and `details.orders` while any of the distributor's delivered orders is unaccepted. `/orders/slots` lists them in `awaitingAcceptance`; summaries carry `acceptedAt`, details `acceptance`, and the history has an `event: ACCEPTED` entry.

**Crates in orders (D-12):** quantities are always in pieces. Catalogue items and order lines carry `unitsPerCrate` (null when a product is not sold by the crate) so clients can show and enter "crates + loose pieces".

### Accounts: `/accounts` (added 21 Nov 2026, Q-29 and Q-14)

| Method | Path                                | Purpose                                                                                                                                                                                                                                            | Permission                 |
| ------ | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| GET    | `/accounts/me`                      | The signed-in distributor's statement: `summary` (billed, credit, paid, outstanding, last payment date) and `entries`, newest first, each with the running `balance`                                                                               | `accounts.view` (own)      |
| GET    | `/accounts`                         | Staff list of accounts in scope, most owed first; `q`, `routeId`, `owing=true`, paging                                                                                                                                                             | `accounts.view`            |
| GET    | `/accounts/overview`                | Totals across the accounts in scope and how many owe money                                                                                                                                                                                         | `accounts.view`            |
| GET    | `/accounts/:distributorId`          | One distributor's statement                                                                                                                                                                                                                        | `accounts.view`            |
| POST   | `/accounts/:distributorId/payments` | `{amount, date, mode: CASH/UPI/BANK_TRANSFER/CHEQUE, reference?, note?}`. Idempotent; a future date fails with `validation.futureDate`, a zero amount with `validation.amountPositive`. Returns the updated statement and notifies the distributor | `accounts.payments.record` |

Entries are `BILL` (a delivered order at its ordered value), `CREDIT` (units not delivered × unit price, with `shortUnits`) and `PAYMENT`. Bills and credits are derived from delivered orders, so correcting delivered quantities corrects the account. Order detail also carries `shortSupplyCredit` (null until delivery is recorded).

### Notifications: `/notifications`, `/announcements`

| GET  | `/notifications` · GET `/notifications/unread-count`       | Inbox           | own                  |
| ---- | ---------------------------------------------------------- | --------------- | -------------------- |
| POST | `/notifications/:id/read` · POST `/notifications/read-all` | Mark read       | own                  |
| POST | `/announcements` · GET `/announcements`                    | Admin broadcast | `announcements.send` |

### Masters: `/masters`

Non-delivery dates have no active flag: they are added and removed (`DELETE /masters/non-delivery-dates/:id`). Everything else has CRUD (GET list with `updatedSince`, GET by id, POST, PATCH, PATCH status) for `/masters/routes`, `/masters/delivery-cycles`, `/masters/non-delivery-dates`, `/masters/uom`, `/masters/crate-types`, `/masters/document-types`, `/masters/faqs`. Reads: `masters.view` (distributors get the subset they need through `/catalogue`, `/orders/slots` and `/crates/types`). Writes: `masters.manage`.

### Distributors and retailers (admin), as built on the mocks in milestone 2.4

| Method  | Path                                                                                       | Purpose                                                                                          | P                                                            |
| ------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| GET     | `/distributors/stats`                                                                      | Counts per status for the list tiles                                                             | `distributors.view`                                          |
| POST    | `/distributors/:id/approve` · `/distributors/:id/reject`                                   | Approve with `{ routeIds, primaryRouteId }` or reject with `{ reason }`                          | `distributors.approve`                                       |
| PATCH   | `/distributors/:id/status`                                                                 | `ACTIVE`, `INACTIVE` or `SUSPENDED`; a reason is required for the last two; sessions are revoked | `distributors.status`                                        |
| PUT     | `/distributors/:id/routes`                                                                 | Replace routes; refused while retailers sit in a removed one                                     | `distributors.routes.assign`                                 |
| POST    | `/distributors/:id/documents/:docId/verify` · `/distributors/:id/bank-accounts/:id/verify` | `{ decision, remarks }`; remarks required to reject                                              | `distributors.documents.verify` / `distributors.bank.verify` |
| POST    | `/distributors/:id/bank-accounts/:id/reveal`                                               | Full account number; always audited                                                              | `distributors.bank.reveal`                                   |
| GET     | `/retailers/stats` · `/retailers/:id/history`                                              | Tile counts; reassignment history                                                                | `retailers.view`                                             |
| POST    | `/retailers/:id/reassign`                                                                  | `{ distributorId, routeId, reason }`                                                             | `retailers.reassign`                                         |
| PATCH   | `/users/:id/status` · POST `/users/:id/reset-password` · DELETE `/users/:id/sessions`      | Staff account actions                                                                            | `users.manage`                                               |
| GET/PUT | `/settings`                                                                                | The whole settings document (`appSettingsSchema`)                                                | `settings.manage`                                            |

### Self profile and crates, as built on the mocks in milestone 2.5c

| Method         | Path                      | Purpose                                                                                                                | P                    |
| -------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------- |
| GET            | `/me/profile`             | The distributor's own profile, documents and bank status (masked), and support contacts                                | `profile.view` (own) |
| GET/POST/PATCH | `/retailers…`             | Also served to distributors, scoped to their own retailers; on create the distributor id always comes from the session | `retailers.*` (own)  |
| POST           | `/crates/dairy-movements` | Refused with `DUPLICATE` when crates were already recorded for the order                                               | `crates.dairy`       |

### Administration

| GET/POST/PATCH | `/users`, `/users/:id`, `/users/:id/roles`, `/users/:id/route-scopes`, `/users/:id/sessions` (DELETE = revoke all) | Staff users  | `users.manage`                |
| -------------- | ------------------------------------------------------------------------------------------------------------------ | ------------ | ----------------------------- |
| GET/POST/PATCH | `/roles`, `/roles/:id/permissions`, GET `/permissions`                                                             | Roles        | `roles.manage`                |
| GET/PUT        | `/settings`, `/settings/:key`                                                                                      | App settings | `settings.manage`             |
| GET            | `/audit-logs` · POST `/audit-logs/exports`                                                                         | Audit        | `audit.view` / `audit.export` |

### Health

`GET /health/live`, `GET /health/ready` (public, no data). `GET /metrics` (internal network only).

## 3. Example: create order

```http
POST /api/v1/orders
Authorization: Bearer eyJ…
Idempotency-Key: 6f1c2b9e-3d4a-4c1e-9a77-0b2e5f8d1c11
Content-Type: application/json

{
  "deliveryCycle": "AM",
  "deliveryDate": "2025-09-02",
  "routeId": 3,
  "priceListVersion": 42,
  "lines": [
    { "productId": 11, "quantity": 20 },
    { "productId": 12, "quantity": 10 }
  ]
}
```

```json
201 Created
{
  "data": {
    "id": 9812,
    "orderNumber": "AM250902-000123",
    "status": "SUBMITTED",
    "deliveryDate": "2025-09-02",
    "deliveryCycle": { "code": "AM", "name": "Morning" },
    "route": { "id": 3, "code": "AYD-01", "name": "Ayodhya - 01" },
    "lines": [
      { "productId": 11, "name": "Full Cream Milk 1 L", "quantity": 20, "unitPrice": "54.00", "lineTotal": "1080.00" },
      { "productId": 12, "name": "Toned Milk 1 L", "quantity": 10, "unitPrice": "48.00", "lineTotal": "480.00" }
    ],
    "totalQuantity": 30,
    "grandTotal": "1560.00",
    "editableUntil": "2025-09-01T08:30:00.000Z",
    "allowedActions": ["MODIFY", "CANCEL"],
    "version": 1
  }
}
```

The client sends no prices, totals or distributor id. Unknown fields are stripped.

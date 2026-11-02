# Database Design

MySQL 8.0+, InnoDB, `utf8mb4` / `utf8mb4_0900_ai_ci` (case- and accent-insensitive search, and correct Devanagari storage). Managed with Prisma migrations.

> **Status:** built in milestone 3.1 (1 Dec 2026, `apps/api/prisma/schema.prisma`, see §8). Design updated 13 Nov 2026 with decisions D-01 to D-08. Orders are distributor-level bulk orders, the location master is **routes**, prices resolve Base → Route → Distributor, and crate balances are in release 1. Only the crate issue-recording details (Q-33) are still open.

## 1. Conventions

| Topic              | Convention                                                                                                                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Naming             | `snake_case` plural tables and `snake_case` columns. Prisma models are PascalCase and mapped with `@@map` / `@map`.                                                                                           |
| Primary keys       | `id INT UNSIGNED AUTO_INCREMENT`. `BIGINT UNSIGNED` for high-volume tables (order_items, audit_logs, notifications, crate ledger, outbox, idempotency).                                                       |
| Money              | `DECIMAL(12,2)` for unit prices, `DECIMAL(14,2)` for totals, `DECIMAL(5,2)` for tax rates. Never FLOAT or DOUBLE. Rounding is half-up to 2 places per line; the order total is the sum of the rounded lines.  |
| Quantities         | `INT UNSIGNED` in sellable units (pouches, cups). Fractional quantities are not allowed (Q-09).                                                                                                               |
| Time               | `DATETIME(3)` stored in UTC. Business dates (`delivery_date`, `return_date`) are `DATE` interpreted in Asia/Kolkata.                                                                                          |
| Timestamps         | `created_at`, `updated_at` on every table. `created_by` / `updated_by` (FK users) on business tables.                                                                                                         |
| Soft delete        | `deleted_at` on master and party tables (products, categories, routes, distributors, retailers, crate types, users). Transactions (orders, crate transactions) are never deleted; they are cancelled.         |
| Status columns     | MySQL `ENUM` through Prisma enums for lifecycle statuses fixed in code (order status, crate status). Lookup tables for anything business-configurable (categories, UoM, crate types, document types, cycles). |
| Bilingual data     | Paired columns `name_en` (required) and `name_hi` (nullable; falls back to English).                                                                                                                          |
| Optimistic locking | `version INT` on orders, retailers, distributors, products                                                                                                                                                    |

## 2. ER diagram

```mermaid
erDiagram
  users ||--o{ user_roles : has
  roles ||--o{ user_roles : grants
  roles ||--o{ role_permissions : has
  permissions ||--o{ role_permissions : in
  users ||--o{ user_devices : uses
  users ||--o{ refresh_tokens : holds
  user_devices ||--o{ refresh_tokens : bound_to
  users |o--o| distributors : "distributor login"
  users ||--o{ user_route_scopes : "staff scope"
  routes ||--o{ user_route_scopes : ""

  distributors ||--o{ distributor_routes : serves
  routes ||--o{ distributor_routes : ""
  distributors ||--o{ distributor_bank_accounts : has
  distributors ||--o{ distributor_documents : has
  document_types ||--o{ distributor_documents : typed
  distributors ||--o{ retailers : supplies
  routes ||--o{ retailers : on

  product_categories ||--o{ products : groups
  units_of_measure ||--o{ products : measured_in
  crate_types |o--o{ products : packed_in
  products ||--o{ product_images : has
  products ||--o{ product_prices : priced

  distributors ||--o{ orders : places
  routes ||--o{ orders : delivered_on
  delivery_cycles ||--o{ orders : cycle
  orders ||--|{ order_items : contains
  products ||--o{ order_items : ""
  orders ||--o{ order_status_history : tracks

  distributors ||--o{ crate_transactions : records
  retailers |o--o{ crate_transactions : party
  crate_transactions ||--|{ crate_transaction_items : contains
  crate_types ||--o{ crate_transaction_items : ""

  users ||--o{ notifications : receives
  users ||--o{ audit_logs : acts
```

## 3. Data dictionary

### 3.1 Identity and access

**users**

| Column                             | Type                           | Notes                                                                           |
| ---------------------------------- | ------------------------------ | ------------------------------------------------------------------------------- |
| id                                 | INT PK                         |                                                                                 |
| user_type                          | ENUM(STAFF, DISTRIBUTOR)       |                                                                                 |
| distributor_id                     | INT FK NULL, UNIQUE            | Set when user_type = DISTRIBUTOR (one login per distributor until Q-17)         |
| full_name                          | VARCHAR(120)                   |                                                                                 |
| mobile                             | VARCHAR(15) UNIQUE             | E.164 `+91XXXXXXXXXX`                                                           |
| email                              | VARCHAR(190) UNIQUE NULL       |                                                                                 |
| password_hash                      | VARCHAR(255) NULL              | Argon2id. Staff, or distributors if Q-05 says so.                               |
| pin_hash                           | VARCHAR(255) NULL              | Optional server-verified PIN (see Q-05). Otherwise the PIN stays on the device. |
| status                             | ENUM(ACTIVE, INACTIVE, LOCKED) |                                                                                 |
| preferred_language                 | ENUM(en, hi) default en        |                                                                                 |
| failed_login_count, locked_until   | INT, DATETIME NULL             |                                                                                 |
| last_login_at                      | DATETIME NULL                  |                                                                                 |
| created_at, updated_at, deleted_at |                                |                                                                                 |

**roles** (id, code UNIQUE, name_en, name_hi, description, is_system BOOL)
**permissions** (id, code UNIQUE e.g. `orders.create`, module, description)
**role_permissions** (role_id, permission_id) PK on both
**user_roles** (user_id, role_id) PK on both
**user_route_scopes** (user_id, route_id) PK on both. Staff route restriction; an empty set means all routes.

**user_devices**

| Column                               | Type                        | Notes                           |
| ------------------------------------ | --------------------------- | ------------------------------- |
| id                                   | INT PK                      |                                 |
| user_id                              | FK                          |                                 |
| device_uid                           | VARCHAR(64)                 | Generated by the app at install |
| platform                             | ENUM(ANDROID, IOS, WEB)     |                                 |
| device_name, app_version, os_version | VARCHAR                     |                                 |
| push_token                           | VARCHAR(255) NULL           | Expo push token                 |
| last_seen_at, revoked_at             | DATETIME                    |                                 |
|                                      | UNIQUE(user_id, device_uid) |                                 |

**refresh_tokens** (id BIGINT, user_id, device_id, token_hash CHAR(64) UNIQUE, family_id CHAR(36), expires_at, revoked_at, revoked_reason, replaced_by_id, created_at, created_ip). INDEX(family_id), INDEX(user_id, revoked_at).

**otp_verifications** (id BIGINT, mobile, purpose ENUM(LOGIN, REGISTER, CHANGE_MOBILE, STAFF_2FA, RESET_PASSWORD), code_hash, expires_at, attempts TINYINT, consumed_at, request_ip, created_at). INDEX(mobile, purpose, created_at). Purged after 30 days.

### 3.2 Masters

**routes** (D-07: e.g. "Ayodhya - 01"; a distributor can serve several) (id, code UNIQUE e.g. `AYD-01`, name_en, name_hi, depot_name NULL, city, district, state, is_active, sort_order, timestamps, deleted_at)

**delivery_cycles** (id, code UNIQUE `AM`/`PM`, name_en, name_hi, cutoff_time TIME, cutoff_day_offset TINYINT (e.g. −1 = the day before delivery), delivery_window_label, active_weekdays SET or bitmask, sort_order, is_active)

**non_delivery_dates** (id, date, delivery_cycle_id NULL (NULL = all cycles), route_id NULL (NULL = all routes), reason_en, reason_hi). UNIQUE(date, delivery_cycle_id, route_id)

**product_categories** (id, code UNIQUE, name_en, name_hi, icon_key, sort_order, is_active, timestamps, deleted_at)

**units_of_measure** (id, code UNIQUE `L`,`ML`,`KG`,`G`,`PC`, name_en, name_hi)

**crate_types** (id, code UNIQUE, name_en, name_hi, colour_hex, image_key, capacity_units INT NULL, deposit_value DECIMAL(10,2) NULL, is_active, timestamps, deleted_at)

**document_types** (id, code UNIQUE `GST_CERT`,`PAN`,`AADHAAR`,`FSSAI`,`AGREEMENT`,`CHEQUE`…, name_en, name_hi, is_mandatory, has_expiry, is_active). Final list pending Q-13.

**app_settings** (key VARCHAR(100) PK, value JSON, updated_by, updated_at). Holds OTP policy, look-ahead days, back-date limit, support contacts, minimum app versions.

**support_faqs** (id, question_en, question_hi, answer_en, answer_hi, sort_order, is_active)

### 3.3 Products and pricing

**products**

| Column                                      | Type               | Notes                                              |
| ------------------------------------------- | ------------------ | -------------------------------------------------- |
| id                                          | INT PK             |                                                    |
| sku                                         | VARCHAR(40) UNIQUE | Matches the ERP material code if one exists (Q-20) |
| category_id                                 | FK                 |                                                    |
| name_en / name_hi                           | VARCHAR(150)       | e.g. "Toned Milk" / "टोंड दूध"                       |
| description_en / description_hi             | TEXT NULL          |                                                    |
| pack_size                                   | DECIMAL(10,3)      | 1.000, 500.000                                     |
| uom_id                                      | FK                 |                                                    |
| pack_type                                   | VARCHAR(30)        | Pouch, Cup, Bottle, Block                          |
| hsn_code                                    | VARCHAR(10) NULL   |                                                    |
| crate_type_id                               | FK NULL            | The crate it ships in                              |
| units_per_crate                             | INT NULL           |                                                    |
| min_order_qty                               | INT default 1      |                                                    |
| order_multiple                              | INT default 1      | e.g. 12 → orders in multiples of 12 (Q-09)         |
| is_active                                   | BOOL               | Shown in the catalogue at all                      |
| is_available                                | BOOL               | Temporarily unavailable, shown disabled (Q-10)     |
| unavailable_reason_en/_hi                   | VARCHAR NULL       |                                                    |
| sort_order, version, timestamps, deleted_at |                    |                                                    |

**product_images** (id, product_id, storage_key, variants JSON {128,384,768}, is_primary, sort_order, created_at)

**product_prices** (D-06: distributor price, GST inclusive, differs by route and distributor)

| Column                 | Type                                                   | Notes                                                 |
| ---------------------- | ------------------------------------------------------ | ----------------------------------------------------- |
| id                     | INT PK                                                 |                                                       |
| product_id             | FK                                                     |                                                       |
| scope                  | ENUM(BASE, ROUTE, DISTRIBUTOR)                         | Resolution order: DISTRIBUTOR > ROUTE > BASE          |
| scope_ref_id           | INT NULL                                               | route_id or distributor_id. NULL for BASE.            |
| price                  | DECIMAL(12,2)                                          | Distributor purchase price per unit                   |
| mrp                    | DECIMAL(12,2) NULL                                     | Shown for reference                                   |
| tax_rate               | DECIMAL(5,2)                                           | GST %, informational until invoicing is in scope      |
| price_includes_tax     | BOOL default true                                      | (A-05)                                                |
| effective_from         | DATETIME(3)                                            |                                                       |
| effective_to           | DATETIME(3) NULL                                       | Set automatically when a newer price is created       |
| created_by, created_at |                                                        | Rows are never updated except to close `effective_to` |
|                        | INDEX(product_id, scope, scope_ref_id, effective_from) |                                                       |

**price_list_versions** (id, version INT, reason, created_by, created_at). Incremented on every price commit. Clients send the version they saw (FR-ORD-06).

### 3.4 Distributors and retailers

**distributors**

| Column                                                    | Type                                                          | Notes                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| id                                                        | INT PK                                                        |                                                                                               |
| code                                                      | VARCHAR(20) UNIQUE NULL                                       | Assigned on approval (format to confirm, e.g. `MDAY12345` → our own prefix)                   |
| firm_name                                                 | VARCHAR(150)                                                  |                                                                                               |
| owner_name                                                | VARCHAR(120)                                                  |                                                                                               |
| mobile, alt_mobile, email                                 |                                                               |                                                                                               |
| gstin                                                     | VARCHAR(15) NULL UNIQUE                                       | Format-validated                                                                              |
| pan                                                       | VARCHAR(10) NULL                                              | Format-validated, masked in logs                                                              |
| address_line1/2, locality, city, district, state, pincode |                                                               |                                                                                               |
| latitude, longitude                                       | DECIMAL(9,6) NULL                                             |                                                                                               |
| status                                                    | ENUM(PENDING_APPROVAL, ACTIVE, INACTIVE, SUSPENDED, REJECTED) |                                                                                               |
| status_reason                                             | VARCHAR(255) NULL                                             |                                                                                               |
| primary_route_id                                          | FK NULL                                                       | Distributor-specific prices are DISTRIBUTOR-scope rows in `product_prices`, not a column here |
| approved_by, approved_at                                  |                                                               |                                                                                               |
| version, timestamps, deleted_at                           |                                                               |                                                                                               |

**distributor_routes** (distributor_id, route_id, assigned_by, assigned_at) PK(distributor_id, route_id)

**distributor_bank_accounts** (id, distributor_id, account_holder, account_number_enc VARBINARY(256), account_key_id VARCHAR(20), account_last4 CHAR(4), ifsc CHAR(11), bank_name, branch_name, is_primary, verification_status ENUM(PENDING, VERIFIED, REJECTED), verified_by, verified_at, remarks, timestamps)

**distributor_documents** (id, distributor_id, document_type_id, document_number_masked NULL, storage_key, original_name, mime_type, size_bytes, expiry_date NULL, status ENUM(PENDING, VERIFIED, REJECTED, EXPIRED, SUPERSEDED), verified_by, verified_at, remarks, uploaded_by, timestamps). A replacement upload marks the previous one SUPERSEDED, so history is kept.

**distributor_change_requests** (id, distributor_id, field_group ENUM(MOBILE, GSTIN, ADDRESS, …), old_value JSON, new_value JSON, status, reviewed_by, reviewed_at, remarks). Used for profile fields that need approval (Q-12).

**retailers**

| Column                                     | Type                                                                                                                           | Notes                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| id                                         | INT PK                                                                                                                         |                                         |
| distributor_id                             | FK                                                                                                                             | Tenant key. Every query filters on it.  |
| code                                       | VARCHAR(20) UNIQUE                                                                                                             | System-generated (A-09)                 |
| client_ref                                 | CHAR(36) NULL UNIQUE                                                                                                           | UUID from an offline-created record     |
| shop_name, owner_name                      | VARCHAR                                                                                                                        |                                         |
| mobile, alt_mobile                         | VARCHAR(15)                                                                                                                    |                                         |
| address, locality, city, pincode           |                                                                                                                                |                                         |
| route_id                                   | FK                                                                                                                             | Must be one of the distributor's routes |
| latitude, longitude                        | DECIMAL(9,6) NULL                                                                                                              | NULL means "location missing"           |
| location_accuracy_m                        | DECIMAL(7,2) NULL                                                                                                              |                                         |
| location_captured_at, location_captured_by |                                                                                                                                |                                         |
| status                                     | ENUM(ACTIVE, INACTIVE)                                                                                                         |                                         |
| status_reason                              | VARCHAR(255) NULL                                                                                                              |                                         |
| version, timestamps, deleted_at            |                                                                                                                                |                                         |
|                                            | INDEX(distributor_id, status), INDEX(distributor_id, route_id), INDEX(distributor_id, mobile), FULLTEXT(shop_name, owner_name) |                                         |

**retailer_assignments_history** (id, retailer_id, from_distributor_id, to_distributor_id, changed_by, reason, created_at)

### 3.5 Orders (D-02 bulk orders, D-03 one per slot)

**orders**

| Column                                                                | Type                                                                                                                                                                | Notes                                  |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| id                                                                    | BIGINT PK                                                                                                                                                           |                                        |
| order_number                                                          | VARCHAR(20) UNIQUE NULL                                                                                                                                             | Set on first submit (drafts have none) |
| distributor_id                                                        | FK                                                                                                                                                                  |                                        |
| route_id                                                              | FK                                                                                                                                                                  |                                        |
| delivery_cycle_id                                                     | FK                                                                                                                                                                  |                                        |
| delivery_date                                                         | DATE                                                                                                                                                                |                                        |
| status                                                                | ENUM(DRAFT, SUBMITTED, CONFIRMED, PROCESSING, DISPATCHED, DELIVERED, CANCELLED, REJECTED)                                                                           |                                        |
| slot_key                                                              | VARCHAR(60) **generated**, NULL                                                                                                                                     | `CONCAT(distributor_id,'               | ',delivery_date,' | ',delivery_cycle_id,' | ',route_id)` when status is not DRAFT, CANCELLED or REJECTED; otherwise NULL. A **UNIQUE** index enforces FR-ORD-08 (MySQL lets multiple NULLs coexist under a unique index, which is how we get the "partial unique" behaviour MySQL lacks). Created with raw SQL in the migration. |
| total_quantity                                                        | INT UNSIGNED                                                                                                                                                        |                                        |
| subtotal                                                              | DECIMAL(14,2)                                                                                                                                                       |                                        |
| tax_total                                                             | DECIMAL(14,2)                                                                                                                                                       | Informational (A-05)                   |
| grand_total                                                           | DECIMAL(14,2)                                                                                                                                                       |                                        |
| price_list_version                                                    | INT                                                                                                                                                                 | Version used for pricing               |
| source                                                                | ENUM(MOBILE, WEB, ADMIN)                                                                                                                                            |                                        |
| revision                                                              | INT default 0                                                                                                                                                       | Increments on modification             |
| version                                                               | INT                                                                                                                                                                 | Optimistic lock                        |
| submitted_at, confirmed_at, dispatched_at, delivered_at, cancelled_at | DATETIME NULL                                                                                                                                                       |                                        |
| cancel_reason, reject_reason, override_reason                         | VARCHAR(255) NULL                                                                                                                                                   |                                        |
| created_by, updated_by, timestamps                                    |                                                                                                                                                                     |                                        |
|                                                                       | INDEX(distributor_id, delivery_date, delivery_cycle_id), INDEX(status, delivery_date, delivery_cycle_id), INDEX(route_id, delivery_date, delivery_cycle_id, status) |                                        |

**order_items**

| Column                                                                | Type                         | Notes                               |
| --------------------------------------------------------------------- | ---------------------------- | ----------------------------------- |
| id                                                                    | BIGINT PK                    |                                     |
| order_id                                                              | FK                           |                                     |
| product_id                                                            | FK                           |                                     |
| sku_snapshot, name_en_snapshot, name_hi_snapshot, pack_label_snapshot |                              | Snapshots keep history stable       |
| quantity                                                              | INT UNSIGNED                 | > 0                                 |
| unit_price                                                            | DECIMAL(12,2)                | Server-resolved                     |
| tax_rate                                                              | DECIMAL(5,2)                 |                                     |
| line_total                                                            | DECIMAL(14,2)                | `ROUND(quantity × unit_price, 2)`   |
| product_price_id                                                      | FK                           | Traceability to the exact price row |
| delivered_quantity                                                    | INT NULL                     | (FR-ORD-19)                         |
|                                                                       | UNIQUE(order_id, product_id) |                                     |

**order_status_history** (id BIGINT, order_id, from_status NULL, to_status, revision, changed_by, actor_type ENUM(USER, SYSTEM), reason NULL, diff JSON NULL (line changes on modification), created_at)

**document_counters** (scope VARCHAR(20), period CHAR(6), last_value INT) PK(scope, period). Incremented with `SELECT … FOR UPDATE` inside the order transaction. Scopes: `ORD-AM`, `ORD-PM`, `CR`, `DIST`, `RET`.

> Orders carry no retailer (D-02). If retailer-wise orders arrive in a later phase, they become a separate `retailer_orders` table rather than a change to this one.

### 3.6 Crates (D-08 balances tracked; Q-33, Q-16 open)

The brief suggested `crate_returns` / `crate_return_items`. We generalise them to a **transaction plus items** model with a type column. All four movement types plus opening-balance adjustments are used in release 1, and balances are an aggregate over one table.

**crate_transactions**

| Column                                         | Type                                                                         | Notes                                                                        |
| ---------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| id                                             | BIGINT PK                                                                    |                                                                              |
| txn_number                                     | VARCHAR(20) UNIQUE                                                           | `CR251101-000045` (returns), `CI…` (issues), `CA…` (adjustments)             |
| client_ref                                     | CHAR(36) NULL UNIQUE                                                         | Offline idempotency                                                          |
| distributor_id                                 | FK                                                                           | Tenant                                                                       |
| retailer_id                                    | FK NULL                                                                      | Party (NULL for distributor ↔ dairy movements)                               |
| order_id                                       | FK NULL                                                                      | Set for DAIRY_ISSUE recorded at dispatch                                     |
| txn_type                                       | ENUM(RETAILER_RETURN, RETAILER_ISSUE, DAIRY_RETURN, DAIRY_ISSUE, ADJUSTMENT) | All used in R1. ADJUSTMENT carries a signed quantity and a mandatory reason. |
| txn_date                                       | DATE                                                                         |                                                                              |
| status                                         | ENUM(SUBMITTED, VERIFIED, REJECTED, CANCELLED)                               |                                                                              |
| notes                                          | VARCHAR(500) NULL                                                            |                                                                              |
| verified_by, verified_at, verification_remarks |                                                                              |                                                                              |
| created_by, timestamps                         |                                                                              |                                                                              |
|                                                | INDEX(distributor_id, txn_date), INDEX(retailer_id, txn_date), INDEX(status) |                                                                              |

**crate_transaction_items** (id BIGINT, crate_transaction_id, crate_type_id, quantity INT, verified_quantity INT NULL). UNIQUE(crate_transaction_id, crate_type_id)

**crate_balances** (party_type ENUM(RETAILER, DISTRIBUTOR), party_id, crate_type_id, balance INT, last_txn_id, updated_at). PK(party_type, party_id, crate_type_id). A summary table updated **in the same database transaction** as each crate transaction (row-locked), so balance screens and reports are a single indexed read.

- Retailer balance = Σ RETAILER_ISSUE − Σ RETAILER_RETURN ± ADJUSTMENT.
- Distributor balance (crates held from the dairy) = Σ DAIRY_ISSUE − Σ DAIRY_RETURN ± ADJUSTMENT.
- Only non-cancelled, non-rejected transactions count, using `verified_quantity` where present.
- A nightly job recomputes every balance from the ledger and raises an alert on any mismatch, so the summary can never drift silently.

### 3.7 Notifications, audit, infrastructure

**notifications** (id BIGINT, user_id, type VARCHAR(50), title_en, title_hi, body_en, body_hi, entity_type NULL, entity_id NULL, data JSON, read_at NULL, created_at). INDEX(user_id, read_at, created_at)

**announcements** (id, title_en/hi, body_en/hi, target JSON {all|routeIds|distributorIds}, published_at, created_by)

**audit_logs** (id BIGINT, actor_user_id NULL, actor_type ENUM(USER, SYSTEM), action VARCHAR(60), entity_type VARCHAR(40), entity_id VARCHAR(40), before JSON NULL, after JSON NULL, ip VARBINARY(16), user_agent VARCHAR(255), request_id CHAR(26), created_at). INDEX(entity_type, entity_id), INDEX(actor_user_id, created_at), INDEX(created_at). **Append-only:** the application's DB user has no UPDATE or DELETE grant on this table.

**idempotency_keys** (id BIGINT, user_id, idem_key CHAR(36), method, path, request_hash CHAR(64), response_status SMALLINT, response_body JSON, created_at, expires_at). UNIQUE(user_id, idem_key). Purged after 72 h.

**outbox_events** (id BIGINT, event_type, aggregate_type, aggregate_id, payload JSON, status ENUM(PENDING, PROCESSED, FAILED), attempts, available_at, processed_at, created_at). INDEX(status, available_at)

**export_jobs** (id, requested_by, report_code, params JSON, format ENUM(XLSX, PDF), status, storage_key NULL, row_count, error NULL, expires_at, timestamps)

## 4. Key relationships and integrity rules

1. `retailers.route_id` must be in `distributor_routes` for that retailer's distributor. Enforced in the service, because a composite FK would lock route reassignment.
2. `orders.route_id` must likewise be assigned to the distributor at submission time.
3. An order cannot reference a product that is inactive at submission time. Historical orders keep their snapshots even if the product is later deleted, because products are only soft-deleted.
4. Deleting (soft) a category, route or crate type is blocked while active children reference it.
5. All FKs use `ON DELETE RESTRICT`. Nothing cascades except pure join tables (`user_roles`, `role_permissions`).

## 5. Index strategy (hot paths)

| Query                                                 | Index                                                                                                |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Distributor dashboard: my orders for a date and cycle | `orders(distributor_id, delivery_date, delivery_cycle_id)`                                           |
| Admin order list by date, cycle and status            | `orders(status, delivery_date, delivery_cycle_id)`                                                   |
| Demand sheet by route                                 | `orders(route_id, delivery_date, delivery_cycle_id, status)` + `order_items(order_id)`               |
| Price resolution                                      | `product_prices(product_id, scope, scope_ref_id, effective_from)`                                    |
| Retailer search                                       | `retailers(distributor_id, status)` + FULLTEXT on names. A code or mobile search uses its own index. |
| Unread notifications                                  | `notifications(user_id, read_at, created_at)`                                                        |
| Delta sync                                            | `updated_at` index on each master table synced to mobile                                             |

## 6. Migration strategy

- Prisma Migrate. One migration per logical change, committed with the code that uses it. Generated SQL is reviewed in the PR.
- Features Prisma does not model (the generated `slot_key`, FULLTEXT index, the audit-log grants) are added as hand-written SQL inside the migration folder and documented in the migration.
- **Expand and contract** for breaking changes: add the new column, backfill, switch the code, then drop the old column in a later release.
- `prisma migrate deploy` is a separate pipeline step with a pre-migration backup in production.
- Never edit an applied migration. Fixes go in new migrations.

## 7. Seed data

`pnpm db:seed` (idempotent upserts):

- **System:** permissions, the 5 system roles and their mappings, a Super Admin from environment variables, app settings defaults, document types.
- **Masters (demo):** AM/PM cycles with placeholder cutoffs, 3 routes (`AYD-01`, `LKO-01`, `LKO-02`), UoM, 2 crate types (Blue, Red), the 5 categories from the PDF.
- **Catalogue (demo):** about 15 products modelled on the PDF (Full Cream Milk 1 L ₹54, Toned Milk 1 L ₹48, Double Toned Milk 1 L ₹44, Curd Pouch 500 g ₹30, Lassi Sweet 200 ml ₹20, Paneer 200 g, and so on) with Hindi names and BASE prices.
- **Parties (demo):** 3 distributors (one per status), 50 retailers (some missing a location), and 60 days of orders and crate returns, for dashboards and reports.
- The demo seed is **refused in production** (environment guard). Production gets only the system seed plus imported real masters (Q-21).

## 8. As built (milestone 3.1, 1 Dec 2026)

`apps/api/prisma/schema.prisma` (Prisma 7.10, MySQL 8.0 through the MariaDB driver adapter), first migration `prisma/migrations/*_init`, seed `prisma/seed.ts`. 49 tables.

**Added since the design above** (built in Phase 2 and decided with the business):

| Area                                 | Tables / columns                                                                                                                                                                                                             |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Goods received and stock (DEC-059)   | `grns` (the paper GRN book: transporter, vehicle, crates totals, empty crates sent, post/cancel), `grn_lines` (received and returned lines, hand-written items with no product), `stock_adjustments` (signed pieces, reason) |
| Accounts (DEC-043, DEC-060, DEC-061) | `payments`, `payment_intents` (UPI requests with the balance breakdown and credit used), `credit_applications` ("Use my credit"); `distributors.opening_balance` / `opening_balance_date` for go-live (Q-39)                 |
| Order windows (DEC-057)              | `order_window_extensions` (kept open for one distributor until a time; closed again)                                                                                                                                         |
| Orders                               | `order_items.dispatched_quantity` (DEC-048), acceptance on `orders` (`accepted_at`, `accepted_by`, `accepted_by_staff`, `acceptance_reason`, D-14), `order_status_history.event` and `actor_name`                            |
| Pricing                              | `product_prices.retail_price` (DEC-044) and `purchase_price` (staff only); `products.litres_per_crate` (DEC-046)                                                                                                             |
| Access                               | `users.page_access` (DEC-063 sidebar pages, JSON; NULL follows the roles), `users.two_factor_enabled`                                                                                                                        |
| Others                               | `retailer_reassignments` (named so), `announcements.target_kind` / `target_ids` / `recipient_count`, `audit_logs.actor_name`, `outbox_events.last_error`                                                                     |

**Deviations from §1–§7, with the reason:**

- **Keys are `INT UNSIGNED` everywhere**, not `BIGINT` on the high-volume tables: Prisma returns BIGINT as a JavaScript `bigint`, which JSON and the contracts' numeric ids do not carry. `INT UNSIGNED` allows 4.29 billion rows per table, far beyond this business's volume.
- **`delivery_cycles.cutoff_time` is `CHAR(5)` "HH:MM"** (checked by a CHECK constraint) rather than `TIME`, and **`active_weekdays` is a JSON array** (0 = Sunday), as the contracts carry them.
- **Tables are created with `utf8mb4_0900_ai_ci`** as §1 says; the migration overrides Prisma's default (`utf8mb4_unicode_ci`).
- **The slot key** is a STORED generated column with a unique index, as designed. MySQL then requires its base columns' foreign keys (distributor, route, cycle) to use `ON UPDATE RESTRICT`.
- **The audit log's append-only triggers** need administrator rights while binary logging is on, so they are not in the migration: an administrator runs `apps/api/prisma/sql/audit-append-only.sql` once per database.
- **CHECK constraints** added: order quantity > 0; payment, request and credit amounts > 0; stock adjustment ≠ 0; cutoff time format.
- **Bank account numbers** are encrypted with AES-256-GCM (`DATA_ENCRYPTION_KEY`, key id `k1`; ADR-11), stored as IV + tag + ciphertext with the last four digits in clear.

**Running it** (`apps/api`): `pnpm db:migrate` (develop), `pnpm db:deploy` (servers), `pnpm db:seed` (`--system-only`, `--with-history`), `pnpm db:studio`. The application connects as the `dms` user, never root. The demo seed uses the same records as the web demo and, like it, starts with no orders; `--with-history` adds 30 days of orders, payments and crate movements.

### dispatch_slips (DEC-071)

One vehicle's share of one distributor's order, printed as the dispatch slip and shown to the distributor. An order can go out on several vehicles.

| Column                                                           | Type                                           | Notes                                                                                             |
| ---------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| id                                                               | INT UNSIGNED PK                                |                                                                                                   |
| slip_number                                                      | VARCHAR(20) UNIQUE                             | DS/26-27/0001, by financial year (document_counters scope DS)                                     |
| order_id                                                         | INT UNSIGNED FK orders                         |                                                                                                   |
| transporter_name                                                 | VARCHAR(120)                                   |                                                                                                   |
| vehicle_no                                                       | VARCHAR(20)                                    | normalised, e.g. UP32MN1280                                                                       |
| status                                                           | ENUM(ISSUED, CANCELLED)                        |                                                                                                   |
| cancel_reason, cancelled_at, cancelled_by                        | VARCHAR(255), DATETIME(3), VARCHAR(120) NULL   |                                                                                                   |
| created_by, created_by_name, created_at                          | INT NULL FK users, VARCHAR(120), DATETIME(3)   | the dispatcher signs the slip                                                                     |
| driver_signature, driver_signed_at                               | TEXT NULL, DATETIME(3) NULL                    | DEC-072: the driver's signature as SVG path data (600 x 200 box), taken on the dispatcher's phone |
| dispatcher_signature, dispatcher_signed_at, dispatcher_signed_by | TEXT NULL, DATETIME(3) NULL, VARCHAR(120) NULL | DEC-073: the dispatcher's own signature and who signed                                            |

### dispatch_slip_items (DEC-071)

| Column        | Type                           | Notes                                                                |
| ------------- | ------------------------------ | -------------------------------------------------------------------- |
| id            | INT UNSIGNED PK                |                                                                      |
| slip_id       | INT UNSIGNED FK dispatch_slips | unique with order_item_id                                            |
| order_item_id | INT UNSIGNED FK order_items    |                                                                      |
| quantity      | INT UNSIGNED                   | pieces on this vehicle; the slips in force never exceed what is sent |

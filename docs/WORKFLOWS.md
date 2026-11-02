# Workflows and User Journeys

The diagrams use Mermaid, which renders on GitHub and in most Markdown viewers.

## 1. Use-case diagram

```mermaid
flowchart LR
  D([Distributor])
  DS([Distributor Staff*])
  OP([Operations Staff])
  AD([Administrator])
  SA([Super Admin])
  RP([Reporting User])
  SYS([Scheduler])

  subgraph DMS
    UC1[Register / Log in by OTP]
    UC2[Browse catalogue and build cart]
    UC3[Place / modify / cancel order]
    UC4[Track orders]
    UC5[Manage retailers]
    UC6[Record crate return]
    UC7[Manage profile, bank, documents]
    UC8[View reports and export]
    UC9[Approve distributors]
    UC10[Manage products, prices, masters]
    UC11[Confirm / reject / fulfil orders]
    UC12[Verify crate returns]
    UC13[Manage users, roles, settings]
    UC14[Auto-confirm at cutoff, reminders]
  end

  D --- UC1 & UC2 & UC3 & UC4 & UC5 & UC6 & UC7 & UC8
  DS --- UC2 & UC3 & UC5 & UC6
  OP --- UC11 & UC12 & UC8
  AD --- UC9 & UC10 & UC11 & UC8 & UC5
  SA --- UC13 & UC10
  RP --- UC8
  SYS --- UC14
```

## 2. User journeys

### J1: First-time distributor (registration through to first order)

1. Install the app. The splash screen appears, then **language choice** (English or हिन्दी).
2. The login screen shows **Register Here**. The user enters their mobile number, receives an OTP and verifies it.
3. Registration form (3 steps: Business → Address & route → Documents). Submit.
4. A "Your application is under review" screen appears. Push or SMS notification on the decision.
5. After approval, log in by OTP. The app prompts the user to set a 4-digit PIN and enable biometrics (Q-05).
6. On the dashboard the next AM cycle shows "Not placed. Cutoff in 5 h 20 m." Tapping **New Order** opens the catalogue.
7. Add quantities, review the cart, choose cycle, date and route, and confirm. The confirmation screen shows the order number.

### J2: Daily ordering by a returning distributor (the most frequent journey)

1. Open the app and unlock with PIN or biometrics. The dashboard shows both cycles.
2. **Repeat last AM order**: the cart is prefilled. Adjust two quantities.
3. Review and confirm. That is about 4 taps and 20 seconds for a regular order, which is the design target.
4. Later the same day, before cutoff, a quantity is changed through Order detail → Modify.
5. At cutoff a push notification says "AM order confirmed".

### J3: Recording a crate return at a shop (often poor network)

1. Return Crate (quick action) → select the retailer (searchable, recent ones first) → the date defaults to today.
2. Add Blue × 4 and Red × 2, then Submit. The device is offline, so the return is saved as "Pending sync".
3. Connectivity returns, the return syncs automatically and gets its CR number, and the history tab updates.

### J4: Operations at cutoff

1. The Ops user opens Orders → filters by tomorrow / AM / their route.
2. At cutoff the auto-confirm job confirms all submitted orders. Ops reviews the exceptions (unusually large quantities are flagged against the 30-day average) and rejects one with a reason.
3. Prints the consolidated demand sheet per route, marks the route PROCESSING and then DISPATCHED.
4. The next morning, marks DELIVERED (in bulk per route) and records any short supply (Q-29).

### J5: Admin onboarding a distributor (assisted)

Admin → Distributors → New → enter details and upload documents → assign code, routes and price scope → Activate → the distributor receives an SMS with the app link.

### J6: Price change

Admin → Prices → Upload Excel with an effective date and time → preview of the differences (old, new, % change) → Commit. The price-list version is incremented, caches are invalidated, and distributors are notified at the effective time.

## 3. Business workflows

### 3.1 Distributor registration and approval

```mermaid
stateDiagram-v2
  [*] --> PENDING_APPROVAL: Self-registration submitted
  [*] --> ACTIVE: Created by admin
  PENDING_APPROVAL --> ACTIVE: Admin approves (code, routes, price scope assigned)
  PENDING_APPROVAL --> REJECTED: Admin rejects with reason
  REJECTED --> PENDING_APPROVAL: Applicant resubmits
  ACTIVE --> INACTIVE: Admin deactivates
  ACTIVE --> SUSPENDED: Admin suspends (reason)
  SUSPENDED --> ACTIVE: Admin reinstates
  INACTIVE --> ACTIVE: Admin reactivates
```

- Only `ACTIVE` distributors can log in to the ordering features. A `PENDING_APPROVAL` or `REJECTED` applicant can log in only to see and edit their application.
- Deactivation or suspension revokes sessions. Existing SUBMITTED orders are cancelled with the reason "Distributor suspended", after confirmation in the admin UI.

### 3.2 Order placement (sequence)

```mermaid
sequenceDiagram
  autonumber
  participant App as Mobile/Web
  participant API
  participant DB as MySQL
  participant Q as BullMQ
  App->>API: GET /orders/slots (cycles, allowed dates, routes)
  App->>API: GET /catalogue (prices for my scope, priceListVersion=42)
  Note over App: User builds cart locally
  App->>API: POST /orders (Idempotency-Key: uuid, lines, cycle, date, route, priceListVersion=42)
  API->>API: authenticate, permission orders.create
  API->>DB: idempotency key exists? → return stored response
  API->>DB: BEGIN
  API->>DB: validate distributor ACTIVE, route assigned, cutoff not passed
  API->>DB: resolve prices (distributor > route > base) for each product
  alt priceListVersion stale and prices differ
    API-->>App: 409 PRICE_CHANGED (new prices)
  end
  API->>DB: check slot free (unique index), next order number
  API->>DB: insert order, items (price snapshot), status history, audit, outbox event
  API->>DB: store idempotency response
  API->>DB: COMMIT
  API->>Q: enqueue notification "order submitted"
  API-->>App: 201 order
```

### 3.3 Crate return

```mermaid
flowchart TD
  A[Distributor: New Return] --> B{Online?}
  B -- yes --> C[POST /crates/returns with Idempotency-Key]
  B -- no --> D[Save to local outbox<br/>status: Pending sync]
  D -->|connectivity restored| C
  C --> E{Valid? retailer active,<br/>date within limit,<br/>crate types active}
  E -- no --> F[Return 422, show reason,<br/>keep the draft for correction]
  E -- yes --> G[Transaction SUBMITTED<br/>ledger entry +qty for retailer]
  G --> H{Verification enabled? Q-16}
  H -- no --> I[Done]
  H -- yes --> J[Ops verifies / corrects / rejects]
  J -->|Verified| K[VERIFIED, ledger final]
  J -->|Corrected| L[VERIFIED, adjustment ledger entry<br/>with reason]
  J -->|Rejected| M[REJECTED, reversing ledger entry]
```

## 4. Order lifecycle

```mermaid
stateDiagram-v2
  [*] --> DRAFT: Save cart (optional)
  [*] --> SUBMITTED: Submit before cutoff
  DRAFT --> SUBMITTED: Submit before cutoff
  DRAFT --> [*]: Deleted by owner / expired
  SUBMITTED --> SUBMITTED: Modify lines before cutoff (revision++)
  SUBMITTED --> CANCELLED: Distributor before cutoff / Admin
  SUBMITTED --> CONFIRMED: Auto at cutoff / Ops early confirm
  SUBMITTED --> REJECTED: Ops/Admin with reason
  CONFIRMED --> PROCESSING: Ops
  CONFIRMED --> REJECTED: Ops/Admin with reason
  CONFIRMED --> CANCELLED: Admin with reason
  PROCESSING --> DISPATCHED: Ops
  PROCESSING --> CANCELLED: Admin with reason (exceptional)
  DISPATCHED --> DELIVERED: Ops / distributor acknowledgement (Q-19)
  DELIVERED --> [*]
  CANCELLED --> [*]
  REJECTED --> [*]
```

### Transition rules

| From → To                      | Who                                               | Conditions                                                      | Side effects                                                        |
| ------------------------------ | ------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------- |
| — → DRAFT                      | Distributor                                       | Distributor active                                              | No demand impact                                                    |
| DRAFT/— → SUBMITTED            | Distributor, staff with `orders.override`         | Before cutoff (or override with reason); slot free; lines valid | Order number, notification                                          |
| SUBMITTED → SUBMITTED (modify) | Distributor                                       | Before cutoff; `version` matches                                | Revision diff in history and audit                                  |
| SUBMITTED → CANCELLED          | Distributor (before cutoff), Admin (any time)     | Reason required for admin                                       | Slot freed, notification                                            |
| SUBMITTED → CONFIRMED          | Scheduler at cutoff; Ops (`orders.confirm`) early | —                                                               | Locks the order for the distributor; outbox event `order.confirmed` |
| SUBMITTED/CONFIRMED → REJECTED | Ops/Admin (`orders.reject`)                       | Reason required; not yet PROCESSING                             | Slot freed, notification                                            |
| CONFIRMED → CANCELLED          | Admin                                             | Reason required                                                 | Notification                                                        |
| CONFIRMED → PROCESSING         | Ops (`orders.fulfil`)                             | —                                                               | Bulk allowed per route                                              |
| PROCESSING → DISPATCHED        | Ops                                               | —                                                               | Notification                                                        |
| PROCESSING → CANCELLED         | Admin                                             | Reason required, exceptional                                    | Notification                                                        |
| DISPATCHED → DELIVERED         | Ops, or distributor acknowledgement               | Optional delivered quantities (Q-29)                            | Notification                                                        |

**Every transition not listed is rejected** with `INVALID_STATUS_TRANSITION`. The transition table lives in one place (`packages/domain/order-state.ts`), shared by the API (enforcement) and the clients (deciding which buttons to show), so there is one source of truth. Every transition writes `order_status_history` in the same database transaction.

**Cutoff definition:** each delivery cycle has `cutoff_time` and `cutoff_day_offset`. For example, AM delivery on date D has its cutoff at D−1 14:00, and PM delivery on date D at D 08:00. **The actual values are needed** (Q-06). All comparisons happen on the server in Asia/Kolkata.

## 5. Offline synchronisation workflow

```mermaid
sequenceDiagram
  participant UI
  participant Outbox as SQLite outbox
  participant Sync as Sync worker (app)
  participant API
  UI->>Outbox: enqueue {id: uuid, type, payload, createdAt}
  Note over UI: Shows "Pending sync (1)"
  Sync->>Sync: triggered by connectivity change, app foreground, or a 60 s timer
  loop each item in FIFO order per entity type
    Sync->>API: request with Idempotency-Key = item.id
    alt 2xx
      API-->>Sync: authoritative record
      Sync->>Outbox: mark done, update local cache
    else 409/422 business rejection
      API-->>Sync: error code
      Sync->>Outbox: mark FAILED (needs user action), notify user
    else network / 5xx
      Sync->>Outbox: attempts++, nextAttemptAt = backoff
    end
  end
```

Rules:

- Items are processed in order. An item that depends on another (for example a crate return for a retailer created offline) waits until that item succeeds. The local temporary retailer id is replaced by the server id after it syncs.
- Business rejections are **never auto-retried**. They wait for the user in the sync centre.
- Masters sync by delta (`updatedSince`), and catalogue prices replace the cached set atomically along with their `priceListVersion`.

## 6. Notification flow

Domain events (order submitted, status changed, registration decided, document verified, crate verified) are written to an `outbox_events` table in the same transaction as the change. A BullMQ worker reads them, creates `notifications` rows in the recipient's language, and sends Expo push messages in batches, handling invalid-token receipts by deactivating those tokens. The same outbox will later feed the ERP integration (SRS §11).

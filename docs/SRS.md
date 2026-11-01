# Software Requirements Specification

## Distributor Management System (DMS): Web, Mobile and API

|                 |                                                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Document        | SRS v0.1, **draft for review**                                                                                                                |
| Date            | 13 Nov 2026                                                                                                                                   |
| Status          | v0.2: the blocking business questions were answered on 13 Nov 2026 (decisions D-01 to D-08 in OPEN_QUESTIONS.md). Waiting for final approval. |
| Reference input | `docs/reference/reference-app-interface.pdf` (2 pages, 8 mobile screens)                                                                      |

### Document map

This file is the master specification. Detailed material lives in companion documents so each one can be maintained on its own:

| Document                                         | Contents                                                                                                      |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| [REQUIREMENTS.md](REQUIREMENTS.md)               | Numbered functional and non-functional requirements, acceptance criteria, test scenarios                      |
| [USER_ROLES.md](USER_ROLES.md)                   | Roles, permission catalogue, user-role matrix, data-scope rules                                               |
| [WORKFLOWS.md](WORKFLOWS.md)                     | User journeys, business workflows, order lifecycle, crate workflow, sync workflow, use-case diagram           |
| [ARCHITECTURE.md](ARCHITECTURE.md)               | System architecture, tech decisions, security, offline design, i18n strategy, mobile navigation, environments |
| [DATABASE_DESIGN.md](DATABASE_DESIGN.md)         | ER diagram, data dictionary, relationships, indexes, migration and seed strategy                              |
| [API_SPECIFICATION.md](API_SPECIFICATION.md)     | REST conventions, response envelope, error codes, endpoint outline                                            |
| [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)             | Colour tokens (contrast-checked), typography, spacing, components, motion                                     |
| [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) | Phases, milestones, exit criteria                                                                             |
| [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md)           | Numbered business questions, each with a proposed default                                                     |
| [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md)   | Completed / ongoing / blocked / pending tracker                                                               |

Requirement IDs (`FR-ORD-07`, `NFR-SEC-03` and so on) are defined in REQUIREMENTS.md. Assumptions are tagged `A-nn` and questions `Q-nn` across all documents.

---

## 1. Project overview

The DMS is a central platform through which a dairy's **distributors** place daily AM/PM orders, manage the retailers they supply, track returnable crates, and see their order history and reports. The dairy's **head-office and operations staff** use a web administration panel to manage distributors, products, prices, routes and masters, and to confirm, track and report on orders.

It has four deliverables that share one backend and one set of business rules:

1. **Web application**: an administration panel for dairy staff plus a distributor portal.
2. **Mobile application** (Android and iOS, Expo/React Native), aimed mainly at distributors.
3. **REST API** (Node.js, Express, TypeScript).
4. **MySQL 8 database** (managed through Prisma).

The reference PDF shows a Mother Dairy-branded distributor app. It is a **functional and visual reference only**. The system is built for **Shwetdhara** (D-01) and uses Shwetdhara's name and brand. Logo files and brand colours are still to be supplied. No Mother Dairy assets are used.

## 2. Business objectives

| #    | Objective                                                                                           | How we will measure it                                      |
| ---- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| BO-1 | Replace phone, WhatsApp and paper ordering with a single digital channel for daily AM/PM orders     | Share of orders placed through the DMS                      |
| BO-2 | Stop orders arriving after the cutoff and stop order-entry errors                                   | Orders rejected or corrected after submission               |
| BO-3 | Give the dairy a live, consolidated view of next-cycle demand by route and product                  | Time from cutoff to a consolidated dispatch plan            |
| BO-4 | Track the returnable crates held by retailers and distributors                                      | Crate shortfall, and reconciliation effort                  |
| BO-5 | Maintain a clean master of distributors and retailers, including KYC, bank details and geo-location | Records with complete KYC and location data                 |
| BO-6 | Serve distributors in Hindi and English, including on poor networks                                 | Adoption, and the number of failed or duplicate submissions |

## 3. Project scope

### 3.1 In scope (release 1)

- Authentication by mobile number and OTP (distributors) and by password with optional OTP (staff). Distributor self-registration with an approval workflow.
- Distributor dashboard, product catalogue, cart, order placement for AM/PM cycles, order history, tracking, and modification or cancellation before the cutoff.
- Retailer management by distributors (list, add, edit, activate/deactivate, call, capture geo-location).
- Returnable crate tracking: issues and returns between dairy, distributor and retailer, recorded in a crate ledger, with **live crate balances** per retailer and per distributor (D-08).
- Distributor profile: personal details, bank details, documents, PIN/password, help and support, about, logout.
- Admin panel: dashboards; management of distributors, retailers, products, prices and orders; masters; reports with Excel/PDF export; users, roles and permissions; settings; audit logs.
- Notifications: in-app and push (Expo). SMS is used for OTP only.
- English and Hindi in every client.
- An offline-tolerant mobile app: cached masters, local drafts, and a queue for crate returns and order submissions protected by idempotency keys.
- Development, QA/staging and production environments, Docker, CI, and test suites.

### 3.2 Out of scope for release 1 (candidates for later; see §21)

Online payments and payment gateways, invoicing and GST e-invoicing, credit-limit enforcement, ERP/SAP integration (an integration boundary is designed in, see §11), the retailer-facing app, salesman/beat-plan tracking, live GPS vehicle tracking, WhatsApp channels, and returns of damaged or expired product.

> Several of these can move into scope depending on answers in OPEN_QUESTIONS.md, especially payments and credit (Q-14) and ERP integration (Q-20).

> **Update 21 Nov 2026 (D-10, D-11):** a distributor account is now in scope: bills for delivered orders at the ordered value, credits for short supply, payments recorded by staff, and the outstanding balance (API_SPECIFICATION.md, Accounts). Online payment collection, invoicing and credit-limit enforcement stay out of scope.

## 4. PDF screen-by-screen analysis

The PDF holds 8 mobile screens over 2 pages. Each screen is analysed for what it shows, the requirement it implies, and the gaps or inconsistencies it contains.

### S1: Splash screen

- **Shows:** the brand logo, "Distributor App", a delivery-truck icon, the tagline "happy food happy people", and a pastoral milk-splash illustration.
- **Implies:** a branded launch screen.
- **Our design:** a native splash (Expo SplashScreen) that holds only while the session is restored and cached masters load (target under 1.5 s cold start on a mid-range Android device). No artificial delay.
- **Gap:** the brand identity is to be confirmed (Q-01).

### S2: Distributor login

- **Shows:** back arrow, logo, "Distributor Login", a Mobile Number field, a **SEND OTP** button, and "New Distributor? **Register Here**".
- **Implies:** passwordless login by mobile number and OTP, and self-registration.
- **Not shown, so we must define it:** the OTP entry screen, resend timer, attempt limits, behaviour for an unregistered number, the registration form, a language selector on first launch, and a PIN or biometric quick unlock (the profile screen's "Change Password" suggests a secret of some kind exists; see Q-05).
- **Inconsistency:** a back arrow on the root login screen has nowhere to go. We drop it.

### S3: Dashboard

- **Header:** logo, "Distributor App", tagline, a notification bell with an unread dot, and a location-pin icon.
- **Welcome card:** "Welcome back, **Akanksha General Store**, Retailer ID: 1".
- **Alert banner:** "1 Retailer location is missing. Please update to continue smooth operations."
- **Today's Orders card** (dated 01 Sep 2025): AM **0/1** Orders and PM **0/1** Orders.
- **Order Status:** PENDING (AM 0 | PM 0) and SUBMITTED (AM 0 | PM 0).
- **Quick Actions:** Product, Retailer, Profile, Return Crate.
- **Bottom navigation:** Dashboard, Orders, Retailers, Reports, More.
- **Inconsistencies and gaps:**
  - The welcome card names a **retailer** ("Akanksha General Store", "Retailer ID") in a distributor app, while the profile screen names a **distributor** (Govind Kumar, MDAY12345). We assume the dashboard is a mock-up error and show the distributor's name, code and route (A-01). If distributors actually order on behalf of individual retailers, the order model changes (Q-02).
  - The meaning of "0/1" is undefined. We read it as _orders submitted / orders expected_ for the cycle, with one order expected per distributor per cycle per delivery date (A-02, Q-03).
  - What "PENDING" means is unclear. See §9 and Q-04.
  - "Retailer location is missing" implies that retailers carry GPS coordinates and that missing ones are a data-quality warning. Whether missing locations should _block_ anything ("continue smooth operations") is unclear (Q-11).
  - The purpose of the header location-pin icon is unknown. We assume it opens the distributor's route or depot information (A-03).
  - The bottom-nav fourth tab is **Reports** here but **Products** on S7 and S8. We resolve this in the navigation design (ARCHITECTURE.md §8).

### S4: Profile

- **Shows:** avatar, "Govind Kumar", "Distributor ID: MDAY12345", "Ayodhya - 01"; menu items My Profile, Bank Details, Documents, Change Password, Help & Support, About Us, Logout.
- **Implies:** a distributor code format (`MDAY` + 5 digits), a distributor linked to a location or route ("Ayodhya - 01"), and stored bank details and documents.
- **Gaps:** who may edit what (Q-12), the list of required document types (Q-13), and whether bank details are used for payments or refunds (Q-14). "Ayodhya - 01" is a **route**, and a distributor can serve several routes (Q-08, answered).

### S5: Product catalogue

- **Shows:** cart icon with a badge (4), "Search Products", category chips (All, Milk, Curd, Lassi, Paneer, Other), and product rows with image, name, pack (1 L Pouch, 500 g, 200 ml), price (₹54.00 and others) and a −/qty/+ stepper. Footer: "VIEW CART (4) Total: ₹3,340.00".
- **Implies:** category filtering, search, inline quantity entry from the list, and a live cart total.
- **Inconsistencies:**
  - The visible quantities add up to ₹2,850 (5 lines), but the footer says 4 items and ₹3,340.00. The cart total must always be derived from cart lines (FR-CAT-08), and the server recomputes it (FR-ORD-05).
  - Distributors order in large quantities (20, 15, …), so a stepper of ±1 is slow. We add direct numeric entry, and pack or crate multiples where configured (FR-CAT-06, Q-09).
- **Gaps:** whether a price is the distributor price, MRP or both, and whether it includes GST (Q-07); stock or availability behaviour (Q-10); minimum and multiple order quantities (Q-09).

### S6: My Order (cart and checkout)

- **Shows:** "My Order (4)", a delete (trash) icon, lines (Full Cream Milk 1 L, ₹54.00, Qty 20, ₹1,080.00 …), Total Quantity 65, Order Value ₹2,410.00, a Delivery Date selector (26 Aug 2024), a Delivery Route selector (Ayodhya - 01), and **CONFIRM ORDER**.
- **Implies:** a review step before submission, a choice of delivery date and route, and clearing the whole cart.
- **Inconsistencies and gaps:**
  - **There is no AM/PM selector**, yet the dashboard is organised by AM/PM. We add a mandatory cycle selector (FR-ORD-03).
  - The delivery date shown (26 Aug 2024) predates the other screens (2025). Allowed delivery dates must come from server rules (cutoff and look-ahead window, Q-06).
  - The line arithmetic here _is_ correct (₹2,410.00 and 65 units), which confirms simple price × quantity with no visible tax or discount line (Q-07).
  - There is no per-line remove control, so we add swipe-to-remove or a remove button.
  - Pressing CONFIRM ORDER has no visible outcome. We define a confirmation screen with the order number (FR-ORD-09).

### S7: Return crate

- **Shows:** tabs New Return and History; Select Retailer ("Akanksha General Store (R001)"); Date (01 Sep 2025); "Add Crate" with a Blue Crate image and a qty stepper (2); optional Notes; **Submit Return**; and a header icon (probably a report or history shortcut).
- **Implies:** a distributor records crates that a **retailer** returns to them, by crate type and quantity, with a retailer code format `R` + 3 digits.
- **Gaps:**
  - Only one crate type is visible. We support several crate types in one return (FR-CRT-03).
  - It is unclear whether crates also flow between the distributor and the dairy (issue with delivery, return to the dairy), and how balances are computed. This is critical for BO-4 (Q-15).
  - The return statuses and who verifies a return are undefined (Q-16).

### S8: Retailers

- **Shows:** search icon, add (+) icon, "Search retailer by name or ID", a filter icon, stats (Total Retailers 48, Active 42, Inactive 6), and a list of retailers (name, ID R001–R006, locality and city in Lucknow), each with call and detail actions.
- **Implies:** distributors may add retailers, retailers have active/inactive status, and tapping call dials the retailer.
- **Inconsistencies and gaps:** the header search icon duplicates the search bar (we keep only the bar). The filter criteria are not shown; we propose status, route and "location missing" (FR-RET-03). The retailers are in Lucknow while the distributor's route is "Ayodhya - 01", which is possible but worth confirming (Q-08).

### 4.9 Cross-cutting observations

- Every screen uses a blue header and a white body. Our design system keeps that freshness, softens the header, and fixes text contrast (DESIGN_SYSTEM.md).
- There are no empty, loading, error or offline states. All of them are specified (NFR-UX-03).
- There is no Hindi text in the PDF, but bilingual support is mandatory (§15).
- There are no Orders-tab, Reports-tab, notifications, OTP or registration screens. These are designed from scratch (REQUIREMENTS.md).

## 5. Functional requirements (summary)

The full numbered list is in [REQUIREMENTS.md](REQUIREMENTS.md). Modules:

| Code | Module                                                                        | Clients                      |
| ---- | ----------------------------------------------------------------------------- | ---------------------------- |
| AUTH | Authentication, registration, sessions, devices                               | Web, Mobile                  |
| DASH | Distributor dashboard and admin dashboard                                     | Web, Mobile                  |
| CAT  | Product catalogue and cart                                                    | Web, Mobile                  |
| ORD  | Order management and lifecycle                                                | Web, Mobile, Admin           |
| RET  | Retailer management                                                           | Web, Mobile, Admin           |
| CRT  | Returnable crate management                                                   | Web, Mobile, Admin           |
| PRF  | Distributor profile, bank details, documents, support                         | Web, Mobile                  |
| RPT  | Reports, analytics, exports                                                   | Web (full), Mobile (summary) |
| NTF  | Notifications                                                                 | Web, Mobile                  |
| ADM  | Admin: distributors, products, prices, masters, users, roles, settings, audit | Web only                     |
| I18N | Language selection and localisation                                           | All                          |
| OFF  | Offline and synchronisation                                                   | Mobile                       |

## 6. Non-functional requirements (summary)

| Area                | Key targets (detail in REQUIREMENTS.md §NFR)                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Performance         | p95 API under 300 ms for reads and under 600 ms for order submission at design load; catalogue screen interactive in under 1 s from cache |
| Scale (design load) | 2,000 distributors, 100,000 retailers, 1,000 SKUs, 5,000 orders per cycle, a 30-minute peak before each cutoff (to be confirmed, Q-21)    |
| Availability        | 99.5% monthly, with a maintenance window outside order cutoffs                                                                            |
| Security            | OWASP ASVS L2 controls, RBAC, tenant isolation, audit trail, encrypted bank account numbers                                               |
| Data retention      | Orders and audit logs kept for at least 8 years (assumed from Indian accounting practice, to be confirmed under Q-22)                     |
| Usability           | WCAG 2.1 AA on web; touch targets of at least 48 dp; one-handed primary actions on mobile                                                 |
| Localisation        | 100% of UI strings available in English and Hindi; CI fails on missing keys                                                               |
| Compatibility       | Android 8+ and iOS 15+; the last 2 versions of Chrome, Edge, Safari and Firefox                                                           |

## 7. User roles and permissions

Summary (full matrix in [USER_ROLES.md](USER_ROLES.md)):

| Role             | Who                         | Data scope                                                                                    |
| ---------------- | --------------------------- | --------------------------------------------------------------------------------------------- |
| Super Admin      | Dairy IT owner              | Everything, including role definitions and settings                                           |
| Administrator    | Head-office sales and admin | All distributors and masters, but cannot edit roles or system settings                        |
| Operations Staff | Depot or dispatch team      | Orders for assigned routes: confirm, reject, process, dispatch, deliver; verify crate returns |
| Reporting User   | Management and accounts     | Read-only reports and dashboards for assigned scope                                           |
| Distributor      | Distributor owner           | Own profile, own retailers, own orders, own crates only                                       |

A sixth role, **Distributor Staff** (a salesman or helper who logs in under a distributor), is a likely need but is not confirmed (Q-17).

## 8. Detailed module descriptions

### 8.1 Authentication (AUTH)

Distributors log in with a 10-digit Indian mobile number and a 6-digit OTP. The OTP is valid for 5 minutes, can be resent after 30 s, allows at most 5 verification attempts per OTP and at most 5 sends per hour per number. Unknown numbers get a generic response so that the existence of an account is not revealed, and are offered registration. After the first OTP login the mobile app can set a **4-digit PIN** (with optional biometric unlock) for quick unlock; this is pending Q-05. Staff log in to the web with email or mobile plus a password (Argon2id). OTP as a second factor is configurable per role and defaults to on for Super Admin. Sessions use 15-minute access JWTs and 30-day rotating refresh tokens bound to a device. Users can see and revoke their devices.

### 8.2 Distributor registration

A self-registration form collects firm name, owner name, mobile (OTP-verified), email (optional), address, preferred route or area, GSTIN and PAN (validated by format), and document uploads. The application gets status `PENDING_APPROVAL`. An Administrator approves it (assigning a distributor code, routes and a price scope) or rejects it with a reason, and the applicant is notified. The applicant cannot order until approved.

### 8.3 Dashboard (DASH)

**Distributor (mobile and web):** a welcome card (name, code, route), a data-quality alert (retailers without a location, documents expiring or rejected), a Today's/Next-cycle Orders card per cycle (status, value, time left to cutoff), order status counts, quick actions (New Order, Retailers, Return Crate, Profile), the last 5 orders, and unread notifications.

**Admin (web):** KPI tiles (distributors total/active, retailers total/active, orders for the selected date by status and cycle, order value), a demand-by-product chart, a cycle-cutoff countdown, top and low performers, pending registrations, and pending crate verifications.

### 8.4 Product catalogue (CAT)

Products are grouped by configurable categories (seeded with Milk, Curd, Lassi, Paneer, Other) and show image, bilingual name, pack size and UoM, price for _this distributor_ (resolved server-side), and availability. The catalogue supports search (English and Hindi names, SKU), category chips, stepper plus direct numeric entry, min/multiple quantities, a live cart badge and total, and per-line remove. The cart is local to the device (it works offline) and can be saved to the server as a draft.

### 8.5 Order management (ORD)

Order creation requires cycle (AM/PM), delivery date (from the server-allowed list) and route (from the distributor's assigned routes, defaulting to their primary route). On submission the server re-prices every line, validates cutoff, quantities, product availability and ownership, generates the order number, writes status history, and returns the authoritative order. Distributors can modify or cancel until the cycle cutoff. After cutoff, only staff can act, and every change is audited. Full lifecycle in §9.

### 8.6 Retailer management (RET)

Distributors manage their own retailers: list with stats (total, active, inactive, location missing), search by name, code or mobile, filter by status, route and location-missing, add or edit, activate or deactivate, tap-to-call, capture GPS location on mobile, and view a retailer's crate history and crate balance. Orders are not retailer-linked (D-02). Admins can see all retailers and reassign them between distributors.

### 8.7 Returnable crates (CRT)

Crate balances are tracked in release 1 (D-08). Every crate movement is a ledger entry, and a balance is always the sum of the ledger, never a number typed in by hand. Four movements are recorded (Q-33 proposes who records which):

| Movement                        | Recorded by             | When                                                                                                 |
| ------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------- |
| Dairy → distributor (issue)     | Ops staff               | At dispatch: crates per type per order, pre-filled from ordered quantity ÷ units per crate, editable |
| Distributor → retailer (issue)  | Distributor, in the app | When crates are handed over                                                                          |
| Retailer → distributor (return) | Distributor, in the app | The PDF's "Return Crate" screen                                                                      |
| Distributor → dairy (return)    | Ops staff               | At the depot                                                                                         |

New Return / New Issue: retailer, date (today by default, back-dating limited to N days, Q-16), one or more crate-type lines with quantities, notes, submit. Each one is stored as a crate transaction with a unique number and status `SUBMITTED`; Operations Staff may verify or reject it (Q-16). The crate screens have tabs for New, History and Balances. **Balances** show crates held by each retailer (issued − returned) and by the distributor (received from the dairy − returned to the dairy), per crate type. Opening balances are loaded once at go-live, as `ADJUSTMENT` entries.

### 8.8 Distributor profile (PRF)

My Profile (view, plus editing of the fields allowed by Q-12, with sensitive changes such as mobile, GSTIN and bank details needing admin re-verification), Bank Details (masked account number with last 4 digits visible; changes enter re-verification), Documents (upload or replace with type, expiry and verification status), Change PIN/Password, Help & Support (contact numbers, email, FAQ, all configurable by admin), About Us (app version, terms, privacy policy), and Logout (revokes the device's refresh token).

### 8.9 Reports (RPT)

Reports: daily orders, AM/PM orders, monthly orders, product-wise, route-wise and delivery, distributor-wise, cancelled or rejected orders, crate movements, and crate balances (by retailer, distributor, route and crate type). Filters: date range, cycle, product, category, retailer, distributor, route and status. Output: on-screen tables and charts, CSV/Excel export, and PDF export. Large exports run as background jobs and notify the user when ready. Distributors see only their own data.

### 8.10 Notifications (NTF)

In-app inbox plus push. Events: registration decision, order submitted/confirmed/rejected/dispatched/delivered, order changed by staff, upcoming cutoff reminder (configurable), price change effective, document verification result, crate return verified or rejected, and admin announcements. Users can mute reminders. Transactional notifications cannot be muted.

### 8.11 Admin panel (ADM)

Distributor management (CRUD, approve or reject registrations, activate/deactivate, route assignment, documents, order history), product management (CRUD, images, categories, availability), price management (effective-dated price lists by scope), retailer management, order management (search, filter, detail, confirm/reject/progress, bulk confirm at cutoff), masters (routes, delivery cycles with cutoffs, categories, UoM, crate types, document types, support content), users and roles, settings, and the audit log viewer.

## 9. Order lifecycle

Full state diagram and transition table in [WORKFLOWS.md §4](WORKFLOWS.md#4-order-lifecycle).

| Status       | Meaning                                                              | Set by                                            |
| ------------ | -------------------------------------------------------------------- | ------------------------------------------------- |
| `DRAFT`      | Saved but not submitted. Invisible to the dairy.                     | Distributor                                       |
| `SUBMITTED`  | Placed before cutoff. The distributor can still modify or cancel it. | Distributor, or staff on their behalf             |
| `CONFIRMED`  | Accepted for fulfilment. Locked for the distributor.                 | Automatic at cutoff, or Operations/Admin          |
| `PROCESSING` | Being picked and loaded                                              | Operations                                        |
| `DISPATCHED` | Left the plant or depot on the route                                 | Operations                                        |
| `DELIVERED`  | Received by the distributor                                          | Operations, or distributor acknowledgement (Q-19) |
| `CANCELLED`  | Withdrawn before fulfilment                                          | Distributor before cutoff; Admin until dispatch   |
| `REJECTED`   | Refused by the dairy, with a mandatory reason                        | Operations/Admin, before PROCESSING               |

**A deliberate deviation from the brief:** the brief lists `Pending` as a status. In the PDF, "Pending" sits beside "Submitted" as a dashboard counter, which reads as _not yet submitted for this cycle_. We therefore treat **Pending as a dashboard grouping, not a stored status** (cycles where the distributor has a draft or no order before cutoff). If the business means "submitted and awaiting dairy confirmation", that is our `SUBMITTED` state and only the label changes (Q-04).

## 10. Database requirements

MySQL 8 (InnoDB, utf8mb4) through Prisma. All money is `DECIMAL(12,2)` or `DECIMAL(14,2)`, never float. Orders store **price snapshots** per line, so historical orders never change when prices change. Prices are effective-dated. Soft delete applies to master and party records; transactions are never deleted, only cancelled. Every table has created/updated timestamps, critical tables carry `created_by`/`updated_by`, and there is an append-only `audit_logs` table. Full design in [DATABASE_DESIGN.md](DATABASE_DESIGN.md).

## 11. Integration requirements

| Integration        | Release 1     | Notes                                                                                                                                                                                                |
| ------------------ | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SMS gateway (OTP)  | Required      | The provider and its DLT template registration are needed before go-live (Q-18). A pluggable provider interface plus a console provider for dev/QA.                                                  |
| Push notifications | Required      | Expo Push Service (FCM and APNs underneath). Needs Apple Developer and Firebase projects (Q-23).                                                                                                     |
| Object storage     | Required      | S3-compatible (MinIO on-premise or a cloud S3) for product images and documents (Q-24).                                                                                                              |
| Maps / geocoding   | Optional      | Release 1 only captures device GPS. A map view comes later.                                                                                                                                          |
| ERP / SAP          | **Not in R1** | An outbound "integration events" table (outbox pattern) is designed in so confirmed orders, distributor masters and prices can later sync with the dairy's ERP without changing core modules (Q-20). |
| Payment gateway    | Not in R1     | See Q-14.                                                                                                                                                                                            |

## 12. API requirements

A versioned REST API (`/api/v1`) with JSON, a standard response envelope, Zod validation on every input, OpenAPI 3.1 generated from the same Zod schemas, cursor or offset pagination, filter and sort conventions, an `Idempotency-Key` header on all create and submit operations, and optimistic concurrency (`version` field / `If-Match`) on order edits. Full outline in [API_SPECIFICATION.md](API_SPECIFICATION.md).

## 13. Security requirements

Detailed in ARCHITECTURE.md §6 and REQUIREMENTS.md NFR-SEC. The headline controls:

- OTP stored hashed, short TTL, attempt and send throttling (Redis), with no account enumeration.
- Argon2id for passwords and PINs.
- JWT access tokens (15 min) and rotating refresh tokens with **reuse detection**: reuse revokes the whole token family.
- RBAC with permission codes checked in middleware **and** tenant/ownership checks inside services. A distributor-scoped query helper means repository calls cannot be made without a scope.
- The server recomputes all prices, totals and the distributor identity from the token. Client-supplied values are never trusted.
- Helmet headers, strict CORS allow-list, rate limits per IP and per user, request size limits.
- Uploads: MIME sniffing (magic bytes) plus extension allow-list, size limits, randomised storage keys, private bucket, and short-lived signed URLs.
- Bank account numbers encrypted at application level (AES-256-GCM) and masked in every response.
- Audit log for authentication events, approvals, price changes, order transitions, role changes and data exports.
- Secrets only from the environment or a secret store. Separate keys per environment.

## 14. Offline requirements

Detailed in ARCHITECTURE.md §7. Summary of what is allowed offline:

| Operation                                              | Offline?          | Rule                                                                                                                                                                                                                  |
| ------------------------------------------------------ | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browse catalogue, prices, retailers, own order history | Yes, from cache   | Shows the "last updated" time. Prices are marked as indicative.                                                                                                                                                       |
| Build or edit a cart                                   | Yes               | Stored locally in SQLite                                                                                                                                                                                              |
| Submit an order                                        | **Queued**        | Queued with an idempotency key and a price-list version. On sync the server re-validates. If the cutoff has passed or prices changed, the order is **not** silently placed: the user is notified to review it (Q-25). |
| Modify or cancel a submitted order                     | No                | Needs the server's current state                                                                                                                                                                                      |
| Record a crate return                                  | Queued            | It records a physical event. Idempotent sync.                                                                                                                                                                         |
| Add or edit a retailer, capture a location             | Queued (proposed) | The server assigns the code on sync (Q-26)                                                                                                                                                                            |
| Profile, bank, documents, reports                      | No                | Online only                                                                                                                                                                                                           |

The server is always the source of truth. The app shows a persistent offline banner and a "pending sync (n)" indicator, and retries with exponential backoff.

## 15. Multilingual requirements

English (default) and Hindi in all three clients, plus server-generated content (notifications, exports, validation messages).

- **UI strings:** i18next with ICU message format. One shared catalogue in `packages/i18n/locales/{en,hi}/*.json`, namespaced by module, used by both web and mobile. **No literal UI text in components** (enforced by an ESLint rule). A CI check fails when a key is missing in either language.
- **Data:** bilingual columns for master data (`name_en`, `name_hi`, and the same for descriptions) with English fallback when the Hindi value is empty.
- **Language preference:** stored on the user profile on the server, and locally for the pre-login screens. Selectable on first launch, on the login screen, and in the profile.
- **Fonts:** Inter (Latin) and Tiro Devanagari Hindi (Hindi, chosen by the business), self-hosted and loaded per script. Hindi line-height is increased to avoid clipping matras.
- **Formatting:** `Intl` with locale `en-IN` / `hi-IN`. Indian digit grouping (₹1,08,000.00). Western digits in both languages (assumption A-07). Dates as `01 Sep 2025` or `01 सित॰ 2025`. The business time zone is `Asia/Kolkata`.
- **Server messages:** errors return a stable `code`, and clients render translated text from that code. The server translates only what it sends out itself (push, SMS, export headers).
- **PDF exports in Hindi** need a renderer that can shape complex scripts (headless Chromium in the worker), because common PDF libraries render Devanagari incorrectly (risk R-07).

## 16. UI/UX requirements

Detailed in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). The brief's palette has been checked for contrast. Several of its colours (secondary text, green, warning and error) **fail WCAG AA as text on white**, so the design system keeps them for fills and icons and adds darker text variants. On mobile: bottom navigation with 5 tabs, primary actions in the thumb zone, steppers with 48 dp targets and numeric entry, skeleton loaders, and empty, error and offline states for every screen. On web: a sidebar shell with role-based navigation, data tables with server-side pagination, filters and sort, and responsive behaviour down to 360 px.

## 17. Performance requirements

See NFR-PERF in REQUIREMENTS.md. Key design measures: indexed queries on (distributor, delivery_date, cycle) and (status, delivery_date); cursor pagination; Redis caching of the catalogue and resolved price list per price scope (invalidated on price or product change); ETag/304 for master-data sync; images resized to WebP variants at upload; a virtualised list (FlashList) for the mobile catalogue; background jobs for exports and notification fan-out.

## 18. Acceptance criteria

Release-level acceptance (per-requirement criteria are in REQUIREMENTS.md):

1. Every FR marked _Must_ is implemented on all clients named for it, with automated tests passing in CI.
2. A distributor can register, be approved, log in by OTP, place an AM and a PM order for the next delivery date, modify one before cutoff, and see both confirmed after cutoff, in Hindi and in English, on Android, iOS and web.
3. Every attempt by a distributor to read or modify another distributor's data returns 404 (automated permission test suite).
4. Submitting the same order twice (double tap, retry, or offline replay) creates exactly one order.
5. Totals are computed server-side. Tampered client prices have no effect.
6. All screens have loading, empty, error and offline states. There are no hard-coded UI strings, and there are no missing translation keys.
7. Admin can manage all masters, and every change appears in the audit log.
8. QA/staging passes the security checklist and load test at design load.

## 19. Test scenarios

The catalogue is in REQUIREMENTS.md §Test scenarios (functional, permission, offline/sync, network-failure, i18n, security, performance). Tooling: Vitest and Supertest (API, with a real MySQL in Docker), Vitest and React Testing Library (web), Playwright (web E2E), Jest and React Native Testing Library (mobile units), Maestro (mobile E2E flows on Android and iOS), and k6 (load).

## 20. Risks and dependencies

| ID   | Risk                                                                                   | Impact                     | Mitigation                                                                                                                                        |
| ---- | -------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-01 | Remaining business rules (cutoff times, how crate issues are recorded) are unconfirmed | Rework of the data model   | Blocking questions are flagged in OPEN_QUESTIONS.md. Schema is finalised only after answers.                                                      |
| R-02 | SMS DLT registration delays OTP go-live                                                | Distributors cannot log in | Start DLT registration early. Staging uses the console provider with fixed test numbers.                                                          |
| R-03 | Brand or IP use of the reference app                                                   | Legal exposure             | Use only our own brand assets (Q-01)                                                                                                              |
| R-04 | Offline queued orders submitted after cutoff or after a price change                   | Disputes                   | Server re-validation, no silent placement, explicit user re-confirmation                                                                          |
| R-05 | Peak load in the minutes before cutoff                                                 | Slow or failed submissions | Load test, a lean submit path, Redis-backed rate limits that exempt the order-submit burst per user                                               |
| R-06 | Low-RAM development laptop (Docker, MySQL, Redis, emulators together)                  | Slow development           | A lean compose profile (MySQL buffer pool 256 MB, Redis 64 MB), physical device for mobile instead of an emulator, Docker stopped when not needed |
| R-07 | Devanagari rendering in PDF exports                                                    | Broken Hindi PDFs          | HTML-to-PDF with headless Chromium in the worker, plus a visual test                                                                              |
| R-08 | Apple App Store review and developer account lead time                                 | iOS release slips          | Create accounts early. TestFlight from Phase 4 start.                                                                                             |
| R-09 | Scope creep from "enterprise-grade" expectations                                       | Schedule                   | A release-1 scope fixed by this SRS, and change control through OPEN_QUESTIONS and DEVELOPMENT_STATUS                                             |

**Dependencies:** answers to the blocking questions, brand assets, SMS provider and DLT templates, hosting decision, Apple and Google developer accounts, a Firebase project, seed data (products, prices, routes, distributors), and the legal text (terms, privacy policy).

## 21. Future enhancements

Payments and credit limits, invoice and e-invoice generation, ERP/SAP sync, a retailer app with retailer self-ordering, salesman beat plans and visit tracking, route maps and vehicle GPS tracking, demand forecasting and suggested orders (from order history), promotions and schemes, damaged/expired product returns, WhatsApp notifications, more Indian languages (the i18n design supports this), and multi-dairy tenancy.

## Assumptions register

| ID   | Assumption                                                                                                                                | Linked question |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| A-01 | The dashboard welcome card should show the logged-in distributor, not a retailer                                                          | ✅ D-02         |
| A-02 | One order per distributor, per delivery date, per cycle (per route if the distributor has several routes); "0/1" means submitted/expected | ✅ D-03         |
| A-03 | The header location icon shows the distributor's route or depot details                                                                   | —               |
| A-04 | Orders are bulk orders (indents) from the distributor to the dairy, not orders on behalf of individual retailers                          | ✅ D-02         |
| A-05 | Prices shown are distributor purchase prices with GST included, and differ by route and distributor; no discounts in R1                   | ✅ D-06         |
| A-06 | Distributors may create retailers without admin approval; admins can edit or deactivate them                                              | Q-27            |
| A-07 | Western (Latin) digits are used in both languages                                                                                         | —               |
| A-08 | Confirmation happens automatically at cycle cutoff for all `SUBMITTED` orders; staff can also confirm early, or reject before processing  | ✅ D-04         |
| A-09 | Retailer codes and distributor codes are system-generated and globally unique                                                             | Q-27            |
| A-10 | Time zone for all business dates and cutoffs is Asia/Kolkata                                                                              | —               |
| A-11 | Orders can be placed only for the next delivery date (1-day window)                                                                       | ✅ D-05         |
| A-12 | Dispatch and the demand sheet are grouped by route; there is no vehicle-route level below route                                           | Q-34            |

## Approval

| Role           | Name | Decision | Date |
| -------------- | ---- | -------- | ---- |
| Business owner |      |          |      |
| Product owner  |      |          |      |
| Technical lead |      |          |      |

Once the SRS is approved, development starts with Phase 2 (web UI), as set out in [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md).

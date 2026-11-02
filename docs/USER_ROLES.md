# User Roles and Permissions

The final roles must be approved during SRS review. Roles are data (`roles` and `role_permissions` tables), and permissions are fixed codes defined in code. That way a new custom role needs no deployment, but a new permission always comes with the code that enforces it.

## 1. Roles

| Code                                   | Role              | Typical user                         | Logs in to                  | Data scope                                                                                                                                              |
| -------------------------------------- | ----------------- | ------------------------------------ | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SUPER_ADMIN`                          | Super Admin       | The dairy's IT owner                 | Web admin, mobile (DEC-055) | Global, including system settings and roles                                                                                                             |
| `ADMIN`                                | Administrator     | Head-office sales and admin          | Web admin, mobile (DEC-055) | Global business data. No role or system-setting edits.                                                                                                  |
| `OPS_STAFF`                            | Operations Staff  | Depot, dispatch or crate desk        | Web admin, mobile (DEC-055) | Routes assigned to the user (all routes if none are assigned)                                                                                           |
| `REPORTING`                            | Reporting User    | Management, accounts                 | Web admin, mobile (DEC-055) | Read-only. Global, or restricted to assigned routes.                                                                                                    |
| `DISPATCHER`                           | Dispatcher        | Depot dispatch desk (DEC-048)        | Web admin, mobile (DEC-055) | Routes assigned to the user (every route in their routes if none). Loads and sends confirmed orders; may send more or less than ordered, with a reason. |
| `DISTRIBUTOR`                          | Distributor       | Distributor owner                    | Mobile, web portal          | Own distributor record and its children only                                                                                                            |
| `DISTRIBUTOR_STAFF` _(proposed, Q-17)_ | Distributor Staff | The distributor's salesman or helper | Mobile                      | Same distributor. No profile, bank or document access. Ordering only if granted.                                                                        |

A user may hold several staff roles (their permissions combine). The `DISTRIBUTOR` role is exclusive: a distributor login cannot also hold a staff role, which keeps tenant scoping unambiguous.

## 2. Data-scope rules (enforced in services, not only in the UI)

1. **Distributor scope:** every query for orders, retailers, crate transactions, documents, bank details, notifications and reports is filtered by `distributor_id = token.distributorId`. The distributor id is **never** taken from the request body or the query string for distributor users.
2. **Route scope (staff):** if a staff user has route assignments, list and report queries are filtered to those routes. Detail fetches outside the scope return 404.
   **Route scope (dispatchers, DEC-048):** a user with route assignments sees and dispatches only the orders of distributors on those routes.
3. **Ownership errors return 404** to avoid revealing that a record exists (NFR-SEC-03).
4. **Field-level rules:** bank account numbers are always masked in responses. Only `distributors.bank.reveal` shows the full number, and every reveal is audited.

## 3. Permission catalogue

Format `module.action`. **(own)** means the permission applies only within the distributor's own scope.

| Module         | Permissions                                                                                                                                                                                                                                                                |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard      | `dashboard.distributor.view`, `dashboard.admin.view`                                                                                                                                                                                                                       |
| Distributors   | `distributors.view`, `distributors.create`, `distributors.update`, `distributors.approve`, `distributors.status`, `distributors.routes.assign`, `distributors.documents.verify`, `distributors.bank.verify`, `distributors.bank.reveal`                                    |
| Self profile   | `profile.view` (own), `profile.update` (own), `profile.bank.manage` (own), `profile.documents.manage` (own)                                                                                                                                                                |
| Retailers      | `retailers.view`, `retailers.create`, `retailers.update`, `retailers.status`, `retailers.reassign`                                                                                                                                                                         |
| Products       | `products.view`, `products.manage`, `categories.manage`, `prices.view`, `prices.manage`                                                                                                                                                                                    |
| Orders         | `orders.view`, `orders.create`, `orders.update`, `orders.cancel`, `orders.confirm`, `orders.reject`, `orders.fulfil` (processing, dispatch, deliver), `orders.dispatch` (dispatch quantities route by route, DEC-048), `orders.override` (on-behalf and post-cutoff edits) |
| Crates         | `crates.view`, `crates.create` (retailer issues and returns), `crates.cancel`, `crates.verify`, `crates.dairy` (dairy ↔ distributor issues and returns), `crates.adjust` (opening balances and corrections)                                                                |
| Accounts       | `accounts.view` (own account for distributors; accounts in scope for staff), `accounts.payments.record` (record payments received)                                                                                                                                         |
| Reports        | `reports.view`, `reports.export`                                                                                                                                                                                                                                           |
| Notifications  | `notifications.view` (own), `announcements.send`                                                                                                                                                                                                                           |
| Masters        | `masters.view`, `masters.manage`                                                                                                                                                                                                                                           |
| Administration | `users.view`, `users.manage`, `roles.manage`, `settings.manage`, `audit.view`, `audit.export`                                                                                                                                                                              |

## 4. User-role matrix

✅ = allowed, 🔹 = allowed within own or assigned scope, — = not allowed.

| Capability                                     | Super Admin | Admin                 | Ops Staff | Reporting | Distributor   | Dist. Staff*  |
| ---------------------------------------------- | ----------- | --------------------- | --------- | --------- | ------------- | ------------- |
| View admin dashboard                           | ✅          | ✅                    | 🔹        | 🔹        | —             | —             |
| View distributor dashboard                     | —           | —                     | —         | —         | 🔹            | 🔹            |
| View distributors                              | ✅          | ✅                    | 🔹        | 🔹        | —             | —             |
| Create or edit distributors                    | ✅          | ✅                    | —         | —         | —             | —             |
| Approve registrations                          | ✅          | ✅                    | —         | —         | —             | —             |
| Activate or deactivate distributors            | ✅          | ✅                    | —         | —         | —             | —             |
| Verify documents and bank details              | ✅          | ✅                    | —         | —         | —             | —             |
| Reveal full bank account number                | ✅          | ✅                    | —         | —         | —             | —             |
| Edit own profile (allowed fields)              | —           | —                     | —         | —         | 🔹            | —             |
| Manage own bank details and documents          | —           | —                     | —         | —         | 🔹            | —             |
| View retailers                                 | ✅          | ✅                    | 🔹        | 🔹        | 🔹            | 🔹            |
| Create or edit retailers                       | ✅          | ✅                    | 🔹        | —         | 🔹            | 🔹            |
| Activate or deactivate retailers               | ✅          | ✅                    | 🔹        | —         | 🔹            | —             |
| Reassign retailer to another distributor       | ✅          | ✅                    | —         | —         | —             | —             |
| View products and prices                       | ✅          | ✅                    | ✅        | ✅        | 🔹 own prices | 🔹 own prices |
| Manage products, categories, prices            | ✅          | ✅                    | —         | —         | —             | —             |
| Place, modify or cancel order before cutoff    | —           | —                     | —         | —         | 🔹            | 🔹 if granted |
| Place or edit order on behalf, or after cutoff | ✅          | ✅                    | 🔹        | —         | —             | —             |
| Confirm or reject orders                       | ✅          | ✅                    | 🔹        | —         | —             | —             |
| Processing, dispatch, deliver                  | ✅          | ✅                    | 🔹        | —         | —             | —             |
| View orders                                    | ✅          | ✅                    | 🔹        | 🔹        | 🔹            | 🔹            |
| Record crate issues and returns with retailers | ✅          | ✅                    | 🔹        | —         | 🔹            | 🔹            |
| Record dairy ↔ distributor crate movements     | ✅          | ✅                    | 🔹        | —         | —             | —             |
| Adjust crate balances (with reason)            | ✅          | ✅                    | —         | —         | —             | —             |
| View crate balances                            | ✅          | ✅                    | 🔹        | 🔹        | 🔹            | 🔹            |
| Verify crate returns                           | ✅          | ✅                    | 🔹        | —         | —             | —             |
| View reports                                   | ✅          | ✅                    | 🔹        | 🔹        | 🔹            | —             |
| Export reports                                 | ✅          | ✅                    | 🔹        | 🔹        | 🔹            | —             |
| Send announcements                             | ✅          | ✅                    | —         | —         | —             | —             |
| Manage masters                                 | ✅          | ✅                    | —         | —         | —             | —             |
| Manage staff users                             | ✅          | ✅ (not Super Admins) | —         | —         | —             | —             |
| Manage roles and permissions                   | ✅          | —                     | —         | —         | —             | —             |
| System settings                                | ✅          | —                     | —         | —         | —             | —             |
| View audit log                                 | ✅          | ✅                    | —         | —         | —             | —             |

\* Distributor Staff is pending Q-17.

## 5. Seeded role → permission mapping

The seed script (`apps/api/prisma/seed`) creates the system roles exactly as in the matrix above. System roles are flagged `is_system = true`: their permission sets can be viewed but not edited through the UI, only through a migration. That stops an administrator from accidentally locking themselves out. Custom roles are fully editable by Super Admin.

## 6. Enforcement design

```
Request → authenticate (JWT) → loadPrincipal (user, roles, permissions, distributorId, routeIds; cached in Redis 60 s)
        → requirePermission('orders.create')   ← route-level, declarative
        → controller → service(principal, input)
              └─ repository.forPrincipal(principal).orders.findById(id)   ← scope applied here, unavoidable
```

- Every route registration requires a `permission` property, and a unit test walks the router to assert this.
- Services receive a `Principal` object and never a raw user id. Scoped repositories derive filters from the principal.
- When a role or permission changes, the principal cache entry is invalidated. Deactivating a user revokes their refresh tokens immediately.

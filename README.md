# Distributor Management System

A web and mobile platform for dairy distributors: daily AM/PM ordering, retailer management, returnable crate tracking, reports, and an administration panel for the dairy's staff. The web app, the mobile app (Android and iOS) and the REST API share one backend and one set of business rules, and support English and Hindi.

**Status:** Phase 2 (web UI). Shared packages are in place; run `pnpm install` then `pnpm verify` to lint, type-check and test everything. See [docs/SRS.md](docs/SRS.md) and [docs/DEVELOPMENT_STATUS.md](docs/DEVELOPMENT_STATUS.md).

## Running locally

```bash
pnpm install
pnpm verify                     # lint, format, type-check, en/hi check, all tests
pnpm --filter @dms/web dev      # web app on http://localhost:5173
```

Until the backend exists, the web app runs against a mock API with demo accounts (the code is always `123456`):

| Who                               | Sign in with                                                                                        |
| --------------------------------- | --------------------------------------------------------------------------------------------------- |
| Active distributor                | mobile 98765 43210                                                                                  |
| Applicant under review / rejected | 91234 56789 / 90000 00001                                                                           |
| New registration                  | any other mobile number                                                                             |
| Staff                             | `superadmin@` (asks for a code), `admin@`, `ops@`, `reports@shwetdhara.test`, password `Demo@12345` |

The component catalogue is at `/dev/components`. Production builds (`pnpm --filter @dms/web build`) contain neither the mock API nor the catalogue.

## A new computer

On the old laptop, `.\pack_for_new_laptop.ps1` packs the project (with its settings and uploads) and a copy of the database into `D:\dms-move`. Move that folder by USB or a private drive; it holds secrets. On the new laptop, unzip it and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup.ps1 -ImportDump <path>\dms-db-<date>.sql
```

`setup.ps1` installs whatever is missing (Git, Node.js, pnpm, Python, Docker Desktop, Ollama, Windows Terminal), sizes MySQL, Redis and the AI model to the computer's memory, installs the packages, prepares the databases and checks everything. It is safe to run again. Without `-ImportDump` it starts from demo data.

## Planned stack

- **Web:** React, TypeScript, Vite, Tailwind CSS, shadcn/ui, TanStack Query, Zustand
- **Mobile:** Expo (React Native), Expo Router, TanStack Query, SQLite offline cache
- **API:** Node.js, Express, TypeScript, Prisma, MySQL 8, Redis, BullMQ
- **Shared:** Zod contracts, domain rules, i18n catalogues and design tokens in `packages/`

## Documentation

| Document                                       |                                                            |
| ---------------------------------------------- | ---------------------------------------------------------- |
| [SRS](docs/SRS.md)                             | Master requirements specification and PDF analysis         |
| [Requirements](docs/REQUIREMENTS.md)           | Numbered requirements, acceptance criteria, test scenarios |
| [User roles](docs/USER_ROLES.md)               | Roles and permission matrix                                |
| [Workflows](docs/WORKFLOWS.md)                 | Journeys, order lifecycle, sync                            |
| [Architecture](docs/ARCHITECTURE.md)           | System design and technology decisions                     |
| [Database design](docs/DATABASE_DESIGN.md)     | ER diagram and data dictionary                             |
| [API specification](docs/API_SPECIFICATION.md) | REST conventions and endpoints                             |
| [Design system](docs/DESIGN_SYSTEM.md)         | Colours, type, components                                  |
| [Roadmap](docs/DEVELOPMENT_ROADMAP.md)         | Phases and milestones                                      |
| [Open questions](docs/OPEN_QUESTIONS.md)       | Business decisions needed                                  |

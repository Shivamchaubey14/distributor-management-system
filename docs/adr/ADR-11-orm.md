# ADR-11: ORM: Prisma with MySQL 8

- **Status:** Accepted (2026-11-13). Planned for Phase 3.
- **Source:** ARCHITECTURE.md §3

## Context

The data model has many relations, effective-dated prices, money in exact decimals and counters for business numbers.

## Decision

Use Prisma for schema, migrations and type-safe queries on MySQL 8. Use raw SQL only where Prisma lacks a feature, such as generated columns and `SELECT … FOR UPDATE` counters.

## Alternatives considered

- **TypeORM:** Weaker typing and a history of migration problems.
- **Knex / plain SQL:** Type safety would be hand-maintained.

## Consequences

- Schema changes go through reviewed migrations.
- Money is stored as DECIMAL and handled in paise in code (`@dms/domain`).

# ADR-10: API: Express 5 and TypeScript, layered

- **Status:** Accepted (2026-11-13). Planned for Phase 3.
- **Source:** ARCHITECTURE.md §3

## Context

The brief names Express, and the team knows it. The API must enforce permissions, route scope and tenant isolation on every route.

## Decision

Build the API on Express 5 with TypeScript in layers: routes → controllers → services → repositories. Every route declares its permission; distributor-scoped data goes through scoped repositories.

## Alternatives considered

- **NestJS:** More structure than this team needs; decorators and DI add learning cost.
- **Fastify:** Faster, but the brief and the team's experience point to Express.

## Consequences

- A test will assert that no route lacks a permission (NFR-SEC-02).
- The MSW mocks built in Phase 2 follow the same rules (permission, scope, 404 outside scope), so the UI is already tested against that behaviour.

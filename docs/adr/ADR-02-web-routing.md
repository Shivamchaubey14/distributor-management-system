# ADR-02: Web routing: React Router with lazy route modules

- **Status:** Accepted (2026-11-13). In use since milestone 2.2.
- **Source:** ARCHITECTURE.md §3

## Context

Two shells (admin and distributor portal) plus public auth pages, many screens per shell, and a strict first-load budget.

## Decision

Use React Router 7 in data mode. Every page is a lazily loaded route module, wrapped in a permission guard. Screens not built yet render a placeholder that names the milestone that builds them, so every menu entry is navigable.

## Alternatives considered

- **TanStack Router:** Strong typing, but less mature at project start and less familiar to the team.
- **Hand-rolled routing:** Would re-implement code splitting, guards and nested layouts.

## Consequences

- Each shell downloads only its own screens.
- Guards (`RequireSession`, `RequirePermission`) live in one place in the route table.
- Pinned to React Router 7 (DEC-015) until the next major is verified.

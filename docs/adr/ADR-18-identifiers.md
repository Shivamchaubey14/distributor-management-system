# ADR-18: Identifiers: integer keys, separate business numbers, client UUIDs for idempotency

- **Status:** Accepted (2026-11-13). In use in the contracts since milestone 2.0.
- **Source:** ARCHITECTURE.md §3

## Context

Users read and quote numbers (orders, crate returns). Clients retry on poor networks. InnoDB performs best with sequential keys.

## Decision

Use integer auto-increment primary keys (BIGINT on high-volume tables). Show users separate business numbers (order number, crate return number, distributor code SD10001, retailer code R10001). Clients send a UUID `Idempotency-Key` on creates.

## Alternatives considered

- **UUID primary keys:** Worse index locality, and still unreadable for users.

## Consequences

- Idempotent creates are already required by the contracts and honoured by the mocks (registration, distributor and retailer creation, price import).
- Business numbers come from counters, not from primary keys.

# ADR-12: Validation and OpenAPI: Zod with zod-to-openapi from `contracts`

- **Status:** Accepted (2026-11-13). Contracts in use since milestone 2.0; OpenAPI generation comes with Phase 3.
- **Source:** ARCHITECTURE.md §3

## Context

Clients and the API must agree on every request and response, and API documentation tends to drift when written by hand.

## Decision

Define every schema once in `@dms/contracts` (Zod). The API validates with them and generates OpenAPI 3.1 from them with `zod-to-openapi`. Clients parse responses with the same schemas.

## Alternatives considered

- **Hand-written OpenAPI:** Drifts from the code.
- **Code generation from OpenAPI:** Two sources of truth.

## Consequences

- A response that does not match its contract is rejected by the client as `INVALID_RESPONSE`. This caught a real seed-data bug in milestone 2.4 (a landline stored as a support mobile).
- Contract changes are additive within `/api/v1`.

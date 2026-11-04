# ADR-14: Logging: Pino with request ids and redaction

- **Status:** Accepted (2026-11-13). Planned for Phase 3.
- **Source:** ARCHITECTURE.md §3

## Context

Production issues must be traceable from a user's error message to the log line, without logging secrets or personal data.

## Decision

Log JSON with Pino and `pino-http`. Every request gets an `X-Request-Id`, echoed in error responses. Redact tokens, OTPs, passwords and bank numbers.

## Alternatives considered

- **Winston:** Slower, and structured logging takes more setup.

## Consequences

- Error envelopes already carry `requestId` in the contracts.
- Audit entries (FR-ADM-10) are separate from logs and stored in the database.

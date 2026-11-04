# ADR-17: Testing: Vitest, Testing Library, Playwright, with a real database for the API

- **Status:** Accepted (2026-11-13). Web tests in use since milestone 2.0.
- **Source:** ARCHITECTURE.md §3

## Context

The costly bugs in this domain are in constraints, transactions, decimals and permissions, which mocks hide.

## Decision

Test the API with Vitest and Supertest against a real MySQL. Test the web with Vitest and React Testing Library against the MSW mock API, and with Playwright end to end. Test mobile with Jest and React Native Testing Library, and Maestro end to end. Load-test with k6.

## Alternatives considered

- **API tests against an in-memory or mocked database:** Miss the exact class of bugs we care about.

## Consequences

- Web tests drive whole flows against the mocks, which apply the same validation and permission rules as the API spec.
- jsdom cannot parse multipart request bodies, so web tests route uploads straight to the mock's handler logic (milestones 2.2 and 2.3).
- On the dev laptop Playwright uses the installed Edge (`channel: 'msedge'`).

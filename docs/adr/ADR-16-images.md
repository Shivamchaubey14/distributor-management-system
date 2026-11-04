# ADR-16: Images: sharp in the worker, WebP at three sizes

- **Status:** Accepted (2026-11-13). Planned for Phase 3.
- **Source:** ARCHITECTURE.md §3

## Context

Product images are shown on low-end phones over slow networks.

## Decision

Process uploads with sharp in the worker into WebP at 128, 384 and 768 px. Uploads are limited to 2 MB (NFR-SEC-07).

## Alternatives considered

- **Serving originals:** Large payloads on mobile data.

## Consequences

- The product contract already carries `thumbUrl`, `mediumUrl` and `largeUrl`.
- The 2 MB limit is enforced in the mocks since milestone 2.4.

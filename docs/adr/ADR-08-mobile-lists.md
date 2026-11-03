# ADR-08: Mobile lists: FlashList

- **Status:** Accepted (2026-11-13). Planned for Phase 4.
- **Source:** ARCHITECTURE.md §3

## Context

The catalogue, order history and retailer lists can hold hundreds of rows and must scroll smoothly on low-end Android.

## Decision

Use FlashList for long lists.

## Alternatives considered

- **FlatList:** Noticeably janky on low-end devices at these sizes.

## Consequences

- Rows must have stable keys and predictable sizes.

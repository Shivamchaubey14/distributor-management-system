# ADR-09: Mobile storage: expo-secure-store and expo-sqlite

- **Status:** Accepted (2026-11-13). Planned for Phase 4.
- **Source:** ARCHITECTURE.md §3

## Context

The app stores tokens and a PIN flag securely, caches master data and catalogue for offline use, and keeps an outbox of actions (crate returns, retailer edits) to sync later.

## Decision

Use expo-secure-store for secrets and expo-sqlite for the cache and the outbox. Do not add MMKV.

## Alternatives considered

- **MMKV:** Another native dependency for little gain over SQLite at our data sizes.
- **AsyncStorage:** Not secure for tokens, and awkward for queued records.

## Consequences

- Fewer native modules to keep compatible across Expo upgrades.
- Masters support delta sync with `updatedSince` (API conventions).

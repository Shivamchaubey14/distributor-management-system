# ADR-07: Mobile: Expo with Expo Router and TypeScript

- **Status:** Accepted (2026-11-13). Planned for Phase 4.
- **Source:** ARCHITECTURE.md §3

## Context

Distributors use low-end Android phones, often on poor networks. The app needs push notifications, secure storage, offline caching and fast updates.

## Decision

Build the mobile app with Expo (the SDK current at the start of Phase 4) and Expo Router, using development builds through EAS. Shared packages use extensionless imports so Metro resolves them (DEC-012).

## Alternatives considered

- **Bare React Native:** More native configuration to maintain for no feature we need.
- **Flutter / native:** No sharing of contracts, domain logic or translations with the web.

## Consequences

- File-based routes mirror the web app's structure; deep links come built in.
- Over-the-air updates through EAS Update are possible for JavaScript-only fixes.
- TypeScript is pinned to 5.9 because the Expo toolchain does not support TypeScript 7 yet (DEC-011).

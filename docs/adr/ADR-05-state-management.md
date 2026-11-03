# ADR-05: State: TanStack Query for server state, Zustand for client state

- **Status:** Accepted (2026-11-13). In use since milestone 2.2.
- **Source:** ARCHITECTURE.md §3

## Context

Most state is server data that must be cached, refetched and invalidated after changes. A little is purely client-side: the session, the cart and UI preferences, which must work the same on React Native.

## Decision

Use TanStack Query for everything that comes from the API, keyed by resource and query. Use Zustand for client state. No global store holds server data.

## Alternatives considered

- **Redux Toolkit + RTK Query:** More ceremony for the same result.
- **React context only:** Re-render cost and no caching or invalidation.

## Consequences

- Mutations invalidate by key prefix (`['distributors']`, `['prices']`), which keeps lists, tiles and detail pages in step.
- The access token lives only in the Zustand store in memory; the refresh token stays in an httpOnly cookie (web).
- The same two libraries run unchanged on mobile.

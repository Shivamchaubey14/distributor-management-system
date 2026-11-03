# ADR-01: Web framework: React and Vite single-page app

- **Status:** Accepted (2026-11-13). In use since milestone 2.0.
- **Source:** ARCHITECTURE.md §3

## Context

The web app has two audiences, dairy staff (admin panel) and distributors (portal), and every page is behind sign-in. There is no public content to index. The mobile app is React Native, and the team wants to share code, contracts and habits between the two.

## Decision

Build the web app as a React single-page app bundled with Vite. It is served as static files behind the reverse proxy and talks to the API over `/api/v1`.

## Alternatives considered

- **Next.js:** Server rendering and server components bring no benefit behind a login, add a Node runtime for the frontend and a second caching model to reason about.
- **Remix / React Router framework mode:** Same server-side runtime cost for no SEO or first-paint need.

## Consequences

- Hosting is any static file server; the frontend has no runtime of its own.
- One rendering model on web and mobile; hooks, stores and contracts are shared.
- First load must be kept small by code splitting (NFR-PERF-04 budget of 250 KB gzipped for the sign-in page). Milestone 2.2 measured about 215 KB.

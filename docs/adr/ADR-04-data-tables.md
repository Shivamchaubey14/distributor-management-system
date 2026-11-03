# ADR-04: Data tables: TanStack Table, headless, server-driven

- **Status:** Accepted (2026-11-13). In use since milestone 2.1.
- **Source:** ARCHITECTURE.md §3

## Context

Admin lists (distributors, retailers, products, prices, audit) need server-side paging, sorting and filtering, and must become card lists on phones.

## Decision

Use TanStack Table v8 as a headless engine inside one shared `DataTable` component. The parent owns page, page size and sort, and fetches accordingly. Loading, empty and error states render inside the table frame, and a `renderCard` prop switches to cards below 640 px.

## Alternatives considered

- **AG Grid / MUI DataGrid:** Heavy, licence considerations, and hard to style to the design system.
- **Plain tables per screen:** Paging and sorting logic would be duplicated everywhere.

## Consequences

- Every list behaves the same: paging, sort headers, phone cards and states.
- Pinned to v8 (DEC-014) until v9's API is verified.
- Small master lists are filtered on the client from one full fetch (DEC-020); large lists page on the server.

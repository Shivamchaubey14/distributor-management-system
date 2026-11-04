# ADR-13: Background jobs: BullMQ on Redis

- **Status:** Accepted (2026-11-13). Planned for Phase 3.
- **Source:** ARCHITECTURE.md §3

## Context

Several things happen on a schedule or outside a request: auto-confirmation at cutoff, cutoff reminders, push fan-out, exports and image processing.

## Decision

Run them as BullMQ jobs on Redis in a separate worker process.

## Alternatives considered

- **Cron in the API process:** Duplicate runs when the API scales; no retries.
- **A cloud queue service:** Ties the deployment to one provider.

## Consequences

- Redis runs on port 6380 locally because an old Windows Redis service holds 6379.
- Jobs are idempotent so a retry never confirms an order twice.

# ADR-15: Exports: ExcelJS for spreadsheets; PDFs rendered by Chromium in the worker

- **Status:** Accepted (2026-11-13). ExcelJS in use since milestone 2.3; PDF export comes with milestone 2.6 and Phase 3.
- **Source:** ARCHITECTURE.md §3

## Context

Reports export to Excel and PDF. PDFs contain Hindi, which needs correct Devanagari shaping (risk R-07).

## Decision

Build spreadsheets with ExcelJS. Build PDFs from HTML templates rendered by headless Chromium (Playwright), only in the worker process, never in the API.

## Alternatives considered

- **pdfkit / jsPDF:** Poor or no complex-script shaping for Devanagari.

## Consequences

- The price import template and parser already use ExcelJS (milestone 2.3, in the mocks).
- The worker image is larger because it carries Chromium.

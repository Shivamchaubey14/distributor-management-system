# ADR-03: Web UI kit: Tailwind CSS, shadcn-style components on Radix, Lucide icons

- **Status:** Accepted (2026-11-13). In use since milestone 2.1.
- **Source:** ARCHITECTURE.md §3

## Context

The app must meet WCAG 2.1 AA, work in English and Hindi, follow a project design system, and look the same across many screens built over several milestones.

## Decision

Style with Tailwind CSS v4 whose theme is generated from `@dms/design-tokens`. Build components in the shadcn way: Radix primitives for behaviour and accessibility, with the component source owned in `apps/web/src/components`. Use Lucide for icons.

## Alternatives considered

- **A packaged component library (MUI, Ant Design):** Hard to make match the design system; heavy; theming fights the library.
- **Hand-built primitives:** Accessible dialogs, selects and menus are expensive to get right.

## Consequences

- Colours, type and radii come only from tokens; a test fails if a text/background pair drops below 4.5:1.
- The brand chrome and filter variants (DESIGN_SYSTEM.md §1.3) were added without touching any library code.
- Components must be kept consistent by review, since there is no external library enforcing it.

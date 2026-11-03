# ADR-06: Forms: React Hook Form with Zod schemas from `contracts`

- **Status:** Accepted (2026-11-13). In use since milestone 2.2.
- **Source:** ARCHITECTURE.md §3

## Context

Every form has a server-side twin that must apply the same rules, and error messages must appear in English or Hindi.

## Decision

Build forms with React Hook Form and `zodResolver`, using the same Zod schemas the API validates with (`@dms/contracts`). Schemas return translation keys (`validation.mobile`), never English text. API field errors come back in the same key format and are placed on the matching field.

## Alternatives considered

- **Formik + Yup:** A second schema language next to the API's Zod schemas.
- **Uncontrolled forms with manual checks:** Rules would drift between client and server.

## Consequences

- A rule changes in one place for web, mobile and API.
- `handleFormError` maps server field errors (including `DUPLICATE` on a code or mobile) onto form fields.
- Pinned to @hookform/resolvers 5 (DEC-015).

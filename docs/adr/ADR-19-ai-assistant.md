# ADR-19: AI assistant: a local model behind a small Python service, tools through the API

- **Status:** Accepted for the demo (2026-11-30); production build planned with Phase 3. Owner's direction: no Django; Express stays the central backend; the AI part is Python.
- **Source:** the owner's request of 30 Nov 2026 (DEC-066)

## Context

Staff want to ask the system questions in plain English or Hindi ("How many orders today?", "Give me tomorrow's demand sheet") and have it do routine jobs (confirm orders, keep the order window open, record a payment). The business wants the model to run on its own server, with no paid AI service. The owner proposed a stack (Qwen3 4B on Ollama, LangGraph, Django, PostgreSQL, pgvector, Celery, Pandas, ReportLab), then set it: **not Django; Express stays the backend; the Python-specific AI parts stay Python.**

## Decision

1. **One backend: the Express API (ADR-10).** It owns the data, the permissions, the audit log and every change.
2. **An AI service in Python** (`apps/ai`, small HTTP service) runs the agent with **LangGraph**: intent detection, reasoning and tool selection. The model is **Qwen3 4B on Ollama**, on the dairy's own server.
3. **Tools are API calls.** Each tool calls the Express API with the user's own token, so the assistant can never read or do more than the user may. Read tools answer at once.
4. **Changes need the user's confirmation.** A write tool does not change anything: it returns an action (the exact API call and a plain summary). The app shows it as a card; the change runs only when the user presses Confirm, through the same endpoint as the screen (same validation, audit and notifications).
5. **The API is the assistant's front door:** `POST /api/v1/assistant/messages` (permission `assistant.use`) forwards to the AI service and returns the reply blocks (text, figures, tables, links, actions) defined in `packages/contracts/src/assistant.ts` (text, figures, tables that can download as Excel, links, actions, and drafts: messages the assistant wrote for the user to copy or send; it never sends them itself). Web and mobile render the same blocks.
6. **Reports stay where they are:** Excel with ExcelJS and PDF in the worker (ADR-15). Pandas, OpenPyXL and ReportLab are not added, to keep one way of making each file.
7. **Jobs:** BullMQ on Redis (ADR-13) stays the one queue. Celery is not added.

## Open

- **Knowledge retrieval (pgvector):** only needed if the assistant must answer from documents (circulars, SOPs, price notices). If so: PostgreSQL with pgvector for the AI service alone, or MySQL 9's vector type. See Q-38. **5 Dec 2026 (D-15, DEC-074): the documents are the system's own (GRN, demand sheet, dispatch slips), read through the API, so no vector store is needed for now.**
- **Hardware:** Qwen3 4B needs about 4–6 GB of memory (quantised) and answers in seconds on a CPU; a small GPU makes it faster. To size on the production server. **5 Dec 2026: the production server has 64 GB of memory (D-15), enough for a larger model; no GPU, so a mixture-of-experts model (Qwen3 30B-A3B) is proposed.**

## Alternatives considered

- **Django as the central backend:** rejected by the owner; two backends would duplicate rules and permissions.
- **LangGraph.js inside Express:** possible, but the owner chose Python for the AI part, where LangGraph and model tooling are most complete.
- **A hosted model (paid API):** rejected; data stays on the dairy's server and there is no per-question cost.

## Consequences

- The demo (Phase 2 style) answers from built-in rules over the demo data through the same contract, so the screens are final: on the web in `apps/web/src/mocks/assistant.ts`, on the phone in `apps/mobile/src/lib/staff/assistant.ts`. Both read requests with the shared rules in `packages/domain/src/assistant.ts`.
- A new permission `assistant.use` (Admins, Operations, Reporting by default) and a sidebar page "AI assistant"; each tool also needs its own permission.
- Phase 3 adds the endpoint and the Python service; the web and phone screens then switch from the demo rules to the endpoint without changing.

## As built (1 Dec 2026, first slice)

- **API:** `POST /api/v1/assistant/messages` (`assistant.use`, 20 per minute per person) reads the hints with the shared rules (`readHints`: tool guess, date, time, amount, order number, reason, period, Excel, message kind and language) and forwards them with the user's own token and the app's language to the AI service, authenticated by a shared secret (`AI_SERVICE_URL`, `AI_SERVICE_TOKEN`). Only a reply matching `assistantReplySchema` is returned; a missing or failing service answers 503 `SERVICE_UNAVAILABLE`.
- **AI service (`apps/ai`, FastAPI + LangGraph):** understand → run → compose. The model (Qwen3 through Ollama, JSON constrained by a schema) picks the tool and the names; the rules' guess guides it and stands in when the model is unsure or down (the reply's `engine` says which). Tools read the API as the user and build every figure, table, link, draft and action in code. The model words only the opening sentence, and that is kept only when every number in it is in the tool's facts. Hindi answers use the fixed wording unless `AI_COMPOSE_HINDI=true` (for the 4B model). Standard messages use the approved wording from packages/domain; other notices are written by the model from the user's words only.
- **Tools live now:** orders summary, order status, demand sheet, not ordered, distributors, prices, sales by period; changes proposed as actions: confirm orders, cancel an order, keep ordering open, product availability; messages. Stock, goods received, dues, accounts, payments and top products say plainly that they are not connected yet (milestones 3.6b, 3.7, 3.9).
- **Development:** `qwen3:1.7b` on the development laptop (7.7 GB memory); `qwen3:4b` planned on the server (one setting, `AI_MODEL`). A web development switch (`VITE_LIVE_ASSISTANT=true`) lets the assistant page use the real API and model before milestone 3.10.
- **Streaming (1 Dec 2026, second slice):** `POST /api/v1/assistant/messages/stream` sends Server-Sent Events (`status`, `delta`, `replace`, `reply`, `error`; `assistantStreamEventSchema`). The API checks each event against the contract and stops the model when the user leaves. The app shows the steps live and the text as it is written; the tables and actions arrive with the reply.
- **Coverage:** accounts (outstanding, credit, statements, record payment as an action), stock register, goods received, top products, crates and retailers are live tools on new API read endpoints. An app guide answers how-to questions from the project documents (times read from the live delivery cycles). When the shared rules recognise a question they choose the tool; the model is asked only for what they cannot read, which keeps answers starting within 1–2 seconds on a CPU.

# AI service (ADR-19)

The assistant's brain: a small Python service the Express API calls for
`POST /api/v1/assistant/messages`. It runs a LangGraph graph
(understand → run → compose) with a local model on Ollama, and its tools read
the API **as the signed-in user**, so it never sees or does more than they may.
Changes come back as actions the user confirms in the app.

- **understand:** the model picks the tool and the names in the question.
  The API's shared rules (packages/domain `assistant.ts`) read the dates,
  times, amounts, order numbers and reasons, and stand in when the model is
  down.
- **run:** the tool reads the API and builds the figures, tables, links,
  drafts and actions in code. Numbers never come from the model.
- **compose:** the model words the opening sentence. If it writes a number
  that isn't in the facts, the fixed wording is used instead.

## Run it (development)

1. Install [Ollama](https://ollama.com) and pull the model:
   `ollama pull qwen3:1.7b` (development laptop) or `ollama pull qwen3:30b-a3b` (production server: 64 GB, no GPU, DEC-074).
2. Set up the service once:

   ```
   cd apps/ai
   python -m venv .venv
   .venv\Scripts\python -m pip install -r requirements-dev.txt   # Windows
   # .venv/bin/python -m pip install -r requirements-dev.txt     # Linux/macOS
   copy .env.example .env   # set AI_SERVICE_TOKEN = the API's AI_SERVICE_TOKEN
   ```

3. Start it: `.venv\Scripts\python -m uvicorn dms_ai.main:create_app --factory --host 127.0.0.1 --port 8100`
4. In `apps/api/.env`: `AI_SERVICE_URL=http://127.0.0.1:8100` and the same `AI_SERVICE_TOKEN`; start the API.
5. To try it in the web app before milestone 3.10, put `VITE_LIVE_ASSISTANT=true` in
   `apps/web/.env.development.local`. The assistant page then uses the real API and model,
   while the other pages stay on the demo data.

Tests (no Ollama or database needed): `.venv\Scripts\python -m pytest -q`

## Settings (`.env`)

| Name | Default | |
| --- | --- | --- |
| `AI_SERVICE_TOKEN` | (required) | Shared with the API; only the API may call this service. |
| `DMS_API_URL` | `http://127.0.0.1:4000/api/v1` | The API the tools call. |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | |
| `AI_MODEL` | `qwen3:1.7b` | `qwen3:30b-a3b` on the production server (DEC-074: a mixture-of-experts model, about 19 GB, only about 3B parameters work per word, so it stays quick on a CPU). |
| `AI_LLM_TIMEOUT` | `90` | Seconds per model call. |
| `AI_COMPOSE_HINDI` | `false` | Let the model word Hindi answers (better with 4B). |

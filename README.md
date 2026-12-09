# HealthBridge AI · Prototype

Competition prototype for the Dubai Create AI Agents Championship.
Synthetic patient data only. Not for clinical use. Prototype rules are not clinically validated.

## What it demonstrates
UNDERSTAND → PLAN → ACT → REASSESS → ADAPT → EXPLAIN, on a persistent, connected health memory
with three layers (medical records, parent observations, agent findings), visible provenance,
human review, and real execution events.

## How it runs
- `src/` — React + Vite single-screen interface. The patient's memory (an append-only event log) is stored in the visitor's browser.
- `api/cycle.js` — runs one agent cycle on the server and streams each real execution event (NDJSON).
- `api/setup.js` — builds the synthetic case by running the agent over its history.
- `lib/agent/` — the agent: understanding (LLM + rule parser fallback), planning, tools, evaluators, adaptation, explanations.
- LLM: any OpenAI-compatible provider. Default: Groq (`GROQ_API_KEY`). Optional: `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL_FAST`, `LLM_MODEL_EXPLAIN`.
  Every model output is schema-checked; on failure the agent retries once, then uses a labelled rule parser or template.

## Local
`npm install && npm run build`, then deploy on Vercel (functions in `/api`).

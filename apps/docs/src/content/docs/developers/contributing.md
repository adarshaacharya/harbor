---
title: Contributing
description: Running it locally, checks and evals.
sidebar:
  order: 2
---

```bash
pnpm install
pnpm bootstrap           # makes .env with its secrets and starts the database (needs Docker)
pnpm dev                 # server :3000, worker, web :5173, sandbox
pnpm typecheck && pnpm lint
```

Read `AGENTS.md` first: it says how to work in this codebase, what needs asking first, and what never to do.

## Tests and evals

Tests check our own code; evals measure what the AI does. Both need the dev database.

- `pnpm --filter @omni/ai test` runs the tests (Vitest, `packages/ai/tests`). They never call an AI: requests to AI providers are blocked.
- `pnpm --filter @omni/ai eval` runs the main evals; `eval sales-replies policies-delivery-inside` runs one eval (any folder in `packages/ai/evals`), or only some of its cases. Evals call the shop's real models, so they cost money: run the narrowest one.
- `pnpm studio` opens Mastra Studio (http://localhost:4100) to see and compare eval runs, scores and traces.
- `pnpm --filter @omni/sandbox test:attacks` checks the sandbox lockdown.

A change to prompts or AI behaviour comes with an eval run. Evals are Mastra datasets and experiments: `syncDataset` and `runExperiment` in `packages/ai/evals/mastra.ts`.

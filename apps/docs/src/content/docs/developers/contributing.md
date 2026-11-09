---
title: Contributing
description: Running it locally, checks and evals.
sidebar:
  order: 2
---

```bash
pnpm install
cp .env.example .env    # point DATABASE_URL at a local Postgres with pgvector
pnpm dev                 # server :3000, worker, web :5173, sandbox
pnpm typecheck && pnpm lint
```

Read `AGENTS.md` first: it says how to work in this codebase, what needs asking first, and what never to do.

## Evals

A change to prompts or AI behaviour comes with an eval run. They need a shop with a model in the dev database.

- `pnpm --filter @omni/ai eval` runs the main ones and compares each score with the last run.
- `pnpm --filter @omni/ai eval triage jev` runs one eval (any folder in `packages/ai/evals`), with its options.
- `pnpm --filter @omni/sandbox test:attacks` checks the sandbox lockdown.
- `pnpm studio` opens Mastra Studio (http://localhost:4100) to see runs, scores and traces.

New evals use Mastra datasets and experiments: `syncDataset` and `runExperiment` in `packages/ai/evals/mastra.ts`.

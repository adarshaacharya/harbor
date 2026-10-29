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

| Command                                    | Checks                                                                |
| ------------------------------------------ | --------------------------------------------------------------------- |
| `pnpm --filter @omni/ai eval:triage`       | Decisions with Jev and the writing model (`decide` for the live path) |
| `pnpm --filter @omni/ai eval:guardrails`   | Tricks, false promises, wrong prices                                  |
| `pnpm --filter @omni/ai eval:policies`     | Delivery, payment and returns answers                                 |
| `pnpm --filter @omni/ai eval:shop-data`    | The owner assistant's numbers                                         |
| `pnpm --filter @omni/ai eval:photos`       | Reading photos and payment screenshots                                |
| `pnpm --filter @omni/ai eval:sandbox`      | The assistant's file jobs                                             |
| `pnpm --filter @omni/sandbox test:attacks` | The sandbox lockdown                                                  |

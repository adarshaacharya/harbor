---
title: Architecture
description: How the code is laid out and the rules it follows.
sidebar:
  order: 1
---

A pnpm monorepo on plain Node and Postgres.

| Part                                     | What it is                                                                    |
| ---------------------------------------- | ----------------------------------------------------------------------------- |
| `apps/web`                               | Vite + React app, TanStack Router and Query, shadcn/ui                        |
| `apps/server`                            | Hono API, auth (Better Auth), webhooks, the website chat widget's API         |
| `apps/worker`                            | pg-boss jobs: incoming messages, AI replies, sending, routines, email polling |
| `apps/standalone`                        | The server and worker in one process, for single-service hosts                |
| `apps/sandbox`                           | The assistant's Python runner, its own container                              |
| `apps/docs`                              | This site (Starlight)                                                         |
| `packages/ai`                            | Mastra agents, tools, guardrails, decisions, evals                            |
| `packages/db`                            | Drizzle schema and migrations, shop isolation with row-level security         |
| `packages/channels`                      | WhatsApp, Instagram, Messenger, email and Telegram adapters                   |
| `packages/env`                           | Install settings, checked at startup                                          |
| `packages/shared`, `storage`, `payments` | Types and schemas, files, payment links                                       |

## Shared parts of the AI

- **Shop context** (`packages/ai/src/shop-context.ts`): the shop's business details, discount rules, fees and catalogue, read one way by the sales agent, the reply guard and the judge.
- **Judge** (`packages/ai/src/judge.ts`): one 1–5 grading of a chat against that context, used by practice chats and quality checks.
- **Events** (`shop_events`): things that happened, from orders to `chat.idle`, `chat.busy` and `chat.handover` (with a typed reason). The worker's detector notices the ones no write announces; routines start on them, and the app's own listeners (memory, quality checks) run from `apps/worker/src/chat-events.ts`.
- **Evals** (`packages/ai/evals`): each reports with `recordEval`, and `pnpm --filter @omni/ai eval` compares runs.

Rules that hold everywhere: safety lives in code and the database, not prompts; customers are untrusted input; every shop's data is walled off; every AI call's cost is recorded. The full list is in `AGENTS.md`.

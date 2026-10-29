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
| `apps/sandbox`                           | The assistant's Python runner, its own container                              |
| `apps/docs`                              | This site (Starlight)                                                         |
| `packages/ai`                            | Mastra agents, tools, guardrails, decisions, evals                            |
| `packages/db`                            | Drizzle schema and migrations, shop isolation with row-level security         |
| `packages/channels`                      | WhatsApp, Instagram, Messenger, email and Telegram adapters                   |
| `packages/env`                           | Install settings, checked at startup                                          |
| `packages/shared`, `storage`, `payments` | Types and schemas, files, payment links                                       |

Rules that hold everywhere: safety lives in code and the database, not prompts; customers are untrusted input; every shop's data is walled off; every AI call's cost is recorded. The full list is in `AGENTS.md`.

---
title: Run it locally
description: Get the whole app running on your own computer to try it or change it.
sidebar:
  order: 1
---

Ten minutes from clone to a working shop on your computer.

## What you need

- **Node 24** and **pnpm 10**
- **Docker**, for the database
- **Python 3**, only for the assistant's file jobs (charts, Excel, PDFs)

## Start it

```bash
git clone https://github.com/adarshaacharya/omnichannel.git
cd omnichannel
pnpm install
pnpm bootstrap
pnpm dev
```

| Command | What it does |
| --- | --- |
| `pnpm bootstrap` | Makes `.env` with fresh secrets and starts Postgres in Docker. Safe to run again. |
| `pnpm dev` | Runs the API on `:3000`, the worker, the web app on `:5173` and the sandbox, all reloading on save. |

Open `http://localhost:5173`. Setup starts, and the first account you make is the owner.

Database migrations apply when the API starts, so there is no separate step.

## Give it an AI key

Keys are never read from `.env`. Paste one in the **Connect your AI** step of setup, or later in **Settings → Models, keys & usage**. It is saved encrypted in your local database.

Real AI calls cost money. A low-cost model is plenty for development.

## Your own Postgres

To skip Docker, use any PostgreSQL 17 with the `vector` extension:

```bash
sh scripts/setup.sh
```

Then set `DATABASE_URL` in `.env`.

## Try the channels

Website chat works straight away. WhatsApp, Instagram, Messenger and store webhooks need a public HTTPS address that reaches your computer. A free tunnel does it; see [Reach it from the internet while testing](/self-host/install/#reach-it-from-the-internet-while-testing).

## Where things are

| Folder | What it is |
| --- | --- |
| `apps/web` | The app you see: Vite, React, TanStack Router and Query, shadcn/ui |
| `apps/server` | The API: Hono, sign-in, webhooks, website chat |
| `apps/worker` | Background jobs: incoming messages, AI replies, sending, routines |
| `apps/standalone` | Server and worker in one process, for single-service hosts |
| `apps/sandbox` | The assistant's Python runner, in its own container |
| `apps/docs` | This site |
| `packages/ai` | Agents, tools, guardrails, routines, evals (Mastra) |
| `packages/db` | Schema and migrations (Drizzle), each shop walled off in the database |
| `packages/channels` | WhatsApp, Instagram, Messenger, email, Telegram |
| `packages/env` | Install settings, checked at startup |

## Useful commands

| Command | What it does |
| --- | --- |
| `pnpm typecheck` | Type-checks every package |
| `pnpm lint` | Lint and format check |
| `pnpm format` | Fixes formatting |
| `pnpm db:generate` | Makes a migration after you change `packages/db/src/schema.ts` |
| `pnpm --filter @omni/ai test` | Runs the tests. They never call an AI. |
| `pnpm --filter @omni/docs docs:dev` | Runs this site on `:4321` |
| `pnpm studio` | Opens Mastra Studio on `:4100` to look at AI runs and evals |

## When it doesn't start

- **"Missing" settings at startup:** the app lists what `.env` lacks. Run `pnpm bootstrap` again.
- **Can't reach the database:** Docker isn't running, or something else is using port 5432.
- **Port in use:** another copy is running. Stop it, or free ports 3000 and 5173.
- **Charts and files fail in Ask:** the sandbox needs Python 3. The rest of the app works without it.

Next: [Contributing](/developers/contributing/).

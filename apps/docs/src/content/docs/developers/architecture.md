---
title: Architecture
description: The apps and packages, how a customer message travels through them, and how shops are walled off.
sidebar:
  order: 2
---

Harbor is a TypeScript monorepo on Node and Postgres. Postgres is the only required service: it holds the data, the job queue and the live-update feed.

## The apps

| App | What it does | Talks to Postgres |
| --- | --- | --- |
| `apps/server` | Hono API on `:3000`: REST under `/api`, sign-in at `/api/auth`, channel webhooks, the website-chat API, `/mcp`, the `/ws` live feed, public pay and shop pages. Runs migrations on start. In production it can serve the built web app too (`WEB_DIST`). | Yes |
| `apps/worker` | Background jobs: incoming messages, AI replies, sending, routines, store sync, email polling. No HTTP port. | Yes |
| `apps/standalone` | Server and worker in one process, for hosts that run a single service | Yes |
| `apps/web` | The app owners use: Vite, React, TanStack Router and Query. Only calls the API. | No |
| `apps/widget` | The website chat bubble, a plain script served at `/widget.js`. Polls `/api/widget`. | No |
| `apps/sandbox` | Runs the owner assistant's Python jobs (charts, Excel, PDFs). No internet, no database, no keys. | No |
| `apps/studio` | Mastra Studio for looking at AI runs and evals. Development only. | Yes |

## Where the code lives

| Package | What it holds |
| --- | --- |
| `packages/ai` | Agents, tools, memory, Decisions, guardrails, routines and evals, on Mastra |
| `packages/db` | Drizzle schema and migrations, `inShop()`, secrets, data helpers |
| `packages/channels` | WhatsApp, Instagram, Messenger, email and website chat: parse webhooks, send messages. Also the team's Telegram bot. |
| `packages/connectors` | Bring products in from a store or sheet and keep them in sync |
| `packages/couriers` | Book and track deliveries |
| `packages/payments` | Payment providers, from Stripe to eSewa and Khalti |
| `packages/posts` | Publish to Facebook, Instagram and Telegram channels |
| `packages/http` | The one client for outside calls (Effect) |
| `packages/shared` | Zod schemas, queue names and permissions, shared by web and server |
| `packages/env` | Install settings, checked at startup |
| `packages/storage` | Uploads on disk or in an S3-compatible bucket |
| `packages/mail` | The app's own emails: invites and password links |
| `packages/log` | One Pino logger, shared with Mastra |

## The life of a message

A WhatsApp message, from webhook to reply:

1. **Webhook.** Meta posts to `/webhooks/whatsapp/:key`. The server checks the signature, saves the raw event to `webhook_events`, queues an `inbound-webhook` job and answers 200 at once (`apps/server/src/routes/webhooks.ts`).
2. **Into the shop.** The worker's `processInboundEvent` (`apps/worker/src/inbound.ts`) parses the event with the channel's adapter, finds the shop the account belongs to, and runs everything after inside `inShop(shop)`.
3. **Stored.** `processMessage` skips duplicates, reads photos, saves the message, handles STOP and ratings, then queues an `ai-reply` job two seconds later, so a burst of messages gets one answer.
4. **Gates.** `processAiReply` (`apps/worker/src/reply.ts`) checks the AI is on for the chat, that no newer message has arrived, and the shop, agent and chat spending limits. Then **Decisions** (`decideOnMessage`) checks for tricks, a request for a person, or nothing to answer.
5. **The agent.** `generateReply` (`packages/ai/src/reply.ts`) syncs the chat into memory and runs the Shop assistant with its tools.
6. **ReplyGuard.** Before anything is sent, the reply's prices are checked against the catalogue and its promises against the shop's rules. A failing reply gets one retry; a second failure hands the chat to the team.
7. **Deliver.** `deliverAiMessage` holds the reply for approval when the channel is set to drafts. Otherwise the message is saved as `pending` and a `send-message` job queued.
8. **Send.** `processSend` sends through the channel adapter. Temporary errors are retried; permanent ones mark the message failed and warn the owner.
9. **Receipts.** Delivered and read receipts arrive as more webhooks and update the message.

Website chat and email join the same path at step 2.

Each chat gets one reply at a time, and up to five chats are answered at once per worker.

## Jobs

The queue is [pg-boss](https://github.com/timgit/pg-boss), stored in Postgres. Queue names and retry rules are in `QUEUES` and `QUEUE_POLICIES` in `@harbor/shared`. Scheduled routines run on Mastra's scheduler inside the worker.

## Live updates

A Postgres trigger sends `pg_notify('harbor_events', …)` on every insert and update. The server keeps one connection listening and forwards each event over the `/ws` WebSocket to people signed in to that shop (`apps/server/src/realtime.ts`). The web app refetches the queries the change affects.

The owner assistant's answers stream separately, as AI SDK UI message streams.

## Shops are walled off

Every shop table has a `shop_id` and row-level security.

- `inShop(shop, fn)` (`packages/db/src/tenant.ts`) runs `fn` with the shop set. Each database connection it uses sets `app.shop_id` and switches to the `harbor_tenant` role, which can't bypass row-level security.
- `harbor_scope_to_shop('<table>')`, at the end of a table's migration, turns on row-level security with a policy that only returns rows for `app.shop_id`. The `shopId()` column fills itself in from the same setting.
- Requests pick the shop from the session and run inside `inShop`. So does every worker job.
- Code outside `inShop` sees every shop. It's kept to cross-shop work: routing a webhook to its shop, schedulers, public pay and chat lookups.
- The owner's data questions run as `harbor_analyst`: read-only, five seconds, 2,000 rows, no secret columns.

AI memory tables belong to Mastra and are kept apart by code, with the shop in every key, not by row-level security.

## Sign-in, settings and secrets

- **Sign-in** is [Better Auth](https://www.better-auth.com). A shop is a Better Auth organization.
- **Install settings** (database, storage, email) come from env through `@harbor/env`, checked with zod at startup. Never read `process.env` directly.
- **Shop settings** (AI keys, channel tokens, payment keys) live in the database, encrypted with `encryptSecret()` (AES-256-GCM). Keys rotate with `ENCRYPTION_KEYS_OLD` and `pnpm secrets:rotate`.
- **Files** go to disk or an S3-compatible bucket and are always served at `/uploads/...`.

## Outside calls

Calls to stores, couriers, payment providers and social platforms go through `@harbor/http`, built on [Effect](https://effect.website). Every call has a time limit, errors are typed (`CallProblem`), and a call is only retried when a second try can't do something twice, like booking a courier or charging a card twice.

Next: [How the AI works](/developers/agent-harness/).

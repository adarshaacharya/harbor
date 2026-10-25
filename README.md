# Omnichannel Inbox (working name)

Free, open-source, self-hosted inbox for WhatsApp, Instagram, Messenger, email and website chat, with an agentic AI that replies, captures leads and takes orders. Global, with first-class local plugins (starting with Nepal).

> Status: early skeleton. WhatsApp inbound → inbox → AI reply → send works end to end. See the [project plan](https://claude.ai/artifact/3eze9GKrSbhHkK36hc4qS3) for the full roadmap.

## Stack

| Part            | Tech                                                                        |
| --------------- | --------------------------------------------------------------------------- |
| Web inbox       | Vite, React 19, TanStack Router, TanStack Query, Tailwind CSS v4, shadcn/ui |
| API + webhooks  | Hono on Node 24                                                             |
| Background jobs | pg-boss (Postgres-backed, no Redis)                                         |
| AI agent        | Mastra (memory, tools, workflows), DeepSeek by default via the model router |
| Database        | PostgreSQL 17 + pgvector, Drizzle ORM                                       |

## Quick start (Docker)

```bash
cp .env.example .env   # fill in Meta and DeepSeek keys
docker compose up -d --build
open http://localhost:3000
```

## Local development

Requires Node 24, pnpm 10 and PostgreSQL 17 with the `vector` extension.

```bash
pnpm install
cp .env.example .env   # set DATABASE_URL to your local database
pnpm dev               # server :3000, worker, web :5173
```

The server applies migrations on start. After changing `packages/db/src/schema.ts`, run `pnpm db:generate` to create a new migration.

## Connect WhatsApp

1. Create a Meta developer app and add the WhatsApp product.
2. Set `META_APP_SECRET`, `META_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN` in `.env`.
3. Point the webhook to `https://<your-domain>/webhooks/whatsapp` with the same verify token, and subscribe to `messages`.
4. Send a message to your number; it appears in the inbox and the AI replies.

For local testing, expose port 3000 with a tunnel such as Cloudflare Tunnel.

## Layout

```
apps/
  server/     Hono API, Meta webhooks, serves the built SPA
  worker/     pg-boss jobs: inbound processing, AI replies, sending
  web/        React inbox
  widget/     Embeddable website chat widget (one script tag)
packages/
  db/         Drizzle schema, migrations, client
  ai/         Mastra instance, agents, tools
  channels/   Channel adapters (WhatsApp first)
  shared/     Types, Zod schemas, queue names
docker/       Dockerfile
```

## Scripts

| Command            | What it does                             |
| ------------------ | ---------------------------------------- |
| `pnpm dev`         | Run server, worker and web in watch mode |
| `pnpm build`       | Build all apps                           |
| `pnpm typecheck`   | Type-check every package                 |
| `pnpm lint`        | Biome lint and format check              |
| `pnpm db:generate` | Generate a migration from schema changes |

## Credits

The web app's layout, sidebar, command menu and settings pages are adapted from [shadcn-admin](https://github.com/satnaing/shadcn-admin) by Sat Naing (MIT, see `apps/web/LICENSE.shadcn-admin`).

## License

To be decided (AGPL-3.0 proposed). No paid tiers, ever.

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

On a server, one command installs the newest version (see the [install guide](apps/docs/src/content/docs/self-host/install.md)):

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/omnichannel/main/scripts/install.sh | sh
```

Or on a hosted platform: [Render, Railway or Fly.io](apps/docs/src/content/docs/self-host/hosted.md).

From the code:

```bash
sh scripts/setup.sh    # makes .env with its secrets
docker compose up -d --build
open http://localhost:3000
```

The first visit opens setup: create the owner account, then name the shop, connect AI and the rest. Only `OWNER_EMAIL` can create the owner account; without it, use the setup link the server prints when it starts.

## Local development

Requires Node 24, pnpm 10 and Docker (for the database).

```bash
pnpm install
pnpm bootstrap         # makes .env with its secrets and starts the database
pnpm dev               # server :3000, worker, web :5173
```

To use your own PostgreSQL 17 with the `vector` extension instead, run `sh scripts/setup.sh` and set `DATABASE_URL` in `.env`.

The server applies migrations on start. After changing `packages/db/src/schema.ts`, run `pnpm db:generate` to create a new migration.

## Files and email

Files (product photos, chat attachments, logos) are kept on disk unless the `S3_*` settings point to an S3-compatible bucket: Cloudflare R2, AWS S3, Backblaze B2 or MinIO. The bucket stays private; the server serves files at the same `/uploads/...` links. To move existing files, run `pnpm --filter @omni/storage move-to-bucket`.

With `SMTP_URL` and `EMAIL_FROM` set, the app emails password resets and teammate invites. Any SMTP server works; for Resend use `smtps://resend:<api key>@smtp.resend.com:465`. Without them, admins share temporary passwords instead.

## Sandbox

The owner's assistant makes charts, Excel exports and PDFs, and reads spreadsheets, in a sandbox: a separate service (`apps/sandbox`, image `docker/sandbox.Dockerfile`) with Python and the data packages. Docker Compose runs it on a private network with no internet, a read-only system and no keys except `SANDBOX_TOKEN`; each shop's session runs as its own user with time and memory limits. On other hosts, run it as its own service and set `SANDBOX_URL`, or leave `SANDBOX_TOKEN` empty to run without it. In development, `pnpm dev` starts it with your local `python3` (`pip install pandas openpyxl xlsxwriter matplotlib reportlab pdfplumber`); there it isn't walled off, so don't run untrusted jobs locally. Settings → System shows whether it works.

## Keys and secrets

AI keys (chat model, embeddings, voice notes), channel tokens, payment keys and bot tokens are entered in Settings and stored in the database, never read from `.env`. They are encrypted with AES-256-GCM using `ENCRYPTION_KEY`, and the settings pages only ever show their last four characters.

To rotate the key: put the current one in `ENCRYPTION_KEYS_OLD`, set a new `ENCRYPTION_KEY`, run `pnpm --filter @omni/db secrets:rotate`, restart, then remove the old key.

## Connect WhatsApp

1. Create a Meta developer app and add the WhatsApp product.
2. In Settings → Channels, click Connect on WhatsApp. The dialog shows your shop's webhook address and verify token.
3. Paste both into the Meta app's webhook settings and subscribe to `messages`.
4. Back in the dialog, enter the number's ID, its access token and the Meta app's secret, then Connect.
5. Choose an AI model and add its key in Settings → AI model.
6. Send a message to your number; it appears in the inbox and the AI replies.

Nothing goes in `.env`. Meta needs a public HTTPS address; for local testing, expose port 3000 with a tunnel such as Cloudflare Tunnel.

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
| `pnpm bootstrap`   | Make `.env` and start the database       |
| `pnpm dev`         | Run server, worker and web in watch mode |
| `pnpm build`       | Build all apps                           |
| `pnpm typecheck`   | Type-check every package                 |
| `pnpm lint`        | Biome lint and format check              |
| `pnpm db:generate` | Generate a migration from schema changes |

## Credits

The web app's layout, sidebar, command menu and settings pages are adapted from [shadcn-admin](https://github.com/satnaing/shadcn-admin) by Sat Naing (MIT, see `apps/web/LICENSE.shadcn-admin`).

## License

[AGPL-3.0](LICENSE). Use it, self-host it and change it freely; if you run a changed version as a service for others, share your changes under the same license. No paid tiers, ever.

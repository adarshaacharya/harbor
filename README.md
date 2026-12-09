# Harbor

Open-source, self-hosted shop inbox where an AI sells and supports your customers.

WhatsApp, Instagram, Messenger, email and website chat in one place. The AI answers from your product list, takes orders and hands over to a person when needed. You decide what it may do on its own.

> Harbor is in early development. Expect breaking changes.

## Features

- One inbox for every channel
- AI replies grounded in your products and your shop's own rules
- Orders, bookings, returns and payments from chat
- Approvals for anything that touches money, orders or what customers are told
- An assistant for the owner: reports, files and routines
- Bring your own AI key

## Install

On a server with Docker:

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh
```

Then open the address it prints and create the owner account.

See the [install guide](apps/docs/src/content/docs/self-host/install.md) or [hosted platforms](apps/docs/src/content/docs/self-host/hosted.md).

## Development

Requires Node 24, pnpm 10 and Docker.

```bash
pnpm install
pnpm bootstrap   # creates .env and starts the database
pnpm dev         # server, worker and web on http://localhost:5173
```

| Command | What it does |
| --- | --- |
| `pnpm typecheck` | Type-check every package |
| `pnpm lint` | Lint and format check |
| `pnpm --filter @harbor/ai test` | Run the AI tests (no AI calls) |
| `pnpm db:generate` | Create a migration after a schema change |

More in [run locally](apps/docs/src/content/docs/developers/run-locally.md).

## Built with

TypeScript, React, Hono, PostgreSQL, Drizzle and [Mastra](https://mastra.ai).

## Documentation

- [Quick start](apps/docs/src/content/docs/start/quick-start.md)
- [Connect your channels](apps/docs/src/content/docs/channels/overview.md)
- [Self-hosting](apps/docs/src/content/docs/self-host)

## Contributing

Issues and pull requests are welcome. Read the [contributing guide](apps/docs/src/content/docs/developers/contributing.md) first.

## License

[AGPL-3.0](LICENSE)

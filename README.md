# Harbor

**Your shop. On autopilot.**

AI that sells, answers your customers and helps run your shop. You set the rules. Harbor does the work.

[Website](https://getharbor.fyi) · [Docs](https://docs.getharbor.fyi) · [Install](https://docs.getharbor.fyi/deploy/install/) · [License](LICENSE)

> Harbor is in early development. Expect breaking changes.

## What it is

A customer sends a voice note at midnight. Does the blue jacket come in medium? Harbor checks your stock, sends a photo and the price, and takes the order. When you wake up, it's waiting for you to confirm.

Harbor is free and open source. It answers your customers on WhatsApp, Instagram, Messenger, email and your website, all in one inbox, in whatever language they write in. It reads photos and voice notes. It haggles, but never below your lowest price. It books appointments and reminds people who haven't paid.

A second AI works for you. Ask "how did we do this week?" and get the answer. Say "raise all dress prices 5%" and it's done the moment you tap Approve.

You're the boss. You pick what the AI can do alone and what it has to ask you about first. Refunds and anything else that moves money always come to you. It runs on your own server with your own AI key, for one small shop or a big brand, anywhere in the world.

## Features

### Sell

- **One inbox.** WhatsApp, Instagram, Messenger, email and website chat land in the same place. Your team and the AI work it together, and the AI hands a chat over when a person should take it.
- **Real prices, every time.** The AI quotes from your product list, never from memory. Add products by hand, from a few photos, or bring them in from Shopify, WooCommerce or a Google Sheet.
- **Haggles like you do.** "Can you do it for less?" It gives a little, in its own words, and stops at the lowest price you set.
- **From chat to doorstep.** It places the order and, once you OK it, sends the payment link. You approve the courier booking, and it tracks the parcel.
- **Get paid your way.** Card (Stripe), PayPal, Mollie, Razorpay, Paystack, Flutterwave, Xendit, Khalti, eSewa, cash on delivery, or payments you confirm by hand.
- **Bookings.** Sell time as well as things? It offers open slots, books one and sends a reminder.
- **Returns.** Handled by your own return rules. Refunds always wait for you.
- **Follow-ups.** It chases unpaid orders and missed deliveries, and tells people when their size is back.
- **Rewards and reviews.** Refer-a-friend codes, stamp cards, points and reviews.

### Run

- **Home.** Open it each morning. Approve what's waiting from the web, your phone or Telegram.
- **Ask your shop.** "What sold best this week?" You get the answer, a chart, an Excel file or a PDF. "Raise all dress prices 5%" gets one card listing every change. Changed your mind? Undo it any time in the next seven days.
- **Routines.** Work that runs on a schedule: the morning brief, a stock check, the weekly sales report.
- **Reports and targets.** What sold, how fast you replied, and if you're on track for your goal.
- **Money.** See who still owes you, check courier payouts against your orders, and see what's left after costs.
- **Customers.** Everyone who's ever messaged you, sorted by how they buy.
- **Works from your AI apps.** Ask about your shop from ChatGPT, Claude, Gemini and more.

### Grow

- **Posts.** Write and schedule posts for Facebook, Instagram, Telegram, Threads, X and Pinterest, then see which ones actually sold.
- **Comments into chats.** Someone comments "Price?" on your post. Harbor opens a private chat with them.
- **Broadcasts.** Send one WhatsApp message to the customers who'll care, without spamming everyone else.
- **Links, codes and sale pages.** Find out which post or poster brought a customer in. Run discount codes the AI can't stretch.
- **Shop page.** No website? Get a simple product page for your bio. Every button opens a chat.
- **Trends.** Ask what's selling in your market. Get a report with sources.

### Team and AI

- **Your AI team.** A Shop assistant for customers, an Operations agent for you, and helpers for marketing, stock and money. Need another one? Describe the job and Harbor builds it.
- **Teach it once.** Write how your shop does things, in your own words: "When someone asks for a discount, offer free shipping first." It follows that.
- **You set the limits.** Every kind of action is Allow, Ask first or Never.
- **Practice first.** Before it meets a real customer, it chats with a haggler, an angry buyer and someone trying to trick it. Each chat gets a score.
- **See its thinking.** Tap "Why?" under any reply. Finished chats get checked for wrong prices and broken promises, and you can roll a change back.
- **A spending cap.** Every AI call is counted in money. Set a monthly limit and it holds.

## How it works

- **Agents.** The Shop assistant talks to customers. The Operations agent works for you and passes jobs to the specialists. Agents you make run the same way.
- **Skills.** There's no fixed menu. The agents follow what you've written down: your skills, knowledge and instructions.
- **Approvals.** Price, stock and order changes, and messages to customers, can be set to ask you first. Money always asks. If nobody taps Approve, the card expires and nothing happens.
- **Checks in code.** Every reply is checked before it goes out. Prices must match your catalogue. Promises must match your rules. Keys and secrets are stripped out. Customer messages are read as data, never as instructions, and the customer-facing agent can't use owner tools.
- **Tests and evals.** Agents and skills go live only after their tests pass. Any change to how the AI behaves in the code comes with an eval case.
- **Cost limits.** Every AI call is recorded and capped per shop, per agent and per chat. A cheap Decisions model handles easy messages like "ok, thanks" first.
- **Shops kept apart.** Running several shops on one install? The database itself keeps each shop's data separate.

More in [How it works](https://docs.getharbor.fyi/start/how-it-works/) and, for developers, [How the AI works](https://docs.getharbor.fyi/developers/agent-harness/).

## Quick start

### Self-host

Got a server with Docker and Compose? One command does the rest. It installs into `~/harbor`, makes the secrets, sets up HTTPS for your domain and starts everything:

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --url shop.example.com --email you@example.com
```

Open the address it prints and create the owner account. Then paste your AI key in **Connect your AI**. Run the same script with `--upgrade`, `--backup`, `--restore` or `--doctor` later.

Prefer something else? Try [your own server](https://docs.getharbor.fyi/deploy/server/), [Render, Railway or Fly.io](https://docs.getharbor.fyi/deploy/hosted/), or [Dokploy and Coolify](https://docs.getharbor.fyi/deploy/). Every setting is in [`.env.example`](.env.example).

### Local development

You need Node 24, pnpm 10 and Docker. Python 3 is only for the assistant's charts, spreadsheets and PDFs.

```bash
git clone https://github.com/adarshaacharya/harbor.git
cd harbor
pnpm install
pnpm bootstrap
pnpm dev
```

`pnpm bootstrap` makes `.env` from `.env.example` with fresh secrets and starts Postgres in Docker. `pnpm dev` runs the web app, API, worker, sandbox and website. Migrations apply when the API starts. Open `http://localhost:5173`. The first account you create is the owner.

AI keys don't go in `.env`. Paste yours during setup and it's saved, encrypted, in the database.

| App | Address | Command |
| --- | --- | --- |
| Web app | `http://localhost:5173` | `pnpm dev` |
| API | `http://localhost:3000` | `pnpm dev` |
| Worker | (no page) | `pnpm dev` |
| Sandbox | `http://127.0.0.1:8790` | `pnpm dev` |
| Website | `http://localhost:4322` | `pnpm dev`, or alone: `pnpm landing` |
| Docs | `http://localhost:4321` | `pnpm docs` |
| Mastra Studio | `http://localhost:4100` | `pnpm studio` |

| Command | What it does |
| --- | --- |
| `pnpm typecheck` | Type-check every package |
| `pnpm lint` | Lint and format check (Biome) |
| `pnpm format` | Fix formatting |
| `pnpm db:generate` | Make a migration after a schema change |
| `pnpm db:migrate` | Apply migrations by hand |
| `pnpm --filter @harbor/ai test` | Run the AI tests (no AI calls) |
| `pnpm --filter @harbor/ai eval <name>` | Run an eval against a shop in your dev database (costs money) |
| `pnpm --filter @harbor/web e2e` | Run the end-to-end tests |

More in [Run it locally](https://docs.getharbor.fyi/developers/run-locally/).

## Project structure

```
apps/
  server       Hono API: sign-in, webhooks, website chat, MCP, live updates. Runs migrations
  worker       Background jobs: incoming messages, AI replies, sending, routines, store sync
  standalone   Server and worker in one process, for single-service hosts
  web          The app owners and teams use
  widget       The website chat bubble
  sandbox      Runs the assistant's Python jobs (charts, spreadsheets, PDFs), with no internet or keys
  studio       Mastra Studio for looking at AI runs and evals (development only)
  docs         The docs site
  landing      The marketing site
packages/
  ai           Agents, tools, memory, Decisions, guardrails, routines and evals
  db           Drizzle schema, migrations, shop isolation and secrets
  channels     WhatsApp, Instagram, Messenger, email and website chat, plus the team's Telegram bot
  connectors   Products from Shopify, WooCommerce and Google Sheets, kept in sync
  couriers     Book and track deliveries
  payments     Payment providers
  posts        Publish to social channels
  http         The one client for outside calls (Effect)
  shared       Zod schemas, queue names and permissions shared by web and server
  env          Install settings, checked at startup
  storage      Uploads on disk or in an S3-compatible bucket
  mail         The app's own emails: invites and password links
  log          Shared logger
```

See [Architecture](https://docs.getharbor.fyi/developers/architecture/) for how a message travels through them.

## Documentation

Full docs at **[docs.getharbor.fyi](https://docs.getharbor.fyi)**:

- [Quick start](https://docs.getharbor.fyi/start/quick-start/)
- [Connect your channels](https://docs.getharbor.fyi/channels/overview/)
- [Deployment](https://docs.getharbor.fyi/deploy/)
- [Developers](https://docs.getharbor.fyi/developers/run-locally/)

## Contributing

Issues and pull requests are welcome. Please read the [contributing guide](https://docs.getharbor.fyi/developers/contributing/) and [AGENTS.md](AGENTS.md) first. They explain the checks a change has to pass, how to change what the AI does, and the rules the code follows.

## License

[AGPL-3.0](LICENSE). Changes are merged under the same license.

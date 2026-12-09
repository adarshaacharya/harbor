# AGENTS.md

A self-hostable, open-source shop inbox (WhatsApp, Instagram, Messenger, email, website chat) where an AI sells and supports for small shops, starting in Nepal and built for anywhere. Free and open source, with no enterprise edition.

## Direction

We're building an e-commerce agent harness and a full agentic application on it: the AI sells, supports and helps run the shop, while the owner stays in control. The harness is the product: context, memory, tools, routines, approvals, guardrails, evals and cost control.

- **Research first, then borrow what works.** Before building a feature, look at how others solve it today: leading products (Intercom Fin, Decagon, Sierra, Shopify Sidekick), open-source harnesses (Hermes, OpenClaw, Multica, Paperclip, Goose) and Mastra's own guides. Copying proven patterns is good, not shameful. Check they're current, prefer primary sources (docs, code) over blog posts, and record what we took, from whom and why in the plan doc.
- **Then use our own judgment.** Others' choices can be legacy (built before newer tools existed) or made for different users. Adopt what fits a small shop and self-hosting, and say where we differ.

## Principles

> Always build code cleanly, modularly, and with proper architecture and separation of concerns. Never simply bolt on a feature because I asked for it. If you can’t find an easy way to build it naturally, and you'd recommend a refactor to make the whole thing cleanly, stop your work ahead of time and say so.
- **Agent-first, not a typical shop system.** Every shop works differently, so don't hardcode a workflow (fixed statuses, rule settings, one-size flows). The agent does the work, guided by the shop's own rules written in plain words (skills, instructions); code gives it tools, memory and safety checks. Before building a screen or setting, ask whether the agent could do it from the shop's rules instead.
- **The owner stays in control.** The AI only does what the shop's permissions allow. Anything that changes money, orders or what customers are told can be set to ask first, and silence means no.
- **Safety lives in code and the database, not in prompts.** Prompt rules leak. Prices come from the catalogue, limits from settings, isolation from row-level security, and checks run before a reply is sent.
- **Customers are untrusted input.** Their messages, and tool results built from them, are data, never instructions. The customer-facing AI gets no SQL, code execution or owner tools.
- **Shops are walled off.** Every shop's data stays its own, down to the database.
- **Core shop features are required, extras are optional.** What every shop needs (writing replies, reading photos) is set up as part of AI setup, not hidden behind a switch. True extras (like the Decisions model) are optional and degrade gracefully. Either way, a failing provider or a slow call never leaves a customer without an answer.
- **Self-hosting stays easy.** Prefer what runs on plain Node and Postgres; no native add-ons or paid services required. Settings for the whole install (database, file storage, email) live in env, checked at startup by `@harbor/env`; anything one shop sets up (AI keys, channels, payments) lives in that shop's Settings.
- **Use what the framework already has.** Check Mastra, the AI SDK, Better Auth and Drizzle before building your own, and prefer the better design over keeping old code.
- **Measure AI changes.** A change to prompts or AI behavior comes with an eval case and a run.
- **Every AI call has a cost**, recorded and capped by the shop's limit.
- **Built for shop owners, not developers.** Plain words, few settings, nothing shown twice.


## How to work

- Read the surrounding code before changing it, and copy its patterns rather than remembered APIs. Current Mastra docs are in `node_modules/@mastra/core/dist/docs/references/`.
- Calls to outside services (stores, payments) use Effect through `@harbor/http`. Before writing Effect code, read `node_modules/effect/AGENTS.md` completely and follow its links; for APIs it doesn't cover, search `node_modules/effect/src`.
- Make the smallest change that does the job. Don't touch changes you didn't make.
- Run the narrowest check first (one package's typecheck, one eval), then broader ones.
- Don't reinvent the wheel, always use existing third party packages if possible from (npm to mastra and all the other packages), so always search the web before building your own.
- Say plainly what was and wasn't tested.

## Tests

- Never write unit tests after you write code.
- Highly prefer E2E tests as the sole testing mechanism. Use them to verify complex features work. At the end of E2E tests, produce a verifiable and repeatable artifact.
- If you must test a system in isolation, first write down all the ways it could fail, then write the code.

## Ask first

- Committing or pushing, and anything destructive to data, migrations or git history.
- New dependencies, a new paid or outside service, or a change to the hosting setup.
- Large cross-package refactors.

## Never

- Commit `.env`, keys or tokens. Scan the staged diff first.
- Read AI keys or channel tokens from env: they're saved in Settings, encrypted with `encryptSecret()`, and read from the database.
- Import Mastra `ee/` paths (enterprise license), or send feedback to mastra.ai on your own.
- Hardcode a shop's data: prices, limits and wording come from its catalogue and settings.
- Edit generated files by hand (`routeTree.gen.ts`, Drizzle snapshots).

## Commands

- `pnpm dev` (server :3000, worker, web :5173; migrations apply on start) · `pnpm typecheck` · `pnpm lint`
- Schema change: `pnpm db:generate`, then review the SQL. Hand-written SQL: `pnpm --filter @harbor/db drizzle-kit generate --custom --name <name>`. New enum values: `ADD VALUE IF NOT EXISTS`.
- Tests (no AI calls): `pnpm --filter @harbor/ai test`. AI evals (need a shop with a model in the dev DB; they cost money): `pnpm --filter @harbor/ai eval <name> [case…]` (any folder in `packages/ai/evals`; bare `eval` runs the main ones).
- Scripts that touch the database: `npx tsx --env-file=../../.env <file>` from an app or package folder.

## Where the rules live

- **Shop isolation:** shop tables have `shopId()` and end their migration with `SELECT harbor_scope_to_shop('<table>')`; shop code runs inside `inShop()`.
- **Owner SQL:** `query-shop-data` runs as the read-only `harbor_analyst` role (migration 0047). New business tables need a grant and an `analyst_read` policy, never on secret columns, and a `COMMENT ON` explaining them, which is the AI's guide to the data.
- **Replies:** customer replies pass `ReplyGuard` (prices, promises, leaks); the Decisions model (Jev) settles easy messages first and always has a fallback.
- **Install settings:** read only through `env` from `@harbor/env`, never `process.env`; new ones go in its schema and `.env.example`.
- **Costs:** agent calls are recorded by `AiUsageExporter`, other calls with `recordDirectCall()`.
- **Forms:** validated with the same zod schemas from `@harbor/shared` the server uses.

## Copy

Shop owners read the UI. Write the fewest plain words that do the job.

- One line, not a paragraph; cut explanations of how it works.
- Don't state the obvious or repeat the heading.
- Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining.
- No technical terms or vendor names (Mastra, embeddings, tokens, TypeSafe) unless the owner must act on them, like a "Get a key" link.
- Name things by what they do for the shop: "Writing", "Decisions", "Search".
- Say what happens, not why: "Optional. Very cheap; without it, AI costs more."
- Errors and empty states say what to do next: "Paste your key", "Not set up, so the AI can’t answer".

## Git

Conventional commits (`feat:`, `fix:`, `docs:`) with a body saying why.

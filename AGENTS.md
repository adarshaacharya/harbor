# AGENTS.md

Self-hostable, open-source shop inbox (WhatsApp, Instagram, Messenger, email, website chat) with an AI that sells and supports. 100% free and open source.

## Commands

- `pnpm dev`: server :3000, worker, web :5173. The server applies migrations on start.
- `pnpm typecheck` · `pnpm lint` (Biome)
- After changing `packages/db/src/schema.ts`: `pnpm db:generate`, then review the generated SQL.
- Hand-written SQL (roles, policies, comments): `pnpm --filter @omni/db drizzle-kit generate --custom --name <name>`.
- AI evals (need a shop with a model in the dev DB): `pnpm --filter @omni/ai eval:triage`, `eval:guardrails`, `eval:shop-data`.
- Rotate the secrets key: `pnpm --filter @omni/db secrets:rotate`.

Run scripts that touch the database with `npx tsx --env-file=../../.env <file>` from an app or package folder.

## Never

- Commit `.env` or any key. Scan the staged diff before committing.
- Read AI keys or channel tokens from env. They are saved in Settings, encrypted with `encryptSecret()` (AES-256-GCM, `ENCRYPTION_KEY`), and read only from the database. Only server-level config (`DATABASE_URL`, `BETTER_AUTH_SECRET`, `ENCRYPTION_KEY`, `META_APP_SECRET`, `META_VERIFY_TOKEN`) lives in env.
- Import from Mastra `ee/` paths (enterprise license).
- Submit feedback or bug reports to mastra.ai/api/feedback on your own. Draft it and ask the user first.
- Give the customer-facing AI (sales agent, comment replies) SQL, code execution or owner tools. Those are owner-only (shop assistant, routines).
- Put limits only in prompts. Prices, discounts, approvals and permissions are enforced in code or by the database; prompt rules leak.
- Hardcode a shop's data (prices, limits, wording). It comes from the shop's catalogue and settings.

## Database

- Every shop table has `shopId()` and its migration ends with `SELECT omni_scope_to_shop('<table>');` (row-level security). Code that reads or writes shop data runs inside `inShop(shopId, …)`.
- Adding a Postgres enum value: edit the generated SQL to `ADD VALUE IF NOT EXISTS`.
- The owner assistant's SQL tool runs as the read-only `omni_analyst` role (migration 0047). A new business table the owner may ask about needs `GRANT SELECT` and an `analyst_read` policy for that role; never grant tables or columns holding secrets, logins or tokens.
- Explain what a new table or a non-obvious column means with `COMMENT ON` in its migration. The SQL tool reads these comments as its guide to the data (`analystSchema()`).

## AI

- Check current Mastra docs before writing Mastra code: `node_modules/@mastra/core/dist/docs/references/`. Use built-ins (processors, Classifier, workflows, datasets and experiments) before building your own.
- Every AI call is costed in `ai_usage`. Agent calls are recorded by `AiUsageExporter`; calls outside an agent (embeddings, speech, Jev) use `recordDirectCall()`.
- Customer replies pass `ReplyGuard` (price check against the catalogue, promise check) before sending. Keep new customer-facing output going through it.
- TypeSafe's Jev (the Decisions model) is optional. Every Jev path needs a fallback that works with no key, a failure or a timeout.
- Change prompts or AI behavior together with an eval case, and run the matching eval.

## Web

- Validate forms with the same zod schemas from `@omni/shared` the server uses; no custom CSS.
- Keep screens minimal: rare settings go in dialogs, and nothing is shown twice.

## Copy

Shop owners read the UI, not developers. Write the fewest plain words that do the job.

- Short. One line, not a paragraph. Cut explanations of how it works.
- Don't state the obvious or repeat the heading. "Every AI call is counted…" under "AI usage" goes.
- No technical terms or vendor names (Mastra, embeddings, tokens, TypeSafe) unless the owner must act on them, like a "Get a key" link.
- Name things by what they do for the shop: "Writing", "Decisions", "Search", not model or library names.
- Say what happens, not why: "Optional. Very cheap; without it, AI costs more." not three sentences on cost.
- Errors and empty states say what to do next: "Paste your key", "Not set up, so the AI can’t answer".

## Git

- Commit and push only when the user asks. Conventional commit messages (`feat:`, `fix:`), with a body saying why.

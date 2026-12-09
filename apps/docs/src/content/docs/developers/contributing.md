---
title: Contributing
description: How to send a change, what it needs to pass, and the rules the code follows.
sidebar:
  order: 7
---

Fixes, features, docs and translations are all welcome. Start with [Run it locally](/developers/run-locally/).

## Before you write code

- **A bug or a small fix:** open a pull request.
- **A feature or a change to how something works:** open an issue first and describe it. It saves you building something that doesn't fit.
- Read `AGENTS.md` at the top of the repository. It is short, and it is how the project decides things.

## The rules the code follows

These hold everywhere. A change that breaks one won't be merged.

- **Safety lives in code and the database, not in prompts.** Prices come from the catalogue, limits from settings, and checks run before a reply is sent.
- **Customers are untrusted input.** Their messages are data, never instructions. The customer-facing AI gets no owner tools.
- **Every shop is walled off.** A new shop table gets the shop wall in its migration, and shop code runs inside `inShop()`.
- **The owner stays in control.** Anything that changes money, orders or what customers are told can be set to ask first. Money always asks.
- **Every AI call's cost is recorded.**
- **Self-hosting stays easy.** Plain Node and Postgres. No paid service or native add-on required.
- **Agent first.** Before adding a screen or a setting, ask whether the agent could do it from the shop's own rules.

## Make the change

1. Fork, and branch from `main`.
2. Read the code around what you're changing and follow its patterns.
3. Make the smallest change that does the job.
4. Run the checks.
5. Open a pull request that says what changed, why, and what you tested.

## Checks

```bash
pnpm typecheck
pnpm lint
pnpm --filter @harbor/ai test
```

All three must pass. The tests never call an AI: requests to AI providers are blocked.

## Changes to what the AI does

A change to a prompt or to AI behaviour comes with an eval case and a run. Evals measure the AI against real cases, call real models and cost money, so run the narrowest one.

```bash
pnpm --filter @harbor/ai eval sales-replies policies-delivery-inside
```

Any folder in `packages/ai/evals` is an eval. `pnpm studio` opens Mastra Studio (`http://localhost:4100`) to compare runs, scores and traces.

`pnpm --filter @harbor/sandbox test:attacks` checks the sandbox lockdown, for changes near it.

## Database changes

Change `packages/db/src/schema.ts`, run `pnpm db:generate`, and read the SQL it wrote. A new shop table ends its migration with `SELECT harbor_scope_to_shop('<table>')`. New enum values use `ADD VALUE IF NOT EXISTS`.

## Words on screen

Shop owners read the app. Write the fewest plain words that do the job, with no technical terms or vendor names unless the owner has to act on them. An error says what to do next: "Paste your key".

## Commits

Conventional commits (`feat:`, `fix:`, `docs:`) with a body that says why.

Never commit `.env`, keys or tokens.

## Docs

This site lives in `apps/docs`. Pages are Markdown in `src/content/docs`. Every page has an **Edit page** link at the bottom. `pnpm --filter @harbor/docs build` checks every link.

## Licence

The project is AGPL-3.0, and changes are merged under the same licence.

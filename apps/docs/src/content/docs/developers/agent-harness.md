---
title: How the AI works
description: "The agent harness: agents, tools, approvals, guardrails, Decisions, memory, costs and routines, and where each lives in the code."
sidebar:
  order: 3
---

The model writes. Everything around it, deciding what it may see, do and send, is the harness, and it is most of the code in `packages/ai`. It is built on [Mastra](https://mastra.ai).

The rule behind it: **safety lives in code and the database, not in prompts.** A prompt can be talked around; a price check can't.

## Agents

All agents are registered on one Mastra instance in `getMastra()` (`packages/ai/src/index.ts`). Mastra stores its runs, memory and traces in the `mastra` schema of the same Postgres.

| Agent | File | Notes |
| --- | --- | --- |
| **Shop assistant** (customer-facing) | `agents/sales-agent.ts` | `salesAgent` has chat memory. `salesDraftAgent` is the same agent without memory, for drafts and test chats. Up to 10 steps and 180 seconds a reply. |
| **Operations agent** (owner-facing) | `agents/shop-assistant.ts` | A durable agent: a run survives a reload or restart. Up to 16 steps. Hands work to specialists and background jobs. |
| **Owner-made agents** | `agents` table, `packages/db/src/agents.ts` | `kind` is `customer` or `owner`. Owner agents run on the Operations agent's harness as specialists (`agents/specialists.ts`); customer agents run on the Shop assistant's. |

Instructions, model, tools and skills are functions of the run's request context, so an owner's edit applies on the next run. The shop's own words are added after the built-in rules and never replace them (`agents/owner-words.ts`).

**Models.** `resolveModel()` (`model.ts`) builds the model from the shop's saved settings. Keys are decrypted from the database, never read from env. An agent can have its own model and a cheaper one for routines; it falls back to the shop's.

## Tools

Tools are Mastra `createTool`. The customer-facing agent gets a fixed list (`agents/sales-agent.ts`), filtered by:

- the shop's AI permissions: a tool set to **never** is removed,
- the tool groups the owner gave that agent (`agents/customer-tools.ts`).

It never gets SQL, the sandbox, code mode or owner tools.

A tool that **changes the shop** uses `changeTool()` (`change-tool.ts`):

```ts
// packages/ai/src/expense-tools.ts, shortened
const recordExpense = changeTool({
  id: 'record-expense',
  description: 'Record something the shop spent outside its orders on the Money page.',
  inputSchema: z.object({ amount: z.number().positive(), category: z.string(), spentOn: z.iso.date() }),
  // What the owner sees on the card, or { error } for the agent to fix without asking anyone.
  check: async (i) => ({
    card: { title: `Record ${i.amount} for ${i.category}`, link: '/money?tab=expenses', risk: 'low', undo: 'yes' },
  }),
  // Runs only after Approve.
  execute: async (i) => {
    await addExpense(getDb(), i, { createdBy: 'ai' })
    return { ok: true, done: 'Recorded on the Money page.' }
  },
})
```

`check` builds the card, the run pauses for **Approve**, and `execute` runs as the AI so the change history says who did it. A card marked `risk: 'high'` always asks, even when the owner has said **Always allow**.

**Owner data questions** go through `query-shop-data`, which runs SQL as the read-only `harbor_analyst` role. See [Architecture](/developers/architecture/#shops-are-walled-off).

## Permissions and approvals

Each action has a mode, `auto`, `ask` or `never` (`PermissionMode` in `@harbor/shared`). The app calls them Allow, Ask first and Never.

- **Customer side.** A held action becomes an `approvals` row through `requestApproval()` (`packages/db/src/approvals.ts`). `decideApproval()` (`packages/ai/src/approvals.ts`) refuses expired asks, and money approvals from anyone but an owner or admin.
- **Owner side.** Mastra's tool approval pauses the run and `recordOwnerAsk()` saves the card. `answerShopAssistant()` resumes it with approve or decline.
- **Silence means no.** Every ask expires (`ASK_EXPIRY_MS` in `packages/shared/src/asks.ts`): a payment link after 2 hours, a change after 24 hours. `apps/worker/src/approval-expiry.ts` drops expired drafts and hands those chats to the team.
- **Always allow** rules skip the card, except for high-risk changes and runs that have read outside words.
- Money always asks. Connector tools that move money can't be set to `auto`.

## Guardrails

Everything in `packages/ai/src/guardrails/`.

| Guard | Does |
| --- | --- |
| `UntrustedInputLock` | Once a run has read customer or outside words, every change asks again, even if it was allowed |
| `ToolResultCleaner` | Strips hidden characters from every tool result |
| `ReplyGuard` | Checks the final reply: prices against the catalogue, promises against the shop's rules and the agent's **never** rules, leaked internals and unfilled placeholders. One retry, then the chat goes to a person. |
| Secret filter | Redacts keys and tokens from replies |
| `LoopGuard` | The same tool with the same input: a nudge on the third call, a stop on the fourth |
| Skill checks (`skill-checks.ts`) | Holds an action until the chat shows its condition, like a confirmed address before **Place order** |
| Routine guard (`routines/guard.ts`) | A routine only uses an outside service when its own words ask for it |

Customer messages, and tool results built from them, are data. They never become instructions.

## Decisions

Before the Shop assistant writes, a quick, cheap call decides: does this need a reply, a person, a label? (`triage/decide.ts`)

It uses [TypeSafe](https://typesafe.ai)'s Jev when the shop has it, otherwise the shop's chat model. Jev gets 3 seconds, the chat model 6. On no model, an error or a timeout it returns nothing and the reply goes ahead. Unsure scores get a second opinion from the writing model (`guardrails/second-opinion.ts`).

Decisions makes the AI cheaper and safer, but a reply never depends on it.

## Memory

| Kind | Where | What |
| --- | --- | --- |
| **Customer facts** | `contacts.attributes` | Size, city, preferences, notes, each with where and when it was said. Written by `update-customer-profile`. Private fields are stored apart and never read. |
| **Chat memory** | `chat-memory.ts` | A Mastra thread per conversation with observational memory. `syncChat()` copies our `messages` table in, which stays the record. |
| **Agent memory** | `agent-memory.ts` | One Markdown note per agent per shop, up to 4,000 characters |
| **Knowledge** | `searchKnowledge()` in `packages/db/src/ai.ts` | Full-text, trigram and pgvector search together. Without an embedding model, word search only. |

## Costs

Every model call is recorded. `AiUsageExporter` (`usage.ts`) is a Mastra observability exporter that writes one `ai_usage` row per call and sends alerts at 50, 80 and 100% of the monthly limit. Calls outside an agent, like embeddings and speech-to-text, use `recordDirectCall()`.

| Limit | Default | Checked in |
| --- | --- | --- |
| Shop, per month | Owner sets | Worker before a reply, routines, specialists, background jobs |
| Agent, per month | Owner sets | Worker before a reply, routines |
| Chat, per day | $1 | Worker before a reply; hands the chat over |
| Task | $0.50 | `TaskCostCap`: one last call without tools, then stop |

## Routines

A routine is an agent run on a schedule or an event (`routines/run.ts`). Its saved words are its runbook. It reports with a `report` tool, gets connector tools in unattended mode (`auto` only), runs at most 48 times a day, and switches itself off after three failures in a row. Schedules are Mastra workflow schedules that hand off to the job queue; the worker runs them in `apps/worker/src/routines.ts`.

## Sandbox and code

Owner agents only. `shopWorkspace()` (`sandbox.ts`) connects to `apps/sandbox`: Python, no internet, no keys, data passed in as CSV through the read-only analyst role. `combine_lookups` is Mastra code mode on QuickJS, with read-only tools.

## Seeing what happened

Traces are saved to Postgres with sensitive data filtered, and kept for `AI_LOG_DAYS` (14 by default). The owner's **Why?** under a reply reads them (`inspect.ts`). Developers open them in Mastra Studio:

```bash
pnpm studio
```

Next: [Extend Harbor](/developers/extend/).

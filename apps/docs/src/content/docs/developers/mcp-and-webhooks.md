---
title: MCP and webhooks
description: The two ways other software talks to a Harbor shop, what each exposes, and how they're secured.
sidebar:
  order: 6
---

A shop has two doors for other software:

| | Direction | For |
| --- | --- | --- |
| **MCP server** at `/mcp` | In: other software asks the shop and makes changes | Claude, ChatGPT, agents, scripts |
| **Webhooks** | Out: the shop tells other software what happened | Zapier, n8n, Make, your own system |

There is no public REST API. The routes under `/api` are the web app's own, tied to a signed-in session, and may change in any release. Build on MCP and webhooks.

## MCP server

`/mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server over streamable HTTP, built with Mastra's `MCPServer` (`packages/ai/src/mcp.ts`, mounted in `apps/server/src/routes/mcp.ts`).

### Signing in

Two ways, and both act as one teammate, in one shop, with that teammate's role. Row-level security applies as it does in the app.

- **OAuth 2.1**, for Claude, ChatGPT and other MCP apps. Better Auth is the authorization server: discovery is at `/.well-known/oauth-protected-resource`, and the app registers itself and sends the owner to sign in and pick a shop. Changes need the `shop:write` scope, which the owner grants by ticking **Allow changes**. Disconnecting in Settings cuts access at once.
- **Personal tokens**, for scripts and your own agents: **Settings → MCP & message apps → Any MCP app → Personal tokens**. A token starts with `harbor_`, can **Look things up** or **Look up and make changes**, and is limited to 120 requests a minute. Only its hash is stored, so copy it when it's made.

```json
{
  "mcpServers": {
    "my-shop": {
      "url": "https://shop.example.com/mcp",
      "headers": { "Authorization": "Bearer harbor_…" }
    }
  }
}
```

### Tools

| Tool | Does |
| --- | --- |
| `ask_shop` | Asks the Operations agent anything, in plain words. It answers from the shop's data with its own tools. |
| `shop-stats` | Sales and order numbers for a period |
| `find-orders`, `find-customers`, `find-chats` | Search |
| `customer-insights`, `who-to-message` | Who buys what, who to reach out to |
| `stock-levels` | Stock by product and option |
| `recent-posts` | Social posts and how they did |
| `update-stock`, `update-price`, `update-order` | Change the catalogue or an order |
| `set-ai-replies` | Turn the AI on or off |
| `message-customer` | Send a customer a message |
| `return-received` | Mark a return as received |
| `schedule-post` | Schedule a social post |

The list is `assistantTools` in `packages/ai/src/agents/shop-assistant.ts`.

### Changes are confirmed

Every tool that changes the shop takes a `confirmed` flag:

1. Called with `confirmed: false`, it changes nothing and returns `{ ok: false, needsConfirmation: true, preview }`, the same card the app would show.
2. The calling app shows it to its user.
3. Called again with `confirmed: true`, the change runs.

A read-only token or a connection without `shop:write` gets an error instead. The change runs with the same checks as in the app, and is recorded as made over MCP.

## Webhooks

Owners add them in **Settings → Connectors → Webhooks**. Delivery runs in the worker (`apps/worker/src/webhooks.ts`).

### Events

| Type | When |
| --- | --- |
| `order.placed` | An order is placed in a chat or the app |
| `order.confirmed`, `order.paid`, `order.cancelled`, `order.fulfilled` | Its status changes |
| `order.returned` | A return is received |
| `stock.low`, `stock.back` | An option runs low, or comes back |
| `chat.waiting` | A customer waited over an hour |
| `chat.handover` | The AI handed a chat to the team |
| `post.scheduled`, `post.published`, `post.failed` | A social post's progress |

The list is `WEBHOOK_EVENTS` in `@harbor/shared`.

### Payload

```json
{ "type": "order.paid", "timestamp": "2026-11-06T10:00:00Z", "version": 1, "data": { "summary": "…", "order": { } } }
```

`data` holds what you'd need to act, never internal notes or keys. A full example is on [Send events to other apps](/connect/webhooks/).

### Signing and retries

Requests follow [Standard Webhooks](https://www.standardwebhooks.com/), with `webhook-id`, `webhook-timestamp` and `webhook-signature` headers. Verify with any Standard Webhooks library:

```ts
import { Webhook } from 'standardwebhooks'

const event = new Webhook(secret).verify(rawBody, headers)
```

- Answer any 2xx within 15 seconds. Redirects count as failures.
- Failed deliveries retry after 5 seconds, 5 minutes, 30 minutes, then 2, 5, 10, 14, 20 and 24 hours.
- `webhook-id` stays the same on every retry: use it to drop repeats. Events can arrive out of order.
- Only public `https://` addresses are accepted.

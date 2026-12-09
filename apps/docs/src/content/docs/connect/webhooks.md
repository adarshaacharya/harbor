---
title: Send events to other apps
description: "Webhooks: send new orders, stock alerts and waiting chats to Zapier, n8n, Make or your own system."
sidebar:
  order: 3
---

A webhook sends something that happens in your shop, like a new order, to another app as it happens. Tools like **Zapier**, **n8n** and **Make** give you an address to send it to, and then do whatever you like with it: add a row to a Google Sheet, post in Slack, create an invoice.

## Set one up

1. In the other app, start with its webhook trigger and copy the address it gives you:
   - **Zapier:** a new Zap with **Webhooks by Zapier → Catch Hook**.
   - **n8n:** a **Webhook** node, method POST. Use the production URL once your workflow is active.
   - **Make:** a scenario starting with **Webhooks → Custom webhook**.
2. Here, open **Settings → Connectors → Webhooks → Add webhook**, paste the address and tick the events you want.
3. Click **Send test**. A made-up order arrives in the other app, so you can map its fields.

## Events

| Event | Type | Sent when |
| --- | --- | --- |
| New order | `order.placed` | An order is placed in a chat or in the app |
| Order confirmed, paid, cancelled, sent | `order.confirmed`, `order.paid`, `order.cancelled`, `order.fulfilled` | Its status changes |
| Order came back | `order.returned` | A return is received |
| Running low on stock | `stock.low` | An option has 2 or fewer left (once a week per option) |
| Back in stock | `stock.back` | Something sold out has stock again |
| Chat waiting over an hour | `chat.waiting` | A customer's message got no reply for an hour |
| Chat handed to a person | `chat.handover` | The AI passes a chat to your team |
| Post scheduled, went out, couldn't go out | `post.scheduled`, `post.published`, `post.failed` | A post is scheduled, published or fails |

Orders placed on your own website come from your store's own webhooks (Shopify or WooCommerce), not from here.

Each event has the details you'd need: for an order, its number, status, total, items, the customer's name, phone and email, the delivery address and a link to it in the app. Internal notes and keys are never sent.

```json
{
  "type": "order.placed",
  "timestamp": "2026-11-06T10:00:00Z",
  "version": 1,
  "data": {
    "summary": "Order #1042 ($25.00) placed",
    "order": {
      "number": 1042, "status": "pending", "paymentStatus": "unpaid", "currency": "USD", "total": 25,
      "items": [{ "name": "Red shirt", "option": "M", "quantity": 1, "price": 24 }],
      "customer": { "name": "Maya", "phone": "+15550100000", "email": null },
      "link": "https://your-shop.example/orders?order=1042"
    }
  }
}
```

## When something goes wrong

- **Sent** on the webhook's page lists the last 30 days: delivered, trying again (and when), or failed with the reason. **Resend** sends one again.
- If the other app doesn't answer, it tries again for about three days (after 5 seconds, 5 minutes, 30 minutes, then hours apart).
- If it still fails, the webhook switches **off** (it isn't deleted) and the bell tells you. Fix the address and switch it back on.
- An app that answers that the address is gone (for example a deleted Zap) switches it off right away.
- Only public `https://` addresses are allowed.

## For developers

Events follow [Standard Webhooks](https://www.standardwebhooks.com/). Each request has these headers:

- `webhook-id`: the same on every retry and resend, so you can drop repeats.
- `webhook-timestamp`: Unix seconds.
- `webhook-signature`: `v1,` plus the base64 HMAC-SHA256 of `id.timestamp.body`, keyed with the **signing secret** on the webhook's page (the part after `whsec_`, base64-decoded).

Any Standard Webhooks library checks it for you:

```ts
import { Webhook } from 'standardwebhooks'

const event = new Webhook(process.env.SHOP_WEBHOOK_SECRET).verify(rawBody, headers)
```

Answer with any 2xx within 15 seconds; redirects count as failures. Events can arrive out of order. If you use n8n's header auth instead, set **Password header** on the webhook, and it's sent with every event.

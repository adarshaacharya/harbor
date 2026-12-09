---
title: Extend Harbor
description: Add a payment provider, a courier, a channel, a store or an agent tool, and the files each one touches.
sidebar:
  order: 4
---

Harbor has no plugin loader. Each kind of extension is a small TypeScript interface, a list of ids and a factory that picks one, all in the repository. Adding one is a pull request, and it ships to every install with the next upgrade.

Read [Architecture](/developers/architecture/) first, and [Contributing](/developers/contributing/) before you open the pull request.

## A new country

Most of what makes Harbor fit a country is data, not code. **Country packs** (`packages/shared/src/country-packs.ts`) suggest, per country or region, which payment providers and payment methods to show first, ready-made apps and skills. Nepal's pack suggests Khalti, eSewa and a Fonepay QR.

Adding a place is adding an entry there. Check it with:

```bash
pnpm --filter @harbor/payments check:packs
```

## A payment provider

**Interface:** `PaymentProvider` in `packages/payments/src/index.ts`.

```ts
export interface PaymentProvider<Id extends PaymentProviderId = PaymentProviderId> {
  id: Id
  label: string
  currencies: readonly string[] | null // null = any
  needsEmail?: boolean
  start(input: StartInput): Promise<Started> // a redirect, or a form to post (eSewa)
  confirm(input: { providerRef: string; amount: number; query: Record<string, string> }): Promise<Confirmation>
}
```

`confirm` must ask the provider's own status API. A browser redirect alone never marks an order paid. `khalti()` in the same file is a short, complete example.

**Touch:**

1. The provider function in `packages/payments/src/index.ts`, its id in `PAYMENT_PROVIDERS`, its countries in `PROVIDER_COUNTRIES` and its keys in `ProviderCredentials`.
2. The `build()` factory in `packages/payments/src/service.ts`.
3. The id in the provider union in `packages/shared/src/index.ts`.
4. Its label, fields and logo in `apps/web/src/features/settings/payments/providers.tsx`.

No migration: the provider is stored as text.

## A courier

**Interface:** `CourierPlug` in `packages/couriers/src/index.ts`.

```ts
export interface CourierPlug {
  id: CourierId
  book(booking: Booking): Promise<Booked>
  track(trackingNumber: string): Promise<Tracked>
  areas?(level: AreaLevel, parentId?: string): Promise<AreaOption[]> // cities, zones, branches
  quote?(booking: Booking): Promise<number | null>
}
```

A booking is sent once. A failed booking is never retried on its own, since a second booking is a second parcel. Throw `CourierError` with `unsure` when you can't tell whether it went through.

**Touch:**

1. The courier in `packages/couriers/src/index.ts` and the `courierPlug()` factory.
2. Its id in `COURIERS` and its details in `COURIER_INFO` (`packages/shared/src/couriers.ts`): label, countries, the fields to ask for and which are secret, help link. The settings screen is built from it.

`steadfast()` is a compact example.

## A channel

**Interface:** `ChannelAdapter` in `packages/channels/src/types.ts`. Only three members are required:

```ts
export function createAcmeAdapter(): ChannelAdapter {
  return {
    channel: 'acme',
    parseWebhook(payload) {
      // Turn the platform's payload into messages, receipts and comments.
      return [{ kind: 'message', channel: 'acme', accountId, from, externalId, timestamp, type: 'text', text }]
    },
    async sendText({ accountId, to, text }) {
      // Call the platform. Throw ChannelError(message, permanent) on failure.
      return { externalId }
    },
  }
}
```

Optional members add what the platform supports: `sendMedia`, `sendCards`, `sendChoices`, `sendTemplate`, `sendEmail`, `lookupName`, `downloadMedia` and the comment methods. Without one, Harbor falls back, for example writing out choices as text. The website chat adapter (`widget.ts`) is the smallest example.

A `ChannelError` marked permanent fails the message and warns the owner; any other error is retried.

**Touch:**

1. The adapter in `packages/channels/src/`, exported from `index.ts`.
2. The id in `CHANNELS` (`packages/shared/src/index.ts`) and in `channelEnum` (`packages/db/src/schema.ts`), with a migration that uses `ADD VALUE IF NOT EXISTS`.
3. A way in: a webhook route in `apps/server/src/routes/` that checks the signature, saves the payload to `webhook_events` and queues `inbound-webhook`, or a poller in the worker like email's.
4. The adapter in the worker's `adapters` map (`apps/worker/src/worker.ts`).
5. The connect screen in **Settings → Channels**.

This is the biggest of the five. Open an issue first.

## A store

Stores (Shopify, WooCommerce, Google Sheets) don't share an interface yet. Each lives in its own folder in `packages/connectors/src/` (`api.ts`, `catalog.ts`, `checkout.ts`, `orders.ts`, `shipping.ts`, `webhooks.ts`), and `sync.ts` and `store.ts` pick one by `kind`. The worker syncs every source every 15 minutes.

A new store means a new `kind` and a branch in each of those switches. Open an issue first; a shared store interface would be the better change.

## An agent tool

Read [How the AI works](/developers/agent-harness/#tools) first.

- A tool that only reads: Mastra `createTool`.
- A tool that changes the shop: `changeTool()`, so the owner approves a card first.
- Customer-facing tools live in `packages/ai/src/tools.ts`, owner tools next to the Operations agent (`agents/shop-assistant.ts`).

A new tool, or a change to what the AI does, comes with an [eval](/developers/evals/).

## Without changing Harbor

Shops can also give their AI new abilities from **Settings → Connectors**, with no code: MCP servers and their own HTTP actions. See [Connect other apps](/connect/connectors/).

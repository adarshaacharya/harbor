# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Small businesses that sell through chat: a solo owner up to roughly ten agents. Shops in Nepal first (clothing, saree, shawl and similar retail), and the same kind of business anywhere in the world. They use the inbox on desktop during busy shifts and on their phone between other work, equally often, so every screen must work well on both.

Their job: answer every customer message across WhatsApp, Instagram, Messenger, email and a website chat in one place, let the AI handle routine questions and orders, and step in when a human is needed.

## Product Purpose

One inbox for every customer chat, with an AI agent that actually sells: it answers from the shop's own product list, remembers each customer, takes orders and hands over to a person when it should. Success means no message goes unanswered, orders get captured from chat, and the owner spends their time only where a human matters.

## Positioning

100% free and open source, self-hosted. No paid tiers or SaaS. Each business brings its own AI key (DeepSeek by default, very cheap). The AI is agentic but accountable: it places orders as pending, a person approves them, and every AI action stays visible to staff.

## Operating Context

- Staff work the inbox like a shared queue: read, reply, take over from the AI, hand back.
- Customers write in English, Nepali, romanised Nepali or Hindi; the AI replies in the customer's language. Staff often edit outgoing messages into that language.
- Meta's 24-hour customer service window limits free-form replies on WhatsApp, Instagram and Messenger.
- Orders: the AI collects items, name, phone and address, the customer confirms, a teammate confirms or cancels. Confirming takes stock off products.
- Self-hosters run it with Docker on their own server.

## Capabilities and Constraints

- Built: unified inbox, live updates, AI on/off per conversation, customer memory panel, products with variants and stock, orders with approval, website chat widget, WhatsApp Cloud API adapter, sign-in with admin/agent roles, team management.
- Planned: the standard feature set of established multi-channel inboxes, e.g. assignment, canned replies, private notes, contacts, broadcasts, knowledge base, reports.
- Stack: Vite React SPA with TanStack Router/Query, shadcn/ui on Radix, Tailwind v4, Hono server, Postgres, Mastra. Only free, MIT-compatible UI libraries.
- Interface language: English only. Customer-facing message content is multilingual.
- Product name: Harbor (getharbor.fyi). Repo, Docker image and everything else: harbor; getharbor.fyi is only the domain.

## Brand Commitments

- Name: Harbor, a platform name (the place where every channel comes in). Always written "Harbor"; "open source" goes in the tagline, not the name.
- Current theme: Warm Coral primary (#D4441F light, #F2734F dark), Manrope. Kept until a redesign replaces it.
- The user's binding direction: standard features, nothing fancy, but really, really good UI; UI quality is the top priority. Not a generic shadcn template look.

## Evidence on Hand

- Real demo data only: seeded products (Cotton Kurta, Pashmina Shawl, Silk Saree in NPR), demo widget inbox "Kathmandu Kurta House", test conversations.
- No customers, testimonials, logos, metrics or press yet. Do not fabricate any.

## Product Principles

1. Every message answered: the queue and what needs a human must be obvious at a glance.
2. AI visible and accountable: staff can always see what the AI did and override it.
3. Standard over novel: match the patterns people know from established inboxes, executed better.
4. Phone and desktop are equals.
5. Free forever: no feature gated, no paid dependency.

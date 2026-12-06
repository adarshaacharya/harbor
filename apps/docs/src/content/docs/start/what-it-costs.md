---
title: What it costs
description: The software is free. You pay for a small server and for the AI you use, and you can cap both.
sidebar:
  order: 5
---

The software costs nothing. Running it has two bills, both paid directly to the companies involved. Nothing goes through us.

## The two bills

| | What | Typical |
| --- | --- | --- |
| **A server** | A small rented server with 2 GB of memory | $5 to $12 a month |
| **AI** | Your AI provider, by use | Cents per hundred replies on a low-cost model |

A domain name is extra if you don't have one, and a subdomain of one you own is free.

## What the AI really costs

Every AI call is recorded in money, so these are measurements, not estimates. On our own test shop, using a low-cost model (DeepSeek's fast model):

| Job | Cost each |
| --- | --- |
| One reply to a customer | About $0.002 (a fifth of a cent) |
| One answer from the assistant in **Ask** | About $0.002 |
| One routine run, like the morning brief | About $0.005 (half a cent) |
| One quick decision ("does this need a reply?") | About $0.00003 |
| A whole customer chat, start to finish | Half were under $0.002; nine in ten under $0.006 |

So a shop whose AI sends 3,000 replies in a month spends roughly $6 on those replies with that model. Background checks (reply checks, quality reviews, follow-ups) add to it. A small shop should expect a single-digit dollar AI bill.

Your numbers will differ. Three things move them most:

- **The model.** A top model writes better and costs several times more. Many shops use a cheap model for customers and a stronger one for the assistant.
- **Photos and voice notes.** Reading them costs more than reading text.
- **Long chats.** A customer who bargains for forty messages costs more than one who asks a price.

## Keeping it low

- **Decisions on a tiny model.** Messages like "ok, thanks" are settled by a very cheap model and never reach your writing model. See [AI models and costs](/team/ai-models/#decisions).
- **A cheaper model for routines.** Each agent has a **Job model** for scheduled work.
- **A monthly limit.** Set one for the shop in **Settings → Models, keys & usage**, and one per agent on its page. You're told at 50%, 80% and 100%. At the limit the extras pause (routines, follow-ups, background jobs), and you choose whether the AI keeps answering customers or hands chats to your team.
- **A cap per chat.** One chat can spend at most $1 a day before it goes to a person, so a single endless conversation can't run up the bill.
- **Watch it.** The same page shows cost by job and by model, so you can see what a change did to the bill.

## What you don't pay

- No licence, subscription or per-seat price. Add your whole team.
- No charge per chat, per order or per "resolved conversation".
- No commission on sales.

## An honest example

A boutique with one person, selling on Instagram and WhatsApp, a few hundred chats a month:

| | A month |
| --- | --- |
| Server (2 GB) | about $6 |
| AI, low-cost model | about $2 to $8 |
| Software | $0 |
| **Total** | **about $8 to $14** |

That is the price of the whole team: the one answering customers, the one doing the books, and the one that runs at 6am.

## Free ways to try it

Run it on your own computer with Docker and pay only for the AI you use while testing. See [Install](/self-host/install/).

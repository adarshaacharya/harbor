---
title: What it may do
description: The switches that decide what the Shop assistant does alone, what waits for your OK, and the limits it sells inside.
sidebar:
  order: 7
---

Open the Shop assistant and find **AI permissions**. Each kind of action has its own switch.

| Setting | Means |
| --- | --- |
| **Auto** | It goes ahead |
| **Ask me** | You get a card to **Approve** or **Decline** |
| **Never** | It takes the details and leaves the rest to your team |

## The switches

| Action | Options | Starts as |
| --- | --- | --- |
| **Replies to customers** | Per channel: Off, Drafts, Auto | |
| **Placing orders** | Auto, Never | Auto |
| **Confirming and cancelling orders** | Auto, Ask me, Never | Ask me |
| **Payment links** | Auto, Ask me, Never | Ask me |
| **Returns and exchanges** | Auto, Ask me, Never | Ask me |
| **Follow-ups and goal messages** | Auto, Ask me, Never | Auto |
| **Bookings** | Auto, Never | Auto |
| **Sending product photos** | Auto, Never | Auto |
| **Your custom actions** | Auto, Ask me, Never | Ask me |

**Refunds always wait for you**, and **marking orders paid is always yours.** There is no switch for either.

On **Drafts**, the AI writes every reply and a teammate reads and sends it. It's the safest way to start.

## Always allow

Tired of approving the same thing? Cards for follow-ups, confirming or cancelling orders, returns, your custom actions and a connected service's tools have **Always allow** next to **Approve**. It approves this one and lets the same kind through for 7, 30 or 90 days.

**Allowed for now** lists what you've allowed, each with an end date. **Ask again** takes one back.

Refunds, payment links, marking an order paid and tools that move money never offer it. Only owners and admins can use it.

## Guardrails

Further down are the limits it sells inside.

| Guardrail | Does |
| --- | --- |
| **Check prices** | Compares every price in a reply with your catalogue |
| **Check promises** | Stops promises your policies don't support |
| **Spot tricks** | Catches attempts to talk the AI out of its rules |
| **Largest discount (%)** | The most it may ever take off, from 0 to 90 |
| **On orders from** | The order size where discounts begin |
| **Never below cost + (%)** | A floor above what the item cost you |
| **Never say or promise** | Up to 20 lines of your own, like "Never promise same-day delivery" |

A reply that fails a check is fixed once. If it still fails, nothing is sent and the chat goes to your team.

**Check promises** and **Spot tricks** need the Decisions model. See [AI models and costs](/team/ai-models/#decisions).

## Conditions inside a skill

For finer control, hold an action back until something has happened in the chat. See [Before the AI can…](/team/skills/#before-the-ai-can).

## The agents that work for you

The Operations agent and your other owner agents don't use these switches. Everything they change shows a card first, every time. See [Home and approvals](/run/home/#how-a-card-works).

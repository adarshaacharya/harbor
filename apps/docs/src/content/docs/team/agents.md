---
title: Agents
description: The AI team that works in your shop, what each one does, and how to shape it.
sidebar:
  order: 1
---

**Agents** in the left bar is your AI team. Each agent is a teammate with one job, its own instructions, skills, tools, memory and spending limit.

## Who's on the team

A new shop starts with five.

| Agent | Works for | What it does |
| --- | --- | --- |
| **Shop assistant** | Your customers | Answers on every channel, bargains inside your rules, takes orders, handles returns and follows up. |
| **Operations agent** | You and your admins | Answers from your numbers, makes changes you approve and runs your routines. Open it with **Ask** at the top, or on Telegram. |
| **Marketing agent** | You | Plans and drafts posts, broadcasts and offers in your shop's voice. |
| **Stock agent** | You | Keeps products, sizes and stock right, and spots what needs restocking. |
| **Money agent** | You | Follows payments, cash on delivery and courier payouts, and makes money reports. |

The Operations agent hands work to the last three when a job fits them. You can edit or remove them, and [make your own](/team/make-an-agent/).

The Shop assistant and the Operations agent are built in: change their instructions, skills, model and limit, but not their names, and they can't be removed.

## The Agents page

Four numbers sit at the top: **Working now**, **Handled alone, 7 days**, **Tests passing** and **Spent this month**.

| Tab | What's there |
| --- | --- |
| **Agents** | Your team, and the Abilities you can switch on |
| **Test** | Every test, and whether each agent may go live. See [Test before going live](/team/testing/). |
| **Discovery** | How the AI found products for customers. See [Check its work](/team/checking/#discovery). |
| **Skills** | The shared library. See [Skills](/team/skills/). |
| **Knowledge** | What the AI knows about your shop. See [Knowledge](/team/knowledge/). |

Three buttons at the top right: **Suggest setup**, **Add from file** and **New agent**. Only owners and admins see them.

## Abilities

Abilities are ready-made helpers you switch on with one tap. Filter them by **Selling**, **Support**, **After the sale** or **Your own**.

Some are agents that take over a kind of chat: Order tracking, Returns, Size guide, Product finder, Bookings, Phone advisor, Payment help, Product care. Others are skills the Shop assistant gains: Complete the look, Gift finder, A or B?, Sold out, Damaged item, Bulk orders, Regulars and reorders, Store finder and more.

Open a card to see an example chat, what it does and what it uses. Then flip its switch.

- If it needs something first, the card says so: "Needs … first. **Set it up**".
- An ability that is an agent runs its tests when you switch it on. It goes live only if they pass. Otherwise it stays a draft and tells you: "Only 6 of 8 tests pass. Open it to fix them."
- Switching one off turns the skill off, or puts the agent back to draft.

Your country adds its own suggestions: confirming cash-on-delivery orders in South Asia and the Middle East, UPI in India, mobile money in Africa, delivery addresses in Nepal, 14-day cancellation and privacy requests in Europe, 30-day returns in the United States. Set your country in **Settings → Shop**.

## Suggest setup

**Suggest setup** asks three questions: what you sell and who buys, how the AI should sound, and what takes most of your time. It looks at your shop and suggests a tone, instruction lines, things to avoid or hand to you, a few skills and a few routines.

Nothing changes until you press **Add**. Untick anything or edit the text first. Routines that message customers come unticked. It never writes prices or promises refunds.

## An agent's page

One screen: the agent's words on the left, a test chat on the right.

**Shop assistant**

- **Instructions:** tone, language, and what it should always or never do or discuss.
- **Skills:** **Attach** one from the library, or **Remove** it. The skill stays in the library.
- **What it can use:** products and stock, orders and payment links, your online store, your own APIs. It never gets owner tools or connected services, because it talks to customers.
- **AI permissions:** what it does alone and what waits for you. See [What it may do](/team/permissions/).
- **Practice chats**, **Memory**, **Activity** and **Versions** open as side panels.

**Agents that work for you**

- **What it does** and its **Steps**.
- **What it can use:** shop data, changes and files are built in, with a switch for each connected service. Changes to stock, prices, orders and messages always ask you first.
- **Memory:** one note it keeps between chats and jobs.

### Built-in instructions

The 🔒 **Built-in instructions** show the text the app itself gives an agent, with your shop's details filled in, so nothing it reads is hidden from you. It has two parts.

- **Rules** are safety, like never inventing a price or sharing a customer's address. Your words can't change them.
- **Default habits** are style, like short replies and greeting regulars by name. Your own instructions and skills win: write "detailed replies are fine" and it follows that.

The real safety doesn't rest on this text. Your lowest prices, the reply checks and asking before changes are enforced by the app. See [What it can't do](/team/safety/).

## What wakes an agent

| | |
| --- | --- |
| **A customer writes** | The Shop assistant, per channel: **Off**, **Drafts** (it writes, a teammate sends) or **Auto**. |
| **When you ask** | Chat in **Ask**. The Operations agent also answers on Telegram. |
| **At set times** | Its [routines](/run/routines/). **New routine** adds one. |
| **When something happens** | A new order, a paid order, low stock, a customer going quiet. **Add event**, or start from **Examples**. |

The Shop assistant also remembers what customers ask to hear about. When someone wants to know when a sold-out item is back, or when it gets cheaper, it messages them once it happens. See [Follow-ups](/sell/follow-ups/).

## Memory

- **Shop assistant:** each week it rereads its chats and proposes what it learned: a new skill, a fact, an answer customers keep asking for. These wait for your OK. Approved ones show under **Remembers**.
- **Other agents:** one short note, up to 4,000 characters, like who your suppliers are or how you like reports. It keeps the note current and reads it every time. Edit it and **Save**.
- **Lines learned from outside words:** anything an agent picked up while reading a customer's message or a connected service waits under **Waiting for your OK**, with **Keep** and **Drop**.
- **Tidied as it goes:** repeated lines are folded into one and stale ones dropped. **Tidied 2 hours ago · Undo** puts it back.

Memory never keeps passwords, keys, card, bank or phone numbers, or a customer's address. A line that looks like one is removed, and the app refuses to save one you type.

## Model, cost and limit

Under **Model and cost** on each agent's page:

| | |
| --- | --- |
| **Model** | The shop's model, or another from the same provider. |
| **Job model** | For its routines. A cheaper one keeps scheduled work cheap. |
| **This month** | What it spent, against its own limit or the shop's. |
| **Limit** | A monthly cap for this agent. None by default. |

Past its limit, the Shop assistant hands chats to your team, and other agents' routines pause while your own chats with them still get answers.

## Pause the Shop assistant

Its status is **On**, **Working now** or **Paused**. Pausing stops it replying on every channel at once. A green dot on **Agents** in the left bar means an agent is working now.

## Chat with an agent

Click **Ask** at the top, or **Chat** on an agent's page. With several agents, pick who to talk to at the top of a new chat. Each chat remembers who it was with.

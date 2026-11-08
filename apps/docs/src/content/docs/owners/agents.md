---
title: Agents
description: The AI that works in your shop, what each agent does, and how to shape it.
sidebar:
  order: 3
---

**Agents** (in the left bar) is where you see and shape the AI that works in your shop. Each agent is like a teammate with one job: it has its own instructions, skills, tools, memory and spending limit.

## The agents

| Agent | Works for | What it does |
| --- | --- | --- |
| **Sales agent** · Built in | Your customers | Answers on WhatsApp, Instagram, Messenger, email and website chat, bargains within your rules, and takes orders. |
| **Operations agent** · Built in | You (owner and admins) | Answers questions about your shop, makes changes you approve, and runs your routines. Open it with **Ask** at the top or on Telegram. |
| **Your own agents** | You | Helpers you make, like a "Stock checker". They never talk to customers. |

**Built in** agents come with the app: you can change their instructions, skills, model and limit, but not rename or remove them.

## Make your own agent

1. In **Agents**, click **New agent**.
2. Give it a name, a line on what it does, and how it should work. For example: *Stock checker* · *Watches stock and drafts supplier orders* · *Flag anything under 5 pieces. Group by supplier.*
3. Click **Create agent**. Its page opens.

Give it work with **New job** (a [routine](/owners/routines/) it does at set times), or talk to it with **Chat**. To remove it, use **⋯ → Remove agent** on its page: its jobs go to the Operations agent and its skills stay in the library.

## Suggest setup

**Suggest setup** (top of **Agents**) asks three questions: what you sell and who buys, how the AI should sound, and what takes most of your time. It then looks at your shop (products, delivery, payments, channels) and suggests:

- **Sales agent:** a tone, a few instruction lines, and what to avoid or hand to you.
- **Skills:** 2–4 for things your customers will often ask, including ones usual where you sell (confirming cash-on-delivery orders in South Asia, UPI in India, mobile money in Africa).
- **Routines:** 2–4 from the routines list. Jobs that message customers (like win-back) are suggested unticked; tick them only if you want them.

Nothing changes until you press **Add**. Untick anything, or edit the text first. Instructions are added to yours, not swapped. It never writes prices (the AI reads those from your products) or promises refunds. New shops see the same questions during setup.

## An agent's page

The left side shows who it is and how it's doing. Click a value to change it:

| | |
| --- | --- |
| **Status** | **On**, **Working now** while it replies or runs a job, or **Paused**. Only the Sales agent can be paused (it stops replying on every channel). A green dot on **Agents** in the left bar means one is working now. |
| **Model** | Which AI model it uses. Leave it on the shop's model, or pick another from the same provider. |
| **Job model** | The model for its routines. A cheaper one keeps routine work cheap. |
| **Cost** | What it spent this month, against its own limit or the shop's. |
| **Limit** | A monthly cap for this agent. Past it, the Sales agent hands chats to your team, and other agents' jobs pause (your own chats with them still work). |
| **Skills** | The skills it uses. **Attach** adds one from the library. |

The tabs on the right are the same for every agent.

### Activity

What needs you (chats waiting, chats to check, things waiting in Memory), the last 14 days as a chart, and what it did lately. **Show more** loads older items.

### Instructions

**Your instructions:** plain sentences it follows every time, like "Keep reports short, in bullet points" or "Write in Nepali if I do". The Sales agent also has its tone, language, and **Always** / **Never do or discuss** rules here.

**Built-in instructions** (🔒) shows the text the app gives the agent, with your shop's details filled in, so nothing it reads is hidden. It has two parts: **rules** (safety, like never inventing a price or sharing a customer's address), which your words can't change, and **default habits** (style, like short replies, greeting regulars by name, what to do when something isn't sold), where your own instructions and skills win: write "detailed replies are fine" or "always pass requests we can't find to the team" and the agent follows that. The real safety (your lowest prices, reply checks, asking before changes) is enforced by the app itself, not by any text.

### Skills

Step-by-step know-how it follows when a chat or job matches, like "Late delivery complaint" or "Wholesale enquiry". Three skills shape the Sales agent's biggest calls: **Orders** (which orders it may confirm itself, see below), **Returns and exchanges** (see [Returns](/owners/returns/)) and **When to call a person**: whether it calms an upset customer first or hands over straight away. Without that skill it hands over when a customer is upset, complains or has a money problem. A customer asking for a person, or trying to trick the AI, always goes to your team. All skills live in one library (**Agents → Skills**); on an agent's page you only **Attach skill** or **Remove** one. Write and edit skills in the library, where one skill can be used by several agents.

**Before the AI can…** In a skill the Sales agent uses, you can hold an action back until something has happened in the chat. For example, under **Place order**: "Customer confirmed the delivery address" and "Customer chose how to pay". The actions are place order, confirm order, change order, send payment link, start return and ask for refund. **Suggest from "Do"** reads your skill and proposes lines; tick ✓ to keep one, ✕ to drop it. Nothing saves until you click **Save**.

- Before the action, a quick check reads the chat. If a line isn't done yet, the action waits and the AI asks the customer for what's missing. A thing the customer said early counts, and changing their mind about something else (another size) doesn't undo it.
- It counts when the AI is following that skill, or when the chat matches the skill's **When**, so the AI can't skip it.
- The chat shows a quiet line for your team, like "Waiting before "Place order": Customer confirmed the delivery address". After 3 waits in a day, the chat goes to a person and the bell rings.
- The list shows how many lines a skill has, like "2 checks". The cost shows in AI usage as "Safety checks".

### Triggers

What wakes the agent up:

- **Sales agent:** each channel, set to **Off**, **Drafts** (it writes, a teammate sends) or **Auto**.
- **Other agents:** **When you ask** (Ask, and Telegram for the Operations agent), and **At set times** (its routines).
- **When something happens:** reactions to events like a new order, a paid order, low stock or a customer going quiet. Add one with **Add event**, or start from **Examples**. The Sales agent's events message customers, for example chasing an unpaid order.
- **Alerts customers ask for:** when a customer asks to hear when something sold out is back, or when it gets cheaper, the Sales agent remembers it and messages them once it happens (**Back-in-stock alerts** and **Price-drop alerts**, on by default). After 24 hours WhatsApp only allows approved templates: pick one under **More options → After 24 hours on WhatsApp, send**, and the AI fills it in. Without one, you get a bell instead, so nobody is forgotten.
- **Tell people who asked** (Operations agent, off until you add it from Examples): when something sold out is back, it finds customers who asked about it lately (it sent them the product, they named it, or wrote about something close), reads each chat, and follows up only with those who clearly wanted it.

### Tools

What it can use. Rows marked 🔒 **Built in** are part of how the app works:

- **Sales agent:** products and stock, orders and payment links, your online store, and your own APIs. It never gets owner tools or connectors, because it talks to customers.
- **Other agents:** shop data, changes (always after your yes) and files, plus a switch for each **connector** you added. In routines they only get connector tools set to **Auto**, since nobody is there to approve, and each call is checked against the job first ([Only what you wrote](/owners/routines/#only-what-you-wrote)). When you connect a service, the AI marks the tools that move money; those always ask you and can't be set to **Auto**.

The Sales agent's **AI permissions** (what it does on its own, what waits for your OK) are here too.

**Always allow.** Tired of approving the same thing? Cards for follow-ups, confirming or cancelling orders, returns, your custom actions, and a connected service's tools in Ask have **Always allow** next to **Approve**. It approves this one and turns that switch to **Auto**, so the next ones go ahead on their own. **Undo** right after, or switch it back here or on the connector's page any time. Refunds, payment links, marking paid and tools that move money never get it: money always asks you. Only owners and admins can use it.

**Orders.** The Sales agent places orders, then follows your **Orders** skill: for example, confirm small orders straight away and leave bigger ones for you. **Confirming and cancelling orders** in AI permissions decides how far it goes: **Ask me** (default) sends you a card for each, **Auto** lets it act, **Never** leaves it all to you. It cancels only before an order is sent and never marks an order paid. When a customer says their order arrived, it notes the date, and returns count from there. **Delivery charges** come from your own words in **How you sell** (for example "Rs 100 inside the valley, Rs 200 outside, free over Rs 5,000"): the agent puts the right charge on each order and names the rule, which you see when you confirm. When it confirms an order by itself, a second check looks at the charge first; if it doubts it, the order comes to you. **Changing an order:** after an order is confirmed, customers can ask the Sales agent to change it (another size or colour, how many, add or remove items, a new address or phone, cash on delivery). It tells them exactly what changes and the new total, and changes it only once they say yes. The same **Confirming and cancelling orders** setting decides whether it asks you first. Prices come from your catalogue and stock moves with the change. It never changes an order that's sent or booked with a courier, or one from your website. If money already paid is more than the new total, you always get a card to approve, since that money goes back. When it changes a confirmed order, the bell tells you, in case it's already packed. After 3 changes to one order, the next goes to you. You can also tell the Operations agent "mark #1024 sent" or "cancel #1024".

### Memory

- **Sales agent:** what it picked up from your chats (new skills, knowledge, answers to questions customers keep asking), waiting for your OK. **Approve** or **Dismiss** each one; approved ones show under **Remembers**.
- **Other agents:** one short note of what it remembers between chats and jobs, like who your suppliers are or how you like reports. It keeps the note up to date as it learns, and reads it every time. Edit anything and **Save**.
- **Tidied as it goes:** each time it changes the note, a quick check folds repeated lines into one, keeps the newer of two that disagree, and drops what's done or out of date. It never adds anything. Under the note, **Tidied 2 hours ago · Undo** puts it back as it was. Your own edits aren't tidied.

Memory never keeps passwords, keys, card, bank or phone numbers, or a customer's address: they're taken out.

## Chat with an agent

Click **Ask** at the top, or **Chat** on an agent's page. When you have your own agents, pick who to talk to at the top of a new chat; each chat remembers who it was with.

---
title: Skills
description: Teach the AI how your shop handles a situation, once, in plain words.
sidebar:
  order: 2
---

A skill is how your shop handles one situation, written the way you'd explain it to a new assistant. "Late delivery complaint". "Wholesale enquiry". "Customer wants to pay half now".

Every shop works differently, so there are no settings for these. You write the rule; the AI follows it.

## Instructions or a skill?

| | Instructions | Skill |
| --- | --- | --- |
| **Applies** | Every chat, every time | Only when the chat matches |
| **Looks like** | "Keep replies short." "Reply in Spanish if the customer writes in Spanish." | Numbered steps for one situation |
| **Lives in** | The agent's **Instructions** tab | The shared library, **Agents → Skills** |

If you catch yourself writing "when a customer asks about…", it's a skill.

## Write one

1. Open **Agents → Skills** and click **New skill**. **Start from an example** gives you one to edit: Bargaining, Wholesale enquiry, Complaint, Orders, Returns and exchanges and more.
2. **Name** it.
3. **When:** the situation, in a sentence. "A customer says their order is late."
4. **Do:** the steps, in order.
5. **Used by:** tick the agents that should follow it.
6. **Add skill**.

An example:

```
When: A customer says their order hasn't arrived.

Do:
1. Find their order and check when it was sent.
2. Under 5 days: say it's on the way and give the tracking number.
3. Over 5 days: apologise, and pass the chat to the team with the order number.
4. Never promise a refund. The owner decides those.
```

Good skills are short. Say what to check, what to say, and when to stop and call you.

### Optional fields

| Field | For |
| --- | --- |
| **Until** | A date. The AI stops using the skill after that day. Good for a festival offer. |
| **Uses** | Up to 5 [Knowledge](/team/knowledge/) entries the skill relies on |
| **Hand over when** | Up to 5 reasons to call a person |
| **Tone** | How it should sound in this situation |

## Three skills that matter most

They shape the Shop assistant's biggest decisions.

| Skill | Decides |
| --- | --- |
| **Orders** | Which orders it may confirm itself, like "confirm anything under $100, leave bigger ones for me". |
| **Returns and exchanges** | What it accepts, how many days, which items are final. See [Returns](/sell/returns/). |
| **When to call a person** | Whether it calms an upset customer first or hands over straight away. |

Without **When to call a person**, it hands over when a customer is upset, complains or has a money problem. A customer asking for a person, or trying to trick the AI, always goes to your team.

New shops get starting versions from **Suggest** in the **Finish setup** card on Home.

## Before the AI can…

Some steps must not be skipped. In a skill the Shop assistant uses, you can hold an action back until something has happened in the chat.

Under **Place order**, for example:

- Customer confirmed the delivery address
- Customer chose how to pay

Click **Add action** and pick from **Place order**, **Confirm order**, **Change order**, **Send payment link**, **Start return** and **Ask for refund**. Each takes up to 6 lines.

**Suggest from "Do"** reads your steps and proposes lines. They look faded until you **Keep** (✓) one. Anything you don't keep is dropped when you save.

How it behaves:

- Before the action, a separate check reads the chat. If a line isn't done, the action waits and the AI asks the customer for what's missing.
- Something the customer said early still counts. Changing their mind about something else, like the size, doesn't undo it.
- It applies whenever the chat matches the skill's **When**, so the AI can't dodge it by not using the skill.
- Your team sees a quiet line in the chat: "Waiting before "Place order": Customer confirmed the delivery address".
- After 3 waits on one action in a day, the chat goes to a person and the bell rings.
- If the check itself can't run, the action goes ahead, so a hiccup never strands a customer.

The library shows how many a skill has, like "2 checks". Their cost shows in usage as "Safety checks".

## One library, many agents

All skills live in **Agents → Skills**. On an agent's page you only **Attach** or **Remove** one, so a skill written once can serve several agents. Removing an agent leaves its skills in the library.

Each row shows when it applies, how often it was followed this week, how many checks it has and who uses it, with a switch to turn it off for everyone.

## Saving is checked

When you change a skill's wording and it has tests, they run before the save. If a test that used to pass now fails, you see "2 tests broke. Not saved yet." with **Keep editing** and **Save anyway**.

Every save is a new version. **Versions** shows who saved each one and how it did, and **Restore** brings any of them back. See [Versions](/team/checking/#versions).

## Share a skill

**Download** saves a skill as a file. **Add from file** brings one in. A skill added from a file stays off until its tests pass, and turning it on runs them. You can also copy a skill to another of your shops.

## Skills the AI suggests

Each week the Shop assistant rereads its chats and proposes what it learned, sometimes a whole skill. Suggestions wait for your OK. **Try it** replays the chats a suggestion came from, so you see what would have changed before you approve. See [Replay a suggestion](/team/testing/#replay-a-suggestion-on-past-chats).

**Suggest setup** at the top of **Agents** proposes two to four skills for your kind of shop, including ones usual where you sell: confirming cash-on-delivery orders, UPI, mobile money.

## What a skill can't do

A skill guides the AI. It doesn't lift the app's limits. You can't write a skill that lets it refund without you, sell below your lowest price or mark an order paid from a screenshot. See [What it can't do](/team/safety/).

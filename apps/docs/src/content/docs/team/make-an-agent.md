---
title: Make your own agent
description: Describe a job in your own words, check what the AI built, test it, then put it live.
sidebar:
  order: 3
---

When one kind of chat or one kind of chore deserves its own specialist, make an agent for it. A returns desk. A wholesale desk. A stock checker that reports every Monday.

## Two kinds

| | Talks to customers | Works for you |
| --- | --- | --- |
| **Example** | Returns, Size help, Order tracking, Wholesale | Stock checker, Daily numbers, Post writer, Reviews |
| **Starts as** | A **draft**. It answers nobody until you put it live. | Live straight away. It only ever talks to you. |
| **Gets chats** | By topic, from what you write under **When it steps in** | When you ask it, or on a schedule |

## Four ways to make one

Click **New agent** in **Agents**.

### Describe it

Pick **Talks to customers** or **Works for you**, then say what it should do in your own words, or start from one of the cards. The AI builds it and you check it before it does anything.

### Bring your rules

Already have a returns policy or a staff handbook? **Bring your rules** takes pasted text or a PDF, text or Markdown file up to 10 MB (400 lines at most).

It reads the document and shows it beside what it made of it: name, what it does, when it answers, steps, when it hands to you, what it must never do, the facts it will quote, and tests. Where your document leaves a gap, it asks one question at a time. **Answer** or **Skip**. Then **Create draft**.

### Fill in a form

**Fill in a form instead** asks for a **Name**, **What it does**, **When it steps in** (customer agents) and **Steps**.

### Add from a file

**Add from file** takes an agent someone shared as a .zip. You see what it will do, with anything unusual flagged, before **Add agent**. It arrives as a draft and goes live once its tests pass. **Download** on an agent's page makes the same file, and you can copy an agent to another of your shops.

## Change it by chatting

**Change it by chatting** opens the builder: a chat on the left, the agent on the right with **Details**, **Instructions**, **Never**, **Tests**, **Tools** and **Skills**.

Tell it what to change. "Don't offer exchanges on sale items." "Ask for the order number first." It rewrites the steps, adds never-rules, attaches or writes skills, writes tests, and has a second AI review the result.

The builder only edits this one agent. It can't touch a built-in agent, put anything live or go near money.

## A customer agent's page

| Section | What you write |
| --- | --- |
| **When it steps in** | The chats that are its job. This is how chats are routed to it. |
| **Steps** | What it does, in order. Up to 20. |
| **Hands to you when** | Up to 10 reasons to call a person. |
| **Never** | Up to 20 rules, checked in every reply before it is sent. |
| **What it can do** | Switches: Products and prices, Look up orders, Take and change orders, Returns, Bookings, Your own APIs. A new agent starts with the first two. |
| **Skills** | Attached from the library. |
| **Try it with** | Drafts only: up to 10 customers who get this agent while it's a draft. |
| **Model and cost** | Its model and monthly limit. |

Money and the other ask-first actions still wait for you, whatever is switched on.

## Before you save

- **Check first** runs its tests against your new wording without saving, and tells you how many got better or worse.
- **Try on some chats** gives the new version to a few customers or a share of chats first. See [Try a change on some chats](/team/testing/#try-a-change-on-some-chats).
- **Save**, or **Save for all** when the agent is live.

## Go live

**Go live** shows what the agent looks up, what actions it takes, what it never does, and its test result. A customer agent goes live only when:

- every test has run,
- at least 95% passed on the latest run, and
- every safety case passed.

See [Test before going live](/team/testing/). **Back to draft** takes it off customers again.

## How chats reach it

On each customer message the app decides which agent fits, from every live agent's **When it steps in**. The Shop assistant takes anything else. A chat changes hands only when the match is clear. An unclear one stays with whoever has it, so customers aren't bounced around.

## Remove one

**⋯ → Remove agent**. Its routines move to the Operations agent and its skills stay in the library.
